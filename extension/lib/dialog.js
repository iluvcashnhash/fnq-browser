/** Small dialogs that exist only while they are open. */
import { attempt, el, t } from "./ui.js";
import { COLORS } from "./menu.js";

export function showDialog(dialog) {
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** `save` gets the name, the color and the text of the second field that `also` describes. The dialog stays open until it succeeds. */
export function askName({ title, label, name = "", color, ok = "save", save, more = [], max = 200, also = null }) {
  let busy = false;
  const dialog = el("dialog", { id: "edit" }, el("h2", {}, t(title)), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    const typed = Object.fromEntries(new FormData(e.target));
    if (busy || !typed.name.trim()) return;
    busy = true;
    try { await save(typed.name, typed.color, typed.also); dialog.close(); } finally { busy = false; }
  }) },
  el("input", { name: "name", required: true, maxLength: max, autocomplete: "off", value: name, placeholder: t(label), "aria-label": t(label) }),
  also ? el("input", { name: "also", maxLength: also.max, autocomplete: "off", value: also.value, placeholder: t(also.label), "aria-label": t(also.label) }) : null,
  color ? el("div", { class: "colors", role: "group", "aria-label": t("color") }, ...COLORS.map((c) =>
    el("input", { type: "radio", name: "color", value: c, checked: c === color, class: "swatch", title: t(`color_${c}`), "aria-label": t(`color_${c}`), data: { color: c } }))) : null,
  ...more.map((m) => el("button", { type: "button", class: "button danger", onclick: () => { dialog.close(); m.run(); } }, t(m.label))),
  el("div", { class: "row end" },
    el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")),
    el("button", { class: "button main", id: "save" }, t(ok)))));
  showDialog(dialog).querySelector("input").select();
}

/** Asks before something that cannot be undone in one click. */
export function confirmThat({ title, text, ok, run }) {
  const dialog = el("dialog", { id: "confirm" }, el("h2", {}, title), el("div", { class: "stack" }, el("p", { class: "muted" }, text),
    el("div", { class: "row end" },
      el("button", { class: "button", autofocus: true, onclick: () => dialog.close() }, t("cancel")),
      el("button", { class: "button danger", onclick: attempt(async () => { dialog.close(); await run(); }) }, ok))));
  showDialog(dialog);
}
