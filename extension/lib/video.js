/**
 * Videos that go on in the browser's floating window when their tab is left. The browser does the floating. fnq asks for
 * it on pages that do not ask themselves, and the person allows it once in the settings, which no extension can do.
 */
import { PAGES } from "./helper.js";

/** What the person puts into the settings, and the place for it. */
export const ALLOW = "https://*";
export const SETTINGS = "chrome://settings/content/autoPictureInPicture";
const SCRIPT = { id: "video", js: ["video-page.js"], matches: PAGES.origins, runAt: "document_start" };
const area = chrome.storage.local;

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
/** `floated` is true once a video has floated, so the browser must have allowed it. */
const read = async () => ({ on: false, floated: false, ...(await area.get("video")).video });
const write = async (change) => area.set({ video: { ...await read(), ...change } });

export const state = () => inOrder(read);
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.video) fn(); });

/** The browser forgets the script when fnq is loaded anew. Pages that are open already get it at once. */
async function appear() {
  if ((await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] })).length) return;
  await chrome.scripting.registerContentScripts([SCRIPT]);
  const tabs = await chrome.tabs.query({ url: PAGES.origins, discarded: false });
  // Not awaited: a tab that never finishes loading would hold up everything after this. Some pages belong to the browser and refuse.
  for (const tab of tabs) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT.js }).catch(() => {});
}

export const turn = (on) => inOrder(async () => {
  if (on && !await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "helper_access" });
  await write({ on });
  if (on) await appear();
  else await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
});

export function start() {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && sender.tab && message?.video === "floats") inOrder(async () => { if (!(await read()).floated) await write({ floated: true }); });
  });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
