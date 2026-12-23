/**
 * Up to five tabs side by side. The browser joins only two tabs in one window, so here every
 * column is a window of its own, and later all of them come back to where they were.
 */
import * as folders from "./folders.js";
import * as modes from "./modes.js";

export const LEAST = 2;
export const MOST = 5;
/** The browser makes no ordinary window narrower than this. A window without a row of tabs may be. */
export const NARROWEST = 400;
const KEY = "columns";
const NO_GROUP = chrome.tabGroups.TAB_GROUP_ID_NONE;
const { SPLIT_VIEW_ID_NONE: NO_SPLIT } = chrome.tabs;

let notify = () => {};
export const onColumns = (fn) => { notify = fn; };

let queue = Promise.resolve();
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

/** Divides the screen. The first column is always an ordinary window, because the other tabs stay in it. */
export function places({ left, top, width, height }, count) {
  const wide = width >= NARROWEST * count;
  const first = wide ? width / count : NARROWEST;
  const edge = (i) => Math.round(left + (i ? first + ((width - first) / (count - 1)) * (i - 1) : 0));
  return Array.from({ length: count }, (_, i) => ({
    type: wide || !i ? "normal" : "popup",
    bounds: { left: edge(i), top, width: (i === count - 1 ? left + width : edge(i + 1)) - edge(i), height },
  }));
}

/** All sets of columns, by the window that the tabs came from. */
const read = async () => (await chrome.storage.session.get(KEY))[KEY] ?? {};
async function write(all) {
  await chrome.storage.session.set({ [KEY]: all });
  await showMenu(all);
}
/** The menu of a page offers the one thing or the other. */
async function showMenu(all) {
  const some = Object.keys(all).length > 0;
  await Promise.all([["gather", some], ["columns", !some]].map(([id, visible]) => chrome.contextMenus.update(id, { visible }).catch(() => {})));
}
const setOf = (all, windowId) => Object.keys(all).find((home) => Number(home) === windowId || all[home].windows.includes(windowId));

/** Tells if this window is one of the columns. */
export const on = (windowId) => inOrder(async () => setOf(await read(), windowId) !== undefined);

async function leaveFullScreen(windowId) {
  await chrome.windows.update(windowId, { state: "normal" });
  // macOS slides the window back first, and until then it takes no size.
  for (let i = 0; i < 40 && (await chrome.windows.get(windowId)).state !== "normal"; i++) await new Promise((r) => setTimeout(r, 100));
}

export const arrange = (windowId, tabIds, area) => inOrder(async () => {
  const known = setOf(await read(), windowId);
  if (known !== undefined) await bringBack(known, windowId);
  const win = await chrome.windows.get(windowId, { populate: true });
  const picked = win.tabs.filter((tab) => tabIds.includes(tab.id));
  if (picked.length < LEAST || picked.length > MOST) throw Object.assign(new Error("two to five tabs"), { code: "columns_count" });

  const { groups: ofFolders } = await folders.place(windowId);
  const groups = await chrome.tabGroups.query({ windowId });
  const { modes: { quiet } } = await modes.look(windowId);
  const set = {
    state: win.state, bounds: { left: win.left, top: win.top, width: win.width, height: win.height },
    order: win.tabs.map((tab) => tab.id), windows: [],
    tabs: picked.slice(1).map(({ id, pinned, groupId }) => {
      const { title, color, collapsed } = groups.find((g) => g.id === groupId) ?? {};
      return { id, pinned, group: groupId === NO_GROUP ? null : { id: groupId, title, color, collapsed, folder: Object.keys(ofFolders).find((f) => ofFolders[f] === groupId) ?? null } };
    }),
  };
  for (const split of new Set(picked.map((tab) => tab.splitViewId ?? NO_SPLIT))) if (split !== NO_SPLIT) await chrome.tabs.unsplit(split);
  if (win.state !== "normal") await leaveFullScreen(windowId);

  const [home, ...rest] = places(area, picked.length);
  await chrome.tabs.update(picked[0].id, { active: true });
  await chrome.windows.update(windowId, home.bounds);
  for (const [i, { type, bounds }] of rest.entries()) {
    const { id, pinned } = picked[i + 1];
    // Helium shows a pinned tab in every window, and it would stay here as well.
    if (pinned) await chrome.tabs.update(id, { pinned: false });
    const made = await chrome.windows.create({ tabId: id, type, focused: false, ...bounds });
    set.windows.push(made.id);
    // Written after every step, so that nothing is forgotten if a later one fails.
    await write({ ...await read(), [windowId]: set });
    await chrome.windows.update(made.id, bounds);
    if (quiet) await modes.change(made.id, { quiet: true });
  }
  await chrome.windows.update(windowId, { focused: true });
  notify();
});

