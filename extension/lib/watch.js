/**
 * The worker's part of watched pieces: picking one, looking at the page from time to time, and telling the owner.
 * What counts as news and when to look again is decided by the host, which keeps everything encrypted.
 */
import { redact } from "./redact.js";
import { QUIET, said } from "./watch-view.js";
import { message } from "./system.js";

const t = (name, ...values) => message(name, values.map(String));
const ALARM = "watch";
const MINUTE = 60_000;
/** Between two visits to one site. */
const GAP = 5 * MINUTE;
const LOAD = 20_000;
const PATIENCE = 12_000;
const FILES = ["page-parts.js", "page-piece.js"];
const local = chrome.storage.local;
const session = chrome.storage.session;

let call;
let tell;
let queue = Promise.resolve();
/** One visit after another, so that sites and this Mac have little to do at a time. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

const originOf = (url) => { const { protocol, hostname } = new URL(url); return `${protocol}//${hostname}/*`; };
const mayRead = (url) => chrome.permissions.contains({ origins: [originOf(url)] });

/** Card numbers and known kinds of keys never get into the store. */
function clean(seen) {
  if (seen?.entries) return { ...seen, entries: seen.entries.map(({ key, text }) => ({ key: redact(key), text: redact(text) })) };
  return seen && { ...seen, text: redact(seen.text) };
}

/* ---------- picking ---------- */

export async function pick(tab) {
  if (!/^https?:/.test(tab?.url ?? "")) throw Object.assign(new Error("no web page"), { code: "page_unreadable" });
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [...FILES, "page-pick.js"] });
  } catch (e) { throw Object.assign(new Error(e.message), { code: "page_unreadable" }); }
}

async function picked({ ways, title, url }, { tab }) {
  if (url !== tab.url) throw new Error("the page has changed");
  const { left } = await call({ op: "memory_may", url: tab.url });
  for (const way of Object.values(ways)) way.seen = clean(way.seen);
  await session.set({ watchDraft: { ways, title: String(title || new URL(url).hostname).slice(0, 200), url, left, windowId: tab.windowId } });
  tell("watch");
}

/* ---------- looking ---------- */

/** Looks for one piece in a tab. */
async function look(tabId, piece, patience) {
  await chrome.scripting.executeScript({ target: { tabId }, files: FILES });
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: (p, ms) => globalThis.fnqPiece.look(p, ms), args: [piece, patience] });
  return result ?? { trouble: "slow" };
}

async function report(id, { seen, trouble }) {
  const answer = await call({ op: "memory_watch_report", id, seen: clean(seen) ?? null, trouble: trouble ?? null })
    .catch((e) => { if (e.code !== "not_found") throw e; }); // removed meanwhile
  if (answer?.news) await notify(id, answer);
  return answer;
}

function newsOf({ news, trouble }) {
  if (news.news === "trouble") return t(`watchTrouble_${trouble}`);
  const { was, now } = news;
  if (now.what === "list") return [t("watchNewEntries", now.fresh.length), ...now.fresh.slice(0, 3).map((e) => e.text.slice(0, 90))].join("\n");
  return was ? t("watchWasNow", said(was).slice(0, 120), said(now).slice(0, 120)) : said(now);
}

async function notify(id, answer) {
  await chrome.notifications.create(`${ALARM} ${id} ${Date.now()}`, {
    type: "basic", iconUrl: chrome.runtime.getURL("icons/fnq-128.png"), title: answer.name, message: newsOf(answer), silent: true,
  });
}

/** The page as the owner has it open, if it was loaded not long ago. */
async function openTab(url) {
  const quiet = (await session.get("quietTabs")).quietTabs ?? [];
  const bare = url.split("#")[0];
  for (const tab of await chrome.tabs.query({ status: "complete", discarded: false })) {
    if (tab.url?.split("#")[0] !== bare || quiet.includes(tab.id)) continue;
    const age = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => Date.now() - performance.timeOrigin }).then(([r]) => r.result, () => Infinity);
    if (age < 30 * MINUTE) return tab;
  }
  return null;
}

