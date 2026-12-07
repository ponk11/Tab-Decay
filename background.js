const DAY = 24 * 60 * 60 * 1000;
const CHECK_ALARM = "tab-decay-check";
const STORAGE_KEYS = {
  activity: "tabActivity",
  compost: "compostBin",
  paused: "decayPaused",
  pausedAt: "decayPausedAt"
};

let operationQueue = Promise.resolve();

function serialized(operation) {
  const result = operationQueue.then(operation);
  operationQueue = result.catch((error) => {
    console.error("Tab Decay operation failed:", error);
  });
  return result;
}

function stageForAge(ageMs) {
  if (ageMs < DAY) return 1;
  if (ageMs < 3 * DAY) return 2;
  return 3;
}

function applyStage(tabId, stage) {
  chrome.tabs.sendMessage(tabId, { type: "applyDecay", stage }).catch(() => {
    // Restricted browser pages do not have the content script.
  });
}

async function updateTabStage(tab, lastActiveAt, paused, at = Date.now()) {
  const ageMs = tab.active ? 0 : Math.max(0, at - lastActiveAt);
  applyStage(tab.id, paused || tab.active ? 1 : stageForAge(ageMs));
  return {
    id: tab.id,
    title: tab.title || tab.url || "Untitled tab",
    url: tab.url || "",
    favIconUrl: tab.favIconUrl || "",
    lastActiveAt,
    ageMs,
    stage: paused || tab.active ? 1 : stageForAge(ageMs),
    active: Boolean(tab.active),
    pinned: Boolean(tab.pinned)
  };
}

async function getState() {
  return serialized(async () => {
    const tabs = await chrome.tabs.query({});
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.compost,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const activity = stored[STORAGE_KEYS.activity] || {};
    const now = stored[STORAGE_KEYS.paused]
      ? stored[STORAGE_KEYS.pausedAt] || Date.now()
      : Date.now();
    const paused = Boolean(stored[STORAGE_KEYS.paused]);
    let activityChanged = false;

    const openTabs = await Promise.all(tabs.map(async (tab) => {
      if (activity[tab.id] === undefined) {
        activity[tab.id] = now;
        activityChanged = true;
      }
      return updateTabStage(tab, activity[tab.id], paused, now);
    }));

    if (activityChanged) {
      await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    }

    openTabs.sort((a, b) => a.ageMs - b.ageMs);
    return {
      tabs: openTabs,
      compost: stored[STORAGE_KEYS.compost] || [],
      paused: Boolean(stored[STORAGE_KEYS.paused])
    };
  });
}

async function setLastActive(tabId, timestamp = Date.now()) {
  return serialized(async () => {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const activity = stored[STORAGE_KEYS.activity] || {};
    activity[tabId] = stored[STORAGE_KEYS.paused]
      ? stored[STORAGE_KEYS.pausedAt] || timestamp
      : timestamp;
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
  });
}

async function reconcileTabs() {
  return serialized(async () => {
    const tabs = await chrome.tabs.query({});
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const activity = stored[STORAGE_KEYS.activity] || {};
    const openIds = new Set(tabs.map((tab) => tab.id));
    const now = stored[STORAGE_KEYS.paused]
      ? stored[STORAGE_KEYS.pausedAt] || Date.now()
      : Date.now();
    let changed = false;

    for (const id of Object.keys(activity)) {
      if (!openIds.has(Number(id))) {
        delete activity[id];
        changed = true;
      }
    }

    for (const tab of tabs) {
      if (activity[tab.id] === undefined || tab.active) {
        activity[tab.id] = now;
        changed = true;
      }
      await updateTabStage(tab, activity[tab.id], Boolean(stored[STORAGE_KEYS.paused]), now);
    }

    if (changed) {
      await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    }
  });
}

async function checkForCompost() {
  return serialized(async () => {
    const tabs = await chrome.tabs.query({});
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.compost,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    if (stored[STORAGE_KEYS.paused]) return;

    const activity = stored[STORAGE_KEYS.activity] || {};
    const compost = stored[STORAGE_KEYS.compost] || [];
    const now = Date.now();
    let activityChanged = false;
    for (const tab of tabs) {
      if (activity[tab.id] === undefined) {
        activity[tab.id] = now;
        activityChanged = true;
      }
    }

    const expired = tabs.filter((tab) =>
      !tab.active &&
      !tab.pinned &&
      now - activity[tab.id] >= 7 * DAY
    );
    const expiredIds = new Set(expired.map((tab) => tab.id));
    await Promise.all(tabs
      .filter((tab) => !expiredIds.has(tab.id))
      .map((tab) => updateTabStage(tab, activity[tab.id], false, now)));
    if (activityChanged && !expired.length) {
      await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    }

    if (!expired.length) return;
    const entries = expired
      .filter((tab) => !compost.some((entry) =>
        entry.sourceTabId === tab.id && entry.lastActiveAt === activity[tab.id]
      ))
      .map((tab) => ({
        id: `${tab.id}-${now}-${Math.random().toString(36).slice(2, 8)}`,
        sourceTabId: tab.id,
        title: tab.title || tab.url || "Untitled tab",
        url: tab.url || "",
        favIconUrl: tab.favIconUrl || "",
        archivedAt: now,
        lastActiveAt: activity[tab.id]
      }));

    await chrome.storage.local.set({
      [STORAGE_KEYS.activity]: activity,
      [STORAGE_KEYS.compost]: [...entries, ...compost]
    });
    await chrome.tabs.remove([...expiredIds]);
    for (const tabId of expiredIds) delete activity[tabId];
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
  });
}

