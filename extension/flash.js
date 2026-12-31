/**
 * Flashcards: the sets, the cards of one set, and repeating them: a question, its answer, and how well it was known.
 * The address says what is shown: nothing for all sets, `#set=id` for one, `#go=all` or `#go=id,id` for repeating,
 * and `#learn=…` for learning, which is in lib/flash/learn.js.
 */
import { attempt, el, explain, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { inline, markdown } from "./lib/markdown.js";
import { askName, showDialog } from "./lib/dialog.js";
import { openMenu } from "./lib/menu.js";
import { pause, today } from "./lib/flash/day.js";
import { dayOf } from "./lib/goal.js";
import { editFlash } from "./lib/flash/edit.js";
import { allFlashes } from "./lib/flash/make.js";
import { chance, loadSets, nameOf, setField } from "./lib/flash/sets.js";
import { startLearning } from "./lib/flash/learn.js";
import { shuffled } from "./lib/flash/plan.js";
import { command } from "./lib/system.js";

const $ = (s) => document.querySelector(s);
const GRADES = [["again", "red"], ["hard", "orange"], ["good", "green"], ["easy", "blue"]];
translate();

let sets = []; // as the host counts them
let waiting = 0; // cards for today in all of them
let turn = 0; // grows with every change of the address
let place = {}; // what is shown: `set`, `go` or `learn`, or none of them for all sets
let mode = (await chrome.storage.local.get("flashMode")).flashMode ?? "learn"; // what the buttons of the sets begin: `learn` or `go`
let stopLearning = null;
const setWith = (id) => sets.find((s) => s.id === id);
const setOf = (flash) => flash.set ?? "";
const begin = (ids, how = mode) => { location.hash = `${how}=${ids === "all" ? ids : ids.map(encodeURIComponent).join(",")}`; };

const count = async () => { ({ sets, today: waiting } = await loadSets()); };

/** Shows what the address asks for. */
async function open() {
  const asked = /^#(set|go|learn)=(.*)$/.exec(location.hash);
  const next = asked ? { [asked[1]]: asked[2] } : {};
  const mine = ++turn;
  field.value = ""; // before the wait, or it would take away what is typed meanwhile
  await count();
  if (mine !== turn) return;
  stopLearning?.();
  stopLearning = null;
  place = next;
  marked.clear();
  const learning = "learn" in place;
  const asking = "go" in place || learning;
  if (asking) {
    const ids = place.go ?? place.learn;
    chosen = ids === "all" ? null : ids.split(",").map(decodeURIComponent).filter(setWith);
    if (chosen && !chosen.length) return location.replace("#");
    // One number for the whole sitting, so that an answer does not shuffle the rest again.
    mix = !chosen || chosen.length > 1 ? crypto.getRandomValues(new Uint32Array(1))[0] : null;
    [more, practice] = [0, null];
    past.length = 0;
  } else if ("set" in place && !setWith(place.set)) return location.replace("#");
  const name = asking ? (chosen ? chosen.map((id) => nameOf(setWith(id))).join(" + ") : t("flashAllSets")) : "set" in place ? nameOf(setWith(place.set)) : t("flashcards");
  $("h1").textContent = $("h1").title = name;
  document.title = `${name} · fnq`;
  [$("#ask").hidden, $("#learn").hidden, $("#list").hidden] = [!asking || learning, !learning, asking];
  $("#undo").hidden = !asking || learning;
  $("#new").hidden = learning;
  $("#start").hidden = $("#learn-set").hidden = !("set" in place);
  $("#sets").hidden = !asking && !("set" in place);
  $("#mixes").hidden = $("#modes").hidden = $("#set-new").hidden = "set" in place;
  if (learning) await learn(mine); else if (asking) await load(); else await list();
}

async function learn(mine) {
  $("#left").textContent = "";
  const cards = await allFlashes();
  if (mine !== turn) return;
  const stop = await startLearning({
    box: $("#learn"), key: place.learn, cards, chosen: (f) => !chosen || chosen.includes(setOf(f)), sets: sets.filter((s) => !chosen || chosen.includes(s.id)),
    nameOf: mix === null ? null : (f) => nameOf(setWith(setOf(f)) ?? {}),
    leave: () => { location.hash = ""; }, repeat: () => begin(chosen ?? "all", "go"),
  });
  if (mine === turn) stopLearning = stop; else stop();
}

/* ---------- repeating ---------- */

let chosen = null; // ids of the sets that are repeated, or nothing for all
let mix = null;
let now = null; // the flashcard that is asked
let state = null;
let shown = false; // the answer is there
let more = 0; // new cards beyond the usual number
let practice = null; // cards of a round that the schedule does not count
let busy = false;
const past = []; // cards as they were before their answers

/** Only what the host keeps, without what it adds for this page. */
const plain = ({ at, next, ...flash }) => flash;

async function load() {
  if (practice?.length) now = practice[0];
  else {
    practice = null;
    const mine = turn;
    const answer = await host("flash_due", { ...today(), more, sets: chosen, mix });
    if (mine !== turn) return; // something else is shown meanwhile
    state = answer;
    // A forgotten card is asked again after the others.
    now = state.flashes.toSorted((a, b) => (a.due > Date.now()) - (b.due > Date.now()))[0] ?? null;
  }
  shown = false;
  draw();
}

function draw() {
  $("#left").textContent = practice ? t("flashPracticeLeft", practice.length) : now ? t("flashToday", state.count) : "";
  $("#undo").disabled = Boolean(practice) || !past.length;
  $("#ask").replaceChildren(...(now ? question() : [ending()]));
  $("#ask .reveal, #ask .grades [data-color=green], #ask .done button")?.focus({ preventScroll: true });
}

const grades = () => GRADES.map(([name, color], i) => ({ name, color, value: i + 1 })).filter(({ value }) => !practice || value % 2);
function question() {
  const { at } = now;
  const from = at ? el("a", { class: "from", href: boardUrl(at.folder, now.card), title: t("flashFrom") }, icon("board"), el("span", { class: "ellipsis" }, at.title || t("openBoard"))) : el("span");
  const set = mix === null ? null : el("span", { class: "of ellipsis" }, nameOf(setWith(setOf(now)) ?? {}));
  return [el("article", { class: "flash" }, el("div", { class: "top" }, set, from, el("span", { class: "row" }, ...tools(now))),
    el("div", { class: "side front" }, ...markdown(now.front)), shown ? el("div", { class: "side back" }, ...markdown(now.back)) : null),
  shown ? el("div", { class: "grades" }, ...grades().map(({ name, color, value }) => el("button", { data: { color }, onclick: () => grade(value) }, el("b", {}, t(`flash_${name}`)), practice ? null : el("small", {}, pause(now.next[value - 1])))))
    : el("button", { class: "button main reveal", onclick: reveal }, t("flashShow"))];
}

const tools = (flash) => [
  el("button", { class: "square star", title: t(flash.star ? "flashUnstar" : "flashStar"), "aria-label": t(flash.star ? "flashUnstar" : "flashStar"), "aria-pressed": Boolean(flash.star), onclick: attempt((e) => mark(flash, e.currentTarget)) }, icon("star")),
  el("button", { class: "square", title: t("flashEdit"), "aria-label": t("flashEdit"), onclick: () => change(flash) }, icon("pen")),
  el("button", { class: "square", title: t("flashRemove"), "aria-label": t("flashRemove"), onclick: attempt(() => remove(flash)) }, icon("trash")),
];

async function mark(flash, button) {
  const { star = false } = await host("flash_star", { id: flash.id, on: !flash.star });
  for (const card of [flash, ...past.filter((p) => p.id === flash.id)]) card.star = star;
  button.setAttribute("aria-pressed", star);
  button.title = button.ariaLabel = t(star ? "flashUnstar" : "flashStar");
}

function ending() {
  if (!state.all) return nothing();
  const later = state.later && new Date(state.later).toLocaleDateString(chrome.i18n.getUILanguage(), { weekday: "long", day: "numeric", month: "long" });
  return el("div", { class: "done" }, icon("check"), el("h2", {}, t("flashDone")),
    later ? el("p", { class: "muted" }, t("flashNext", later)) : null,
    state.waiting ? el("p", { class: "muted" }, t("flashWaiting", state.waiting)) : null,
    el("div", { class: "row" },
      state.waiting ? el("button", { class: "button main", onclick: attempt(async () => { more += 20; await load(); }) }, t("flashMore", Math.min(20, state.waiting))) : null,
      el("button", { class: "button", id: "practice", title: t("flashPracticeNote"), onclick: attempt(async () => { practice = shuffled((await allFlashes()).filter((f) => !chosen || chosen.includes(setOf(f)))); await load(); }) }, t("flashPractice"))),
    el("p", { class: "muted" }, t("flashPracticeNote")));
}
const nothing = () => el("div", { class: "done" }, icon("flash"), el("h2", {}, t("flashEmpty")), el("p", { class: "muted" }, t("flashEmptyHow")),
  el("button", { class: "button main", onclick: attempt(async () => send({ action: "board", windowId: (await chrome.windows.getCurrent()).id })) }, t("openBoard")));

const boardUrl = (folder, card) => `board.html?${new URLSearchParams({ ...(folder ? { folder } : {}), card })}`;
function reveal() { shown = true; draw(); }

/** The local part may be older than this page until fnq is started anew, and then it does not count answers yet. */
const answered = (id, value) => host("flash_grade", { id, grade: value, day: dayOf() }).catch((e) => {
  if (!e.message.includes("unknown field")) throw e;
  return host("flash_grade", { id, grade: value });
});
const grade = attempt(async (value) => {
  if (busy) return; // a second press would answer the next card
  busy = true;
  try {
    if (practice) {
      const [card] = practice.splice(0, 1);
      if (value === 1) practice.push(card);
    } else {
      const before = plain(now);
      await answered(now.id, value);
      past.push(before);
    }
    await load();
  } finally { busy = false; }
});
const undo = attempt(async () => {
  if (busy || practice || !past.length) return;
  busy = true;
  try {
    const flash = past.at(-1);
    await host("flash_put", { flash });
    past.pop();
    await load();
    // The card that was answered by mistake is the one to go on with.
    now = state.flashes.find((f) => f.id === flash.id) ?? now;
    draw();
  } finally { busy = false; }
});
async function again() {
  if ("learn" in place) return;
  if ("go" in place) return load();
  await count();
  if ("set" in place && !setWith(place.set)) location.hash = ""; // its last card went to another set
  else await list();
}

const change = (flash) => editFlash({ ...flash, set: setOf(flash) }, sets, async (front, back, target) => {
  const kept = await host("flash_edit", { id: flash.id, front, back });
  if (target && target.id !== setOf(flash)) kept.set = (await host("flash_move", { ids: [flash.id], set: target })).set;
  // Taking an answer back must not bring the old text back.
  for (const card of [flash, ...past.filter((p) => p.id === flash.id)]) Object.assign(card, { front, back, set: kept.set });
  if ("go" in place) { await count(); draw(); } else await again();
});
async function remove(flash) {
  const gone = await host("flash_remove", { id: flash.id });
  const round = practice;
  for (const list of [past, practice ?? []]) for (let i = list.length; i--;) if (list[i].id === flash.id) list.splice(i, 1);
  marked.delete(flash.id);
  await again();
  toast(t("flashRemoved"), { label: t("undo"), run: attempt(async () => {
    await host("flash_put", { flash: gone });
    if (practice && practice === round) practice.unshift(flash);
    await again();
  }) });
}

/* ---------- the sets, and the cards of one ---------- */

const field = $("#list input");
const picked = new Set(); // sets for a mix
const marked = new Set(); // cards that will move to another set
let flashes = null;

async function list() {
  flashes = "set" in place || field.value.trim() ? await allFlashes() : null;
  for (const id of picked) if (!setWith(id)) picked.delete(id);
  rows();
}
function rows() {
  const all = !("set" in place);
  const typed = field.value.trim();
  const empty = all && !sets.length;
  if (all) { modes(); mixes(); }
  field.hidden = empty;
  $("#left").textContent = empty || (all && mode === "learn") ? "" : t("flashToday", all ? waiting : setWith(place.set).today);
  $("#rows").replaceChildren(...(all && !typed ? shelf() : found(typed)));
  bar();
}
function shelf() {
  if (!sets.length) return [nothing()];
  return sets.map((s) => {
    const name = nameOf(s);
    return el("div", { class: "set" },
      el("input", { type: "checkbox", checked: picked.has(s.id), disabled: !s.count, title: t("flashPick"), "aria-label": `${t("flashPick")}: ${name}`, onchange: (e) => { if (e.target.checked) picked.add(s.id); else picked.delete(s.id); mixes(); } }),
      el("a", { href: `#set=${s.id}` }, el("b", { class: "ellipsis" }, name), el("small", {}, t("flashSetCount", s.count), mode === "learn" && s.exam ? ` · ${t("learnExamOn", new Date(`${s.exam}T00:00`).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "long" }))}` : "")),
      mode === "learn" ? (s.count ? el("small", { class: s.learned === s.count ? "today" : "" }, t("learnDone", s.learned, s.count)) : el("span"))
        : s.today ? el("small", { class: "today" }, t("flashSetToday", s.today)) : el("span"),
      el("button", { class: "button", disabled: !s.count, "aria-label": `${t(mode === "learn" ? "learnStart" : "flashStart")}: ${name}`, onclick: () => begin([s.id]) }, t(mode === "learn" ? "learnStart" : "flashStart")),
      s.id ? el("button", { class: "square", title: t("more"), "aria-label": `${t("more")}: ${name}`, onclick: (e) => openMenu(e.currentTarget, [
        { label: t("rename"), icon: "pen", run: () => rename(s) },
        { label: t("flashSetRemove"), icon: "trash", danger: true, run: attempt(() => removeSet(s)) },
      ]) }, icon("more")) : el("span"));
  });
}

/** Learning until all is known, or repeating what is due today. */
function modes() {
  $("#modes").hidden = !sets.length;
  $("#modes").setAttribute("aria-label", t("flashModes"));
  $("#modes").replaceChildren(...[["learn", "learnMode", "learnModeAbout"], ["go", "goMode", "goModeAbout"]].map(([name, label, about]) =>
    el("button", { role: "radio", "aria-checked": String(mode === name), data: { mode: name }, onclick: () => {
      mode = name;
      chrome.storage.local.set({ flashMode: name });
      rows();
      $(`#modes [data-mode=${name}]`).focus();
    } }, el("b", {}, t(label)), el("small", {}, t(about)))));
}

function mixes() {
  const full = sets.filter((s) => s.count);
  const chosen = full.filter((s) => picked.has(s.id));
  const few = full.length < 2;
  const tile = (id, picture, label, hint, off, run) => el("button", { id, disabled: off, onclick: run }, icon(picture), el("span", {}, el("b", {}, t(label)), el("small", {}, hint)));
  $("#mixes").hidden = !full.length;
  $("#mixes").replaceChildren(
    tile("mix-all", "shuffle", "flashMixAll", t("flashMixAllHint"), false, () => begin("all")),
    tile("mix-chosen", "check", "flashMixChosen", few ? t("flashMixNeed") : chosen.length ? t("flashChosen", chosen.length) : t("flashMixChosenHint"), chosen.length < 2, () => begin(chosen.map((s) => s.id))),
    tile("mix-chance", "dice", "flashMixChance", few ? t("flashMixNeed") : t("flashMixChanceHint"), few, () => begin(chance(full).map((s) => s.id))));
}

const taken = (name, but) => sets.some((s) => s.id && s.id !== but && s.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
/** Keeps the dialog open if another set has the name. */
const free = (name, but) => { if (taken(name, but)) throw Object.assign(new Error("name"), { code: "flash_set_there" }); };
const rename = (s) => askName({ title: "rename", label: "flashSetName", name: s.name, save: async (name) => { free(name, s.id); await host("flash_set_name", { id: s.id, name }); await again(); } });
async function removeSet(s) {
  await host("flash_set_remove", { id: s.id });
  picked.delete(s.id);
  await again();
  toast(t("flashSetRemoved", s.name), { label: t("undo"), run: attempt(async () => { await host("flash_set_restore", { id: s.id }); await again(); }) });
}

/** The cards of this set, or of all of them, that have the words. */
let visible = [];
function found(typed) {
  const wanted = typed.toLocaleLowerCase().split(/\s+/);
  const here = flashes.filter((f) => !("set" in place) || setOf(f) === place.set);
  visible = here.filter((f) => wanted.every((w) => `${f.front} ${f.back} ${f.at?.title ?? ""}`.toLocaleLowerCase().includes(w))).slice(0, 500);
  const { until } = today();
  if (!visible.length) return [el("p", { class: "muted" }, t(here.length ? "nothingFound" : "flashSetEmpty"))];
  return visible.map((f) => el("div", { class: "entry" },
    el("input", { type: "checkbox", checked: marked.has(f.id), title: t("flashPick"), "aria-label": `${t("flashPick")}: ${f.front}`, onchange: (e) => { if (e.target.checked) marked.add(f.id); else marked.delete(f.id); bar(); } }),
    el("span", {}, el("b", {}, ...inline(f.front)), el("div", { class: "muted" }, ...inline(f.back)), "set" in place ? null : el("small", {}, nameOf(setWith(setOf(f)) ?? {}))),
    el("small", {}, f.first === null ? t("flashFresh") : f.due <= until ? t("today") : new Date(f.due).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "short", year: "numeric" })), ...tools(f)));
}

