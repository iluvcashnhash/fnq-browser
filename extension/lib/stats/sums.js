/** The arithmetic of the statistics, without a browser. A day is "2026-12-23". */
import { addDays, addMonths, between, inMonth, weekday } from "../calendar/days.js";

export const KINDS = ["week", "month", "year", "all"];
const EMPTY = { read: 0, screen: 0, browser: 0, books: {}, goal: null, cards: [0, 0, 0, 0], learn: [0, 0], blocked: {} };
const MOST_MONTHS = 24; // more columns than this are years
const endOf = (month) => addDays(`${addMonths(month, 1)}-01`, -1);
const count = (n, make) => Array.from({ length: n }, (_, i) => make(i));

/** The days that a period has, and the columns of its charts. `days` is sorted, `first` is the weekday that begins a week. */
export function periodOf(kind, day, { first, days, today }) {
  const month = day.slice(0, 7);
  const year = day.slice(0, 4);
  const byDay = (from, until) => ({ unit: "day", from, until, parts: count(between(from, until) + 1, (i) => addDays(from, i)).map((d) => ({ key: d, from: d, until: d })) });
  const byMonth = (from, until) => {
    const months = [];
    for (let m = from; m <= until; m = addMonths(m, 1)) months.push({ key: m, from: `${m}-01`, until: endOf(m) });
    return { unit: "month", from: months[0].from, until: months.at(-1).until, parts: months };
  };
  if (kind === "week") { const from = addDays(day, -((weekday(day) - first + 7) % 7)); return byDay(from, addDays(from, 6)); }
  if (kind === "month") return byDay(`${month}-01`, endOf(month));
  if (kind === "year") return byMonth(`${year}-01`, `${year}-12`);
  const [oldest, newest] = [days[0]?.day ?? today, days.at(-1)?.day ?? today];
  const last = newest > today ? newest : today;
  const months = byMonth(oldest.slice(0, 7), last.slice(0, 7));
  if (months.parts.length <= MOST_MONTHS) return months;
  const [from, until] = [Number(oldest.slice(0, 4)), Number(last.slice(0, 4))];
  const years = count(until - from + 1, (i) => String(from + i)).map((y) => ({ key: y, from: `${y}-01-01`, until: `${y}-12-31` }));
  return { unit: "year", from: years[0].from, until: years.at(-1).until, parts: years };
}

/** The same kind of period before or after. */
export function step(kind, day, by) {
  if (kind === "week") return addDays(day, 7 * by);
  return inMonth(day, addMonths(day.slice(0, 7), kind === "year" ? 12 * by : by));
}

const plus = (into, more) => { for (const [k, n] of Object.entries(more)) into[k] = (into[k] ?? 0) + n; return into; };
export function sum(days, from, until) {
  const out = structuredClone(EMPTY);
  for (const d of days) {
    if (d.day < from || d.day > until) continue;
    out.read += d.read;
    out.screen += d.screen ?? 0;
    out.browser += d.browser ?? 0;
    plus(out.books, d.books);
    plus(out.blocked, d.blocked);
    d.cards.forEach((n, i) => { out.cards[i] += n; });
    d.learn.forEach((n, i) => { out.learn[i] += n; });
    out.goal = d.goal ?? out.goal;
  }
  return out;
}

const all = (list) => list.reduce((a, n) => a + n, 0);
/** Answers to flashcards. A card that was hard to remember was remembered. */
export function answers({ cards, learn }) {
  const count = all(cards) + all(learn);
  return { count, repeated: all(cards), learned: all(learn), right: count - cards[0] - learn[0] };
}
export const stopped = ({ blocked }) => all(Object.values(blocked));

/** Whether a day counts for the streak: by its goal, and without one by a minute of reading. */
export const reached = (day) => day.read >= (day.goal ?? 1) * 60;

