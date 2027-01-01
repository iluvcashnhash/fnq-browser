/** What fnq tells the address bar about a text. The browser puts it in order together with its own rows. */
import { addressOf } from "../web.js";
import { mistyped, otherLayout } from "./layout.js";
import { begin, look } from "./look.js";
import { sum } from "./sum.js";

const MOST = 24;
const LONGEST = 300;

/** A cut may leave half an emoji, which is no text. */
const cut = (text, most = LONGEST) => (text ?? "").slice(0, most).toWellFormed();
const brief = (rows) => rows.toSorted((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, MOST)
  .map((r) => ({ ...r, title: cut(r.title), note: cut(r.note), extra: cut(r.extra, 2 * LONGEST) }));

/**
 * `history(text)` gives visited pages. The browser shows those for the typed text itself, so here they only
 * tell whether anything was found at all, and they are rows for the text in the other keyboard layout.
 */
export async function answerTo(text, data, { language, ownTab, folder, history }) {
  const answer = { text, rows: [], sum: null, fix: null };
  const typed = text.trim();
  if (!typed) return { ...answer, rows: begin(data, { ownTab, folder }) };
  answer.sum = sum(typed, language);
  answer.rows = brief(look(data, typed, { ownTab }));
  const other = otherLayout(typed);
  if (answer.rows.length || answer.sum || !other || addressOf(typed) || (await history(typed)).length) return answer;
  const rows = look({ ...data, pages: await history(other) }, other, { ownTab });
  if (rows.length) return { ...answer, rows: brief(rows), fix: { text: other, found: true } };
  return mistyped(typed) ? { ...answer, fix: { text: other, found: false } } : answer;
}
