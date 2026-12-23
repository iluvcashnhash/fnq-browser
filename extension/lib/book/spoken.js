/**
 * Turns a part of a book into phrases for the voice: `{ text, lang, rest, from, to }`. The words may differ from the
 * printed ones, but `from` and `to` are places in the book, and `rest` is the silence after the phrase in seconds.
 * Nothing here touches the browser.
 */
import { sentences } from "../speech.js";
import { Finder } from "./text.js";
import { Line, tongue, wordsFor } from "./words.js";

const REST = { line: 0.4, heading: 1, before: 1.2, scene: 1.5 };
const TABLE = { columns: 3, rows: 12, cell: 300 }; // a larger one cannot be followed by ear
const HERE = { ru: { table: "Здесь таблица.", code: "Здесь код.", formula: "Здесь формула." }, en: { table: "Here is a table.", code: "Here is code.", formula: "Here is a formula." } };

const CONTENTS = /^\s*(?:содержание|оглавление|contents|table of contents|(?:\p{L}+ый )?указатель(?: имён| имен)?|index)\s*[.:]?\s*$/iu;
const NOTES = /^\s*(?:примечания|сноски|notes|endnotes|footnotes|список (?:использованной )?литературы|литература|библиография|references|bibliography)\s*[.:]?\s*$/iu;
const LEADERS = /(?:[.…·]\s?){4,}\s*\d{1,4}\s*$|…{2,}\s*\d{1,4}\s*$/u;
const PAGES_AT_END = /[\p{L}).»"],?\s+\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:,\s*\d{1,4}(?:\s?[–-]\s?\d{1,4})?)*\s*$/u;
const IMPRINT = /\bISBN\b|(?:^|\s)(?:УДК|ББК|UDC)\s+\d|^\s*(?:©|\(c\)\s)|All rights reserved|Все права защищены|Подписано в печать|Library of Congress/iu;

/** One number for a place, so that a line of letters can hold it. */
const SIZE = 2 ** 30;
const place = (at) => [Math.floor(at / SIZE), at % SIZE];
/** An end belongs to the part of its last letter. */
const placeEnd = (at) => { const [part, letter] = place(at - 1); return [part, letter + 1]; };

/* ---------- a book whose text flows ---------- */

const plain = (node) => (typeof node === "string" ? node : node[0] === "br" ? "\n" : node.slice(2).map(plain).join(""));
const isLeaf = ([, attrs]) => attrs?.o !== undefined;
const find = (node, tag) => (typeof node === "string" ? [] : node[0] === tag ? [node] : node.slice(2).flatMap((kid) => find(kid, tag)));

/** Takes the letters of an inline node. Returns the place behind it. */
function inline(line, node, at, look) {
  if (typeof node === "string") { line.add(node, at); return at + node.length; }
  const [tag, attrs, ...kids] = node;
  if (tag === "br") { line.add("\n", at); return at + 1; }
  const words = plain(node);
  const end = at + words.length;
  if (tag === "a") {
    // A number that leads inside the book is a note, even if nobody says so.
    if (attrs.n || (Array.isArray(attrs.to) && /^\s*[[(]?(?:\d{1,3}|\*{1,3})[\])]?\s*$/.test(words))) return end;
    if (Array.isArray(attrs.to)) look.linked += words.length;
  }
  if (tag === "sup" && /^\s*[[(]?(?:\d{1,3}|\*{1,3}|[a-z])[\])]?\s*$/i.test(words)) {
    if (/(?:^|\D)(?:10|2)$/.test(line.text) && /\d/.test(words)) line.put(tongue(line.text) === "en" ? " to the power of " : " в степени ").add(words, at);
    else if (/\d\s?(?:км|м|см|km|m|cm)$/.test(line.text) && /^[23]$/.test(words)) line.add(words === "2" ? "²" : "³", at);
    return end;
  }
  for (const kid of kids) at = inline(line, kid, at, look);
  return at;
}

