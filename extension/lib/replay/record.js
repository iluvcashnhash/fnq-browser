/**
 * The worker's part of recording. Pages tell what a person does, and here it becomes a list of steps. The draft lives
 * only in the browser's memory until the owner gives it a name. A page's word is never taken for where it is: that
 * comes from the browser.
 */
import { CUT, redact } from "../redact.js";
import { literal } from "./values.js";

const t = chrome.i18n.getMessage;
const area = chrome.storage.session;
const KEY = "replayDraft";
const SCRIPT = { id: "replay", js: ["replay-signs.js", "replay-pill.js", "replay-record.js"], allFrames: true, runAt: "document_start", persistAcrossSessions: false };
const CAUSED = 10_000; // so long after a step the page moves on because of it
const LOADING = 5_000; // so long one page may lead to the next by itself
const MOST = 200;

export const coded = (code, more = "") => Object.assign(new Error(more || code), { code });
export const originOf = (url) => { const u = URL.parse(url ?? ""); return u && /^https?:$/.test(u.protocol) ? u.origin : null; };
/** The browser gives access by host, whatever the port. */
export const accessTo = (sites) => ({ origins: [...new Set(sites.map((site) => { const { protocol, hostname } = new URL(site); return `${protocol}//${hostname}/*`; }))] });
export const mayUse = (sites) => chrome.permissions.contains(accessTo(sites));

/* ---------- what a page may say ---------- */

const line = (value, most = 160) => redact(String(value ?? "")).replace(/\s+/g, " ").trim().slice(0, most);
const SIGNS = ["id", "testid", "name", "href", "title", "autocomplete", "loose"];
const KINDS = /^[a-z]{1,30}$/;
const count = (n) => (Number.isInteger(n) && n >= 0 && n < 100_000 ? n : 0);

/** Only what is known, and none of it long. A name or a sign that holds a secret goes without it. */
function targetOf(raw, frame) {
  const of = Math.max(1, count(raw?.of));
  const signs = Object.fromEntries(SIGNS.map((key) => [key, line(raw?.signs?.[key], 300)]).filter(([, value]) => value && !value.includes(CUT)));
  // A brace in the name is one, and not a value that changes.
  return { kind: KINDS.test(raw?.kind) ? raw.kind : "button", name: literal(line(raw?.name)), signs, near: literal(line(raw?.near, 80)), at: Math.min(count(raw?.at), of - 1), of, frame, path: String(raw?.path ?? "").replace(/[^\w>-]/g, "").slice(-300) };
}

/** An address without what may be a secret in it. */
export function cleanUrl(url) {
  const u = new URL(url);
  u.username = u.password = "";
  for (const text of [u.href, `${u.origin}${u.pathname}`, `${u.origin}/`]) if (text.length < 8000 && redact(text) === text) return text;
  return `${u.origin}/`;
}

/* ---------- the draft ---------- */

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const done = queue.then(work);
  queue = done.catch((e) => { if (!e.code) console.warn("fnq:", e.message); });
  return done;
}
export const read = async () => (await area.get(KEY))[KEY] ?? null;
let announce = () => {};
async function write(draft) {
  if (draft) await area.set({ [KEY]: draft });
  else await area.remove(KEY);
  announce();
  await show(draft);
}
const active = (draft) => Boolean(draft && !draft.ended);

const pillOf = (draft) => ({
  mode: draft.paused ? "paused" : "record", text: draft.paused ? t("replayPaused") : t("replayRecording", String(draft.steps.length)),
  buttons: [{ act: draft.paused ? "resume" : "pause", icon: draft.paused ? "resume" : "pause", label: t(draft.paused ? "replayResume" : "replayPause") }, { act: "stop", icon: "stop", label: t("replayStop"), main: true }],
});
const stateFor = (draft, tabId) => (active(draft) && draft.tab === tabId ? { on: true, paused: draft.paused, pill: pillOf(draft) } : { on: false });

const badge = async (tabId, text) => {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: "#c9342f" });
  await chrome.action.setBadgeText({ tabId, text });
};
let shown = null;
async function show(draft) {
  const tab = active(draft) ? draft.tab : null;
  if (shown !== null && shown !== tab) {
    chrome.tabs.sendMessage(shown, { replay: "state", state: { on: false } }).catch(() => {});
    badge(shown, "").catch(() => {});
  }
  shown = tab;
  if (tab === null) return;
  badge(tab, draft.paused ? "II" : "REC").catch(() => {});
  chrome.tabs.sendMessage(tab, { replay: "state", state: stateFor(draft, tab) }).catch(() => {});
}

/** Puts the scripts into the sites of the draft, also into pages that are open already. */
async function appear(draft) {
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ ...SCRIPT, matches: accessTo(draft.sites).origins }]);
  await chrome.scripting.executeScript({ target: { tabId: draft.tab, allFrames: true }, files: SCRIPT.js, injectImmediately: true }).catch(() => {});
}
const leave = () => chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});