/** Loads a page behind all others: silent from the start, in no folder, and gone afterwards. */
async function quietly(url, work) {
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  if (!windows.length) return false;
  const last = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => windows[0]);
  const tab = await chrome.tabs.create({ windowId: last.id, url: QUIET, active: false });
  const { quietTabs = [] } = await session.get("quietTabs");
  await session.set({ quietTabs: [...quietTabs, tab.id] });
  const started = Date.now();
  try {
    await chrome.tabs.update(tab.id, { muted: true });
    const loaded = new Promise((resolve) => {
      const on = (id, change, now) => { if (id === tab.id && change.status === "complete" && now.url !== QUIET) end(true); };
      const end = (ok) => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(timer); resolve(ok); };
      const timer = setTimeout(end, LOAD, false);
      chrome.tabs.onUpdated.addListener(on);
    });
    await chrome.tabs.update(tab.id, { url });
    await loaded; // a page that never finishes may still show the piece
    await work(tab.id);
  } finally {
    const now = await chrome.tabs.get(tab.id).catch(() => null);
    // Whoever has gone to it wants to see it.
    if (now?.active) await chrome.tabs.update(tab.id, { muted: false }).catch(() => {});
    else await chrome.tabs.remove(tab.id).catch(() => {});
    const { quietTabs: all = [] } = await session.get("quietTabs");
    await session.set({ quietTabs: all.filter((id) => id !== tab.id) });
    if (now && !now.active) await unwrite([url, now.url], started);
  }
  return true;
}

/** These visits were not the owner's, so they go out of the history again. */
async function unwrite(urls, since) {
  for (const url of new Set(urls.filter((u) => /^https?:/.test(u ?? "")))) {
    for (const { visitTime } of await chrome.history.getVisits({ url })) {
      if (visitTime >= since) await chrome.history.deleteRange({ startTime: visitTime - 1, endTime: visitTime + 1 });
    }
  }
}

/** All that is watched on one address, in one visit. */
async function visit(url, tasks, anew = false) {
  const all = async (trouble) => { for (const { id } of tasks) await report(id, { trouble }); };
  if (!await mayRead(url)) return all("access");
  const see = async (tabId) => {
    for (const { id, piece } of tasks) {
      await report(id, await look(tabId, piece, PATIENCE).catch(async () => {
        // An error page of the browser cannot be read, and neither can another site that the page has sent fnq to.
        const now = await chrome.tabs.get(tabId).catch(() => null);
        return { trouble: /^https?:/.test(now?.url ?? "") && !await mayRead(now.url) ? "refused" : "offline" };
      }));
    }
  };
  const own = anew ? null : await openTab(url);
  if (own) return see(own.id);
  await session.set({ watchVisits: { ...(await session.get("watchVisits")).watchVisits, [new URL(url).hostname]: Date.now() } });
  return quietly(url, see);
}

async function round() {
  const { due, next, any } = await call({ op: "memory_watch_due" });
  await local.set({ watching: any });
  if (!any) return chrome.alarms.clear(ALARM);
  const now = Date.now();
  if (due.length && navigator.onLine) {
    const { watchVisits = {} } = await session.get("watchVisits");
    const free = due.find(({ url }) => now - (watchVisits[new URL(url).hostname] ?? 0) >= GAP);
    if (free) {
      const went = await visit(free.url, due.filter((d) => d.url === free.url));
      tell("watch");
      // Without a window there is nowhere to look.
      return chrome.alarms.create(ALARM, { when: Date.now() + (went === false ? 10 : 1) * MINUTE });
    }
  }
  await chrome.alarms.create(ALARM, { when: due.length ? now + 2 * MINUTE : Math.max(now + MINUTE, next ?? now + 24 * 60 * MINUTE) });
}