/** Days in a row up to now, and the most there ever were. Today does not break the row before it is over. */
export function streak(days, today) {
  let [now, best, last] = [0, 0, null];
  for (const d of days) {
    if (!reached(d) || d.day > today) continue;
    now = last && addDays(last, 1) === d.day ? now + 1 : 1;
    best = Math.max(best, now);
    last = d.day;
  }
  return { now: last && last >= addDays(today, -1) ? now : 0, best };
}

/** On how many days of the period the goal was reached, and how many days had one. A day without any reading has the goal of the day before. */
export function goals(days, from, until, today) {
  const known = new Map(days.map((d) => [d.day, d]));
  let goal = days.findLast((d) => d.day < from)?.goal ?? null;
  const out = { of: 0, done: 0 };
  for (let day = from; day <= until && day <= today; day = addDays(day, 1)) {
    const d = known.get(day);
    if (d) goal = d.goal;
    if (!goal) continue;
    out.of++;
    if (d && reached(d)) out.done++;
  }
  return out;
}

/** Which goal every one of these days had, as stretches of days with the same one. A day without any reading has the goal of the day before. */
export function goalLines(days, from, parts) {
  const known = new Map(days.map((d) => [d.day, d]));
  let goal = days.findLast((d) => d.day < from)?.goal ?? null;
  const out = [];
  parts.forEach(({ key }, i) => {
    if (known.has(key)) ({ goal } = known.get(key));
    if (!goal) return;
    const last = out.at(-1);
    if (last?.goal === goal && last.to === i) last.to++;
    else out.push({ goal, at: i, to: i + 1 });
  });
  return out;
}

/** Days that have passed since the first one that was counted, for the average. */
export function passed(days, from, until, today) {
  const start = days[0] && days[0].day > from ? days[0].day : from;
  const end = until < today ? until : today;
  return days.length && start <= end ? between(start, end) + 1 : 0;
}

/** Seconds at the screen on an average day, or null when nothing was counted. A today that is not over only counts when there is no other day. */
export function screenAverage(days, from, until, today) {
  const seen = days.filter((d) => d.screen);
  const yesterday = addDays(today, -1);
  const over = passed(seen, from, until, yesterday);
  const n = over || passed(seen, from, until, today);
  return n ? sum(seen, from, over && until > yesterday ? yesterday : until).screen / n : null;
}

/** By which part the average day at the screen is longer than in the period before, or null when they cannot be compared. */
export function screenChange(kind, day, at) {
  if (kind === "all") return null;
  const { from, until } = periodOf(kind, day, at);
  if (from >= at.today) return null; // no day of it is over
  const before = periodOf(kind, step(kind, day, -1), at);
  const [now, then] = [screenAverage(at.days, from, until, at.today), screenAverage(at.days, before.from, before.until, at.today)];
  return now !== null && then >= 60 ? now / then - 1 : null;
}

/** Round numbers from zero to a little above the largest value. */
export function ticks(most) {
  const raw = Math.max(most, 1) / 4;
  const ten = 10 ** Math.floor(Math.log10(raw));
  const each = Math.max(1, [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= raw));
  return count(Math.ceil(Math.max(most, 1) / each) + 1, (i) => i * each);
}

/** One line for each day. A cell that a spreadsheet would take for a formula begins with an apostrophe. */
export function csv(days, books, words) {
  const ids = [...new Set(days.flatMap((d) => Object.keys(d.books)))];
  const kinds = Object.keys(words.blocked);
  const minutes = (seconds) => (seconds ? String(Math.round(seconds / 6) / 10) : "0");
  const cell = (value) => { const text = String(value ?? "").replace(/^[=+\-@\t\r]/, "'$&"); return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
  const rows = [[words.day, words.read, words.goal, words.screen, words.browser, ...words.cards, ...words.learn, ...Object.values(words.blocked), ...ids.map((id) => `${books[id] ?? words.book}, ${words.minutes}`)],
    ...days.map((d) => [d.day, minutes(d.read), d.goal, minutes(d.screen), minutes(d.browser), ...d.cards, ...d.learn, ...kinds.map((k) => d.blocked[k] ?? 0), ...ids.map((id) => minutes(d.books[id]))])];
  return `\ufeff${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
