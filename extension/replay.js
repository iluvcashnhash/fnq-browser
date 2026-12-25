/** The page of repeated steps: what runs right now, all recordings with their last runs, and the editor of one. */
import { confirmThat, showDialog } from "./lib/dialog.js";
import { openMenu } from "./lib/menu.js";
import { followNewTab } from "./lib/panel-page.js";
import { accessTo, originOf } from "./lib/replay/record.js";
import { asks, iconOf, tell } from "./lib/replay/tell.js";
import { preview, questions } from "./lib/replay/values.js";
import { valueField } from "./lib/replay/value-field.js";
import { next } from "./lib/replay/when.js";
import { sortable } from "./lib/sort.js";
import { attempt, el, explain, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";

const $ = (s) => document.querySelector(s);
const WAIT = 700; // a click or a key meant for something else must not answer
const lang = chrome.i18n.getUILanguage();
const { id: windowId } = await chrome.windows.getCurrent();
const ownTab = (await chrome.tabs.getCurrent())?.id ?? null; // null in the side panel

let tab = null; // what the owner looks at, and what would be recorded
let recordings = [];
let work = null; // the recording in the editor. Without an id it is a draft.
let changed = false;
let wide = null; // the step that is open in the editor
let openRuns = null; // the recording whose runs are shown

const button = (label, run, { main = false, danger = false, picture = null, ...more } = {}) =>
  el("button", { type: "button", class: `button${main ? " main" : ""}${danger ? " danger" : ""}`, onclick: attempt(run), ...more }, picture ? icon(picture) : null, label);
const square = (picture, label, run) => el("button", { type: "button", class: "square", title: label, "aria-label": label, onclick: attempt(run) }, icon(picture));
/** Has to come first in a click, because the browser asks only then. */
async function access(sites) {
  if (await chrome.permissions.request(accessTo(sites))) return true;
  toast(t("replayNoAccess"));
  return false;
}

/* ---------- right now ---------- */

let shownNow = "";
/** The part above everything else: a recording that goes on, or a run. */
async function drawNow() {
  const { draft, run } = await send({ action: "replay" });
  if (draft?.ended && !work) { edit({ id: null, rev: null, name: draft.title, sites: draft.sites, steps: draft.steps, folder: "", schedule: null }); changed = true; }
  const key = JSON.stringify([draft && !draft.ended ? draft : null, run]);
  if (key === shownNow) return;
  shownNow = key;
  $("#now").replaceChildren(...(run ? [runCard(run)] : draft && !draft.ended ? [draftCard(draft)] : []));
  $("#now .live-steps [aria-current]")?.scrollIntoView({ block: "nearest" });
  const busy = Boolean(run || (draft && !draft.ended));
  for (const n of document.querySelectorAll("[data-free]")) n.disabled = busy;
  for (const n of document.querySelectorAll("[data-idle]")) n.hidden = busy;
}

const line = (step, props = {}) => el("li", props, el("div", { class: "what" }, icon(iconOf(step)), el("span", {}, tell(step), asks(step) ? el("small", {}, t("replayWillAsk")) : null)));

function draftCard(draft) {
  const list = el("ol", { class: "steps live-steps" }, ...draft.steps.map((step, i) => line(step, i === draft.steps.length - 1 ? { "aria-current": "step" } : {})));
  return el("section", { class: "block live", data: { mode: draft.paused ? "paused" : "record" } },
    el("h2", {}, t(draft.paused ? "replayPaused" : "replayRecordingNow")),
    draft.asks ? el("div", { class: "warn" }, icon("alert"), el("div", {}, el("p", {}, t("replayNewSite", new URL(draft.asks).host)),
      button(t("replayAllow"), async () => { if (await access([draft.asks])) await send({ action: "replay_allowed" }); }))) : null,
    list,
    draft.steps.length < 2 && !draft.paused ? el("p", { class: "muted" }, t("replayRecordHint")) : null,
    el("div", { class: "row" },
      button(t("replayStop"), () => send({ action: "replay_end" }), { main: true }),
      button(t(draft.paused ? "replayResume" : "replayPause"), () => send({ action: "replay_pause", on: !draft.paused }), { picture: draft.paused ? "resume" : "pause" }),
      button(t("replayUndo"), () => send({ action: "replay_undo" }), { picture: "undo", disabled: draft.steps.length < 2 }),
      button(t("replayDiscard"), () => send({ action: "replay_drop" }), { danger: true })));
}

function runCard(run) {
  const stop = button(t("replayStop"), () => send({ action: "replay_halt" }), { danger: true });
  const look = run.tab === null || run.tab === ownTab ? null : button(t("replayShowPage"), () => send({ action: "replay_front" }));
  const steps = el("ol", { class: "steps live-steps" }, ...run.steps.map((step, i) => line(step, { class: i < run.at ? "past" : "", ...(i === run.at ? { "aria-current": "step" } : {}) })));
  const said = {
    running: () => [el("p", { class: "muted" }, t("replayStepOf", run.at + 1, run.steps.length)), steps, el("div", { class: "row" }, stop, look)],
    ask: () => {
      const [name, place] = run.detail.split("\n");
      const answers = [["replayYes", true], ["replayNo", false]].map(([label, yes]) => button(t(label), async () => {
        for (const b of answers) b.disabled = true;
        await send({ action: "replay_agree", run: run.run, at: run.at, yes });
      }, { main: yes, disabled: true }));
      setTimeout(() => { for (const b of answers) b.disabled = false; }, WAIT);
      return [el("p", { class: "asking" }, name ? t("replayMay", name) : t("replayMayNameless")), el("p", { class: "muted" }, [t(`replayAskWhy_${run.why}`), place].filter(Boolean).join(" · ")),
        el("div", { class: "row" }, ...answers, look), steps];
    },
    person: () => [el("p", { class: "asking" }, t(`replayWhy_${run.why}`)), run.detail ? el("p", {}, run.detail) : null,
      ["fill", "signin"].includes(run.why) ? loginsFor(run) : null,
      el("div", { class: "row" }, look, button(t("replayGoOn"), () => send({ action: "replay_go", run: run.run }), { main: true }), stop), steps],
    question: () => [questionForm(run.questions, t("replayGoOn"), (answers) => send({ action: "replay_answer", run: run.run, answers })), el("div", { class: "row" }, stop)],
  }[run.phase]();
  return el("section", { class: "block live", data: { mode: run.phase === "running" ? "run" : "wait" } }, el("h2", {}, run.name), ...said.filter(Boolean));
}

const questionForm = (all, ok, done) => el("form", { class: "steps", onsubmit: attempt(async (e) => {
  e.preventDefault();
  const typed = new FormData(e.target);
  await done(Object.fromEntries(all.map((q, i) => [q, typed.get(`q${i}`)])));
}) }, ...all.map((q, i) => el("label", { class: "field" }, q, el("input", { name: `q${i}`, required: true, maxLength: 1000, autocomplete: "off" }))), el("div", { class: "row end" }, el("button", { class: "button main" }, ok)));

/** Logins of the vault for the site of the run. Each is filled in only by a click here. */
function loginsFor(run) {
  const box = el("div", { class: "steps" });
  const bare = (origin) => origin.replace("://www.", "://");
  (async () => {
    const status = await host("vault_status");
    if (!status.exists) return;
    if (!status.unlocked) return box.replaceChildren(button(t("replayOpenVault"), async () => {
      if (status.touch) await host("vault_unlock");
      else return location.assign("vault.html");
      shownNow = "";
      await drawNow();
    }, { picture: "lock" }));
    const { url } = await chrome.tabs.get(run.tab);
    const site = originOf(url);
    const items = [];
    for (let offset = 0; offset !== null;) { const page = await host("vault_list", { offset }); items.push(...page.items); offset = page.next; }
    const mine = items.filter((i) => i.kind === "login" && !i.trashed && site && i.sites.some((s) => bare(s) === bare(site)));
    box.replaceChildren(...mine.map((i) => button(t("replayFillWith", i.detail || i.title), () => send({ action: "fill", tabId: run.tab, id: i.id }), { picture: "key" })));
  })().catch((e) => console.warn("fnq:", e.code, e.message));
  return box;
}

/* ---------- the list ---------- */

const moment = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const RESULTS = { done: "good", failed: "bad", broken: "bad" };
const reason = (run) => (run.result === "failed" ? chrome.i18n.getMessage(`replayReason_${run.reason}`) || t("replayReason_unknown") : "");
const resultOf = (run) => el("span", { class: RESULTS[run.result] ?? "" }, t(`replayResult_${run.result}`));

async function load() {
  if (work) return;
  try {
    recordings = await send({ action: "replay_list" });
    if (!work) drawList();
  } catch (e) { $("#view").replaceChildren(el("p", { class: "notice" }, explain(e))); }
}

function drawList() {
  const site = originOf(tab?.url);
  const start = button(site ? t("replayRecord", new URL(site).host) : t("replayRecordAny"), async () => {
    if (await access([site])) { await send({ action: "replay_record", tabId: tab.id }); await chrome.tabs.update(tab.id, { active: true }); }
  }, { main: true, picture: "record", id: "record", disabled: !site });
  $("#view").replaceChildren(
    el("p", { class: "muted", data: { idle: "" } }, t("replayAbout")), el("div", { class: "row", data: { idle: "" } }, start),
    site ? "" : el("p", { class: "muted", data: { idle: "" } }, t("replayNoPage")),
    ...recordings.map(item));
  shownNow = "";
  drawNow().catch((e) => console.warn("fnq:", e.code, e.message));
}

function item(r) {
  const [last] = r.runs;
  const when = r.schedule ? t("replayNext", moment.format(next(r.schedule, Date.now()))) : t("replayByHand");
  const go = square("play", t("replayStart", r.name), () => run(r));
  go.dataset.free = "";
  return el("section", { class: "block item", data: { id: r.id } },
    el("div", { class: "line" },
      el("button", { type: "button", class: "title", onclick: () => edit(r) }, el("b", {}, r.name), el("small", {}, when)), go,
      square("more", t("replayMore", r.name), (e) => openMenu(e.currentTarget ?? e.target.closest("button"), [
        { icon: "pencil", label: t("replayEdit"), run: () => edit(r) }, null, { icon: "trash", label: t("replayRemove"), danger: true, run: () => remove(r) }]))),
    last ? el("details", { open: openRuns === r.id, ontoggle: (e) => { if (e.target.open) openRuns = r.id; else if (openRuns === r.id) openRuns = null; } },
      el("summary", {}, resultOf(last), ` · ${moment.format(last.ended ?? last.started)}`), el("ul", { class: "runs" }, ...r.runs.map((one) => runLine(r, one)))) : el("p", { class: "muted" }, t("replayNever")));
}

function runLine(r, run) {
  const [what, more] = run.detail.split("\n");
  const at = r.steps[run.step];
  const row = el("li", {}, el("span", {}, resultOf(run), ` · ${moment.format(run.started)}${run.turn === null ? "" : ` · ${t("replayBySchedule")}`}`),
    ...(run.result === "failed" ? [el("span", {}, reason(run)), what ? el("small", {}, run.reason === "renamed" && more ? t("replayWasNow", what, more) : [what, more].filter(Boolean).join(" · ")) : null] : []),
    run.result !== "done" && run.result !== "running" && at ? el("small", {}, t("replayAtStep", run.step + 1, tell(at))) : null,
    run.files.length ? el("small", {}, t("replayGot", run.files.join(", "))) : null);
  if (run.shot) row.append(button(t("replayPicture"), async (e) => {
    const link = e.target.closest("button");
    const { shot } = await send({ action: "replay_shot", run: run.id });
    link.replaceWith(el("img", { alt: t("replayPicture"), src: pictureOf(shot) }));
  }, { picture: "picture" }));
  return row;
}
function pictureOf(address) {
  const [, type, data] = /^data:(image\/(?:webp|png));base64,([A-Za-z0-9+/=]+)$/.exec(address);
  return URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type }));
}