const rounds = () => inOrder(round).catch(async (e) => {
  console.warn("fnq:", e.code, e.message);
  await chrome.alarms.create(ALARM, { when: Date.now() + 10 * MINUTE });
});
/** Asks the host when to look next. Called after every change. */
export async function arm() {
  await local.set({ watching: true });
  await chrome.alarms.create(ALARM, { when: Date.now() + MINUTE });
  tell("watch");
}

/** Looks at once, because the owner has asked for it. */
export const lookNow = (id) => inOrder(async () => {
  const { url } = await call({ op: "memory_watch_track", id });
  const { watches } = await call({ op: "memory_watch_at", url });
  const mine = watches.filter((w) => w.id === id);
  if (!mine.length) return;
  if (await visit(url, mine, true) === false) throw Object.assign(new Error("no window"), { code: "not_found" });
  tell("watch");
});

/** Reads along when the owner opens a watched page. Only what was found counts: they may leave before it is there. */
async function along(tab) {
  if (!(await local.get("watching")).watching || (await session.get("quietTabs")).quietTabs?.includes(tab.id)) return;
  const { watches } = await call({ op: "memory_watch_at", url: tab.url });
  if (!watches.length || !await mayRead(tab.url)) return;
  for (const { id, piece } of watches) {
    const found = await look(tab.id, piece, PATIENCE).catch(() => null);
    if (found?.seen) await report(id, found);
  }
  await arm(); // the next visit has moved
}

/** Shows the page of a watch, in the tab that has it already or in a new one. */
export async function openPage(url) {
  const { id: windowId } = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  const [open] = (await chrome.tabs.query({})).filter((tab) => tab.url === url);
  await chrome.windows.update(open?.windowId ?? windowId, { focused: true });
  if (open) await chrome.tabs.update(open.id, { active: true });
  else await chrome.tabs.create({ windowId, url });
}

export const addMenu = () => chrome.contextMenus.create({ id: "watch-piece", title: t("watchPiece"), contexts: ["page", "selection", "image", "link"], documentUrlPatterns: ["http://*/*", "https://*/*"] });

export function start({ ask, announce, failed }) {
  [call, tell] = [ask, announce];
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) rounds(); });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== "watch-piece") return;
    // The browser opens the panel only straight from the click.
    session.set({ show: { windowId: tab.windowId, page: "watch" } });
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => console.warn("fnq:", e.message));
    failed(pick(tab));
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || message?.watch !== "picked") return;
    picked(message, sender).then(() => respond({ ok: true }), (e) => { console.warn("fnq:", e.code, e.message); respond({ ok: false }); });
    return true;
  });
  chrome.tabs.onUpdated.addListener((_, change, tab) => {
    if (change.status === "complete" && /^https?:/.test(tab.url ?? "")) along(tab).catch((e) => console.warn("fnq:", e.code, e.message));
  });
  chrome.notifications.onClicked.addListener(async (note) => {
    const [kind, id] = note.split(" ");
    if (kind !== ALARM) return;
    chrome.notifications.clear(note);
    const { url } = await call({ op: "memory_watch_track", id });
    await openPage(url);
  });
  const wake = async () => { if ((await local.get("watching")).watching) await chrome.alarms.create(ALARM, { when: Date.now() + MINUTE }); };
  chrome.runtime.onStartup.addListener(wake);
  chrome.runtime.onInstalled.addListener(wake); // the browser drops alarms when fnq is loaded anew
  // Tabs that a worker had open when it was stopped. In the queue, so that no new one is among them.
  inOrder(async () => {
    const { quietTabs = [] } = await session.get("quietTabs");
    await session.remove("quietTabs");
    for (const id of quietTabs) await chrome.tabs.get(id).then((tab) => (tab.active ? null : chrome.tabs.remove(id))).catch(() => {});
  });
}
