/** The service worker's part of reading aloud: gets the text, keeps the settings and passes messages on. */
import { call } from "./host.js";
import { addTime } from "./goal.js";
import { after, chapterAt } from "./book/text.js";
import { sentences } from "./speech.js";

const FIRST = { speed: 1, russian: "eugene", english: "ryan", quality: "auto", power: 2.2 };
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
/** Russian is read by Silero, everything else by Qwen. */
export const VOICES = {
  russian: ["eugene", "aidar", "baya", "kseniya", "xenia"],
  english: ["serena", "vivian", "sohee", "ono_anna", "ryan", "aiden", "eric", "dylan", "uncle_fu"],
};
const IDLE = { status: "idle", error: null, index: 0, count: 0, text: "", lang: null, model: null, book: null };
/** What the hidden page may ask the host about the book that sounds. */
const ABOUT_BOOK = new Set(["book_get", "book_part", "book_place", "book_cover"]);
const PRESSED = new Set(["pause", "resume", "back", "next"]);
export const SLEEP = [15, 30, 60, "chapter", null];

let port, arrived, coming;
let state = IDLE;
let settings;
/** A text or a book that waits for the voices to be downloaded. It is only kept in memory. */
let waiting = null;
let announce = () => {};
let openPage = async () => {};
let begins = () => {}; // is called when something begins to sound
export function setUp(deps) { ({ announce, openPage, begins } = deps); }

async function load() {
  if (settings) return settings;
  const kept = { ...FIRST, ...(await chrome.storage.local.get("reading")).reading };
  // One list of voices used to serve both languages, so an old choice may be a voice that speaks no Russian.
  if (!VOICES.russian.includes(kept.russian)) kept.russian = FIRST.russian;
  return settings ??= kept;
}
async function save(change) {
  settings = { ...await load(), ...change };
  await chrome.storage.local.set({ reading: settings });
}

const sounds = () => ["preparing", "playing"].includes(state.status);
function tell(next) {
  const before = sounds();
  state = { ...IDLE, ...next };
  if (!before && sounds()) begins();
  announce("reading");
}

/**
 * The number of the book that sounds or was interrupted, so that one click goes on with it, also after the browser was
 * closed. Its title is not written here, because this storage is not encrypted.
 */
let listening;
const sounding = async () => (listening ??= (await chrome.storage.local.get("listening")).listening ?? "") || null;
/** Books that sounded before. The hidden page saves their place once more when another one begins or all is closed. */
const left = new Set();
async function remember(id) {
  const old = await sounding();
  if (old === id) return;
  if (old) left.add(old);
  listening = id ?? "";
  if (id) await chrome.storage.local.set({ listening: id });
  else await chrome.storage.local.remove("listening");
}

chrome.runtime.onConnect.addListener((p) => {
  if (p.name !== "reader" || p.sender?.id !== chrome.runtime.id || p.sender.url !== chrome.runtime.getURL("offscreen.html")) return;
  port = p;
  arrived?.();
  p.onMessage.addListener((m) => {
    if (m.state) {
      const { source, over, ...now } = m.state;
      // A book that was heard to its end has nothing to go on with.
      if (over && source && now.status === "idle") sounding().then((id) => { if (id === source) return remember(null).then(() => announce("reading")); });
      tell(now);
      if (now.error || (now.book && (now.count || now.status === "paused"))) begun?.(now.error);
    }
    if (m.listened) addTime(m.listened, Date.now(), m.book).catch((e) => console.warn("fnq:", e.message));
    if (m.power) save({ power: m.power });
    // A button of the system: "Now Playing", or a media key.
    if (PRESSED.has(m.press)) control({ order: m.press }).catch((e) => console.warn("fnq:", e.code, e.message));
    if (m.call) {
      const answer = (more) => { try { p.postMessage({ answer: m.call, ...more }); } catch { /* the page has gone */ } };
      const work = async () => {
        // The hidden page needs the voice and the book that sounds, so nothing else of the host is open to it.
        const { op, id } = m.request ?? {};
        if (!op?.startsWith("voice_") && !(ABOUT_BOOK.has(op) && id === await sounding()) && !(op === "book_place" && left.has(id))) throw Object.assign(new Error("not for the voice"), { code: "invalid" });
        return call(m.request);
      };
      work().then((ok) => answer({ ok }), (e) => answer({ error: { code: e.code ?? "unknown", message: e.message } }));
    }
  });
  p.onDisconnect.addListener(() => {
    if (port !== p) return;
    port = undefined;
    if (state.status !== "idle") tell({ error: "host_stopped" });
  });
});

