/**
 * The worker's part of the small player: shows it over web pages while a book sounds, and passes on what is pressed
 * there. fnq's own pages load the same script themselves. The browser gets it only while there is something to play.
 * However many pages stand side by side, one of them has the player, and none while the side panel shows the same.
 */
import { PAGES } from "./helper.js";

const SCRIPT = { id: "mini", js: ["mini.js"], matches: PAGES.origins, runAt: "document_idle" };
const ORDERS = new Set(["state", "pause", "resume", "back", "next", "back15", "next15", "chapter", "close"]);
const area = chrome.storage.local;

let deps;
let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
/** `asked` is true once the person has decided. The question comes only once. */
const read = async () => ({ on: false, asked: false, ...(await area.get("mini")).mini });
export const state = read;
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.mini) fn(); });

export const turn = (on) => inOrder(async () => {
  if (on && !await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "helper_access" });
  await area.set({ mini: { on, asked: true } });
}).then(changed);

const NO_SPLIT = chrome.tabs.SPLIT_VIEW_ID_NONE ?? -1;
/** The tabs of a window that are seen: the active one, and the one next to it. */
function seenIn(tabs) {
  const split = tabs.find((tab) => tab.active)?.splitViewId ?? NO_SPLIT;
  return tabs.filter((tab) => tab.active || split !== NO_SPLIT && tab.splitViewId === split);
}
const front = async () => (await chrome.windows.getAll({ populate: true })).flatMap(({ tabs }) => seenIn(tabs)).filter(({ url }) => /^https?:/.test(url ?? ""));
/** Some pages belong to the browser and refuse. */
const into = (tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT.js }).catch(() => {});

/* ---------- the one place of the player ---------- */

/** The pages of fnq that can show it. A test compares this with the pages that load mini.js. */
export const PLACES = new Set(["board", "book", "clear", "eyes", "flash", "media", "newtab", "planetarium", "reshape", "space", "stats"]);

/**
 * Windows whose side panel shows its player. The browser does not say to which window a panel belongs, so each panel
 * tells it. The archive, the vault and other pages in its place have no player, and then a page needs one.
 */
async function panels() {
  const open = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"], documentUrls: [chrome.runtime.getURL("panel.html")] });
  return new Set(open.length ? (await chrome.storage.session.get("panels")).panels : []);
}
/** The panel of a window has come or gone. */
export const panel = (windowId, seen) => inOrder(async () => {
  const { panels = [] } = await chrome.storage.session.get("panels");
  const others = panels.filter((id) => id !== windowId);
  await chrome.storage.session.set({ panels: seen ? [...others, windowId] : others });
}).then(moved);

/** How well a page suits, or null. Next to the book it is better than on the words that are read. */
function suits(tab, { id, media }, sites) {
  const url = URL.parse(tab.url ?? "");
  if (!url) return null;
  if (url.origin !== new URL(chrome.runtime.getURL("")).origin) return sites && /^https?:$/.test(url.protocol) ? 2 : null;
  const page = /^\/(\w+)\.html$/.exec(url.pathname)?.[1];
  if (!PLACES.has(page)) return null;
  const same = url.searchParams.get("id") === id;
  if (media && page === "media" && same) return -1; // it has all the buttons itself, so no other page needs them
  return page === "book" && same ? 1 : 0;
}

/** Where the player is: `{ panel }`, `{ tab }`, or null if no page can show it. The window used last comes first. */
async function place(book) {
  const [all, last, open, { on }] = await Promise.all([chrome.windows.getAll({ populate: true, windowTypes: ["normal", "popup"] }), chrome.windows.getLastFocused().catch(() => null), book.media ? new Set() : panels(), read()]);
  const windows = all.filter((w) => w.state !== "minimized").sort((a, b) => (b.id === last?.id) - (a.id === last?.id));
  for (const { id, tabs } of windows) {
    if (open.has(id)) return { panel: id };
    const [best] = seenIn(tabs).map((tab) => ({ tab: tab.id, rank: suits(tab, book, on) })).filter((s) => s.rank !== null).sort((a, b) => a.rank - b.rank);
    if (best) return { tab: best.tab };
  }
  return null;
}

let was; // the place that the pages know about
let soon;
/** Tabs or windows have changed. Pages ask again only if the player goes elsewhere. */
function moved() {
  clearTimeout(soon);
  soon = setTimeout(async () => {
    try {
      const now = await deps.control({ order: "state" });
      const book = now.book ?? now.offer;
      const at = JSON.stringify(book ? await place(book) : null);
      if (at === was) return;
      was = at;
      chrome.runtime.sendMessage({ event: "reading" }).catch(() => {});
      if (shown) await tellSites();
    } catch (e) { console.warn("fnq:", e.code, e.message); }
  }, 60);
}