function bar() {
  $("#marked").hidden = !marked.size;
  $("#marked").replaceChildren(el("b", {}, t("flashChosen", marked.size)), el("span", { class: "space" }),
    el("button", { class: "button", onclick: () => { for (const f of visible) marked.add(f.id); rows(); } }, t("flashPickAll")),
    el("button", { class: "button", onclick: () => { marked.clear(); rows(); } }, t("flashPickNone")),
    el("button", { class: "button main", id: "move", onclick: move }, t("flashMove")));
}
function move() {
  const into = setField(sets.filter((s) => s.id && s.id !== place.set));
  const dialog = el("dialog", { id: "flash-move" }, el("h2", {}, t("flashMove")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    const set = into.read();
    if (set.name === "") return into.node.querySelector("input").focus();
    const ids = [...marked];
    await host("flash_move", { ids, set });
    dialog.close();
    marked.clear();
    await again();
    toast(t("flashMoved", ids.length));
  }) }, into.node, el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main", id: "save" }, t("flashMove")))));
  showDialog(dialog);
}

field.addEventListener("input", attempt(async () => {
  if (field.value.trim() && !flashes) flashes = await allFlashes();
  if (!("set" in place)) marked.clear();
  rows();
}));
$("#set-new").addEventListener("click", () => askName({ title: "flashSetNew", label: "flashSetName", save: async (name) => { free(name); await host("flash_set_add", { name }); await again(); } }));
$("#start").addEventListener("click", () => begin([place.set], "go"));
$("#learn-set").addEventListener("click", () => begin([place.set], "learn"));
$("#sets").addEventListener("click", () => { location.hash = ""; });
$("#new").addEventListener("click", () => {
  const near = "set" in place ? place.set : chosen?.length === 1 && "go" in place ? chosen[0] : sets.find((s) => s.id)?.id;
  editFlash({ set: near }, sets, async (front, back, set) => {
    await host("flash_add", { board: null, cards: [{ card: null, front, back }], seen: [], set });
    await again();
  });
});
$("#undo").addEventListener("click", undo);
$("#home").addEventListener("click", () => location.assign("newtab.html"));

