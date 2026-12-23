/**
 * Modes of a window: what its panel shows and how it behaves. Names and modes
 * live until the browser closes; saved sets of modes stay.
 */
import { place } from "./folders.js";

const OFF = { tabs: false, folder: false, quiet: false };
const NAME_LIMIT = 80;
const SET_LIMIT = 30;

let notify = () => {};
export const onModes = (fn) => { notify = fn; };

let queue = Promise.resolve();
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

const keyOf = (windowId) => `look:${windowId}`;
async function read(windowId) {
  const key = keyOf(windowId);
  const { [key]: look } = await chrome.storage.session.get(key);
  return { name: look?.name ?? "", modes: { ...OFF, ...look?.modes } };
}
const write = (windowId, look) => chrome.storage.session.set({ [keyOf(windowId)]: look });
const clean = (name) => String(name ?? "").trim().slice(0, NAME_LIMIT);

/** Everything the panel needs to draw one window. */
export async function look(windowId) {
  const [{ name, modes }, { state }, { active, groups }] = await Promise.all([read(windowId), chrome.windows.get(windowId), place(windowId)]);
  return { name, modes: { ...modes, full: state === "fullscreen" }, active, groups };
}

export const change = (windowId, { full, ...wanted }) => inOrder(async () => {
  const { name, modes: before } = await read(windowId);
  const modes = { ...before };
  for (const key of Object.keys(OFF)) if (key in wanted) modes[key] = Boolean(wanted[key]);
  // The folder mode filters the list of tabs, so one does not go without the other.
  if (wanted.folder) modes.tabs = true;
  if (!modes.tabs) modes.folder = false;
  await write(windowId, { name, modes });
  if (modes.quiet !== before.quiet) await hushAll(windowId, modes.quiet);
  if (full !== undefined) {
    const { state } = await chrome.windows.get(windowId);
    if (full !== (state === "fullscreen")) await chrome.windows.update(windowId, { state: full ? "fullscreen" : "normal" });
  }
  notify();
});

export const rename = (windowId, name) => inOrder(async () => {
  await write(windowId, { ...await read(windowId), name: clean(name) });
  notify();
});

/* ---------- sets ---------- */

export const sets = async () => (await chrome.storage.local.get("modeSets")).modeSets ?? [];

/** Saving under a name that is taken replaces that set. */
export const saveSet = (name, modes) => inOrder(async () => {
  const kept = await sets();
  const title = clean(name);
  if (!title) return;
  const set = { id: crypto.randomUUID(), name: title, modes: Object.fromEntries([...Object.keys(OFF), "full"].map((k) => [k, Boolean(modes[k])])) };
  const at = kept.findIndex((s) => s.name === title);
  if (at >= 0) kept[at] = set; else kept.push(set);
  if (kept.length > SET_LIMIT) throw Object.assign(new Error("too many sets"), { code: "too_many_sets" });
  await chrome.storage.local.set({ modeSets: kept });
  notify();
});

export const removeSet = (id) => inOrder(async () => {
  await chrome.storage.local.set({ modeSets: (await sets()).filter((s) => s.id !== id) });
  notify();
});

/* ---------- quiet ---------- */

/** Mutes a tab, or gives the sound back if it was fnq that took it. */
async function hush(tab, on) {
  const { muted, extensionId } = tab.mutedInfo ?? {};
  if (on ? muted : !(muted && extensionId === chrome.runtime.id)) return;
  await chrome.tabs.update(tab.id, { muted: on }).catch(() => {});
}
async function hushAll(windowId, on) {
  await Promise.all((await chrome.tabs.query({ windowId })).map((tab) => hush(tab, on)));
}

const follow = (tabId) => inOrder(async () => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) await hush(tab, (await read(tab.windowId)).modes.quiet);
});
chrome.tabs.onCreated.addListener((tab) => follow(tab.id));
chrome.tabs.onAttached.addListener(follow);
// An update of the extension forgets the modes, so no tab may stay muted because of them.
chrome.runtime.onInstalled.addListener(() => inOrder(async () => {
  for (const tab of await chrome.tabs.query({})) await hush(tab, (await read(tab.windowId)).modes.quiet);
}));

/* ---------- windows ---------- */

const lastUsed = async () => (await chrome.storage.session.get("lastUsed")).lastUsed ?? [];

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) used(windowId);
});
const used = (windowId) => inOrder(async () => {
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (win?.type !== "normal") return;
  await chrome.storage.session.set({ lastUsed: [windowId, ...(await lastUsed()).filter((id) => id !== windowId)] });
});
chrome.windows.onRemoved.addListener((windowId) => inOrder(async () => {
  await chrome.storage.session.remove(keyOf(windowId));
  await chrome.storage.session.set({ lastUsed: (await lastUsed()).filter((id) => id !== windowId) });
}));

/** All ordinary windows, the last used one first. */
export const list = () => inOrder(async () => {
  const order = await lastUsed();
  const rank = ({ id }) => (order.includes(id) ? order.indexOf(id) : order.length);
  const all = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  return Promise.all(all.sort((a, b) => rank(a) - rank(b)).map(async (win) => {
    const { name, modes } = await read(win.id);
    return { id: win.id, name, title: win.tabs.find((tab) => tab.active)?.title ?? "", tabs: win.tabs.length, modes: { ...modes, full: win.state === "fullscreen" } };
  }));
});

export async function focus(windowId) {
  const { state } = await chrome.windows.get(windowId);
  await chrome.windows.update(windowId, state === "minimized" ? { state: "normal", focused: true } : { focused: true });
  await used(windowId);
}