function push(draft, step, key = null) {
  if (draft.steps.length >= MOST) return;
  draft.steps.push({ ...step, ...(key ? { key } : {}) });
}
/** The page is on a site where fnq may be, or the owner is asked to let it in. */
async function visit(draft, url) {
  const site = originOf(url);
  draft.asks = null;
  if (!site) return;
  if (!await mayUse([site])) { draft.asks = site; return; }
  if (draft.sites.includes(site)) return;
  draft.sites.push(site);
  await appear(draft);
}

/* ---------- what fnq's own pages may ask for ---------- */

export const begin = (tabId) => inOrder(async () => {
  if (active(await read())) throw coded("replay_busy");
  const tab = await chrome.tabs.get(tabId);
  const site = originOf(tab.url);
  if (!site) throw coded("page_unreadable");
  if (!await mayUse([site])) throw coded("replay_access");
  const draft = { tab: tabId, back: [], paused: false, ended: false, sites: [site], asks: null, acted: 0, moved: Date.now(), url: tab.url, title: line(tab.title, 80), steps: [{ do: "open", url: cleanUrl(tab.url) }] };
  await appear(draft);
  await write(draft);
});
const change = (work) => inOrder(async () => {
  const draft = await read();
  if (!active(draft)) return;
  if (await work(draft) !== false) await write(draft);
});
/** After the owner has let fnq into the site that the draft asks for. */
export const allowed = () => change(async (draft) => {
  const tab = await chrome.tabs.get(draft.tab);
  await visit(draft, tab.url);
  if (!draft.asks) await appear(draft);
});
export const pause = (on) => change(async (draft) => {
  draft.paused = on;
  if (on) return;
  // Whatever happened meanwhile was not recorded, so the way goes on from here.
  const { url } = await chrome.tabs.get(draft.tab);
  if (url !== draft.url && originOf(url)) { draft.url = url; push(draft, { do: "open", url: cleanUrl(url) }); await visit(draft, url); }
});
export const undo = () => change((draft) => { if (draft.steps.length < 2) return false; draft.steps.pop(); draft.acted = 0; });
/** The draft stays until it is saved or thrown away. */
export const end = () => change(async (draft) => { draft.ended = true; await leave(); });
export const drop = () => inOrder(async () => { if (await read()) { await leave(); await write(null); } });

/* ---------- what pages tell ---------- */

const isLogin = (step) => step.login === true;
const sameField = (step, key) => Boolean(key) && step?.key === key;

function fillIn(draft) {
  // The vault fills in the name too, so what was typed for it is not needed.
  while (draft.steps.at(-1)?.do === "type" && isLogin(draft.steps.at(-1))) draft.steps.pop();
  const last = draft.steps.findLast((s) => !isLogin(s));
  if (last?.do !== "fill") push(draft, { do: "fill" });
}
const person = (draft, why, note = "", key = null) => {
  if (draft.steps.some((s) => s.do === "person" && s.why === why && (sameField(s, key) || s === draft.steps.at(-1)))) return false;
  push(draft, { do: "person", why, note: line(note) }, key);
  draft.acted = Date.now();
};
const MAKES = {
  click: ({ login }, target) => ({ do: "click", target, mark: null, login: login === true }),
  enter: ({ login }, target) => ({ do: "enter", target, mark: null, login: login === true }),
  type: ({ login, text }, target) => ({ do: "type", target, text: literal(String(text ?? "").slice(0, 9_000)), login: login === true }),
  choose: ({ text }, target) => ({ do: "choose", target, text: literal(line(text)) }),
  check: ({ on }, target) => ({ do: "check", target, on: on === true, mark: null }),
};
const HEARS = {
  step(draft, m, frame) {
    const make = Object.hasOwn(MAKES, m.step?.do ?? "") ? MAKES[m.step.do] : null;
    if (!make) return false;
    // A number of a card or a key may stand in any field.
    if (typeof m.step.text === "string" && redact(m.step.text) !== m.step.text) {
      const at = draft.steps.findIndex((s) => sameField(s, m.key));
      if (at > 0) draft.steps.splice(at, 1);
      return person(draft, "secret", m.step.target?.name, m.key);
    }
    const step = make(m.step, targetOf(m.step.target, frame));
    // For the list, so that it can tell which steps will ask.
    if (m.form) step.target.signs.form = m.form.password ? "login" : m.form.search && m.form.method !== "post" ? "search" : "sends";
    const last = draft.steps.at(-1);
    if (["type", "choose", "check"].includes(step.do) && last?.do === step.do && sameField(last, m.key)) {
      if (JSON.stringify([last.text, last.on]) === JSON.stringify([step.text, step.on])) return false;
      Object.assign(last, { text: step.text, on: step.on });
      return;
    }
    if (m.instead === "enter" && last?.do === "enter") draft.steps.pop();
    push(draft, step, typeof m.key === "string" ? m.key.slice(0, 40) : null);
    if (step.do !== "type") draft.acted = Date.now();
  },
  secret(draft, m) {
    if (m.kind === "password") fillIn(draft);
    else return person(draft, m.kind === "card" ? "card" : "code", "", String(m.key ?? "").slice(0, 40));
    draft.acted = Date.now();
  },
  person: (draft, m) => person(draft, m.why === "file" ? "file" : "own", m.note, String(m.key ?? "").slice(0, 40)),
  async frame(draft, m) {
    const site = originOf(m.url);
    if (!site || await mayUse([site])) return false;
    return person(draft, "frame", new URL(site).hostname, site);
  },
};

