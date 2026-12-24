/** Compares a written answer with the right one. All of it happens here: no text goes anywhere. Nothing touches the browser. */

import { formulas, parted } from "../math/find.js";
import { plainFormula, saidText } from "../math/words.js";

const bare = (text) => text
  .replace(/!\[([^\]\n]*)\]\(fnq-file:[^)]*\)/g, "$1").replace(/\[([^\]]+)\]\(https?:[^\s)]+\)/g, "$1")
  .replace(/^\s*```.*$/gm, "").replace(/^\s*(?:#{1,6}|>|[-*](?: \[[ xXхХ]\])?|\d+[.)])\s+/gm, "")
  .replace(/\*\*(.+?)\*\*|~~(.+?)~~|==(\S.*?)==|`([^`]+)`/g, (_, ...m) => m.slice(0, 4).find((x) => x !== undefined))
  .replace(/(?<![\p{L}\p{N}*])\*([^\s*](?:[^*]*[^\s*])?)\*/gu, "$1").replace(/\s+/g, " ").trim();
/** Without the marks of Markdown. Each formula goes through `turn`, and its own signs are not taken for marks. */
function without(text, turn) {
  const held = [];
  const rest = parted(text.replace(/[\ue000-\uf8ff]/g, "")).map((p) => (typeof p === "string" ? p : String.fromCharCode(0xe000 + held.push(p) - 1))).join("");
  return bare(rest).replace(/[\ue000-\uf8ff]/g, (sign) => turn(held[sign.charCodeAt(0) - 0xe000]));
}
/** A text of a flashcard as a person reads it, its formulas in one line of signs: "R⃗ = 0". */
export const plainText = (text) => without(text, plainFormula);
/** The same for the voice: "вектор эр равно 0". `fallback` is the language if there are only formulas. */
export const spokenText = (text, fallback) => saidText(without(text, (p) => p.source), fallback);

const fold = (text) => text.normalize("NFKC").toLocaleLowerCase().replace(/ё/g, "е");
/** Words that an answer may lack or have too many of. */
const SMALL = new Set(("а и но или либо да же ли бы ну вот это этот эта эти то тот та те в во на с со к ко по о об от до из у за для при над под про через между что чтобы как когда где который которая которое которые он она оно они его ее их есть быть является являются также тоже "
  + "a an the of to in on at by for from with as is are was were be been it its this that these those and or but than then which who whom whose").split(" "));
const NOT = new Set("не нет ни без нельзя no not never without none cannot can't don't doesn't isn't aren't won't didn't".split(" "));
/** Beginnings that turn a word into its opposite. One letter between them is no slip of the pen. */
const OPPOSITE = [["макро", "микро"], ["гипер", "гипо"], ["экзо", "эндо"], ["интер", "интра"], ["экс", "им"], ["макс", "мин"], ["анти", ""], ["не", ""], ["macro", "micro"], ["hyper", "hypo"], ["exo", "endo"], ["inter", "intra"], ["in", "de"], ["ex", "im"], ["max", "min"], ["un", ""], ["ir", ""], ["im", ""], ["in", ""]];

/** Words, numbers and signs. A minus counts only before a number, because people write a dash with the same key. */
const parts = (text) => fold(text).match(/\p{L}+(?:['’]\p{L}+)*|\p{N}+(?:[.,]\p{N}+)*|[+=<>*/^√∑∫≤≥≠≈%]|(?<![\p{L}\p{N}]\s*)[-−](?=\s*\p{N})|(?<=\p{N}\s*)[-−](?=\s*\p{N})/gu)
  ?.map((p) => p.replace("’", "'").replace(",", ".").replace("−", "-")) ?? [];

/** Ways to type a sign that the keyboard does not have. */
const KEYS = [[/<=/g, "≤"], [/>=/g, "≥"], [/!=/g, "≠"], [/->/g, "→"], [/\+-/g, "±"], [/sqrt/gi, "√"], [/[−–]/g, "-"], [/[∗⋅·×]/g, "*"], [/(?<!\p{N}\s*)\*|\*(?!\s*\p{N})/gu, " "], [/√\s*\(\s*([\p{L}\p{N}]+)\s*\)/gu, "√$1"]];
const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Signs of a formula, however they were typed. In a formula their order and each of them counts. */
const signs = (text) => KEYS.reduce((now, [from, to]) => now.replace(from, to), fold(text.replace(/[⁰¹²³⁴-⁹]+/g, (m) => `^${[...m].map((c) => RAISED.indexOf(c)).join("")}`)));
const ARROW = /\u20d7/g;
const bareSigns = (text) => signs(text).replace(/\s|[.,;]+$/g, "");
/** Whoever types has no key for the arrow of a vector. */
const sameSigns = (a, b) => { const [x, y] = [bareSigns(plainText(a)), bareSigns(plainText(b))]; return x === y || (!x.includes("\u20d7") && x === y.replace(ARROW, "")); };

/** The same words, numbers and signs, whatever the capitals and commas. */
export const sameText = (a, b) => (formulas(b).length ? sameSigns(a, b) : (parts(plainText(a)).join(" ") || fold(a).trim()) === (parts(plainText(b)).join(" ") || fold(b).trim()));
export const wordsOf = (text) => parts(text).filter((p) => /\p{L}/u.test(p));
const isWord = (p) => /\p{L}/u.test(p);

/** How many letters have to be typed, left out, changed or swapped to get from one word to the other. */
export function slips(a, b) {
  let [before, last] = [[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length];
}
const opposite = (a, b) => OPPOSITE.some(([x, y]) => [[x, y], [y, x]].some(([p, q]) => a.startsWith(p) && b.startsWith(q) && a.slice(p.length) === b.slice(q.length)));

/** `known` are the words of the other cards: a word that is one of them was meant, and is no slip. */
function alike(given, right, known) {
  if (given === right) return true;
  if (opposite(given, right)) return false;
  let common = 0;
  while (common < given.length && given[common] === right[common]) common++;
  // The same word in another case or number.
  if (common >= 5 && Math.max(given.length, right.length) - common <= 3) return true;
  if (known.has(given)) return false;
  const least = Math.min(given.length, right.length);
  return slips(given, right) <= (least < 4 ? 0 : least < 8 ? 1 : 2);
}

/** A short answer has to be there in full. Of a long one the greater part is enough. */
const SHORT = 4;
const ENOUGH = 0.6;

/** An answer with formulas: they have to be there sign by sign, and the words around them are judged like all others. */
function isRightFormula(given, right, how) {
  if (sameSigns(given, right)) return true;
  let rest = signs(plainText(given));
  const arrows = rest.includes("\u20d7");
  let missing = false;
  for (const part of parted(right).filter((p) => typeof p !== "string")) {
    const wanted = [...bareSigns(arrows ? plainFormula(part) : plainFormula(part).replace(ARROW, ""))].map((c) => c.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&")).join("\\s*");
    const at = new RegExp(`(?<![\\p{L}\\p{N}])${wanted}(?![\\p{L}\\p{N}\\p{M}])`, "u").exec(rest);
    if (at) rest = `${rest.slice(0, at.index)} ${rest.slice(at.index + at[0].length)}`; else missing = true;
  }
  const words = without(right, () => " ");
  const need = parts(words).filter((p) => isWord(p) && !SMALL.has(p));
  if (!need.length) return !missing && parts(rest).every((p) => SMALL.has(p));
  // Only a long answer may leave a formula out.
  return !(missing && need.length <= SHORT) && isRight(rest, words, how);
}

/** Whether the answer counts. Without `smart` every letter has to be the same. */
export function isRight(given, right, { smart = true, known = new Set() } = {}) {
  const [a, b] = [plainText(given), plainText(right)];
  const hasFormula = formulas(right).length > 0;
  if (!smart) return given.trim() === right.trim() || a === b || (hasFormula && a.replace(/\s/g, "") === b.replace(/\s/g, ""));
  if (!a) return false;
  if (hasFormula) return isRightFormula(given, right, { smart, known });
  const [mine, wanted] = [parts(a), parts(b)];
  if (!wanted.length || !mine.length) return fold(a).replace(/\s/g, "") === fold(b).replace(/\s/g, "");
  if (mine.join(" ") === wanted.join(" ")) return true;
  if (mine.some((p) => NOT.has(p)) !== wanted.some((p) => NOT.has(p))) return false;

  const core = (list) => { const big = list.filter((p) => isWord(p) && !SMALL.has(p) && !NOT.has(p)); return big.length ? big : list.filter((p) => isWord(p) && !NOT.has(p)); };
  const [words, need] = [core(mine), core(wanted)];
  const figures = (list) => list.filter((p) => !isWord(p) && p !== "%");
  const [numbers, due] = [figures(mine), figures(wanted)];
  const short = need.length <= SHORT;
  // Numbers and signs have no slips. Only a long answer may leave some of them out, but none may be wrong.
  let at = 0;
  for (const n of numbers) { at = due.indexOf(n, at) + 1; if (!at) return false; }
  if (short && numbers.length !== due.length) return false;

  const left = [...words];
  let met = 0;
  for (const word of need) {
    const i = left.findIndex((w) => alike(w, word, known));
    if (i >= 0) { left.splice(i, 1); met++; }
  }
  if (short) return met === need.length && left.length <= (need.length > 2 ? 1 : 0);
  return met >= need.length * ENOUGH && met >= words.length / 2;
}

/** One word of the answer to fill in: a number or a longer word that the question does not give away. Nothing if there is none. */
export function gapIn(text, question, random = Math.random) {
  const line = without(text, (p) => p.source);
  // A formula stays whole.
  const inside = formulas(line);
  const all = [...line.matchAll(/[\p{L}\p{N}]+(?:[-'’.,][\p{L}\p{N}]+)*/gu)].filter(({ index }) => !inside.some((f) => f.from <= index && index < f.to));
  if (all.length < 2) return null;
  const asked = new Set(wordsOf(plainText(question)));
  const good = all.filter(([w]) => (/^\p{N}/u.test(w) || w.length >= 4) && !SMALL.has(fold(w)) && !NOT.has(fold(w)) && !asked.has(fold(w)));
  if (!good.length) return null;
  const m = good[Math.floor(random() * good.length)];
  return { before: line.slice(0, m.index), word: m[0], after: line.slice(m.index + m[0].length) };
}