const remove = (r) => confirmThat({ title: t("replayRemove"), text: t("replayRemoveText", r.name), ok: t("replayRemoveYes"), run: async () => { await send({ action: "replay_remove", id: r.id }); } });

async function run(r) {
  if (!await access(r.sites)) return;
  const all = questions(r.steps);
  const begin = async (answers) => { await send({ action: "replay_start", id: r.id, answers }); };
  if (!all.length) return begin({});
  const dialog = el("dialog", { id: "ask" }, el("h2", {}, r.name), questionForm(all, t("replayBegin"), async (answers) => { dialog.close(); await begin(answers); }));
  showDialog(dialog).querySelector("input").focus();
}

/* ---------- the editor ---------- */

function edit(recording) {
  work = structuredClone({ id: recording.id, rev: recording.rev, name: recording.name, sites: recording.sites, steps: recording.steps, folder: recording.folder, schedule: recording.schedule });
  for (const step of work.steps) step.key = crypto.randomUUID();
  [changed, wide] = [false, null];
  drawEditor();
  if (!work.id) $("#name").select();
}
const touch = () => { changed = true; };
function drawEditor() {
  const steps = el("ol", { class: "steps", id: "steps" });
  const parts = el("div", { id: "rest", class: "steps" });
  $("#view").replaceChildren(el("section", { class: "block" },
    el("label", { class: "field" }, t("replayName"), el("input", { id: "name", value: work.name, maxLength: 120, autocomplete: "off", oninput: (e) => { work.name = e.target.value; touch(); } }))),
  el("section", { class: "block" }, el("h2", {}, t("replaySteps")), steps),
  parts,
  el("div", { class: "row end" },
    work.id ? button(t("cancel"), leave) : button(t("replayDiscard"), () => confirmThat({ title: t("replayDiscard"), text: t("replayDiscardText"), ok: t("replayDiscard"), run: async () => { await send({ action: "replay_drop" }); close(); } }), { danger: true }),
    button(t("save"), save, { main: true, id: "save" })));
  sortable(steps, (order) => { move(order.map((key) => work.steps.find((s) => s.key === key))); }, () => wide === null);
  drawSteps();
  drawRest();
}
function move(order) {
  if (order[0].do !== "open") toast(t("replayFirstOpen"));
  else { work.steps = order; touch(); }
  drawSteps();
}
/** After a change of the order the focus stays with the step. */
function shift(step, by) {
  const at = work.steps.indexOf(step);
  if (at + by < 0 || at + by >= work.steps.length) return;
  const order = [...work.steps];
  order.splice(at, 1);
  order.splice(at + by, 0, step);
  move(order);
  $(`#steps [data-id="${step.key}"] .what`).focus();
}

