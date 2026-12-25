/**
 * A text field in which a part may change from run to run. Such a part is a small block between pieces of text, so
 * nobody has to know how it is written down.
 */
import { openMenu } from "../menu.js";
import { el, icon, t } from "../ui.js";
import { KINDS, literal, parts, preview, question, suggest, token } from "./values.js";
import { showDialog } from "../dialog.js";

const chip = (p) => (p.base === "ask" ? t("replayAskChip", p.pattern) : t("replayValueChip", t(`replayValue_${p.base}`), preview(p.token)));

function askQuestion(done) {
  const dialog = el("dialog", { id: "edit" }, el("h2", {}, t("replayValue_ask")), el("form", { onsubmit: (e) => {
    e.preventDefault();
    const text = new FormData(e.target).get("question").trim();
    if (!text) return;
    dialog.close();
    done(question(text));
  } }, el("input", { name: "question", required: true, maxLength: 120, autocomplete: "off", placeholder: t("replayQuestionHint"), "aria-label": t("replayQuestionHint") }),
  el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main" }, t("replayInsert")))));
  showDialog(dialog).querySelector("input").focus();
}

/** `change` gets the text as it is kept. `file` leaves out what cannot be a part of a name. */
export function valueField({ label, value, change, file = false, ask = true, hint = "", max = 9_000 }) {
  let text = value;
  let at = { part: Infinity, from: 0 }; // where a new block goes
  const box = el("div", { class: "value", role: "group", "aria-label": label });
  const offer = el("div", { class: "offer" });
  const lang = chrome.i18n.getUILanguage().startsWith("ru") ? "ru" : "en";

  const read = () => [...box.children].map((n) => (n.localName === "input" ? literal(n.value) : n.dataset.token)).join("");
  function set(next) { text = next; change(text); draw(); }
  function draw() {
    const all = parts(text);
    box.replaceChildren(...all.map((p, i) => (p.token
      ? el("span", { class: "chip", data: { token: p.token } }, chip(p), el("button", { type: "button", title: t("replayTakeOut"), "aria-label": t("replayTakeOut"), onclick: () => set([...parts(text)].map((x, n) => (n === i ? "" : x.token ?? literal(x.text))).join("")) }, icon("close")))
      : el("input", { value: p.text, maxLength: max, autocomplete: "off", spellcheck: false, placeholder: all.length === 1 ? hint : "", "aria-label": label, size: all.length === 1 ? 20 : Math.max(2, p.text.length + 1),
        class: all.length === 1 ? "only" : "", onfocus: (e) => { at = { part: i, from: e.target.selectionStart }; }, onblur: (e) => { at = { part: i, from: e.target.selectionStart }; },
        oninput: (e) => { if (all.length > 1) e.target.size = Math.max(2, e.target.value.length + 1); text = read(); change(text); hintAt(); } }))));
    hintAt();
  }
  /** What looks like a date of now is most likely another one next time. */
  function hintAt() {
    const found = suggest(text);
    const fits = found && (!file || !parts(found.text).some((p) => p.pattern?.includes("/")));
    offer.replaceChildren(...(fits ? [el("button", { type: "button", class: "link", onclick: () => set(found.text) }, t("replaySuggest", found.was, t(`replayValue_${found.base}`)))] : []));
  }
  function insert(what) {
    const all = parts(text);
    const part = all[at.part]?.text === undefined ? all.length - 1 : at.part;
    const from = part === at.part ? at.from : all[part].text.length;
    set(all.map((p, i) => p.token ?? (i === part ? literal(p.text.slice(0, from)) + what + literal(p.text.slice(from)) : literal(p.text))).join(""));
  }
  const menu = (e) => openMenu(e.currentTarget, [
    ...(ask ? [{ icon: "help", label: t("replayValue_ask"), run: () => askQuestion(insert) }, null] : []),
    ...KINDS.map(([base, patterns]) => ({ icon: "calendar", label: t(`replayValue_${base}`), hint: preview(token(base, patterns[0], lang)), run: () => shapes(base, patterns.filter((p) => !file || !p.includes("/"))) })),
  ]);
  const plus = el("button", { type: "button", class: "square", title: t("replayInsert"), "aria-label": t("replayInsert"), onclick: menu }, icon("plus"));
  const shapes = (base, patterns) => setTimeout(() => openMenu(plus, patterns.map((p) => ({ icon: "calendar", label: preview(token(base, p, lang)), run: () => insert(token(base, p, lang)) }))));
  draw();
  return el("div", { class: "field" }, el("span", {}, label), el("div", { class: "with" }, box, plus), offer);
}
