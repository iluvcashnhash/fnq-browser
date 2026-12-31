/** Registers the scripts of one variant, and passes bytes to a stand-in for the local program and back. */
const all = { matches: ["http://127.0.0.1/*", "http://localhost/*"], allFrames: true, runAt: "document_start", matchOriginAsFallback: true };
const SETS = {
  none: [],
  simple: [{ id: "catch", js: ["simple.js"], ...all }],
  full: [{ id: "catch", js: ["full.js"], ...all }, { id: "main", js: ["main.js"], world: "MAIN", ...all }],
};
globalThis.use = async (name) => {
  await chrome.scripting.unregisterContentScripts();
  if (SETS[name].length) await chrome.scripting.registerContentScripts(SETS[name]);
};
globalThis.late = (tabId) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["full.js"] });

chrome.runtime.onConnect.addListener((page) => {
  const host = chrome.runtime.connectNative("fnq.upload.experiment");
  page.onMessage.addListener((m) => host.postMessage(m));
  host.onMessage.addListener((m) => page.postMessage(m));
  host.onDisconnect.addListener(() => { page.postMessage({ gone: chrome.runtime.lastError?.message ?? "" }); });
});
