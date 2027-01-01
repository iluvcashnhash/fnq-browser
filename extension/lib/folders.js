/**
 * Folders as desktops. Each open folder is a tab group; switching expands one
 * and collapses the rest. `null` is the space outside every folder.
 */
import { call } from "./host.js";
import { QUIET } from "./watch-view.js";

/** The folder's own page. There is one in its group in every window. */
const PAGE = chrome.runtime.getURL("space.html");
const pageUrl = (folderId) => `${PAGE}?folder=${encodeURIComponent(folderId)}`;
const addressOf = (tab) => tab.pendingUrl || tab.url || "";
export const isPage = (tab) => addressOf(tab).startsWith(PAGE);
const isNewTab = (tab) => ["chrome://newtab/", chrome.runtime.getURL("newtab.html")].includes(addressOf(tab));

const NONE = chrome.tabGroups.TAB_GROUP_ID_NONE;

let notify = () => {};
export const onSwitch = (fn) => { notify = fn; };

// Tab events arrive while a switch is still running. One queue keeps them in order.
let queue = Promise.resolve();
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

async function readState(windowId) {
  const key = `window:${windowId}`;
  const { [key]: state } = await chrome.storage.session.get(key);
  return state ?? { active: null, groups: {} };
}
const writeState = (windowId, state) => chrome.storage.session.set({ [`window:${windowId}`]: state });

export const active = (windowId) => inOrder(async () => (await readState(windowId)).active);

/** The current folder and the tab groups that belong to folders. */
export const place = (windowId) => inOrder(() => readState(windowId));

async function setActive(windowId, folder) {
  const state = await readState(windowId);
  if (state.active === folder) return;
  await writeState(windowId, { ...state, active: folder });
  notify();
}

/** The folder's group in this window. A restored window has new ids, so names decide then. */
async function groupOf(folder, windowId) {
  const state = await readState(windowId);
  const groups = await chrome.tabGroups.query({ windowId });
  const taken = Object.entries(state.groups).filter(([id]) => id !== folder.id).map(([, g]) => g);
  const group = groups.find((g) => g.id === state.groups[folder.id])
    ?? await groupNamed(folder, groups.filter((g) => g.title === folder.name && !taken.includes(g.id)));
  if (group) await remember(folder.id, group.id, windowId);
  return group;
}

/** Folders in different places may have the same name. Then the page of a folder in the group tells whose it is. */
async function groupNamed(folder, groups) {
  let free;
  for (const group of groups) {
    const pages = (await chrome.tabs.query({ groupId: group.id })).filter(isPage).map((tab) => new URL(addressOf(tab)).searchParams.get("folder"));
    if (pages.includes(folder.id)) return group;
    if (!pages.length) free ??= group;
  }
  return free;
}

async function remember(folderId, groupId, windowId) {
  const state = await readState(windowId);
  if (state.groups[folderId] === groupId) return;
  await writeState(windowId, { ...state, groups: { ...state.groups, [folderId]: groupId } });
}

export const switchTo = (folderId, windowId) => inOrder(() => doSwitch(folderId, windowId));

async function folderOf(folderId) {
  const folder = (await call({ op: "folder_list" })).find((f) => f.id === folderId);
  if (!folder) throw Object.assign(new Error("no such folder"), { code: "not_found" });
  if (folder.lock === "shut") throw Object.assign(new Error("the folder is locked"), { code: "folder_locked" });
  return folder;
}

async function doSwitch(folderId, windowId) {
  if (folderId === null) {
    const loose = await chrome.tabs.query({ windowId, groupId: NONE });
    return show(null, windowId, null, loose.length ? latest(loose).id : (await chrome.tabs.create({ windowId })).id);
  }
  const folder = await folderOf(folderId);
  const group = (await groupOf(folder, windowId))?.id ?? await makeGroup(folder, windowId, [(await chrome.tabs.create({ windowId, url: pageUrl(folderId), active: false })).id]);
  return show(folderId, windowId, group, latest(await chrome.tabs.query({ groupId: group })).id);
}

/** Brings one tab to the front, expands its group and collapses the others. */
async function show(folderId, windowId, keep, tabId) {
  if (keep !== null) await chrome.tabGroups.update(keep, { collapsed: false });
  await chrome.tabs.update(tabId, { active: true });
  for (const group of await chrome.tabGroups.query({ windowId, collapsed: false })) {
    if (group.id !== keep) await chrome.tabGroups.update(group.id, { collapsed: true });
  }
  await setActive(windowId, folderId);
}

