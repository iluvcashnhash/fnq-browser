/** Finds formulas in text: `$…$`, `$$…$$`, `\(…\)` and `\[…\]`. Money, code and addresses are none. Nothing here touches the browser. */

/** What comes first wins, so a formula in code and a dollar in an address are left alone. */
const SCAN = new RegExp([
  "`[^`\\n]+`", // code
  "!\\[[^\\]\\n]*\\]\\(fnq-file:[^)\\n]*\\)",
  "https?:\\/\\/[^\\s<>]+",
  "(?<![\\\\$])\\$\\$(?<two>(?:\\\\[^]|[^\\\\$]){1,4000}?)\\$\\$(?!\\$)",
  // A dollar next to a letter or a digit outside is a price or a name: "US$5", "10$", "$HOME/a:$PATH".
  "(?<![\\\\$\\p{Script=Latin}\\p{N}])\\$(?![\\s$])(?<one>(?:\\\\[^]|[^\\\\$\\n]){1,2000}?)(?<!\\s)\\$(?![\\p{Script=Latin}\\p{N}$])",
  "(?<!\\\\)\\\\\\((?<round>(?:(?!\\\\\\))[^\\n]){1,2000}?)\\\\\\)",
  "(?<!\\\\)\\\\\\[(?<square>(?:(?!\\\\\\])[^]){1,4000}?)\\\\\\]",
].join("|"), "gu");

/** Whoever has to put a formula aside for a moment has this many signs for that. Further formulas of one text stay text. */
const MOST_FOUND = 6400;
const SIGNS = /[\\^_=<>{}]/;
/** "от $5 до 10$" is about money: words, and nothing that only formulas have. */
const isProse = (tex) => !SIGNS.test(tex) && (/(?:^|\s)["'«„“(]*\p{Script=Cyrillic}+["'»“”).,;:!?]*(?=\s|$)/u.test(tex) || /^[\d.,\s]*\d\s+\p{L}{2,}/u.test(tex));

/** `[{ from, to, tex, block }]`. The source with its signs is `text.slice(from, to)`; the signs are `side` long at each end. */
export function formulas(text) {
  if (!/[$\\]/.test(text)) return [];
  const out = [];
  SCAN.lastIndex = 0;
  for (let m; out.length < MOST_FOUND && (m = SCAN.exec(text));) {
    const { two, one, round, square } = m.groups;
    const tex = two ?? one ?? round ?? square;
    if (tex === undefined) continue;
    // The second dollar of a price may be the first one of a formula.
    if (!tex.trim() || (one !== undefined && isProse(one))) { SCAN.lastIndex = m.index + (one === undefined ? 2 : 1); continue; }
    out.push({ from: m.index, to: m.index + m[0].length, tex, block: two !== undefined || square !== undefined, side: one === undefined ? 2 : 1 });
  }
  return out;
}

/** The text in pieces: strings, and formulas as `{ source, tex, block }`. */
export function parted(text) {
  const out = [];
  let at = 0;
  for (const { from, to, tex, block } of formulas(text)) {
    if (from > at) out.push(text.slice(at, from));
    out.push({ source: text.slice(from, to), tex, block });
    at = to;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const MOST = 80; // lines
/** A formula that begins at this line and ends on a later one: `{ last, text }`, or null. */
export function blockAt(lines, i) {
  const [, open, rest] = /^\s*(\$\$|\\\[)(.*)$/.exec(lines[i]) ?? [];
  if (!open) return null;
  const close = open === "$$" ? "$$" : "\\]";
  if (rest.includes(close)) return null;
  for (let n = i + 1; n < lines.length && n <= i + MOST && lines[n].trim(); n++) {
    if (!lines[n].includes(close)) continue;
    const text = lines.slice(i, n + 1).join("\n");
    const found = formulas(text);
    return found.length === 1 && text.trim() === text.slice(found[0].from, found[0].to) ? { last: n, text } : null;
  }
  return null;
}

/** Whether a formula is being written at the end of this text, so that its signs are not taken for those of Markdown. */
export const unfinished = (text) => {
  const rest = text.slice(formulas(text).at(-1)?.to ?? 0);
  const [, tail] = /(?<![\\$\p{Script=Latin}\p{N}])\$\$?(?![\s\d$])([^$]*)$/u.exec(rest) ?? [];
  // "$AAPL is **up**" is no formula.
  return (tail !== undefined && SIGNS.test(tail)) || /(?<!\\)\\\((?:(?!\\\)).)*$|(?<!\\)\\\[(?:(?!\\\])[^])*$/u.test(rest);
};
