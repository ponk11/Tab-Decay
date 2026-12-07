const tabList = document.getElementById("tab-list");
const compostList = document.getElementById("compost-list");
const searchInput = document.getElementById("search-input");
const statusMessage = document.getElementById("status-message");
let currentState = { tabs: [], compost: [], paused: false };

function sendMessage(type, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...extra }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (response && response.error) {
        reject(new Error(response.error));
      } else {
        resolve(response);
      }
    });
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatAge(ageMs) {
  const hours = Math.floor(ageMs / (60 * 60 * 1000));
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h quiet`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours ? `${days}d ${remainingHours}h quiet` : `${days}d quiet`;
}

function renderTabs() {
  tabList.replaceChildren();
  if (!currentState.tabs.length) {
    tabList.innerHTML = '<div class="empty-state">Your garden is quiet. Open a tab to get growing.</div>';
    return;
  }

  for (const tab of currentState.tabs) {
    const progress = Math.min(100, (tab.ageMs / (7 * 24 * 60 * 60 * 1000)) * 100);
    const element = document.createElement("article");
    element.className = "tab-item";
    const favicon = tab.favIconUrl
      ? `<img class="favicon" src="${escapeHtml(tab.favIconUrl)}" alt="" referrerpolicy="no-referrer">`
      : '<span class="favicon-placeholder" aria-hidden="true">↗</span>';
    const pageTitle = escapeHtml(tab.title);
    const pageUrl = escapeHtml(tab.url);
    element.innerHTML = `
      <div class="item-topline">
        ${favicon}
        <span class="item-title" title="${pageTitle}">${pageTitle}${tab.pinned ? " · pinned" : ""}</span>
        <span class="item-age">${tab.active ? "in use" : formatAge(tab.ageMs)}</span>
      </div>
      <span class="item-url" title="${pageUrl}">${pageUrl || "Address unavailable"}</span>
      <div class="progress-track" role="progressbar" aria-label="Time until compost" aria-valuenow="${Math.round(progress)}" aria-valuemin="0" aria-valuemax="100">
        <div class="progress-fill stage-${tab.stage}" style="width:${progress}%"></div>
      </div>`;
    tabList.append(element);
  }
}

function renderCompost() {
  const query = searchInput.value.trim().toLowerCase();
  const entries = currentState.compost.filter((entry) =>
    `${entry.title} ${entry.url}`.toLowerCase().includes(query)
  );
  compostList.replaceChildren();

  if (!entries.length) {
    compostList.innerHTML = `<div class="empty-state">${query ? "No archived tabs match that search." : "Nothing composted yet. Old tabs will find their way here."}</div>`;
    return;
  }

  for (const entry of entries) {
    const element = document.createElement("article");
    element.className = "tab-item";
    const favicon = entry.favIconUrl
      ? `<img class="favicon" src="${escapeHtml(entry.favIconUrl)}" alt="" referrerpolicy="no-referrer">`
      : '<span class="favicon-placeholder" aria-hidden="true">↗</span>';
    const title = escapeHtml(entry.title);
    const url = escapeHtml(entry.url);
    element.innerHTML = `
      <div class="item-topline">
        ${favicon}
        <span class="item-title" title="${title}">${title}</span>
        <span class="item-age">${new Date(entry.archivedAt).toLocaleDateString()}</span>
      </div>
      <span class="item-url" title="${url}">${url || "Address unavailable"}</span>
      <div class="item-actions">
        <button class="small-button danger" type="button" data-action="remove" data-id="${escapeHtml(entry.id)}">Discard</button>
        <button class="small-button" type="button" data-action="restore" data-id="${escapeHtml(entry.id)}">Restore</button>
      </div>`;
    compostList.append(element);
  }
}

function render() {
  document.getElementById("open-count").textContent = currentState.tabs.length;
  document.getElementById("compost-count").textContent = currentState.compost.length;
  document.getElementById("nav-open-count").textContent = currentState.tabs.length;
  document.getElementById("nav-compost-count").textContent = currentState.compost.length;
  const pauseButton = document.getElementById("pause-button");
  pauseButton.classList.toggle("paused", currentState.paused);
  pauseButton.textContent = currentState.paused ? "▶" : "Ⅱ";
  pauseButton.title = currentState.paused ? "Resume decay" : "Pause decay";
  pauseButton.setAttribute("aria-label", pauseButton.title);
  renderTabs();
  renderCompost();
}

async function refresh() {
  try {
    currentState = await sendMessage("getState");
    render();
  } catch (error) {
    statusMessage.textContent = error.message;
  }
}

function setView(view) {
  document.getElementById("open-view").hidden = view !== "open";
  document.getElementById("compost-view").hidden = view !== "compost";
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
}

function downloadMarkdown() {
  const markdown = [
    "# Tab Decay Compost Bin",
    "",
    ...currentState.compost.flatMap((entry) => [
      `- [${entry.title.replace(/[[\]]/g, "\\$&")}](${entry.url.replace(/[()]/g, "\\$&")})`,
      `  - Archived: ${new Date(entry.archivedAt).toISOString()}`
    ]),
    ""
  ].join("\n");
  const blobUrl = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = "tab-decay-compost.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

document.querySelectorAll(".nav-button").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

document.getElementById("water-button").addEventListener("click", async () => {
  try {
    await sendMessage("waterAll");
    statusMessage.textContent = "Fresh water for every tab.";
    await refresh();
  } catch (error) {
    statusMessage.textContent = error.message;
  }
});

document.getElementById("pause-button").addEventListener("click", async () => {
  try {
    const result = await sendMessage("togglePause");
    currentState.paused = result.paused;
    statusMessage.textContent = result.paused ? "Decay paused." : "Decay resumed.";
    render();
  } catch (error) {
    statusMessage.textContent = error.message;
  }
});

document.getElementById("export-button").addEventListener("click", downloadMarkdown);
searchInput.addEventListener("input", renderCompost);

compostList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  try {
    await sendMessage(button.dataset.action === "restore" ? "restore" : "removeArchived", {
      id: button.dataset.id
    });
    statusMessage.textContent = button.dataset.action === "restore" ? "Tab restored." : "Archived tab discarded.";
    await refresh();
  } catch (error) {
    statusMessage.textContent = error.message;
  }
});

refresh();
setInterval(refresh, 10000);