async function waterAllTabs() {
  return serialized(async () => {
    const tabs = await chrome.tabs.query({});
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const now = stored[STORAGE_KEYS.paused]
      ? stored[STORAGE_KEYS.pausedAt] || Date.now()
      : Date.now();
    const activity = Object.fromEntries(tabs.map((tab) => [tab.id, now]));
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    await Promise.all(tabs.map((tab) => updateTabStage(tab, now, Boolean(stored[STORAGE_KEYS.paused]), now)));
  });
}

async function togglePause() {
  return serialized(async () => {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt,
      STORAGE_KEYS.activity
    ]);
    const paused = !stored[STORAGE_KEYS.paused];
    const now = Date.now();
    const activity = stored[STORAGE_KEYS.activity] || {};
    if (paused) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.paused]: true,
        [STORAGE_KEYS.pausedAt]: now
      });
    } else {
      const pausedAt = stored[STORAGE_KEYS.pausedAt] || now;
      const pauseDuration = Math.max(0, now - pausedAt);
      for (const id of Object.keys(activity)) activity[id] += pauseDuration;
      await chrome.storage.local.set({
        [STORAGE_KEYS.activity]: activity,
        [STORAGE_KEYS.paused]: false,
        [STORAGE_KEYS.pausedAt]: null
      });
    }
    const tabs = await chrome.tabs.query({});
    const stageAt = now;
    await Promise.all(tabs.map((tab) => updateTabStage(tab, activity[tab.id] || stageAt, paused, stageAt)));
    return paused;
  });
}

async function restoreEntry(entryId) {
  return serialized(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.compost);
    const compost = stored[STORAGE_KEYS.compost] || [];
    const entry = compost.find((item) => item.id === entryId);
    if (!entry || !entry.url) throw new Error("That archived tab could not be found.");

    const tab = await chrome.tabs.create({ url: entry.url, active: true });
    const activityStored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const activity = activityStored[STORAGE_KEYS.activity] || {};
    activity[tab.id] = activityStored[STORAGE_KEYS.paused]
      ? activityStored[STORAGE_KEYS.pausedAt] || Date.now()
      : Date.now();
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    await chrome.storage.local.set({
      [STORAGE_KEYS.compost]: compost.filter((item) => item.id !== entryId)
    });
  });
}

async function removeEntry(entryId) {
  return serialized(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.compost);
    const compost = stored[STORAGE_KEYS.compost] || [];
    await chrome.storage.local.set({
      [STORAGE_KEYS.compost]: compost.filter((item) => item.id !== entryId)
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(CHECK_ALARM, { periodInMinutes: 15 });
  reconcileTabs().catch((error) => console.error("Could not initialize tabs:", error));
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(CHECK_ALARM, { periodInMinutes: 15 });
  reconcileTabs().catch((error) => console.error("Could not restore tab activity:", error));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CHECK_ALARM) {
    checkForCompost().catch((error) => console.error("Could not compost expired tabs:", error));
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  setLastActive(tab.id).catch((error) => console.error("Could not track new tab:", error));
});

chrome.tabs.onActivated.addListener(({ tabId, windowId, previousTabId }) => {
  serialized(async () => {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.activity,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.pausedAt
    ]);
    const now = stored[STORAGE_KEYS.paused]
      ? stored[STORAGE_KEYS.pausedAt] || Date.now()
      : Date.now();
    const activity = stored[STORAGE_KEYS.activity] || {};
    activity[tabId] = now;
    if (previousTabId !== undefined) activity[previousTabId] = now;
    const tabs = await chrome.tabs.query({ windowId });
    for (const tab of tabs) {
      if (activity[tab.id] === undefined) activity[tab.id] = now;
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
    await Promise.all(tabs.map((tab) => updateTabStage(
      tab,
      activity[tab.id],
      Boolean(stored[STORAGE_KEYS.paused]),
      now
    )));
  }).catch((error) => console.error("Could not reset tab decay:", error));
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete") {
    serialized(async () => {
      const stored = await chrome.storage.local.get([
        STORAGE_KEYS.activity,
        STORAGE_KEYS.paused,
        STORAGE_KEYS.pausedAt
      ]);
      const activity = stored[STORAGE_KEYS.activity] || {};
      const now = stored[STORAGE_KEYS.paused]
        ? stored[STORAGE_KEYS.pausedAt] || Date.now()
        : Date.now();
      if (activity[tabId] === undefined || tab.active) {
        activity[tabId] = now;
        await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
      }
      await updateTabStage(tab, activity[tabId], Boolean(stored[STORAGE_KEYS.paused]), now);
    }).catch((error) => console.error("Could not update tab appearance:", error));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serialized(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.activity);
    const activity = stored[STORAGE_KEYS.activity] || {};
    delete activity[tabId];
    await chrome.storage.local.set({ [STORAGE_KEYS.activity]: activity });
  }).catch((error) => console.error("Could not clear closed tab activity:", error));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "contentReady" && sender.tab) {
    getState().then((state) => {
      const tab = state.tabs.find((item) => item.id === sender.tab.id);
      sendResponse({ stage: tab ? tab.stage : 1 });
    }).catch((error) => {
      console.error("Could not read tab decay state:", error);
      sendResponse({ error: "Could not read tab decay state." });
    });
    return true;
  }

  const operations = {
    getState,
    waterAll: waterAllTabs,
    togglePause: async () => ({ paused: await togglePause() }),
    restore: async () => {
      await restoreEntry(message.id);
      return { success: true };
    },
    removeArchived: async () => {
      await removeEntry(message.id);
      return { success: true };
    }
  };
  const operation = operations[message.type];
  if (!operation) return false;

  operation().then(sendResponse).catch((error) => {
    console.error(`Tab Decay request failed (${message.type}):`, error);
    sendResponse({ error: error.message || "The request could not be completed." });
  });
  return true;
});

chrome.alarms.create(CHECK_ALARM, { periodInMinutes: 15 });