function drawSteps() {
  $("#steps").replaceChildren(...work.steps.map((step) => {
    const open = wide === step.key;
    const fields = FIELDS[step.do];
    const why = asks(step);
    const what = el("button", { type: "button", class: "what", "aria-expanded": open, title: t("replayMoveHint"), onclick: () => { wide = open || !fields ? null : step.key; drawSteps(); $(`#steps [data-id="${step.key}"] .what`).focus(); },
      onkeydown: (e) => { if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); shift(step, e.key === "ArrowUp" ? -1 : 1); } } },
    icon(iconOf(step)), el("span", {}, tell(step), why ? el("small", {}, t("replayWillAsk")) : null));
    const more = square("more", t("replayMore", tell(step)), (e) => openMenu(e.target.closest("button"), [
      { icon: "up", label: t("replayUp"), run: () => shift(step, -1) }, { icon: "down", label: t("replayDown"), run: () => shift(step, 1) },
      { icon: "hand", label: t("replayAddWait"), run: () => { const own = { do: "person", why: "own", note: "", key: crypto.randomUUID() }; work.steps.splice(work.steps.indexOf(step) + 1, 0, own); wide = own.key; touch(); drawSteps(); } },
      null, { icon: "trash", label: t("replayRemoveStep"), danger: true, run: () => { const rest = work.steps.filter((s) => s !== step); if (rest[0]?.do !== "open") return toast(t("replayFirstOpen")); work.steps = rest; touch(); drawSteps(); drawRest(); } }]));
    return el("li", { class: open ? "wide" : "", draggable: wide === null, data: { id: step.key } }, el("div", { class: "line" }, what, more), open ? el("div", { class: "more" }, ...fields(step).filter(Boolean)) : null);
  }));
}
const relabel = (step) => { const li = $(`#steps [data-id="${step.key}"]`); if (li) li.querySelector(".what > span").firstChild.data = tell(step); };

