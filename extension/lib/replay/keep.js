/**
 * Recordings as a whole: the host that keeps them, the alarm that repeats them, the notifications, and everything that
 * fnq's own pages may ask for.
 */
import { redact } from "../redact.js";
import * as play from "./play.js";
import * as record from "./record.js";
import { due, next } from "./when.js";
import { message } from "../system.js";

const t = message;
const NAME = "replay"; // of the alarm, the menu and the notification
const REST = 30 * 60_000; // the longest sleep, because the Mac may travel to another time zone meanwhile
const START = 45_000; // after the browser has started, it has enough to do at first
const { coded } = record;
export const MENU = { id: NAME, title: t("replayMenu"), contexts: ["page", "link", "selection", "editable"], documentUrlPatterns: ["http://*/*", "https://*/*"] };

let call;
const announce = () => { chrome.runtime.sendMessage({ event: "replay" }).catch(() => {}); };

async function list() {
  await call({ op: "replay_broken", but: (await play.state())?.run ?? null });
  const all = [];
  for (let offset = 0; offset !== null;) {
    const page = await call({ op: "replay_list", offset });
    all.push(...page.recordings);
    offset = page.next;
  }
  return all;
}
const one = async (id) => (await list()).find((r) => r.id === id) ?? (() => { throw coded("not_found"); })();

/** The last look before anything is kept: no secret may be in it, whoever has put it there. */
export function checked({ id = null, rev = null, name, sites, steps, folder = "", schedule = null }) {
  const clean = steps.map(({ key: _, ...step }) => step);
  for (const step of clean) {
    const texts = [step.text, step.url, step.name, step.note, step.target?.name, step.target?.near].filter((x) => typeof x === "string");
    if (texts.some((text) => redact(text) !== text)) throw coded("replay_secret");
  }
  if (redact(name) !== name) throw coded("replay_secret");
  return { id, rev, name, sites, steps: clean, folder, schedule };
}
async function save(recording) {
  const saved = await call({ op: "replay_save", recording: checked(recording) });
  await look();
  announce();
  return saved;
}
/** Out of the draft comes a recording. */
async function saveDraft({ recording: { name, steps, folder, schedule } }) {
  const draft = await record.read();
  if (!draft) throw coded("not_found");
  const saved = await save({ name, sites: draft.sites, steps, folder, schedule });
  await record.drop();
  return saved;
}

/* ---------- schedules ---------- */

async function turns() {
  const now = Date.now();
  await play.giveUp(now);
  const all = (await list()).filter((r) => r.schedule);
  // Without a schedule nothing is asked for when the browser starts.
  if (!all.length) { await chrome.storage.local.remove("replayOn"); return chrome.alarms.clear(NAME); }
  await chrome.storage.local.set({ replayOn: true });
  const wake = Math.min(now + REST, ...all.map((r) => next(r.schedule, now)));
  await chrome.alarms.create(NAME, { when: wake });
  const missed = all.map((r) => ({ r, turn: due(r.schedule, r.last, now) })).filter(({ turn }) => turn !== null).sort((a, b) => a.turn - b.turn);
  // One after another. The end of a run looks here again.
  if (!missed.length || await play.state() || await busy()) return;
  if (!navigator.onLine) return chrome.alarms.create(NAME, { when: now + 5 * 60_000 });
  const [{ r, turn }] = missed;
  // Written down first: a click that comes twice is worse than one that a crash takes along.
  await call({ op: "replay_turned", id: r.id, last: turn });
  await play.begin(r, { turn });
}
const busy = async () => { const draft = await record.read(); return Boolean(draft && !draft.ended); };

let looking = Promise.resolve();
export function look() {
  looking = looking.then(turns).catch(async (e) => { console.warn("fnq:", e.code, e.message); await chrome.alarms.create(NAME, { when: Date.now() + REST }); });
  return looking;
}
const lookIfAny = async () => { if ((await chrome.storage.local.get("replayOn")).replayOn) await chrome.alarms.create(NAME, { when: Date.now() + START }); };

/* ---------- notifications ---------- */

const PAGE = "replay.html";
const notify = (title, message, more = {}) => chrome.notifications.create(NAME, { type: "basic", iconUrl: chrome.runtime.getURL("icons/fnq-128.png"), title, message, ...more });