const latest = (tabs) => tabs.reduce((a, b) => ((b.lastAccessed ?? 0) > (a.lastAccessed ?? 0) ? b : a));

async function makeGroup(folder, windowId, tabIds) {
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, { title: folder.name, color: folder.color });
  await remember(folder.id, groupId, windowId);
  return groupId;
}

/** Goes to the folder's page. `from` is a new tab that may turn into it, and `spare` says that nobody used that tab. */
export const openPage = (folderId, windowId, from = null, spare = false) => inOrder(async () => {
  const folder = await folderOf(folderId);
  let group = (await groupOf(folder, windowId))?.id;
  const inside = group === undefined ? [] : await chrome.tabs.query({ groupId: group });
  const url = pageUrl(folderId);
  const known = inside.find((tab) => addressOf(tab).split("#")[0] === url);
  let page = known;
  if (!page) {
    page = from?.windowId === windowId ? await chrome.tabs.update(from.id, { url }) : await chrome.tabs.create({ windowId, url, active: false });
    if (group === undefined) group = await makeGroup(folder, windowId, [page.id]);
    else {
      await chrome.tabs.group({ tabIds: page.id, groupId: group });
      const first = Math.min(...(await chrome.tabs.query({ groupId: group })).map((tab) => tab.index));
      await chrome.tabs.move(page.id, { index: first }).catch(() => {});
    }
  }
  await show(folderId, windowId, group, page.id);
  if (known && spare && from) await chrome.tabs.remove(from.id);
});

/** Goes to a new tab outside every folder. One that is open already will do. */
export const goHome = (windowId) => inOrder(async () => {
  const loose = await chrome.tabs.query({ windowId, groupId: NONE });
  await show(null, windowId, null, (loose.find(isNewTab) ?? await chrome.tabs.create({ windowId, active: false })).id);
});

/** Opens addresses in the folder's group, behind the tab in front. */
export const openIn = (folderId, windowId, urls) => inOrder(async () => {
  const folder = await folderOf(folderId);
  const group = await groupOf(folder, windowId);
  const tabIds = [];
  for (const url of urls) tabIds.push((await chrome.tabs.create({ windowId, url, active: false })).id);
  if (!tabIds.length) return tabIds;
  if (group) await chrome.tabs.group({ tabIds, groupId: group.id });
  else await makeGroup(folder, windowId, tabIds);
  return tabIds;
});

/** Puts a tab into a folder and goes there with it. */
export const reveal = (folderId, tabId, windowId) => inOrder(async () => {
  const folder = await folderOf(folderId);
  let group = (await groupOf(folder, windowId))?.id;
  if (group === undefined) group = await makeGroup(folder, windowId, [tabId]);
  else await chrome.tabs.group({ tabIds: tabId, groupId: group });
  await show(folderId, windowId, group, tabId);
});

/** Moves open tabs into a folder, or out of every folder for `null`. */
export const moveTabs = (tabIds, folderId, windowId) => inOrder(async () => {
  if (folderId === null) return chrome.tabs.ungroup(tabIds);
  const folder = await folderOf(folderId);
  const group = await groupOf(folder, windowId);
  if (group) return void await chrome.tabs.group({ tabIds, groupId: group.id });
  const made = await makeGroup(folder, windowId, tabIds);
  if ((await readState(windowId)).active !== folderId) await chrome.tabGroups.update(made, { collapsed: true }).catch(() => {});
});

/** Moves one desktop left or right and stops at the ends, like macOS. */
export const step = (by, windowId) => inOrder(async () => {
  const order = [null, ...(await call({ op: "folder_list" })).filter((f) => f.lock !== "shut").map((f) => f.id)];
  const at = Math.max(0, order.indexOf((await readState(windowId)).active));
  const next = at + by;
  if (next >= 0 && next < order.length) await doSwitch(order[next], windowId);
});

/** Shows a new name or color on groups that are already open. */
export const restyle = (folder) => inOrder(async () => {
  for (const { id: windowId } of await chrome.windows.getAll()) {
    const groupId = (await readState(windowId)).groups[folder.id];
    if (groupId === undefined) continue;
    await chrome.tabGroups.update(groupId, { title: folder.name, color: folder.color }).catch(() => {});
  }
});

/** Open tabs of a folder in one window. */
export const tabsOf = (folderId, windowId) => inOrder(() => doTabsOf(folderId, windowId));

