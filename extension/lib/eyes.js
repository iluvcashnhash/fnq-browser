/**
 * The worker's part of clear sight: whether and where pages take the look that suits the person's eyes, and the two
 * looks that can be kept, with lenses or glasses and without. Pages get values that are ready for a style.
 */
import { PAGES } from "./helper.js";
import { clean, ready } from "./eyes-look.js";

const SCRIPT = { id: "eyes", js: ["eyes-page.js"], matches: PAGES.origins, allFrames: true, matchOriginAsFallback: true, runAt: "document_start" };
const USES = ["with", "without"];
const area = chrome.storage.local;

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
const read = async () => ({ on: false, hidden: [], use: "with", looks: {}, ...(await area.get("eyes")).eyes });
async function write(change) {
  const eyes = { ...await read(), ...change };
  await area.set({ eyes: { ...eyes, now: ready(eyes.looks[eyes.use]) } });
}

export const state = () => inOrder(read);
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.eyes) fn(); });

/** The browser forgets the script when fnq is loaded anew. Pages that are open already get it at once. */
async function appear() {
  if ((await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] })).length) return;
  await chrome.scripting.registerContentScripts([SCRIPT]);
  const tabs = await chrome.tabs.query({ url: PAGES.origins, discarded: false });
  // Not awaited: a tab that never finishes loading would hold up everything after this. Some pages belong to the browser and refuse.
  for (const tab of tabs) chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: SCRIPT.js }).catch(() => {});
}

export const turn = (on) => inOrder(async () => {
  if (on && !await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "helper_access" });
  await write({ on });
  if (on) await appear();
  else await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
});

const without = (list, site) => list.filter((s) => s !== site);
export const show = (site) => inOrder(async () => write({ hidden: without((await read()).hidden, site) }));
/** Turns the look off for a site, or on again. */
export const turnSite = (url) => inOrder(async () => {
  const { on, hidden } = await read();
  const site = /^https?:/.test(url ?? "") && new URL(url).hostname;
  if (!on || !site) throw Object.assign(new Error("not here"), { code: "eyes_off" });
  await write({ hidden: hidden.includes(site) ? without(hidden, site) : [...hidden, site] });
});

const known = (use) => { if (!USES.includes(use)) throw Object.assign(new Error("no such look"), { code: "invalid" }); };
export const save = (use, look) => inOrder(async () => { known(use); await write({ use, looks: { ...(await read()).looks, [use]: clean(look) } }); });
export const use = (use) => inOrder(async () => { known(use); await write({ use }); });

/** `clear(tab)` shows only the text of a page. */
export function start({ clear }) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url || sender.url.startsWith(chrome.runtime.getURL(""))) return;
    const failed = (e) => console.warn("fnq:", e.code, e.message);
    if (message?.eyes === "site") turnSite(sender.tab.url).catch(failed);
    if (message?.eyes === "clear") clear(sender.tab).catch(failed);
  });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
