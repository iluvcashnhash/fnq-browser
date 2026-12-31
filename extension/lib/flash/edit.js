/** The two fields of a flashcard and its set in a dialog, for a new one or one that is there already. */
import { attempt, el, t } from "../ui.js";
import { showDialog } from "../dialog.js";
import { setField } from "./sets.js";
import { formulas } from "../math/find.js";
import { markdown } from "../markdown.js";
import { command } from "../system.js";

export const sides = (front, back) => [["front", front, 2000], ["back", back, 8000]].map(([name, value, maxLength]) =>
  el("textarea", { name, value, maxLength, rows: 2, required: true, placeholder: t(`flash_${name}`), "aria-label": t(`flash_${name}`) }));

/** Shows a side the way it will look, as long as there is a formula in it. */
export function preview(field) {
  const box = el("div", { class: "math-side", role: "group", "aria-label": t("flashLook") });
  const show = () => {
    box.hidden = !formulas(field.value).length;
    field.spellcheck = box.hidden; // LaTeX is no misspelt word
    box.replaceChildren(...(box.hidden ? [] : markdown(field.value)));
  };
  field.addEventListener("input", show);
  show();
  return box;
}

/** `set` is the id of the set that is offered first. */
export function editFlash({ front = "", back = "", set }, sets, save) {
  const fields = sides(front, back);
  const into = setField(sets, set, sets.some((s) => s.id) ? "" : t("flashSetMine"));
  const dialog = el("dialog", { id: "flash-edit" }, el("h2", {}, t(front ? "flashEdit" : "flashNew")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    const [a, b] = fields.map((f) => f.value.trim());
    if (!a || !b) return fields[a ? 1 : 0].focus();
    const target = into.read();
    if (target?.name === "") return into.node.querySelector("input").focus();
    await save(a, b, target);
    dialog.close();
  }), onkeydown: (e) => { if (e.key === "Enter" && command(e)) { e.preventDefault(); e.currentTarget.requestSubmit(); } } },
  ...fields.flatMap((f) => [f, preview(f)]), into.node, el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main", id: "save" }, t("save")))));
  showDialog(dialog);
  fields[0].focus();
}
