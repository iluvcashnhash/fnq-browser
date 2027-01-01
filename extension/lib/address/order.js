/**
 * The order of the rows: the best match, the search, the rest. The browser does the same in C++,
 * and both must pass tests/e2e/address-order.json.
 */
import { plain } from "../score.js";

const ROWS = 8;
/** Decides between equal scores. */
const KINDS = ["tab", "folder", "board", "book", "media", "do", "mark", "item", "card", "old", "page"];

const better = (a, b) => b.score - a.score || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (b.visits ?? 0) - (a.visits ?? 0);

/**
 * `address` is `{ title, url, typed }`, and `typed` says that it was typed in full and not completed.
 * `fix` is `{ text, found }`: the text in the other layout, and whether `rows` were found with it.
 */
export function order({ text, rows, sum, address, fix }) {
  const meant = plain((fix?.found ? fix.text : text).trim());
  let rest = rows.toSorted(better);
  const take = (row) => { rest = rest.filter((r) => r !== row); return row; };

  const there = address && rest.find((r) => r.url === address.url);
  const open = there?.kind === "tab" ? there : null;
  if (there) take(there); // one row for one address
  let first = null;
  if (sum) first = { kind: "sum", ...sum, title: sum.text };
  else if (address) first = open && !address.typed ? open : { kind: "address", ...address };
  else {
    const best = meant.length > 1 && rest.find((r) => plain(r.title).startsWith(meant));
    if (best) first = take(best);
  }
  if (sum && address) rest.unshift({ kind: "address", ...address });
  if (open && first !== open) rest.unshift(open);

  const searches = (fix?.found ? [fix.text, text] : [text, fix?.text]).filter(Boolean).map((query) => ({ kind: "search", query: query.trim() }));
  const [search, second] = searches;
  const room = ROWS - (first ? 1 : 0) - searches.length;
  return [first, search, ...rest.slice(0, room), second].filter(Boolean);
}