async function page() {
  if (port) return port;
  // Two texts in a row wait for the same page.
  await (coming ??= connected().finally(() => { coming = undefined; }));
  return port;
}

async function connected() {
  const here = new Promise((resolve, reject) => { arrived = resolve; setTimeout(() => reject(new Error("the hidden page did not answer")), 10_000); });
  await openPage();
  // A page that was already open connected to an earlier service worker.
  chrome.runtime.sendMessage({ reader: "connect" }).catch(() => {});
  await here;
}

// A reading that was paused outlives this service worker, so the page tells about it.
const awake = chrome.runtime.sendMessage({ reader: "connect" }).then((now) => {
  if (!now || state !== IDLE) return;
  const { source, over, ...rest } = now;
  state = { ...IDLE, ...rest };
}).catch(() => {});

export const reading = () => ["preparing", "playing", "paused"].includes(state.status);
/** Whether the voice sounds now, or is about to. */
export async function aloud() { await awake; return sounds(); }
/** An error must not hide the controls of a text that is still being read. */
function refuse(code) {
  if (reading()) throw Object.assign(new Error(code), { code });
  tell({ error: code });
}

/** Runs in the web page. A selection in a text field is not part of the page's own selection. */
function selected() {
  const field = document.activeElement;
  if (/^(textarea|input)$/i.test(field?.tagName ?? "") && field.type !== "password") {
    try {
      const text = field.value.slice(field.selectionStart, field.selectionEnd);
      if (text) return text;
    } catch { /* this kind of field has no selection */ }
  }
  return String(getSelection() ?? "");
}

/** `info` comes from the context menu. It has the text too, but without its lines. `given` is a text that stands in no page. */
export async function readSelection(tab, info = {}) {
  if (info.given) return read(info.given);
  let text = "";
  try {
    const target = info.frameId === undefined ? { tabId: tab.id, allFrames: true } : { tabId: tab.id, frameIds: [info.frameId] };
    const found = await chrome.scripting.executeScript({ target, func: selected });
    text = found.map((f) => f.result).find((t) => t?.trim()) ?? "";
  } catch { /* a PDF or a page of the browser */ }
  // On a page of fnq a drawn formula is known by its source.
  if (!text.trim() && tab.url?.startsWith(chrome.runtime.getURL(""))) text = await chrome.runtime.sendMessage({ marked: tab.url }).catch(() => "") ?? "";
  await read(text.trim() ? text : info.selectionText ?? "");
}

/** Whether the files of the Russian voice are here. Without them the other voice says a Russian sentence inside another text. */
let russian = true;
const orders = async () => { const now = await load(); return russian ? now : { ...now, russian: null }; };

/** Whether something is mainly Russian. A book tells its language, and one that does not may be. */
async function isRussian({ text, id }) {
  if (id) return /^(?:$|ru|uk|be|bg|und|mul)/i.test((await call({ op: "book_get", id })).lang ?? "");
  const list = sentences(text);
  return list.filter((s) => s.lang === "russian").length * 2 >= list.length;
}

/** The player is gone before the voices are. What is to be read meanwhile must neither begin with them nor be forgotten. */
let removing;

/** Says whether the voice can begin. Without its models it waits for them with what it should read. */
async function ready(what) {
  await removing?.catch(() => {});
  const voices = await call({ op: "voice_status" });
  if (!voices.supported) throw Object.assign(new Error("no voice"), { code: "voice_missing" });
  russian = voices.russian;
  const both = !russian && await isRussian(what);
  waiting = voices.installed && !both ? null : { ...what, both };
  if (!waiting) return true;
  port?.postMessage({ order: "stop" });
  tell({ status: "download" });
  return false;
}

