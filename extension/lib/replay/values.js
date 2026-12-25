/**
 * Values that change from run to run. In a text they look like `{last_month|LLLL yyyy|ru}` or `{ask|Which number?}`,
 * and a brace that the person typed is doubled.
 */
const MARK = /\{\{|\{(\w+)\|([^{}|]*)(?:\|(\w*))?\}/g;

const first = (now, months = 0) => new Date(now.getFullYear(), now.getMonth() + months, 1);
const DAYS = {
  today: (now) => now,
  yesterday: (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
  this_month: (now) => first(now),
  month_end: (now) => new Date(now.getFullYear(), now.getMonth() + 1, 0),
  last_month: (now) => first(now, -1),
  last_month_end: (now) => new Date(now.getFullYear(), now.getMonth(), 0),
};
const two = (n) => String(n).padStart(2, "0");
const word = (date, lang, options) => new Intl.DateTimeFormat(lang, options).formatToParts(date).find((p) => p.type === "month").value;
/** LLLL is the month alone and MMMM the one after a day, which differ in Russian. */
const write = (date, pattern, lang) => pattern.replace(/yyyy|yy|LLLL|MMMM|MM|dd|d/g, (part) => ({
  yyyy: () => String(date.getFullYear()), yy: () => two(date.getFullYear() % 100), MM: () => two(date.getMonth() + 1), dd: () => two(date.getDate()), d: () => String(date.getDate()),
  LLLL: () => word(date, lang, { month: "long" }), MMMM: () => word(date, lang, { month: "long", day: "numeric" }),
})[part]());

const known = (lang) => (lang === "ru" ? "ru" : "en");
export const literal = (text) => text.replaceAll("{", "{{");
export const token = (base, pattern, lang) => `{${base}|${pattern}|${known(lang)}}`;
export const question = (text) => `{ask|${text.replace(/[{}|]/g, " ").trim()}}`;

const fill = (text, on) => text.replace(MARK, (all, base, a, lang) => {
  if (all === "{{") return "{";
  if (base === "ask") return on.ask(a);
  return Object.hasOwn(DAYS, base) ? on.day(base, a, known(lang)) : all;
});

export const expand = (text, { now = new Date(), answers = {} }) => fill(text, {
  day: (base, pattern, lang) => write(DAYS[base](now), pattern, lang),
  ask: (what) => { if (!Object.hasOwn(answers, what)) throw Object.assign(new Error("no answer"), { code: "replay_answer" }); return answers[what]; },
});
/** For people: what it is now, with questions as such. */
export const preview = (text, now = new Date()) => fill(text, { day: (base, pattern, lang) => write(DAYS[base](now), pattern, lang), ask: (what) => `‹${what}›` });
export const changes = (text) => [...text.matchAll(MARK)].some(([all]) => all !== "{{");

/** The text in pieces for an editor: `{ text }` as it was typed, or `{ token, base, pattern, lang }`. */
export function parts(text) {
  const out = [{ text: "" }];
  let from = 0;
  for (const m of text.matchAll(MARK)) {
    const [all, base, pattern, lang] = m;
    out.at(-1).text += text.slice(from, m.index);
    from = m.index + all.length;
    if (all === "{{") out.at(-1).text += "{";
    else out.push({ token: all, base, pattern, lang: known(lang) }, { text: "" });
  }
  out.at(-1).text += text.slice(from);
  return out;
}

/** Every question of a recording once, in their order. */
export function questions(steps) {
  const all = new Set();
  for (const step of steps) for (const text of [step.text, step.name, step.target?.name]) {
    for (const [, base, a] of (text ?? "").matchAll(MARK)) if (base === "ask") all.add(a);
  }
  return [...all];
}

const DATES = ["dd.MM.yyyy", "yyyy-MM-dd", "dd/MM/yyyy"];
/** What the menu offers. */
export const KINDS = [
  ["today", [...DATES, "d MMMM yyyy"]], ["yesterday", DATES.slice(0, 2)],
  ["last_month", ["LLLL yyyy", "MM.yyyy", "yyyy-MM", "LLLL", ...DATES.slice(0, 2)]], ["last_month_end", DATES.slice(0, 2)],
  ["this_month", ["LLLL yyyy", "MM.yyyy", "yyyy-MM", ...DATES.slice(0, 2)]], ["month_end", DATES.slice(0, 2)],
];

/** A day or a month in a text that will be another one next time. The longest one counts. */
export function suggest(text, now = new Date()) {
  let best = null;
  if (changes(text)) return null;
  for (const [base, patterns] of KINDS) for (const pattern of patterns) for (const lang of /L|M{4}/.test(pattern) ? ["ru", "en"] : [pattern.includes(".") ? "ru" : "en"]) {
    const was = write(DAYS[base](now), pattern, lang);
    const at = text.toLowerCase().indexOf(was.toLowerCase());
    if (at < 0 || was.length <= (best?.was.length ?? 0)) continue;
    const [before, after] = [text.slice(0, at), text.slice(at + was.length)];
    // Not in the middle of a longer word or number.
    if (/[\p{L}\d]$/u.test(before) || /^[\p{L}\d]/u.test(after)) continue;
    best = { text: before + token(base, pattern, lang) + after, was: text.slice(at, at + was.length), base };
  }
  return best;
}

/** One part of the way to a file, made of whatever came. It cannot lead anywhere else. */
export const tidyName = (text) => text.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/[/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 150).trim();
