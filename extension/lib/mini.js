/**
 * The worker's part of the small player: shows it over web pages while a book sounds, and passes on what is pressed
 * there. fnq's own pages load the same script themselves. The browser gets it only while there is something to play.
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

const front = () => chrome.tabs.query({ active: true, url: PAGES.origins });
/** Some pages belong to the browser and refuse. */
const into = (tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT.js }).catch(() => {});

/** What a player shows. A web page gets no number of the book, and an offer only if the book sounded today. */
async function look(order, change, what, own) {
  const { on, asked } = await read();
  const now = await deps.control({ order, change, what });
  const { begun } = await chrome.storage.session.get("begun");
  const book = now.book ?? (own || begun ? now.offer : null);
  if (!book || now.status === "download") return null;
  const { id, title, chapter, next, sleep, cover, done, media = false, tab } = book;
  return { media, title, chapter, next, sleep, cover, done, status: now.book ? now.status : "paused", error: now.book ? now.error : null, speed: now.settings.speed, speeds: now.speeds, ...(own ? { id, tab, ask: !asked && !on } : {}) };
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
      if (wanted || turned) for (const tab of await front()) chrome.tabs.sendMessage(tab.id, { event: "reading" }, { frameId: 0 }).catch(() => {});
    } while (again);
  } catch (e) { shown = undefined; console.warn("fnq:", e.code, e.message); } finally { going = false; }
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
    const work = async () => {
      if (!own && !(await read()).on) return null;
      if (order === "speed") return look("change", { speed: Number(message.what) }, null, own);
      if (order === "sleep") return look("sleep", null, message.what, own);
      if (order === "room" && own) { if (message.what !== sender.tab.id) await deps.room(message.what); return look("state", null, null, own); }
      if (ORDERS.has(order)) return look(order, null, null, own);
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
  chrome.permissions.onRemoved.addListener(async () => { if ((await read()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  changed();
}