export const gather = (windowId) => inOrder(async () => {
  const home = setOf(await read(), windowId);
  if (home === undefined) return;
  await bringBack(home, windowId);
  notify();
});

/** Puts everything from the columns into one window again. `from` is the column in which the person asked for it. */
async function bringBack(key, from) {
  const set = (await read())[key];
  let home = Number(key);
  const front = (await chrome.tabs.query({ windowId: from, active: true }).catch(() => []))[0]?.id;
  const all = [];
  for (const id of set.windows) all.push(...await chrome.tabs.query({ windowId: id }).catch(() => []));
  if (all.length && !await chrome.windows.get(home).catch(() => null)) {
    // The first window was closed. One of the columns starts a new one.
    home = (await chrome.windows.create({ tabId: (all.find((tab) => set.order.includes(tab.id)) ?? all[0]).id, focused: false })).id;
  }
  // Helium shows pinned tabs in every window by itself, so the first window has those already.
  const pinned = await chrome.tabs.query({ windowId: home, pinned: true }).catch(() => []);
  const isTwin = (tab) => tab.pinned && !set.order.includes(tab.id) && pinned.some((p) => p.url === tab.url);
  const remade = new Map();
  for (const tab of all.filter((tab) => !isTwin(tab))) {
    if ((await chrome.tabs.get(tab.id)).windowId !== home) await chrome.tabs.move(tab.id, { windowId: home, index: -1 });
    const was = set.tabs.find((t) => t.id === tab.id);
    if (was?.pinned) await chrome.tabs.update(tab.id, { pinned: true });
    else if (was?.group) await regroup(tab.id, was.group, home, remade);
    if (was) await putInOrder(tab.id, set.order, home);
  }
  for (const id of new Set(all.filter(isTwin).map((tab) => tab.windowId))) await chrome.windows.remove(id).catch(() => {});
  const now = await read();
  delete now[key];
  await write(now);
  if (home === Number(key)) {
    await chrome.windows.update(home, set.bounds).catch(() => {}); // the screen may be another one by now
    if (set.state !== "normal" && set.state !== "minimized") await chrome.windows.update(home, { state: set.state });
  }
  if (front !== undefined && (await chrome.tabs.get(front).catch(() => null))?.windowId === home) await chrome.tabs.update(front, { active: true });
  await chrome.windows.update(home, { focused: true }).catch(() => {});
}

async function regroup(tabId, group, windowId, remade) {
  // The folder may have been deleted meanwhile. Then its group is an ordinary one.
  if (group.folder && await folders.moveTabs([tabId], group.folder, windowId).then(() => true, () => false)) return;
  const groupId = remade.get(group.id) ?? group.id;
  if (await chrome.tabs.group({ tabIds: tabId, groupId }).then(() => true, () => false)) return;
  // A group disappears with its last tab, so it is made again.
  const made = await chrome.tabs.group({ tabIds: tabId, createProperties: { windowId } });
  await chrome.tabGroups.update(made, { title: group.title, color: group.color, collapsed: group.collapsed });
  remade.set(group.id, made);
}

/** Puts a tab behind the one that it stood behind before. */
async function putInOrder(tabId, order, windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  const before = order.slice(0, order.indexOf(tabId)).findLast((id) => tabs.some((tab) => tab.id === id));
  const from = tabs.find((tab) => tab.id === tabId).index;
  const after = before === undefined ? -1 : tabs.find((tab) => tab.id === before).index;
  const index = after + (from > after ? 1 : 0);
  if (index !== from) await chrome.tabs.move(tabId, { index }).catch(() => {});
}

chrome.windows.onRemoved.addListener((windowId) => inOrder(async () => {
  const all = await read();
  const key = setOf(all, windowId);
  if (key === undefined) return;
  all[key].windows = all[key].windows.filter((id) => id !== windowId);
  if (!all[key].windows.length) delete all[key];
  await write(all);
  notify();
}));

// The browser remembers the menu longer than the columns, which end with it.
inOrder(async () => showMenu(await read()));
