/**
 * Days and repeats. A day is "2026-12-23", a month "2026-12", a time "2026-12-23T18:00", all of them as the clock on
 * the wall shows them. Written like this they sort like text, and no change of clocks can move them.
 */
const DAY = 86_400_000;
const two = (n) => String(n).padStart(2, "0");
const utc = (day) => Date.parse(`${day}T00:00Z`);
const dayAt = (ms) => new Date(ms).toISOString().slice(0, 10);

export const today = (now = new Date()) => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
export const dayOf = (time) => time.slice(0, 10);
export const addDays = (day, n) => dayAt(utc(day) + n * DAY);
export const between = (from, to) => Math.round((utc(to) - utc(from)) / DAY);
export const weekday = (day) => new Date(utc(day)).getUTCDay(); // 0 is Sunday
export const minutes = (from, to) => Math.round((Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000);
export const addMinutes = (time, n) => new Date(Date.parse(`${time}Z`) + n * 60_000).toISOString().slice(0, 16);
/** For showing a day in words. Noon exists on every day and in every place. */
export const noon = (day) => new Date(`${day}T12:00`);

export function addMonths(month, n) {
  const [year, at] = month.split("-").map(Number);
  return dayAt(Date.UTC(year, at - 1 + n, 1)).slice(0, 7);
}
/** The same date in another month, or the last one that it has. */
export function inMonth(day, month) {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const same = `${month}-${day.slice(8)}`;
  return same < last ? same : last;
}

export function firstWeekday(language) {
  const locale = new Intl.Locale(language);
  return (locale.getWeekInfo?.() ?? locale.weekInfo ?? { firstDay: 1 }).firstDay % 7;
}

/** All days of the weeks that a month touches. */
export function weeks(month, first) {
  const start = `${month}-01`;
  const from = addDays(start, -((weekday(start) - first + 7) % 7));
  const end = addDays(`${addMonths(month, 1)}-01`, -1);
  const count = Math.ceil((between(from, end) + 1) / 7) * 7;
  return Array.from({ length: count }, (_, i) => addDays(from, i));
}

/** The last day that an event is on. One that ends at midnight is not on the next day. */
export function lastDay({ all_day, start, end }) {
  const day = dayOf(end);
  return !all_day && end > start && end.endsWith("T00:00") && day > dayOf(start) ? addDays(day, -1) : day;
}

/** A month without the 31st and a year without 29 February are left out, as in other calendars. */
const MEETS = {
  day: () => true,
  week: (first, day) => between(first, day) % 7 === 0,
  month: (first, day) => first.slice(8) === day.slice(8),
  year: (first, day) => first.slice(5) === day.slice(5),
};

/** The same event, begun on another day. */
export function moved(event, on) {
  const by = between(dayOf(event.start), on);
  const move = (time) => addDays(dayOf(time), by) + time.slice(10);
  return { ...event, start: move(event.start), end: move(event.end), on };
}

/** Everything that is on these days. `on` is the day on which that one of a repeat begins by the rule. */
export function occurrences(event, from, to) {
  const first = dayOf(event.start);
  const long = between(first, lastDay(event));
  if (!event.repeat) return first <= to && lastDay(event) >= from ? [{ ...event, on: first }] : [];
  const { every, until } = event.repeat;
  const out = [];
  let day = addDays(from, -long);
  if (day < first) day = first;
  for (const last = until && until < to ? until : to; day <= last; day = addDays(day, 1)) {
    if (MEETS[every](first, day) && !event.skip.includes(day)) out.push(moved(event, day));
  }
  return out;
}

/** Whole days first, then by time. */
export const sortDay = (list) => list.toSorted((a, b) =>
  (b.all_day - a.all_day) || (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) || a.title.localeCompare(b.title));

const FIELDS = ["title", "all_day", "start", "end", "place", "note", "repeat", "remind", "skip"];
const pack = (event) => Object.fromEntries(FIELDS.map((k) => [k, event[k]]));
const kept = (event) => ({ id: event.id, rev: event.rev, ...pack(event) });
const gone = ({ id, rev }) => ({ id, rev });
const before = (event, on) => ({ ...kept(event), repeat: { ...event.repeat, until: addDays(on, -1) }, skip: event.skip.filter((d) => d < on) });
/** Nothing is left before this day, because every earlier one was deleted. */
const isFirst = (event, on) => !occurrences({ ...event, end: event.start }, dayOf(event.start), addDays(on, -1)).length;

/**
 * What to save when the one that begins on `on` gets the fields of `change`: only this one, or also all that follow.
 * `event` is the whole event as it is stored.
 */
export function split(event, on, change, following) {
  // `change` may name the title alone, and then the time is that of this day and not of the first one.
  const next = { ...moved(event, on), ...change };
  if (!event.repeat) return { save: [{ ...kept(next), skip: [] }], remove: [] };
  if (!following) return { save: [{ ...kept(event), skip: [...event.skip, on] }, { ...pack({ ...next, repeat: null, skip: [] }) }].map((e) => ({ id: null, rev: null, ...e })), remove: [] };
  // Days that were left out stay out, and move along with the others. Another rule has other days.
  const by = between(on, dayOf(next.start));
  const skip = next.repeat?.every === event.repeat.every ? event.skip.filter((d) => d > on).map((d) => addDays(d, by)) : [];
  if (isFirst(event, on)) return { save: [{ ...kept(next), skip }], remove: [] };
  return { save: [before(event, on), { id: null, rev: null, ...pack(next), skip }], remove: [] };
}

/** The same for deleting. */
export function cut(event, on, following) {
  if (!event.repeat || (following && isFirst(event, on))) return { save: [], remove: [gone(event)] };
  if (following) return { save: [before(event, on)], remove: [] };
  const left = { ...kept(event), skip: [...event.skip, on] };
  // The last one of a repeat that ends takes the empty event along.
  const { until } = event.repeat;
  return until && !occurrences({ ...left, end: left.start }, dayOf(event.start), until).length ? { save: [], remove: [gone(event)] } : { save: [left], remove: [] };
}