async function doTabsOf(folderId, windowId) {
  const folder = (await call({ op: "folder_list" })).find((f) => f.id === folderId);
  const group = folder && await groupOf(folder, windowId);
  return group ? chrome.tabs.query({ groupId: group.id }) : [];
}

/** Unloads a folder's tabs. They stay in place and load again when they are opened. */
export const sleep = (folderId, windowId, stay = false) => inOrder(async () => {
  if (!stay && (await readState(windowId)).active === folderId) await doSwitch(null, windowId);
  let count = 0;
  for (const tab of await doTabsOf(folderId, windowId)) {
    if (tab.active || tab.audible || tab.discarded) continue;
    if (await chrome.tabs.discard(tab.id).catch(() => null)) count++;
  }
  return count;
});

/**
 * Closes everything of the shut folders: their groups and their pages, and those of their boards. `keep` gets the
 * sites that were open where, before their tabs close. `named` are the names of the other folders: a group of such a
 * name is not taken on its name alone.
 */
export const closeShut = (shut, boards, named, keep) => inOrder(async () => {
  const pages = new Set([...shut.map((f) => f.id), ...boards]);
  let closed = 0;
  const own = chrome.runtime.getURL("");
  const theirs = (tab) => addressOf(tab).startsWith(own) && pages.has(new URL(addressOf(tab)).searchParams.get("folder"));
  for (const { id: windowId } of await chrome.windows.getAll()) {
    const state = await readState(windowId);
    const gone = new Set();
    const sites = {};
    for (const folder of shut) {
      const group = await groupOf(folder, windowId);
      if (!group) continue;
      const tabs = await chrome.tabs.query({ groupId: group.id });
      const sure = state.groups[folder.id] === group.id || !named.includes(folder.name) || tabs.some(theirs);
      if (!sure) continue;
      for (const tab of tabs) {
        gone.add(tab.id);
        if (/^https?:/.test(addressOf(tab))) (sites[folder.id] ??= []).push({ title: (tab.title ?? "").slice(0, 200), url: addressOf(tab) });
      }
    }
    const all = await chrome.tabs.query({ windowId });
    for (const tab of all) if (theirs(tab)) gone.add(tab.id);
    if (!gone.size) continue;
    closed += gone.size;
    await keep(sites);
    // Something must stay in front, or the window would close with the folder.
    if (all.some((tab) => tab.active && gone.has(tab.id))) {
      const stay = all.filter((tab) => !gone.has(tab.id));
      const loose = stay.filter((tab) => tab.groupId === NONE);
      const next = stay.length ? latest(loose.length ? loose : stay) : await chrome.tabs.create({ windowId, active: false });
      const groupId = next.groupId ?? NONE;
      const folder = Object.entries(state.groups).find(([, g]) => g === groupId)?.[0] ?? null;
      await show(folder, windowId, groupId === NONE ? null : groupId, next.id);
    }
    await chrome.tabs.remove([...gone]).catch((e) => console.warn("fnq:", e.message));
    const now = await readState(windowId);
    for (const folder of shut) delete now.groups[folder.id];
    if (shut.some((f) => f.id === now.active)) now.active = null;
    await writeState(windowId, now);
  }
  notify();
  return closed;
});

/** Drops a deleted folder. Its open tabs stay as an ordinary group. */
export const forget = (folderId) => inOrder(async () => {
  for (const { id: windowId } of await chrome.windows.getAll()) {
    const state = await readState(windowId);
    delete state.groups[folderId];
    if (state.active === folderId) state.active = null;
    await writeState(windowId, state);
  }
  notify();
});

// New tabs land in the folder they were opened from.
chrome.tabs.onCreated.addListener((tab) => inOrder(async () => {
  const { active: folder, groups } = await readState(tab.windowId);
  if (!folder || groups[folder] === undefined) return;
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  // A tab in which fnq looks at a watched page belongs to no folder.
  if (!now || now.pinned || now.groupId !== NONE || addressOf(tab) === QUIET) return;
  await chrome.tabs.group({ tabIds: tab.id, groupId: groups[folder] }).catch(() => {});
}));

// Clicking a tab in another group is a switch too.
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => inOrder(async () => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.active || tab.pinned) return;
  const { groups } = await readState(windowId);
  const folder = Object.entries(groups).find(([, g]) => g === tab.groupId)?.[0] ?? null;
  await setActive(windowId, tab.groupId === NONE ? null : folder);
}));

chrome.windows.onRemoved.addListener((id) => chrome.storage.session.remove(`window:${id}`));