export const hears = (what) => Object.hasOwn(HEARS, what) || what === "hello";
export async function hear(message, sender) {
  const tabId = sender.tab.id;
  if (message.replay === "hello") return stateFor(await read(), tabId);
  const url = sender.frameId === 0 ? null : URL.parse(sender.url ?? "");
  const frame = url && /^https?:$/.test(url.protocol) ? `${url.origin}${url.pathname}` : null;
  // Pages without an address of their own, such as srcdoc, cannot be found again.
  if (sender.frameId !== 0 && !frame) return;
  await change((draft) => {
    if (draft.tab !== tabId || draft.paused || !draft.sites.includes(originOf(sender.origin ?? sender.url))) return false;
    return HEARS[message.replay](draft, message, frame);
  });
}
/** fnq has filled in a login while it records. */
export const filled = (tabId) => change((draft) => { if (draft.tab !== tabId || draft.paused) return false; fillIn(draft); draft.acted = Date.now(); });

/* ---------- what the browser tells ---------- */

/** Whether a file came from one of these sites. */
export function comesFrom(item, sites) {
  if (item.byExtensionId && item.byExtensionId !== chrome.runtime.id) return false;
  const from = [item.url, item.finalUrl, item.referrer].map((url) => { const u = URL.parse(url ?? ""); return u?.origin && u.origin !== "null" ? u.origin : null; });
  return from.some((origin) => sites.includes(origin)) || (from.every((origin) => !origin) && /^data:/.test(item.url));
}
const fileOf = (item) => line((item.filename || URL.parse(item.finalUrl || item.url)?.pathname || "").split("/").at(-1));

function moved(draft, url, loading) {
  const now = Date.now();
  const last = draft.steps.at(-1);
  const caused = draft.acted && now - draft.acted < CAUSED;
  draft.url = url;
  if (caused) { if (last?.do !== "wait") push(draft, { do: "wait", title: "", tab: false }); draft.acted = 0; draft.moved = now; return; }
  // One page led to the next, or a page has changed its own address while it was read.
  if (!loading || now - draft.moved < LOADING) return;
  draft.moved = now;
  if (originOf(url)) push(draft, { do: "open", url: cleanUrl(url) });
}

export function start(tell) {
  announce = tell;
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (!info.url && !info.status && !info.title) return;
    change(async (draft) => {
      if (draft.tab !== tabId) return false;
      if (draft.paused) return false;
      const loading = info.status === "loading";
      if (loading || (info.url && info.url !== draft.url)) { moved(draft, tab.url, loading); await visit(draft, tab.url); }
      const last = draft.steps.at(-1);
      if (last?.do === "wait" && tab.title && !/^https?:/.test(tab.title)) last.title = line(tab.title);
      draft.title ||= line(tab.title, 80);
    });
  });
  chrome.tabs.onCreated.addListener((tab) => change((draft) => {
    if (tab.openerTabId !== draft.tab || draft.paused || !draft.acted || Date.now() - draft.acted > 3_000) return false;
    draft.back.push(draft.tab);
    draft.tab = tab.id;
    draft.acted = 0;
    [draft.moved, draft.url] = [Date.now(), tab.pendingUrl ?? tab.url ?? ""];
    push(draft, { do: "wait", title: "", tab: true });
  }));
  chrome.tabs.onRemoved.addListener((tabId) => change(async (draft) => {
    draft.back = draft.back.filter((id) => id !== tabId);
    if (draft.tab !== tabId) return false;
    const back = draft.back.pop();
    if (back === undefined) { draft.ended = true; await leave(); return; }
    draft.tab = back;
    draft.url = (await chrome.tabs.get(back)).url;
    draft.moved = Date.now();
    push(draft, { do: "open", url: cleanUrl(draft.url) });
  }));
  chrome.downloads.onCreated.addListener((item) => change((draft) => {
    if (draft.paused || !comesFrom(item, draft.sites)) return false;
    // A document that the browser shows by itself is saved from its own page.
    push(draft, { do: "download", file: fileOf(item), name: "", page: item.url === draft.url }, `d${item.id}`);
    draft.acted = 0;
  }));
  chrome.downloads.onChanged.addListener((item) => {
    if (item.filename?.current) change((draft) => { const step = draft.steps.find((s) => s.key === `d${item.id}`); if (!step) return false; step.file = fileOf({ filename: item.filename.current }); });
  });
  chrome.permissions.onRemoved.addListener(() => change(async (draft) => { if (await mayUse(draft.sites)) return false; draft.ended = true; await leave(); }));
}
