/** The dialogs about one book. The shelf and the reader share them. */
import { attempt, el, host, t, toast } from "../ui.js";
import { askName, confirmThat, showDialog } from "../dialog.js";

export const renameBook = (book, after = () => {}) => askName({ title: "bookData", label: "itemName", name: book.title, max: 300, also: { label: "bookAuthor", value: book.author, max: 300 },
  save: async (title, _, author) => { await host("book_edit", { id: book.id, title, author }); await after(); } });

export const removeBook = (book, after = () => {}) => confirmThat({ title: t("bookDeleteTitle", book.title), text: t("bookDeleteText"), ok: t("bookDelete"),
  run: async () => { await host("book_remove", { id: book.id }); toast(t("bookDeleted", book.title)); await after(); } });

/** `save` gets the text. An empty one is fine and takes the note away. */
export function askNote(text, save) {
  const field = el("textarea", { value: text, maxLength: 5000, "aria-label": t("markNote"), placeholder: t("markNoteHint") });
  const dialog = el("dialog", { id: "edit" }, el("h2", {}, t("markNote")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    await save(field.value.trim());
    dialog.close();
  }) }, field, el("div", { class: "row end" },
    el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main", id: "save" }, t("save")))));
  field.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); dialog.querySelector("form").requestSubmit(); } });
  showDialog(dialog);
  field.focus();
}