const valueOf = (step, object, key, label, more = {}) => valueField({ label, value: object[key], change: (text) => { if (object[key] === text) return; object[key] = text; touch(); relabel(step); }, ...more });
/** How the control is found again, and whether fnq asks before it. */
const control = (step) => {
  const { target } = step;
  return [
    valueOf(step, target, "name", t("replayControlName"), { max: 160 }),
    target.of > 1 && target.signs.pick !== "first" ? valueOf(step, target, "near", t("replayControlNear"), { max: 80 }) : null,
    target.of > 1 ? el("label", { class: "tick" }, el("input", { type: "checkbox", checked: target.signs.pick === "first", onchange: (e) => { if (e.target.checked) target.signs.pick = "first"; else delete target.signs.pick; touch(); drawSteps(); } }), t("replayFirstOne")) : null,
  ];
};
function asking(step) {
  const [plain, marked] = [asks(step, null), asks(step, "calm")];
  // What pays, sends or deletes asks always, and so does what has no name.
  if (marked) return el("p", { class: "muted" }, t(`replayAskWhy_${marked}`));
  return el("label", { class: "tick" }, el("input", { type: "checkbox", checked: Boolean(asks(step)), onchange: (e) => { step.mark = plain ? (e.target.checked ? null : "calm") : e.target.checked ? "ask" : null; touch(); drawSteps(); } }), t("replayAskFirst"));
}
const FIELDS = {
  open: (step) => [el("label", { class: "field" }, t("replayAddress"), el("input", { type: "url", value: step.url, autocomplete: "off", onchange: (e) => {
    const site = originOf(e.target.value);
    if (!work.sites.includes(site)) { e.target.value = step.url; return toast(t("replayOtherSite", work.sites.map((s) => new URL(s).host).join(", "))); }
    step.url = e.target.value;
    touch();
    relabel(step);
  } }))],
  click: (step) => [...control(step), asking(step)],
  check: (step) => [...control(step), asking(step)],
  enter: (step) => [...control(step), asking(step)],
  type: (step) => [valueOf(step, step, "text", t("replayText")), ...control(step)],
  choose: (step) => [valueOf(step, step, "text", t("replayChoice")), ...control(step)],
  download: (step) => [valueOf(step, step, "name", t("replayFileName"), { file: true, hint: step.file, max: 120 })],
  person: (step) => [el("label", { class: "field" }, t("replayNote"), el("input", { value: step.note, maxLength: 160, autocomplete: "off", oninput: (e) => { step.note = e.target.value; touch(); relabel(step); } }))],
};