export async function read(text) {
  if (!text.trim()) return refuse("nothing_to_read");
  try {
    if (await ready({ text })) (await page()).postMessage({ order: "start", text, name: chrome.i18n.getMessage("readingAloud"), settings: await orders() });
  } catch (e) {
    refuse(e.code ?? "unknown");
  }
}

const PATIENCE = 15_000;
let begun; // is called with the first state of a book that was just ordered

/** Reads a book aloud from a place, or from where it was left. Answers with "download" when the voices are missing. */
export async function listen({ id, at = null }) {
  await awake;
  if (!await ready({ id, at })) return "download";
  const before = await sounding();
  await remember(id);
  const reader = await page();
  const started = new Promise((resolve) => { begun = resolve; setTimeout(resolve, PATIENCE); });
  reader.postMessage({ order: "book", book: id, at, settings: await orders() });
  if (await started === "book_silent") {
    // The book that sounded before can still go on.
    if (await sounding() === id) await remember(before === id ? null : before);
    announce("reading");
    throw Object.assign(new Error("no words"), { code: "book_silent" });
  }
  return "preparing";
}

/** The book is gone from the shelf. */
export async function forget(id) {
  if (waiting?.id === id) waiting = null;
  if (await sounding() !== id) return;
  await remember(null);
  if (state.book?.id === id) port?.postMessage({ order: "stop" });
  announce("reading");
}

/** A book that can go on, while nothing else is read. */
async function offer() {
  const id = reading() || state.status === "download" ? null : await sounding();
  if (!id) return null;
  try {
    const { title, author, cover, toc, place, done } = await call({ op: "book_get", id });
    return { id, title, author, cover, done, from: place, to: place, chapter: toc[chapterAt(toc, place)]?.[0] ?? "", next: toc.some(([, , to]) => to && after(to, place)), sleep: null };
  } catch (e) {
    if (e.code === "not_found") await remember(null);
    return null;
  }
}

/** Sound for the hidden page. */
export const sound = ({ ticket, pcm }) => port?.postMessage({ ticket, pcm });

/** The download went on, ended or failed. */
export async function modelsChanged() {
  announce("reading");
  if (!waiting) return;
  const voices = await call({ op: "voice_status" });
  // A text in English need not wait for the Russian voice.
  if (!waiting || !voices.installed || waiting.both && !voices.russian) return;
  const { text, id, at } = waiting;
  waiting = null;
  await (id ? listen({ id, at }).catch((e) => refuse(e.code ?? "unknown")) : read(text));
}

const CHOICES = {
  speed: (v) => SPEEDS.includes(v),
  russian: (v) => VOICES.russian.includes(v),
  english: (v) => VOICES.english.includes(v),
  quality: (v) => ["auto", "good", "fast"].includes(v),
};

/** What the players ask for. Always answers with everything that they show. */
export async function control({ order, change, what }) {
  await awake;
  if (order === "change") {
    if (!Object.entries(change).every(([k, v]) => Object.hasOwn(CHOICES, k) && CHOICES[k](v))) throw Object.assign(new Error("not a setting"), { code: "invalid" });
    await save(change);
    port?.postMessage({ order, settings: await orders() });
    announce("reading");
  } else if (order === "download") await call({ op: "voice_download" });
  else if (order === "close") {
    if (state.status === "download") { waiting = null; await call({ op: "voice_download_stop" }); }
    port?.postMessage({ order: "stop" });
    await remember(null);
    tell(IDLE);
  } else if (order === "remove") {
    port?.postMessage({ order: "stop" });
    await (removing = call({ op: "voice_remove" }).then(() => tell(IDLE)));
  } else if (order === "resume" && !reading()) {
    const id = await sounding();
    if (id) await listen({ id });
  } else if (order === "sleep") {
    if (!SLEEP.includes(what)) throw Object.assign(new Error("not a time"), { code: "invalid" });
    port?.postMessage({ order, what });
  } else if (["pause", "resume", "back", "next", "back15", "next15", "chapter"].includes(order)) port?.postMessage({ order, settings: await orders() });
  const voices = state.status === "download" ? await call({ op: "voice_status" }) : null;
  return { ...state, offer: await offer(), settings: await load(), voices, speeds: SPEEDS, names: VOICES };
}
