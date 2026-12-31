/**
 * The worker's part of the sign next to selected text: whether and where it shows, and what it may ask for.
 * Stored are only the switch and the names of the sites where it is hidden.
 */
import { has } from "./system.js";

export const PAGES = { origins: ["http://*/*", "https://*/*"] };
const SCRIPT = { id: "helper", js: ["helper-page.js"], matches: PAGES.origins, allFrames: true, runAt: "document_idle" };
const LONGEST = 50_000;
const area = chrome.storage.local;

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
const read = async () => ({ on: false, hidden: [], ...(await area.get("helper")).helper });
const write = async (change) => area.set({ helper: { ...await read(), ...change } });

export const state = () => inOrder(read);
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.helper) fn(); });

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
  // The voices need the graphics part of an Apple silicon Mac.
  await write({ on, voice: has("voice") && (await chrome.runtime.getPlatformInfo()).arch.startsWith("arm"), translate: has("translate") });
  if (on) await appear();
  else await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
});
const hide = (site) => inOrder(async () => write({ hidden: [...new Set([...(await read()).hidden, site])] }));
export const show = (site) => inOrder(async () => write({ hidden: (await read()).hidden.filter((s) => s !== site) }));

/**
 * `does` holds what a page may ask for: `read`, `translate`, `languages`, `speak`, `copy`, `boards`, `board`, `task`, `sticker`, `find`. Each gets the text, the
 * sender and the board that was picked, and starts at once, because the browser opens its side panel only straight from a click.
 */
export function start(does) {
  const all = { ...does, hide: (_, { tab }) => hide(new URL(tab.url).hostname), off: () => turn(false) };
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || !Object.hasOwn(all, message?.helper ?? "")) return;
    const text = String(message.text ?? "").trim();
    const work = text.length > LONGEST ? Promise.reject(Object.assign(new Error("too long"), { code: "helper_long" })) : Promise.resolve(all[message.helper](text, sender, message.to));
    work.then((ok) => respond({ ok: ok ?? {} }), (e) => { console.warn("fnq:", e.code, e.message); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
