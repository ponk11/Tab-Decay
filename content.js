const DECAY_CLASSES = [
  "tab-decay-stage-2",
  "tab-decay-stage-3"
];

function applyDecay(stage) {
  document.documentElement.classList.remove(...DECAY_CLASSES);
  if (stage === 2) {
    document.documentElement.classList.add("tab-decay-stage-2");
  } else if (stage === 3) {
    document.documentElement.classList.add("tab-decay-stage-3");
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "applyDecay") applyDecay(message.stage);
});

chrome.runtime.sendMessage({ type: "contentReady" }, (response) => {
  if (chrome.runtime.lastError) return;
  if (response && typeof response.stage === "number") applyDecay(response.stage);
});