/** What a player shows. A web page gets no number of the book, and an offer only if the book sounded today. */
async function look(order, change, what, own, here) {
  const { on, asked } = await read();
  const now = await deps.control({ order, change, what });
  const { begun } = await chrome.storage.session.get("begun");
  const book = now.book ?? (own || begun ? now.offer : null);
  if (!book || now.status === "download") return null;
  const at = await place(book);
  const elsewhere = Boolean(at) && at.tab !== here;
  if (!own) holders[elsewhere ? "delete" : "add"](here);
  if (elsewhere && !own) return null;
  const { id, title, chapter, next, sleep, cover, done, media = false, tab } = book;
  return { media, title, chapter, next, sleep, cover, done, status: now.book ? now.status : "paused", error: now.book ? now.error : null, speed: now.settings.speed, speeds: now.speeds, ...(own ? { id, tab, elsewhere, ask: !asked && !on } : {}) };
}

let shown; // whether pages have the player, once it is known
let going = false, again = false;
/** Something about the reading has changed. Many changes in a row are looked at once. */
export async function changed() {
  if (going) { again = true; return; }
  going = true;
  try {
    do {
      again = false;
      const now = await deps.control({ order: "state" });
      if (now.book && !now.book.media) await chrome.storage.session.set({ begun: true });
      const { begun } = await chrome.storage.session.get("begun");
      deps.sign(Boolean(now.book) && !now.book.media && now.status !== "idle");
      const wanted = Boolean(now.book || (now.offer && begun)) && (await read()).on;
      const turned = wanted !== shown;
      // Known first, so that a tab that comes to the front meanwhile gets the player as well.
      shown = wanted;
      if (turned) await appear(wanted);
      if (wanted || turned) await tellSites();
    } while (again);
  } catch (e) { shown = undefined; console.warn("fnq:", e.code, e.message); } finally { going = false; }
}

/** Tabs with a web page that has the player. One that another page covers for a moment only never learns that it was hidden. */
const holders = new Set();
async function tellSites() {
  for (const id of new Set([...holders, ...(await front()).map((tab) => tab.id)])) chrome.tabs.sendMessage(id, { event: "reading" }, { frameId: 0 }).catch(() => holders.delete(id));
}

async function appear(on) {
  const known = (await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] })).length > 0;
  if (on && !known) await chrome.scripting.registerContentScripts([SCRIPT]);
  if (!on && known) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] });
  // Other tabs get it when they come to the front. Not awaited, because a tab may never finish loading.
  if (on) (await front()).forEach(into);
}

/** `given`: `control(order)`, `room(tab)`, which pauses the film in a tab, or the book without one, `open(book, sender)`, `cover(id)` and `sign(on)`. */
export function start(given) {
  deps = given;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    const order = message?.mini;
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || typeof order !== "string") return;
    const own = Boolean(sender.url?.startsWith(chrome.runtime.getURL("")));
    const here = sender.tab.id;
    const work = async () => {
      if (!own && !(await read()).on) return null;
      if (order === "speed") return look("change", { speed: Number(message.what) }, null, own, here);
      if (order === "sleep") return look("sleep", null, message.what, own, here);
      if (order === "room" && own) { if (message.what !== sender.tab.id) await deps.room(message.what); return look("state", null, null, own, here); }
      if (ORDERS.has(order)) return look(order, null, null, own, here);
      const { book, offer } = await deps.control({ order: "state" });
      const { id } = book ?? offer ?? {};
      if (id && order === "cover") return deps.cover(id);
      if (id && order === "open") return void await deps.open({ id }, sender);
      throw Object.assign(new Error("unknown order"), { code: "invalid" });
    };
    work().then((ok) => respond({ ok: ok ?? null }), (e) => { console.warn("fnq:", e.code, e.message); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    if (shown === undefined) await changed();
    if (shown) await into({ id: tabId });
  });
  for (const event of ["onActivated", "onRemoved", "onAttached"]) chrome.tabs[event].addListener(moved);
  chrome.tabs.onUpdated.addListener((_, change) => { if ("url" in change || "splitViewId" in change) moved(); });
  chrome.windows.onRemoved.addListener(moved);
  chrome.sidePanel.onClosed?.addListener(({ windowId }) => { panel(windowId, false); });
  chrome.windows.onFocusChanged.addListener((id) => { if (id !== chrome.windows.WINDOW_ID_NONE) moved(); });
  chrome.permissions.onRemoved.addListener(async () => { if ((await read()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  changed();
}