/** Where files go, and when it repeats by itself. */
function drawRest() {
  const files = work.steps.some((s) => s.do === "download");
  const { schedule } = work;
  const pick = (id, label, options, value, change) => el("select", { id, "aria-label": label, onchange: (e) => { change(e.target.value); touch(); drawRest(); $(`#${id}`)?.focus(); } }, ...options.map(([v, text]) => el("option", { value: v, selected: String(v) === String(value) }, text)));
  const days = Array.from({ length: 7 }, (_, i) => [(i + 1) % 7, new Intl.DateTimeFormat(lang, { weekday: "long" }).format(new Date(2024, 0, 1 + i))]); // the first of January 2024 was a Monday
  const every = pick("every", t("replaySchedule"), ["", "day", "week", "month"].map((e) => [e, t(`replayEvery_${e || "never"}`)]), schedule?.every ?? "", (e) => { work.schedule = e ? { every: e, on: e === "day" ? 0 : 1, at: schedule?.at ?? "09:00" } : null; });
  $("#rest").replaceChildren(
    files ? el("section", { class: "block" }, valueField({ label: t("replayFolder"), value: work.folder, file: true, ask: false, max: 120, hint: t("replayFolderHint"), change: (text) => { if (work.folder !== text) { work.folder = text; touch(); } } })) : "",
    el("section", { class: "block" }, el("div", { class: "field" }, el("span", {}, t("replaySchedule")), el("div", { class: "when" }, every,
      schedule?.every === "week" ? pick("on", t("replayDay"), days, schedule.on, (v) => { schedule.on = Number(v); }) : null,
      schedule?.every === "month" ? pick("on", t("replayDay"), Array.from({ length: 31 }, (_, i) => [i + 1, t("replayDayOf", i + 1)]), schedule.on, (v) => { schedule.on = Number(v); }) : null,
      schedule ? el("input", { id: "at", type: "time", required: true, value: schedule.at, "aria-label": t("replayTime"), onchange: (e) => { if (e.target.value) { schedule.at = e.target.value.slice(0, 5); touch(); } } }) : null)),
    schedule ? el("p", { class: "muted" }, t("replayScheduleNote")) : null));
}

async function save() {
  const { id, rev, name, sites, folder, schedule } = work;
  if (!name.trim()) { toast(t("replayNoName")); return $("#name").focus(); }
  const recording = { id, rev, name: name.trim(), sites, steps: work.steps.map(({ key: _, ...step }) => step), folder: folder.split("/").map((p) => p.trim()).filter(Boolean).join("/"), schedule };
  await send(id ? { action: "replay_save", recording } : { action: "replay_keep", recording });
  close();
  toast(t("replaySaved"));
}
function close() { [work, changed] = [null, false]; load(); }
function leave() {
  if (!changed) return close();
  confirmThat({ title: t("replayLeave"), text: t("replayLeaveText"), ok: t("replayLeaveYes"), run: close });
}

/* ---------- following the browser ---------- */

async function follow() {
  const [now] = await chrome.tabs.query({ windowId, active: true });
  // Opened in a tab, this page records the one that was looked at before.
  tab = now?.id === ownTab ? (await chrome.tabs.query({ windowId })).filter((x) => originOf(x.url)).sort((a, b) => b.lastAccessed - a.lastAccessed)[0] ?? null : now;
  if (!work) drawList();
}
chrome.tabs.onActivated.addListener((e) => { if (e.windowId === windowId) follow(); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab?.id && change.url) follow(); });
$("#back").addEventListener("click", () => { if (work?.id) leave(); else location.assign("panel.html"); });
let again;
onEvent((event) => {
  if (event !== "replay") return;
  drawNow().catch((e) => console.warn("fnq:", e.code, e.message));
  clearTimeout(again);
  again = setTimeout(load, 150);
});

translate();
followNewTab();
await follow();
load();