/** Blocks of a part: `{ kind, level, line, linked, said }`. Kinds are `text`, `heading`, `lines`, `gap` and `named`. */
function blocksOf(body, base, notes) {
  const blocks = [];
  const leaf = (node) => {
    const look = { linked: 0 };
    const line = new Line();
    let at = base + node[1].o;
    for (const kid of node.slice(2)) at = inline(line, kid, at, look);
    return { line, linked: look.linked };
  };
  const named = (said, node) => {
    const leaves = all(node);
    if (!leaves.length) return;
    const last = leaves.at(-1);
    blocks.push({ kind: "named", said, from: base + leaves[0][1].o, to: base + last[1].o + plain(last).length });
  };
  const all = (node) => (typeof node === "string" ? [] : isLeaf(node) ? [node] : node.slice(2).flatMap(all));
  const table = (node) => {
    const rows = find(node, "tr").map((row) => row.slice(2).filter((cell) => ["td", "th"].includes(cell[0])));
    const cells = rows.flat().filter((cell) => plain(cell).trim());
    // Frames around ordinary text are made of tables too.
    if (cells.length < 2 || cells.some((cell) => plain(cell).length > TABLE.cell)) return node.slice(2).forEach(walk);
    for (const caption of node.slice(2).filter((kid) => kid[0] === "figcaption")) walk(caption);
    if (rows.length > TABLE.rows || rows.some((row) => row.length > TABLE.columns)) return named("table", node);
    for (const row of rows) {
      const line = new Line();
      for (const { line: words } of row.flatMap(all).map(leaf)) {
        if (!words.text.trim()) continue;
        if (line.text) line.put(", ");
        line.join(words);
      }
      if (line.text && !/[.!?…]\s*$/.test(line.text)) line.put(".");
      blocks.push({ kind: "text", line, linked: 0, row: true });
    }
  };
  const walk = (node) => {
    if (typeof node === "string") return;
    const [tag, attrs, ...kids] = node;
    if (tag === "aside" && !notes) return; // a note
    if (tag === "hr") return blocks.push({ kind: "gap" });
    if (tag === "table") return table(node);
    if (!isLeaf(node)) return kids.forEach(walk);
    if (tag === "pre" && (find(node, "code").length || isCode(plain(node)))) return named("code", node);
    const { line, linked } = leaf(node);
    const heading = /^h(\d)$/.exec(tag);
    const kind = attrs.c === "gap" ? "gap" : heading || attrs.c === "subtitle" ? "heading" : attrs.c === "poem" ? "lines" : "text";
    blocks.push({ kind, level: heading ? Number(heading[1]) : 6, line, linked });
  };
  body.forEach(walk);
  return blocks;
}

