/** How learning goes: what is asked, how answers are judged, and what sounds. */
import { attempt, el, host, t, toast } from "../ui.js";
import { showDialog } from "../dialog.js";
import { dayOf } from "../goal.js";
import { has } from "../system.js";
import { FIRST, KINDS } from "./plan.js";
import { TRACKS } from "./sound.js";

export async function loadOptions() {
  const kept = { ...FIRST, ...(await chrome.storage.local.get("learn")).learn };
  kept.kinds = KINDS.filter((k) => kept.kinds.includes(k));
  if (!kept.kinds.length) kept.kinds = KINDS;
  if (!has("voice")) kept.speak = false;
  return kept;
}

const line = (label, control, about) => el("label", { class: "option" }, el("span", {}, t(label), about ? el("small", {}, t(about)) : null), control);

/**
 * `sets` are the sets that are learned. `change(options)` is called with every change, `done(changed)` in the end with
 * the names of what was changed, and `anew()` begins learning again from nothing.
 */
export function showOptions({ options, sets, starred, change, done, anew }) {
  const changed = new Set();
  const put = (name, value) => { options = { ...options, [name]: value }; changed.add(name); chrome.storage.local.set({ learn: options }); change(options); };
  const box = (name, about) => line(`learn_${name}`, el("input", { type: "checkbox", name, checked: options[name], onchange: (e) => put(name, e.target.checked) }), about);
  const number = (name, min, max, label = `learn_${name}`, about) => line(label, el("input", { type: "number", name, min, max, value: options[name], onchange: (e) => {
    const value = Math.round(Number(e.target.value));
    e.target.value = Number.isFinite(value) && e.target.value !== "" ? Math.min(max, Math.max(min, value)) : options[name];
    put(name, Number(e.target.value));
  } }), about);
  const list = (name, values) => line(`learn_${name}`, el("select", { name, onchange: (e) => put(name, e.target.value) }, ...values.map(([value, text]) => el("option", { value, selected: value === options[name] }, text))));

  const kinds = KINDS.map((kind) => line(`kind_${kind}`, el("input", { type: "checkbox", name: `kind-${kind}`, checked: options.kinds.includes(kind), onchange: (e) => {
    const next = KINDS.filter((k) => (k === kind ? e.target.checked : options.kinds.includes(k)));
    if (!next.length) { e.target.checked = true; return toast(t("learnOneKind")); }
    put("kinds", next);
  } })));

  const own = sets.filter((s) => s.id);
  const days = new Set(own.map((s) => s.exam));
  const exam = el("input", { type: "date", name: "exam", min: dayOf(), value: (days.size === 1 && [...days][0]) || "", disabled: !own.length, onchange: attempt(async (e) => {
    const day = e.target.value || null;
    for (const s of own) { await host("flash_set_exam", { id: s.id, day }); s.exam = day; }
    changed.add("exam");
  }) });

  const part = (title, ...lines) => el("fieldset", {}, el("legend", {}, t(title)), ...lines);
  const dialog = el("dialog", { id: "learn-options" }, el("h2", {}, t("learnOptions")), el("form", { method: "dialog" }, el("div", { class: "parts" },
    part("learnKinds", ...kinds),
    part("learnRound", number("length", 1, 50), list("answer", ["back", "front", "both"].map((v) => [v, t(`learnAnswer_${v}`)])),
      line("learn_starred", el("input", { type: "checkbox", name: "starred", checked: options.starred, disabled: !starred && !options.starred, onchange: (e) => put("starred", e.target.checked) }), starred ? undefined : "learnNoStars"),
      box("shuffle"), line("learnExam", exam, own.length > 1 ? "learnExamAll" : "learnExamAbout"), number("minutes", 0, 600, "learn_minutes", "learnMinutesAbout")),
    part("learnChecking", box("smart", "learnSmartAbout"), box("retype", "learnRetypeAbout"), box("override", "learnOverrideAbout")),
    part("learnSound", box("effects"), list("music", [["", t("learnNoMusic")], ...TRACKS.map((v) => [v, t(`music_${v}`)])]),
      line("learn_volume", el("input", { type: "range", name: "volume", min: 0, max: 1, step: 0.05, value: options.volume, oninput: (e) => put("volume", Number(e.target.value)) })), has("voice") ? box("speak", "learnSpeakAbout") : null)),
  el("div", { class: "row end" }, el("button", { type: "button", class: "button danger", id: "anew", onclick: attempt(async () => { await anew(); dialog.close(); }) }, t("learnAnew")), el("span", { class: "space" }), el("button", { class: "button main" }, t("learnReady")))));
  dialog.addEventListener("close", () => done(changed));
  showDialog(dialog);
}
