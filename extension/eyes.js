/** Finds the look that suits somebody's eyes: two samples at a time, then everything can be set by hand. */
import { attempt, el, send, t, toast, translate } from "./lib/ui.js";
import { PAGES } from "./lib/helper.js";
import { dress } from "./lib/eyes-dress.js";
import { Fitting, STEPS, clean, ready } from "./lib/eyes-look.js";

const $ = (s) => document.querySelector(s);
translate();
document.title = t("eyesFind");
const state = await send({ action: "eyes" });
let use = state.use;
let look = clean(state.looks[use]);
let fit;

function sample(of, props) {
  const node = el(props ? "button" : "div", { class: "sample", ...props }, el("span", {}, t("eyesSample")), el("small", {}, t("eyesSampleSmall")));
  dress(node, ready(of));
  return node;
}

/* ---------- two samples ---------- */

function find() {
  fit = new Fitting(look);
  $("#find").hidden = false;
  $("#done").hidden = true;
  ask();
}
function ask() {
  if (!fit.pair) return finish();
  $("progress").value = fit.share;
  $("#pair").replaceChildren(...fit.pair.map((one, i) => sample(one, { onclick: () => choose(i) })));
}
function choose(which) { fit.choose(which); ask(); }
function finish() {
  look = fit.look;
  fit = null;
  $("#find").hidden = true;
  $("#done").hidden = false;
  draw();
  $("#done h1").focus();
}
$("#same").addEventListener("click", () => choose(null));
$("#skip").addEventListener("click", finish);
$("#again").addEventListener("click", find);
addEventListener("keydown", (e) => {
  if (!fit || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !["ArrowLeft", "ArrowRight", "ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  if (!e.repeat) choose({ ArrowLeft: 0, ArrowRight: 1, ArrowDown: null }[e.key]);
});

/* ---------- by hand ---------- */

const number = (v, more) => v.toLocaleString(chrome.i18n.getUILanguage(), more);
const NAMES = {
  paper: (v) => t(`paper_${v}`), ink: (v) => t(`ink_${v}`), face: (v) => t(`face_${v}`), weight: String,
  size: (v) => number(v, { style: "percent" }), gap: (v) => number(v, { style: "percent" }), lead: (v) => number(v),
};
const choice = (name, options, now, pick) => el("div", { class: "choice", role: "group", "aria-label": name },
  ...options.map(([value, label]) => el("button", { "aria-pressed": String(value === now), onclick: () => { pick(value); draw([name, label]); } }, label)));

/** `focus` is the button that was pressed, which is made anew. */
function draw(focus) {
  $("#sample").replaceChildren(sample(look));
  $("#values").replaceChildren(...Object.entries(STEPS).map(([part, steps]) => el("div", { class: "line" }, el("span", {}, t(`sight_${part}`)),
    choice(t(`sight_${part}`), steps.map((v) => [v, NAMES[part](v)]), look[part], (v) => { look = { ...look, [part]: v }; }))));
  $("#uses").replaceChildren(el("span", {}, t("eyesFor")), choice(t("eyesFor"), ["with", "without"].map((u) => [u, t(`eyes_${u}`)]), use, (u) => { use = u; }));
  if (focus) [...document.querySelectorAll(`.choice[aria-label="${CSS.escape(focus[0])}"] button`)].find((b) => b.textContent === focus[1])?.focus();
}

const save = () => send({ action: "eyes_save", use, look });
$("#save").addEventListener("click", attempt(async () => { await save(); toast(t("eyesSaved")); }));
$("#sites").hidden = state.on;
$("#save").classList.toggle("main", state.on);
$("#sites").addEventListener("click", attempt(async () => {
  // Asked first of all, because the browser allows it only straight from a click.
  if (!await chrome.permissions.request(PAGES)) return;
  await save();
  await send({ action: "eyes_turn", on: true });
  $("#sites").hidden = true;
  $("#save").classList.add("main");
  toast(t("eyesSaved"));
}));

find();
