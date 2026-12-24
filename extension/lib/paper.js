/**
 * Written cards as pieces of paper that are read and changed in place. The home
 * page shows its stickers this way, and the page of a folder its notes.
 */
import { attempt, el, host, icon, t, toast } from "./ui.js";
import { markdown, tick } from "./markdown.js";
import { COLORS } from "./menu.js";
import { noteOf } from "./note.js";

export const textOf = (card) => [card.title, card.body].filter(Boolean).join("\n");
/** A list has no title, or its first line would lose its box. A file has to stay in the text as well. */
export const split = (text) => (/^\s*(([-*#>]|\d+[.)]) |!\[)/.test(text) ? { title: "", body: text.trim() } : noteOf(text));
const onlyEmoji = (text) => /^[\p{Extended_Pictographic}\p{Emoji_Component}\s]{1,24}$/u.test(text) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text);

/** Everything that a card must name when its place or color changes. */
export const placeOfCard = ({ id, folder, parent, links, x, y, color, trashed, w, h, layer }) => ({ id, folder, parent, ...(links ? { links } : {}), x, y, color, trashed, w, h, layer });

/**
 * `make` saves a new card and `refresh` loads everything again. `words` names the
 * texts for `edit`, `remove`, `removed` and `twice`. `tag` is the element of one paper,
 * and `removable` puts a button on it that throws it away.
 */
export function papers({ make, refresh, words, max = 5000, tag = "article", removable = true }) {
  let finish = null; // saves the text that is being written, if any

  /**
   * Runs a small editor until it is left. `save` gets called once, also when the
   * page is about to go away. If it fails, the editor stays with what was typed.
   */
  function edit(box, field, save) {
    let busy = false;
    let over = false;
    const end = attempt(async (keep = true) => {
      if (busy || over) return;
      busy = true;
      try {
        if (keep) await save(field.value);
        over = true;
        if (finish === end) finish = null;
        await refresh();
      } finally { busy = false; }
    });
    finish = end;
    box.addEventListener("focusout", (e) => { if (!box.contains(e.relatedTarget)) end(); });
    box.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
      if (e.key === "Enter" && (field.tagName === "INPUT" || e.metaKey || e.ctrlKey)) { e.preventDefault(); end(); }
    });
    field.focus();
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) finish?.(); });

  const discard = async (card) => {
    await host("card_trash", { id: card.id });
    toast(t(words.removed), { label: t("undo"), run: attempt(async () => { await host("card_restore", { id: card.id }); await refresh(); }) });
  };

  function paper(card) {
    const text = textOf(card);
    const box = el(tag, { class: `sticker${onlyEmoji(text) ? " big" : ""}`, data: card.color ? { color: card.color } : {}, onclick: (e) => { if (!e.defaultPrevented && !e.target.closest("a, input, button, video, audio") && !getSelection().toString()) write(box, card); } },
      el("div", { class: "words" }, ...markdown(text, attempt(async (line) => { await host("card_save", { id: card.id, rev: card.rev, ...split(tick(text, line)) }); await refresh(); }))),
      el("button", { class: "square pen", title: t(words.edit), "aria-label": t(words.edit) }, icon("pen")),
      removable ? el("button", { class: "square remove", title: t(words.remove), "aria-label": t(words.remove), onclick: attempt(async (e) => { e.stopPropagation(); await discard(card); await refresh(); }) }, icon("close")) : null);
    return box;
  }

  /** Puts an editor in the place of `box`. `card` is null for a new one. */
  function write(box, card) {
    let color = card ? card.color : COLORS[5];
    const before = card ? textOf(card) : "";
    const field = el("textarea", { rows: 2, value: before, placeholder: t("stickerHint"), "aria-label": t("stickerHint"), maxLength: max });
    const swatches = el("div", { class: "colors", role: "group", "aria-label": t("color") }, ...COLORS.map((c) => el("button", {
      type: "button", class: "swatch", "aria-checked": c === color, role: "radio", title: t(`color_${c}`), "aria-label": t(`color_${c}`), data: { color: c },
      onclick: () => { color = editor.dataset.color = c; for (const s of swatches.children) s.ariaChecked = s.dataset.color === c; },
    })));
    const editor = el(tag, { class: "sticker editing", data: color ? { color } : {} }, field, swatches);
    box.replaceWith(editor);
    edit(editor, field, async (value) => {
      if (!card) return value.trim() ? make({ ...split(value), color }) : null;
      if (!value.trim()) return discard(card);
      if (value !== before) try {
        await host("card_save", { id: card.id, rev: card.rev, ...split(value) });
      } catch (e) {
        if (e.code !== "conflict") throw e;
        // It was changed in another window. Both versions stay.
        await make({ ...split(value), color });
        return toast(t(words.twice));
      }
      if (color !== card.color) await host("card_arrange", { cards: [{ ...placeOfCard(card), color }] });
    });
  }

  return { edit, paper, write, discard, busy: () => finish !== null, finish: async () => { await finish?.(); } };
}