document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.repeat || $("#ask").hidden || document.querySelector("dialog:modal") || e.target.closest?.("input, textarea")) return;
  // Places of keys, so that they also work in a Russian layout.
  if (e.code === "KeyZ" && command(e) && !e.shiftKey) { e.preventDefault(); return undo(); }
  if (e.metaKey || e.ctrlKey || e.altKey || !now) return;
  const digit = Number(/^(?:Digit|Numpad)([1-4])$/.exec(e.code)?.[1]);
  if (shown && digit) {
    e.preventDefault();
    const pressed = practice ? grades()[digit - 1] : { value: digit };
    if (pressed) grade(pressed.value);
  }
  if (!shown && (e.code === "Space" || e.key === "Enter") && !e.target.closest?.("a, header, .top")) { e.preventDefault(); reveal(); }
});

// Cards that another tab has added or answered. Nothing changes under an open question.
onEvent((event) => { if (event === "flash" && document.hidden && !practice) again().catch(() => {}); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && !busy && !practice && !("learn" in place) && !(("go" in place) && shown) && !document.querySelector("dialog:modal")) again().catch(() => {}); });
const start = () => open().catch((e) => { [$("#ask").hidden, $("#learn").hidden, $("#list").hidden] = [false, true, true]; $("#ask").replaceChildren(el("p", { class: "notice" }, explain(e))); });
addEventListener("hashchange", start);
start();
