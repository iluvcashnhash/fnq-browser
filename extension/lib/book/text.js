/**
 * The text of a part, counted exactly like the host counts it. Nothing here touches the browser.
 *
 * A place in a book is `[part, letter]`. Every block and every line break adds one letter.
 */

/** The text of a part of a book whose text flows. */
export function textOf(body) {
  let text = "";
  const walk = (node) => {
    if (typeof node === "string") { text += node; return; }
    const [tag, attrs, ...kids] = node;
    if (tag === "br") text += "\n";
    kids.forEach(walk);
    if (attrs.o !== undefined) text += "\n";
  };
  body.forEach(walk);
  return text;
}

/** The text of a page. A span is `[letter, x, y, width, height, text, turn]`. */
export function textOfPage({ spans }) {
  let text = "";
  spans.forEach(([at, , y, , height, words], i) => {
    // One letter stands between two spans: a space if the line goes on.
    if (at > text.length) text += Math.abs(y - spans[i - 1][2]) < height * 0.3 ? " " : "\n";
    text += words;
  });
  return text;
}

const LETTER = /[\p{L}\p{N}]/u;
/** Finds pieces of a text again after somebody has changed the spaces and signs in it. */
export class Finder {
  #letters = "";
  #places = [];
  #from = 0;
  #text;
  constructor(text) {
    this.#text = text;
    for (let i = 0; i < text.length; i++) if (LETTER.test(text[i]) || /[\uD800-\uDFFF]/.test(text[i])) { this.#letters += text[i]; this.#places.push(i); }
  }
  /** Looks behind the last piece first, and then from the beginning. Returns `[from, to]` or null. */
  find(piece) {
    const wanted = [...piece].filter((c) => LETTER.test(c) || c.length > 1).join("");
    if (!wanted) return null;
    let at = this.#letters.indexOf(wanted, this.#from);
    if (at < 0) at = this.#letters.indexOf(wanted);
    if (at < 0) return null;
    this.#from = at + wanted.length;
    let end = this.#places[at + wanted.length - 1] + 1;
    // The signs behind the last word belong to the sentence.
    while (end < this.#text.length && /[^\s\p{L}\p{N}\uD800-\uDFFF«„“(\[]/u.test(this.#text[end])) end++;
    return [this.#places[at], end];
  }
}

/** Lines of a page become sentences again: words cut at the end of a line are joined. */
export const unwrap = (text) => text.replace(/(\p{Ll})[-‐]\n(?=\p{Ll})/gu, "$1").replace(/([^.!?…:;\n])\n(?!\n)/gu, "$1 ");

/** The chapter that a place belongs to. `toc` is a list of `[title, level, place]`. */
export function chapterAt(toc, [part, letter]) {
  let found = -1;
  toc.forEach(([, , to], i) => { if (to && (to[0] < part || (to[0] === part && to[1] <= letter)) && (found < 0 || !after(toc[found][2], to))) found = i; });
  return found;
}
/** How much of a piece of the book lies in `spans`, from 0 to 1. A span is `[part, from, to]`, `sizes` are the letters of each part. */
export function coverage(spans, sizes, from, to) {
  let [all, inside] = [0, 0];
  for (let part = from[0]; part <= to[0] && part < sizes.length; part++) {
    const [start, end] = [part === from[0] ? from[1] : 0, part === to[0] ? to[1] : sizes[part]];
    all += end - start;
    for (const [n, a, b] of spans) if (n === part) inside += Math.max(0, Math.min(b, end) - Math.max(a, start));
  }
  return all > 0 ? inside / all : 0;
}
/** Where a chapter ends: at the next one that is not a part of it, or at the end of the book. */
export const chapterEnd = (toc, i, end) => toc.slice(i + 1).find(([, level, to]) => to && level <= toc[i][1])?.[2] ?? end;
/** Whether a place lies behind another one. */
export const after = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