const isCode = (text) => { const signs = text.match(/[{}()[\];=<>/\\$#_|&]/g)?.length ?? 0; return signs > 5 && signs > text.replace(/\s/g, "").length * 0.1; };
/** Signs of mathematics, and hardly a word. */
const isFormula = (text) => (text.match(/[=∑∫∏√±≤≥≈≠∞∂∇∈∉∀∃→⇒×÷^²³⁴ⁿₙᵢ⊂∪∩]/gu)?.length ?? 0) >= 2 && !/\p{L}{4,}/u.test(text);

/* ---------- a book of pages ---------- */

const middle = (list) => { const all = [...list].sort((a, b) => a - b); return all[all.length >> 1]; };

function linesOf({ spans }, base) {
  const lines = [];
  for (const [at, x, y, width, h, words, turn] of spans) {
    if (turn) continue; // written across the edge
    const last = lines.at(-1);
    if (last && Math.abs(last.y - y) < h * 0.5) {
      if (at > last.end) last.line.add(" ", base + last.end);
      // A small number behind a word leads to a note.
      if (!(h < last.h * 0.8 && /^\d{1,3}$/.test(words.trim()) && last.line.text.trim())) last.line.add(words, base + at);
      last.right = Math.max(last.right, x + width);
      last.end = at + words.length;
    } else lines.push({ line: new Line().add(words, base + at), x, y, h, right: x + width, end: at + words.length });
  }
  return lines;
}

const shape = (text) => text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
const PAGE_NUMBER = /^[\s–—-]*(?:\d{1,4}|[ivxlc]{1,7})[\s–—-]*$|^(?:page|стр\.?|страница)\s*\d+(?:\s*(?:of|из|\/)\s*\d+)?$/iu;

/** What pages before and after have at their edges too. */
function edges(pages) {
  const top = new Set(), foot = new Set();
  for (const page of pages) {
    const lines = linesOf(page, 0);
    for (const { line } of lines.slice(0, 2)) top.add(shape(line.text));
    for (const { line } of lines.slice(-2)) foot.add(shape(line.text));
  }
  return { top, foot };
}

function blocksOfPage(page, base, around) {
  let lines = linesOf(page, base).filter(({ line }) => line.text.trim());
  const known = edges(around);
  const drop = (list, side) => list.filter(({ line }) => PAGE_NUMBER.test(line.text.trim()) || known[side].has(shape(line.text)));
  const outside = new Set([...drop(lines.slice(0, 2), "top"), ...drop(lines.slice(-2), "foot")]);
  // Two pages with the same few words are not made of running heads only.
  lines = lines.filter((l) => !outside.has(l));
  if (!lines.length) return [];
  const h = middle(lines.flatMap((l) => Array(Math.ceil(l.line.text.length / 20)).fill(l.h)));
  // Notes at the foot are small and begin with their number.
  let foot = lines.length;
  while (foot > 0 && lines[foot - 1].h < h * 0.87) foot--;
  if (foot > 0 && foot < lines.length && /^\s*[[(]?(?:\d{1,3}|\*{1,3})/.test(lines[foot].line.text)) lines = lines.slice(0, foot);
  const [left, right] = [Math.min(...lines.map((l) => l.x)), Math.max(...lines.map((l) => l.right))];
  const full = (l) => l.right > right - (right - left) * 0.1;
  const blocks = [];
  let last = null;
  for (const l of lines) {
    const kind = l.h > h * 1.2 && l.line.text.length < 200 ? "heading" : leads(l.line.text) ? "leaders" : "text";
    const ends = last && /[.!?…:;»”")]\s*$/u.test(last.line.text);
    const apart = !last || kind !== last.kind || kind === "leaders" || l.y < last.y || l.y - last.y > Math.max(h, l.h) * 2.6
      || kind === "text" && (l.x > last.x + h * 0.7 && (ends || !full(last)) || ends && !full(last));
    if (apart) blocks.push({ kind: kind === "heading" ? kind : "text", level: 1, line: l.line, linked: 0, full: full(l) });
    else { joined(blocks.at(-1).line, l.line); blocks.at(-1).full = full(l); }
    last = { ...l, kind };
  }
  return blocks;
}

/** Goes on with a line. A word that was cut at the end of the first one becomes whole. */
function joined(line, next) {
  const cut = /\p{Ll}([-‐\u00ad]\s?)$/u.exec(line.text);
  if (cut && /^\s*\p{Ll}/u.test(next.text)) {
    const end = line.cut(0, line.text.length - cut[1].length);
    Object.assign(line, { text: end.text, from: end.from, to: end.to });
  } else line.put(" ");
  return line.join(next);
}

/* ---------- what is left out ---------- */

/** `skip` tells what is left out, also in the parts that follow: `{ level, notes }` or null. */
function kept(blocks, skip) {
  const out = [];
  /** Whether that is still so from a block on. A chapter with a smaller heading, or with none, ends it. */
  const goesOn = (from) => {
    const end = blocks.findIndex((b, k) => k >= from && b.kind === "heading");
    const own = blocks.slice(from, end < 0 ? undefined : end).filter(words);
    return skip.notes ? isNotes(own) : own.filter(entry).length >= own.length / 2;
  };
  if (skip && blocks.length && blocks[0].kind !== "heading" && !goesOn(0)) skip = null;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind === "heading") {
      if (skip && block.level > skip.level && goesOn(i + 1)) continue;
      skip = null;
      const text = block.line.text;
      if (NOTES.test(text)) { skip = { level: block.level, notes: true }; continue; }
      if (CONTENTS.test(text)) {
        const end = blocks.findIndex((b, k) => k > i && b.kind === "heading" && b.level <= block.level);
        if (isList(blocks.slice(i + 1, end < 0 ? undefined : end))) { skip = { level: block.level, notes: false }; continue; }
      }
    }
    if (skip) continue;
    out.push(block);
  }
  return { blocks: withoutRuns(withoutImprint(out)), skip };
}

const words = (block) => block.line?.text.trim() ?? "";
/** Only the end of a line is looked at, so that strange texts stay quick. */
const leads = (text) => LEADERS.test(text.slice(-60));
const linked = (block) => block.linked > 0 && block.linked >= words(block).length * 0.8;
const entry = (block) => linked(block) || leads(words(block)) || PAGES_AT_END.test(words(block).slice(-60));
/** Whether these are the lines of a contents or an index, and not a chapter that is only called so. */
function isList(blocks) {
  const own = blocks.filter(words);
  return own.length === 0 || own.filter((b) => entry(b) || words(b).length < 60).length >= own.length * 0.8;
}
const NOTE = /^\s*(?:[[(]?\d{1,4}[\]).\s]|[*†‡])/u;
const YEAR = /\b(?:1[4-9]|20)\d\d\b/;
/** Whether these are notes or a list of books: they begin with a number or name a year. */
const isNotes = (own) => own.filter((b) => linked(b) || NOTE.test(words(b)) || (words(b).length < 300 && YEAR.test(words(b)))).length >= own.length / 2;
/** Contents without a heading: many links one after another, or lines with dots and a number. */
function withoutRuns(blocks) {
  const out = [];
  for (let i = 0; i < blocks.length;) {
    const test = leads(words(blocks[i])) ? (b) => leads(words(b)) : linked;
    let end = i;
    while (end < blocks.length && test(blocks[end])) end++;
    if (end - i < (test === linked ? 4 : 3)) end = Math.max(end, i + 1), out.push(...blocks.slice(i, end));
    i = end;
  }
  return out;
}
/** The page with numbers for libraries and shops. In a long part only its own lines are left out. */
function withoutImprint(blocks) {
  const found = blocks.filter((b) => IMPRINT.test(words(b)));
  if (!found.length) return blocks;
  const size = blocks.reduce((n, b) => n + words(b).length, 0);
  if (found.length >= 2 && size < 3000) return [];
  return blocks.filter((b) => !found.includes(b) || words(b).length > 400);
}

/* ---------- phrases ---------- */

const SOUND = /[\p{L}\p{N}]/u;
const ENDED = /[.!?…:;]["»”)\]]*\s*$/u;

/** The last sentence of a page that goes on over its end. The rest of the block stays. */
function unfinished(block) {
  if (block?.kind !== "text" || ENDED.test(block.line.text)) return null;
  const ends = [...block.line.text.matchAll(/[.!?…]["»”)\]]*\s+(?=["«“„(—–-]?\s*\p{Lu})/gu)];
  const at = ends.length ? ends.at(-1).index + ends.at(-1)[0].length : 0;
  const line = block.line.cut(at);
  if (line.text.length > 600) return null;
  block.line = block.line.cut(0, at);
  return { line, full: block.full };
}

/**
 * `part` is the number of the part. `around` are the bodies of pages nearby, `lang` the language of the book.
 * `carry` is what the call for the part before has returned, and `last` says that nothing comes after this part.
 * `all` keeps notes, contents and the like for a person who begins right there.
 */
export function spoken(body, { part, paged = false, lang = "", around = [], carry = {}, last = false, all = false }) {
  const base = part * SIZE;
  let blocks = paged ? blocksOfPage(body, base, around) : blocksOf(body, base, all);
  let skip = carry.skip ?? null;
  if (!all) ({ blocks, skip } = kept(blocks, skip));
  let open = null;
  if (paged) {
    if (carry.open) {
      const first = blocks[0];
      const goesOn = first?.kind === "text" && (carry.open.full || /^\s*[\p{Ll}\d,;–—-]/u.test(first.line.text) || /[,;‐-]\s*$/.test(carry.open.line.text));
      if (goesOn) first.line = joined(carry.open.line.cut(0), first.line);
      else blocks.unshift({ kind: "text", line: carry.open.line });
    }
    if (!last) open = unfinished(blocks.at(-1));
  }

  const own = (/^ru|^uk|^be|^bg/i.test(lang) ? "ru" : lang && !/^(?:mul|und)/i.test(lang) ? "en" : null) ?? tongue(blocks.slice(0, 200).map(words).join(" ")) ?? "ru";
  const phrases = [];
  const rest = (least) => { if (phrases.length) phrases.at(-1).rest = Math.max(phrases.at(-1).rest, least); };
  for (const block of blocks) {
    if (block.kind === "gap") { rest(REST.scene); continue; }
    if (block.kind === "named") { phrases.push(named(block, own)); continue; }
    const { line } = block;
    if (!SOUND.test(line.text)) {
      // Stars or nothing between two scenes.
      rest(REST.scene);
      continue;
    }
    if (block.kind === "text" && isFormula(line.text)) { phrases.push(named({ said: "formula", from: line.from[0], to: line.to.at(-1) }, own)); continue; }
    wordsFor(line, own);
    if (block.kind === "heading") rest(REST.before);
    const pieces = cut(line);
    pieces.forEach((piece, i) => { if (i < pieces.length - 1 || block.row) piece.rest = Math.min(piece.rest, REST.line); });
    if (block.kind === "heading" && pieces.length) pieces.at(-1).rest = REST.heading;
    phrases.push(...pieces);
  }
  // Numbers alone are said in the language around them.
  phrases.forEach((p, i) => { if (!/\p{L}/u.test(p.text)) p.lang = phrases[i - 1]?.lang ?? (own === "ru" ? "russian" : "english"); });
  return { phrases, carry: { skip, open } };
}

const named = ({ said, from, to }, own) => ({ text: HERE[own][said], lang: own === "ru" ? "russian" : "english", rest: REST.heading, from: place(from), to: placeEnd(to) });

/** Sentences of a line, each with its place in the book. */
function cut(line) {
  const finder = new Finder(line.text);
  return sentences(line.text).flatMap((s) => {
    const found = finder.find(s.text);
    if (!found) return [];
    return [{ ...s, from: place(line.from[found[0]]), to: placeEnd(Math.max(line.to[found[1] - 1], line.from[found[0]] + 1)) }];
  });
}
