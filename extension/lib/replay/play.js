/**
 * The worker's part of repeating. One run at a time, in a tab of its own. It waits for the page and never guesses: if a
 * step does not fit, it stops and says so. What needs the owner is written down first, because the worker may sleep
 * until they answer.
 */
import { pageTool } from "../page-tools.js";
import { redact } from "../redact.js";
import { coded, comesFrom, mayUse, originOf } from "./record.js";
import { expand, questions, tidyName } from "./values.js";
import { risk } from "./words.js";
import { message } from "../system.js";

const t = message;
const area = chrome.storage.session;
const KEY = "replayRun";
const LIMIT = 30_000; // so long a page that has come to rest may lack what is looked for
const SLOW = 120_000; // so long a page may load
const SIGN = 2_500; // so long a sign-in may stand there before the owner is called
const PAUSE = 200;
const QUIET = 300;
const DAY = 86_400_000;
const PILL = ["replay-signs.js", "replay-pill.js"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The run was stopped or goes on elsewhere, so this loop has nothing more to say. */
const HALT = Symbol("halt");
class Stop extends Error { constructor(reason, detail = "") { super(reason); Object.assign(this, { reason, detail }); } }
/** The owner has to do something first. `skip` tells that the step is done with it. */
class Hold extends Error { constructor(phase, why, { detail = "", skip = false } = {}) { super(why); Object.assign(this, { phase, why, detail, skip }); } }

let hands; // `call`, `announce`, `ended`
let s = null; // the run as it is
let going = 0; // which loop is the one that counts
let ready = null;
let loaded = false;

/** After a sleep of the worker the run comes back from where it was written down. */
const load = () => (ready ??= (async () => {
  s = (await area.get(KEY))[KEY] ?? null;
  loaded = true;
  // It died in the middle of a step. Nobody knows whether the last click arrived, so it is not made again.
  if (s?.phase === "running") await finish("broken", "worker");
})());
/** A text with its values of this run. */
const real = (text) => expand(text, { now: new Date(s.now), answers: s.answers });
const keep = async () => { if (s) await area.set({ [KEY]: s }); else await area.remove(KEY); hands.announce(); };

export async function state() {
  await load();
  if (!s) return null;
  const { run, recording, at, phase, why, detail, tab, turn, files } = s;
  return { run, recording: recording.id, name: recording.name, steps: recording.steps, at, phase, why, detail, tab, turn, files, questions: phase === "question" ? questions(recording.steps) : [] };
}

/* ---------- the page ---------- */

const tabNow = async () => (await chrome.tabs.get(s.tab).catch(() => null)) ?? (() => { throw new Stop("tab_closed"); })();
const here = (site) => s.recording.sites.includes(site);
const hostOf = (url) => URL.parse(url ?? "")?.host || String(url ?? "").slice(0, 60);

/** Runs something in the page. `null` means that the page does not answer now, for example because it is loading. */
async function inPage(func, args = [], target = {}) {
  const work = chrome.scripting.executeScript({ target: { tabId: s.tab, ...target }, func, args }).catch(() => null);
  return Promise.race([work, sleep(5_000).then(() => null)]);
}
const bring = (target = {}) => Promise.race([chrome.scripting.executeScript({ target: { tabId: s.tab, ...target }, files: PILL }).catch(() => null), sleep(5_000)]);

/** The site is checked in the page itself, at the very moment of the look. */
const lookFor = (target, sites) => {
  if (!sites.includes(location.origin)) return { strange: location.origin };
  if (!globalThis.fnqSigns || !globalThis.fnqPill) return { bare: true };
  return { ...(target ? globalThis.fnqSigns.look(target) : { state: globalThis.fnqSigns.state() }), frame: `${location.origin}${location.pathname}`, pill: window !== top || globalThis.fnqPill.up() };
};

async function look(target) {
  const frames = target?.frame ? { allFrames: true } : {};
  for (let again = 0; again < 2; again++) {
    const all = (await inPage(lookFor, [target, s.recording.sites], frames) ?? []).filter((x) => x?.result);
    if (all.some((x) => x.result.bare)) { await bring(frames); continue; }
    const main = all.find((x) => x.frameId === 0);
    if (!main || main.result.strange) return null;
    if (!main.result.pill) await showPill();
    const fit = target?.frame ? all.filter((x) => x.frameId !== 0 && x.result.frame === target.frame) : [main];
    const doc = main.documentId;
    if (fit.length !== 1) return { missing: "not_found", state: main.result.state, doc };
    return { ...fit[0].result, state: { ...fit[0].result.state, url: main.result.state.url, captcha: main.result.state.captcha || fit[0].result.state.captcha }, doc, at: fit[0].documentId };
  }
  return null;
}

/** Stops on any other site. While it loads, a page may pass through one. */
function checkSite(tab, since) {
  if (tab.status !== "complete" || Date.now() - since < 1_000) return;
  if (!here(originOf(tab.url))) throw new Stop("other_site", hostOf(tab.url));
}

/** Waits until there is exactly one control that fits and the page has come to rest. */
async function seek(target, alive) {
  const wanted = { ...target, name: real(target.name), near: real(target.near) };
  const began = Date.now();
  let [away, calm, seen, last] = [Date.now(), null, 0, null];
  for (;;) {
    const tab = await tabNow();
    if (here(originOf(tab.url))) away = Date.now();
    checkSite(tab, away);
    const got = await look(wanted);
    alive();
    if (got) {
      last = got;
      const { state } = got;
      const rest = tab.status === "complete" && state.quiet > QUIET;
      calm = rest ? calm ?? Date.now() : got.found ? calm : null;
      const waited = calm ? Date.now() - calm : 0;
      if (state.captcha && !s.passed.includes(got.doc) && (got.found || waited > SIGN / 2)) throw new Hold("person", "captcha");
      if (got.found && !got.found.disabled) {
        seen++;
        if (state.ready && got.found.still && (state.quiet > QUIET || seen > 15)) return { ...got, wanted };
      } else {
        seen = 0;
        // Signed out meanwhile, or a code is asked for.
        if (waited > SIGN && state.password) throw new Hold("person", "signin");
        if (waited > SIGN && state.code) throw new Hold("person", "code");
        if (waited > LIMIT) break;
      }
    }
    if (Date.now() - began > (calm ? LIMIT * 2 : SLOW)) break;
    await sleep(PAUSE);
    alive();
  }
  if (!last) throw new Stop("no_page", hostOf((await tabNow()).url));
  if (last.found) throw new Stop(last.found.disabled ? "disabled" : "restless", wanted.name);
  throw new Stop(last.missing, last.now ? `${wanted.name}\n${last.now}` : last.missing === "not_near" ? `${wanted.name}\n${wanted.near}` : wanted.name || t("replayNameless"));
}

const MESSAGES = { covered: "covered", disabled: "disabled", file: "not_found", not_a_field: "not_found", no_option: "no_option" };
/** Does something with the control that `seek` has left in the page. It must still be the same one. */
async function use(got, args) {
  await inPage(() => { globalThis.fnqPill?.away(); globalThis.fnqSigns?.here(); }, [], { documentIds: [got.at] });
  if (got.at !== got.doc) await inPage(() => globalThis.fnqPill?.away());
  const work = chrome.scripting.executeScript({ target: { tabId: s.tab, documentIds: [got.at] }, func: pageTool, args: [{ ref: "replay", name: got.found.expect, ...args }] })
    // A page that leaves at once may take the answer along, and then the next step shows whether it has worked.
    .then((done) => done?.[0]?.result?.error ?? null, (e) => (/no document/i.test(e.message) ? "gone" : null));
  // A question that the page opens in a window of the browser holds everything up until a person has answered it.
  return Promise.race([work, sleep(5_000).then(() => null)]);
}
/** A page that opens its next one in a new window would be blocked, because no person has clicked. It comes here instead. */
const noWindows = () => {
  const { open } = window;
  const end = () => { window.open = open; };
  window.open = (url) => { end(); if (url) location.assign(url); return window; };
  setTimeout(end, 10_000);
};

/** Tries again when the page has changed the control in between or something lies on top for a moment. */
async function act(target, alive, check, args) {
  let error = null;
  for (let n = 0; n < 12; n++) {
    const got = await seek(target, alive);
    const what = await check(got);
    if (what === "skip") return;
    const next = s.recording.steps[s.at + 1];
    if (next?.do === "wait" && next.tab) await chrome.scripting.executeScript({ target: { tabId: s.tab, documentIds: [got.at] }, func: noWindows, world: "MAIN" }).catch(() => {});
    s.base = { doc: got.doc, url: got.state.url };
    arm();
    await keep();
    alive();
    error = typeof args === "function" ? await args(got) : await use(got, args);
    alive();
    if (!error) { s.yes = null; return; }
    if (!["gone", "changed", "covered"].includes(error)) break;
    await sleep(500);
    alive();
  }
  throw new Stop(MESSAGES[error] ?? "not_found", [real(target.name), error === "no_option" ? args.text : ""].filter(Boolean).join("\n"));
}

/** Asks before a step that cannot be taken back. A yes counts for this control on this page only. */
function agree(got, form, mark) {
  const { found } = got;
  const name = form?.button || found.name;
  const why = risk({ ...found, name, form, mark });
  if (!why) return;
  if (s.yes && s.yes.doc === got.doc && s.yes.name === name) { s.confirmed = true; return; }
  s.asks = { doc: got.doc, name };
  throw new Hold("ask", why, { detail: [name, hostOf(got.state.url)].filter(Boolean).join("\n") });
}
/** A form that wants a secret which nobody has put in yet. */
function complete(form) {
  if (form?.empty) throw new Hold("person", form.empty === "password" ? "fill" : form.empty);
}

/* ---------- files ---------- */

/** The next file belongs to the step that comes, if that is a download. */
function arm(from = s.at + 1) {
  const step = s.recording.steps.slice(from).find((x) => !["wait", "person", "fill"].includes(x.do));
  if (step?.do === "download") s.catching ??= { id: null, folder: place(s.recording.folder), name: tidyName(real(step.name)) };
}
const place = (folder) => folder.split("/").map((part) => tidyName(real(part))).filter(Boolean).join("/");
const belongs = (item) => Boolean(s?.catching) && (s.catching.id === item.id || (s.catching.id === null && comesFrom(item, s.recording.sites)));
const caught = (item) => { if (belongs(item) && s.catching.id === null) { s.catching.id = item.id; keep(); } };

function onNamed(item, suggest) {
  if (loaded && !belongs(item)) return; // all other files keep their names and places
  load().then(() => suggest(nameFor(item)), () => suggest());
  return true;
}
function nameFor(item) {
  if (!belongs(item)) return undefined;
  caught(item);
  const { catching } = s;
  const own = tidyName(item.filename.split("/").at(-1)) || "file";
  const ending = /\.[a-z0-9]{1,8}$/i.exec(own)?.[0] ?? "";
  const name = catching.name ? catching.name + (catching.name.toLowerCase().endsWith(ending.toLowerCase()) ? "" : ending) : own;
  return { filename: [catching.folder, name].filter(Boolean).join("/"), conflictAction: "uniquify" };
}

/* ---------- the steps ---------- */

const fits = (texts) => { for (const text of texts) if (redact(text) !== text) throw new Hold("person", "secret", { skip: true }); };

const DO = {
  async open(step, alive) {
    const before = s.tab === null ? null : (await inPage(() => location.href))?.[0]?.documentId;
    // Right after the Mac wakes up there may be no network yet.
    for (let n = 0; ; n++) {
      if (s.tab === null) { s.tab = (await chrome.tabs.create({ url: step.url, active: s.front, ...(s.window ? { windowId: s.window } : {}) })).id; await keep(); }
      else await chrome.tabs.update(s.tab, { url: step.url });
      const [began, plain] = [Date.now(), (url) => url.split("#")[0]];
      for (let away = Date.now(); ;) {
        await sleep(PAUSE);
        alive();
        const tab = await tabNow();
        if (here(originOf(tab.url))) away = Date.now();
        checkSite(tab, away);
        const got = await look(null);
        // The same page with another place in it is not loaded anew.
        const same = got && plain(got.state.url) === plain(step.url) && tab.status === "complete" && Date.now() - began > 1_500;
        if (got?.state.ready && (got.doc !== before || same)) return;
        if (Date.now() - began > SLOW || (tab.status === "complete" && !got && Date.now() - began > 6_000)) break;
      }
      if (s.turn === null || n >= 3) throw new Stop("no_page", hostOf(step.url));
      await sleep(20_000);
      alive();
    }
  },
  async wait(step, alive) {
    const [began, base] = [Date.now(), s.base];
    if (!base) return;
    for (let away = Date.now(); ;) {
      const tab = await tabNow();
      if (here(originOf(tab.url))) away = Date.now();
      checkSite(tab, away);
      const got = await look(null);
      alive();
      if (got && (got.doc !== base.doc || got.state.url !== base.url)) { s.base = null; return; }
      if (got?.state.captcha && !s.passed.includes(got.doc)) throw new Hold("person", "captcha");
      const waited = Date.now() - began;
      if (waited > (tab.status === "complete" ? LIMIT : SLOW)) throw new Stop("no_move", step.title);
      await sleep(PAUSE);
      alive();
    }
  },
  click: (step, alive) => act(step.target, alive, (got) => { complete(got.found.form); agree(got, got.found.form, step.mark); }, { do: "click" }),
  check: (step, alive) => act(step.target, alive, (got) => { if (got.found.checked === step.on) return "skip"; agree(got, null, step.mark); }, { do: "click" }),
  enter: (step, alive) => act(step.target, alive, (got) => { complete(got.found.send); agree(got, got.found.send, step.mark); }, async (got) => {
    const done = await inPage(() => globalThis.fnqSigns.enter(), [], { documentIds: [got.at] });
    return done?.[0]?.result === false ? "gone" : null;
  }),
  type(step, alive) {
    const text = real(step.text);
    fits([text]);
    return act(step.target, alive, (got) => { if (got.found.secret) throw new Hold("person", got.found.secret === "password" ? "fill" : got.found.secret, { skip: true }); }, { do: "type", text });
  },
  choose: (step, alive) => act(step.target, alive, () => {}, { do: "type", text: real(step.text) }),
  async fill(step, alive) {
    if (await wanted("password", alive)) throw new Hold("person", "fill", { skip: true });
    // Signed in already. What belongs to the sign-in is not there either.
    const { steps } = s.recording;
    let next = s.at + 1;
    while (steps[next]?.login) next++;
    if (next > s.at + 1 && steps[next]?.do === "wait") next++;
    return next;
  },
  async person(step, alive) {
    // A code is not asked for every time.
    if (step.why === "code" && !await wanted("code", alive)) return;
    if (step.why === "captcha" && !await wanted("captcha", alive)) return;
    throw new Hold("person", step.why, { detail: step.note, skip: true });
  },
  async download(step, alive) {
    arm(s.at);
    if (step.page && s.catching.id === null) {
      const tab = await tabNow();
      checkSite(tab, 0);
      if (!here(originOf(tab.url))) throw new Stop("other_site", hostOf(tab.url));
      s.catching.id = await chrome.downloads.download({ url: tab.url }).catch((e) => { throw new Stop("download", e.message); });
    }
    let [since, bytes] = [Date.now(), -1];
    for (;;) {
      alive();
      const { id } = s.catching;
      const item = id === null ? null : (await chrome.downloads.search({ id }))[0];
      alive();
      if (item?.state === "complete") { s.files.push(item.filename.split("/").at(-1).slice(0, 300)); s.catching = null; return; }
      if (item?.state === "interrupted") throw new Stop("download", item.error ?? "");
      if (item && item.bytesReceived !== bytes) [since, bytes] = [Date.now(), item.bytesReceived];
      if (Date.now() - since > LIMIT * 2) throw new Stop(item ? "download" : "no_file", step.file);
      if (!item) { const got = await look(null); if (got?.state.captcha && !s.passed.includes(got.doc)) throw new Hold("person", "captcha"); }
      await sleep(PAUSE * 2);
    }
  },
};
/** Whether the page asks for something once it has come to rest. */
async function wanted(what, alive) {
  let calm = null;
  for (const began = Date.now(); Date.now() - began < SLOW;) {
    const tab = await tabNow();
    checkSite(tab, began);
    const got = await look(null);
    alive();
    if (got?.state[what]) return true;
    calm = got && tab.status === "complete" && got.state.quiet > QUIET ? calm ?? Date.now() : null;
    if (calm && Date.now() - calm > SIGN) return false;
    await sleep(PAUSE);
    alive();
  }
  return false;
}

/* ---------- the run ---------- */

async function go() {
  const mine = ++going;
  const alive = () => { if (mine !== going) throw HALT; };
  try {
    while (s.at < s.recording.steps.length) {
      Object.assign(s, { phase: "running", why: null, detail: "" });
      await keep();
      if (s.tab !== null) await showPill();
      alive();
      const next = await DO[s.recording.steps[s.at].do](s.recording.steps[s.at], alive);
      alive();
      s.at = next ?? s.at + 1;
    }
    await finish("done");
  } catch (e) {
    if (e === HALT || mine !== going) return;
    if (e instanceof Hold) return hold(e);
    if (!(e instanceof Stop)) console.warn("fnq:", e.code, e.message);
    await finish("failed", e instanceof Stop ? e.reason : e.code === "replay_answer" ? "no_answer" : "unknown", e instanceof Stop ? e.detail : "");
  }
}

async function hold({ phase, why, detail, skip }) {
  // Whatever the owner does now may lead to the page that the next step waits for.
  const got = s.tab === null || s.recording.steps[s.at].do === "wait" ? null : await look(null);
  if (got) s.base = { doc: got.doc, url: got.state.url };
  Object.assign(s, { phase, why, detail, skip, held: Date.now() });
  await keep();
  await showPill();
  await hands.calls(await state(), await inFront());
}
const inFront = async () => {
  const tab = s?.tab == null ? null : await chrome.tabs.get(s.tab).catch(() => null);
  return Boolean(tab?.active && (await chrome.windows.get(tab.windowId).catch(() => null))?.focused);
};

/** What the page shows about the run. */
async function showPill() {
  if (!s || s.tab === null) return;
  const { steps } = s.recording;
  const stop = { act: "stop", icon: "stop", label: t("replayStop") };
  const pill = s.phase === "running" ? { mode: "run", text: t("replayStepOf", [String(s.at + 1), String(steps.length)]), buttons: [stop] }
    : s.phase === "ask" ? { mode: "wait", text: t("replayAsksThere", s.detail.split("\n")[0]), mark: true, buttons: [stop] }
    : { mode: "wait", text: t(`replayWhy_${s.why}`) || t("replayWhy_own"), buttons: [{ act: "go", icon: "go", label: t("replayGoOn"), main: true }, stop] };
  await put(pill);
}
async function put(pill) {
  const show = (p) => (globalThis.fnqPill ? (globalThis.fnqPill.show(p), true) : false);
  if (!(await inPage(show, [pill]))?.[0]?.result) { await bring(); await inPage(show, [pill]); }
}

async function finish(result, reason = null, detail = "") {
  going++;
  const run = s;
  if (!run) return;
  let shot = null;
  if (result === "failed" && run.tab !== null) {
    shot = (await inPage(() => globalThis.fnqSigns?.sketch() ?? null))?.[0]?.result ?? null;
    if (!/^data:image\/(webp|png);base64,[A-Za-z0-9+/=]+$/.test(shot ?? "") || shot.length > 290_000) shot = null;
    await put({ mode: "bad", text: t(`replayReason_${reason}`) || t("replayReason_unknown") });
  } else if (run.tab !== null) await inPage(() => globalThis.fnqPill?.remove());
  s = null;
  await keep();
  const written = { ...entry(run), ended: Date.now(), result, reason, detail: redact(detail).slice(0, 900), shot };
  await hands.call({ op: "replay_run", run: written }).catch((e) => console.warn("fnq:", e.code, e.message));
  // Nobody asked for the tab of a schedule, and with its file it has done its work.
  if (result === "done" && !run.front && run.tab !== null) await chrome.tabs.remove(run.tab).catch(() => {});
  hands.announce();
  hands.ended({ ...written, name: run.recording.name });
}
const entry = ({ run, recording, started, turn, at, files }) => ({ id: run, recording: recording.id, started, ended: null, turn, result: "running", step: Math.min(at, recording.steps.length - 1), reason: null, detail: "", files, shot: null });

/** `turn` is the moment of the schedule that it stands for, or null when the owner has started it. */
export async function begin(recording, { answers = null, turn = null } = {}) {
  await load();
  if (s) throw coded("replay_busy");
  const { id, name, sites, steps, folder } = recording;
  const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  s = { run: crypto.randomUUID().replaceAll("-", ""), recording: { id, name, sites, steps, folder }, at: 0, phase: "running", why: null, detail: "", tab: null, window: window?.id ?? null, front: turn === null, base: null, catching: null, passed: [],
    yes: null, asks: null, confirmed: false, files: [], answers: answers ?? {}, now: Date.now(), started: Date.now(), turn, held: null };
  try { await hands.call({ op: "replay_run", run: entry(s) }); } catch (e) { s = null; throw e; }
  await keep();
  if (!await mayUse(sites)) return finish("failed", "access");
  if (questions(steps).some((q) => !Object.hasOwn(s.answers, q))) return hold({ phase: "question", why: "question", detail: "", skip: false });
  go();
}

/* ---------- the owner answers ---------- */

/** Only fnq's own page can call this. `said` belongs to the question that it showed. */
export async function agreed(run, at, said) {
  await load();
  if (s?.phase !== "ask" || s.run !== run || s.at !== at) return;
  if (said !== true) return finish("refused");
  s.yes = s.asks;
  go();
}
export async function goOn(run = s?.run) {
  await load();
  if (s?.phase !== "person" || s.run !== run) return;
  const got = await look(null);
  if (got) s.passed.push(got.doc);
  // Signed in again, the site may be anywhere. Nothing that counts has happened yet, so the way begins anew.
  if (s.why === "signin" && !s.skip && !s.confirmed) s.at = 0;
  else if (s.skip) s.at++;
  go();
}
export async function answered(run, answers) {
  await load();
  if (s?.phase !== "question" || s.run !== run) return;
  s.answers = Object.fromEntries(questions(s.recording.steps).map((q) => [q, String(answers?.[q] ?? "").slice(0, 1_000)]));
  go();
}
export async function halt() { await load(); if (s) await finish("stopped"); }
/** The tab of the run, when the pill in it speaks. */
export const runsIn = async (tabId) => { await load(); return s?.tab === tabId; };
/** fnq has filled in a login in this tab. That was the owner's own click, so the run may go on. */
export async function filled(tabId) { await load(); if (s?.tab === tabId && s.phase === "person" && s.why === "fill") await goOn(); }
/** Nobody has answered for a day, and other runs wait. */
export async function giveUp(now = Date.now()) { await load(); if (s && s.phase !== "running" && now - s.held > DAY) await finish("failed", "no_answer"); }
export const front = async () => {
  await load();
  if (s?.tab == null) return;
  const tab = await chrome.tabs.update(s.tab, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
};
export function start(lent) {
  hands = lent;
  chrome.tabs.onRemoved.addListener(async (tabId) => { await load(); if (s?.tab === tabId) await finish("failed", "tab_closed"); });
  chrome.downloads.onCreated.addListener(async (item) => { await load(); caught(item); });
  chrome.downloads.onDeterminingFilename.addListener(onNamed);
  load().catch((e) => console.warn("fnq:", e.message));
}