/** The run needs the owner. If they look at its tab, the sign in it is enough. */
async function calls({ name, phase, why, detail }, inFront) {
  if (inFront) return;
  const what = phase === "ask" ? t("replayAsks", detail.split("\n")[0]) : phase === "question" ? t("replayWantsAnswer") : t(`replayWhy_${why}`);
  await notify(name, what, { requireInteraction: true, priority: 2 });
}
async function ended({ name, result, turn, reason, files }) {
  await chrome.notifications.clear(NAME);
  if (turn !== null && result === "done") await notify(name, files.length ? t("replayGot", files.join(", ")) : t("replayDone"), { silent: true });
  if (turn !== null && result === "failed") await notify(name, t(`replayReason_${reason}`) || t("replayReason_unknown"), { priority: 2 });
  await look();
}
/** Where the owner is needed: in the page itself, or on fnq's own page for a yes or an answer. */
async function answerNotice() {
  chrome.notifications.clear(NAME);
  const run = await play.state();
  if (run?.phase === "person") return play.front();
  const url = chrome.runtime.getURL(PAGE);
  const open = (await chrome.tabs.query({})).find((tab) => tab.url?.startsWith(url));
  const tab = open ? await chrome.tabs.update(open.id, { active: true }) : await chrome.tabs.create({ url });
  await chrome.windows.update(tab.windowId, { focused: true });
}

/* ---------- what may be asked for ---------- */

/** For fnq's own pages only. background.js sees to that. */
export const actions = {
  replay: async () => ({ draft: await record.read(), run: await play.state() }),
  replay_list: list,
  replay_record: async (m) => { if (await play.state()) throw coded("replay_busy"); return record.begin(m.tabId); },
  replay_allowed: record.allowed,
  replay_pause: (m) => record.pause(m.on === true),
  replay_undo: record.undo,
  replay_end: record.end,
  replay_drop: record.drop,
  replay_keep: (m) => saveDraft(m),
  replay_save: (m) => save(m.recording),
  replay_remove: async (m) => {
    if ((await play.state())?.recording === m.id) await play.halt();
    await call({ op: "replay_remove", id: m.id });
    announce();
    await look();
  },
  replay_start: async (m) => { if (await busy()) throw coded("replay_busy"); await play.begin(await one(m.id), { answers: m.answers ?? {} }); },
  replay_agree: (m) => play.agreed(m.run, m.at, m.yes),
  replay_go: (m) => play.goOn(m.run),
  replay_answer: (m) => play.answered(m.run, m.answers),
  replay_halt: play.halt,
  replay_front: play.front,
  replay_shot: (m) => call({ op: "replay_shot", run: m.run }),
};

/** fnq has filled in a login in a tab, by the owner's own click. */
export const filled = async (tabId) => { await record.filled(tabId); await play.filled(tabId); };

/** What the sign in the page may do. It never says yes to anything. */
const PILL = {
  record: { pause: () => record.pause(true), resume: () => record.pause(false), stop: record.end },
  run: { stop: play.halt, go: () => play.goOn() },
};
async function press(act, tabId) {
  const draft = await record.read();
  const does = draft?.tab === tabId && !draft.ended ? PILL.record : await play.runsIn(tabId) ? PILL.run : {};
  if (Object.hasOwn(does, act)) await does[act]();
}

export function start(ask) {
  call = ask;
  record.start(announce);
  play.start({ call: ask, announce, calls, ended });
  // Pages get through only by fnq's own script in them, and even that can do no more than this.
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || typeof message?.replay !== "string" || message.action) return;
    if (sender.url?.startsWith(chrome.runtime.getURL(""))) return;
    const work = message.replay === "pill" ? press(String(message.act), sender.tab.id) : record.hears(message.replay) ? record.hear(message, sender) : null;
    if (!work) return;
    work.then((ok) => respond(ok ?? {}), (e) => { console.warn("fnq:", e.code, e.message); respond({}); });
    return true;
  });
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === NAME) look(); });
  chrome.runtime.onStartup.addListener(lookIfAny);
  chrome.runtime.onInstalled.addListener(lookIfAny); // the browser drops alarms when fnq is loaded anew
  chrome.notifications.onClicked.addListener((id) => { if (id === NAME) answerNotice().catch((e) => console.warn("fnq:", e.message)); });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== NAME) return;
    chrome.storage.session.set({ show: { windowId: tab.windowId, page: "replay" } }); // not awaited: the panel opens only straight from a click
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => console.warn("fnq:", e.message));
  });
}
