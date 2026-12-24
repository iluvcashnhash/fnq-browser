/** Days and repeats of the calendar. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, addMinutes, addMonths, cut, firstWeekday, inMonth, lastDay, occurrences, sortDay, split, today, weeks } from "../../extension/lib/calendar/days.js";

const event = (more) => ({ id: "a", rev: 3, title: "Exam", all_day: false, start: "2026-12-23T18:00", end: "2026-12-23T19:30", place: "", note: "", repeat: null, remind: null, skip: [], ...more });
const every = (rule, start, until = null, more = {}) => event({ start: `${start}T09:00`, end: `${start}T10:00`, repeat: { every: rule, until }, ...more });
const days = (e, from, to) => occurrences(e, from, to).map((o) => o.on);

test("weeks begin as the language wants and cover the whole month", () => {
  assert.deepEqual([firstWeekday("ru"), firstWeekday("en-US")], [1, 0]);
  const ru = weeks("2026-12", 1);
  assert.deepEqual([ru[0], ru.at(-1), ru.length], ["2026-11-30", "2027-01-03", 35]);
  const us = weeks("2026-12", 0);
  assert.deepEqual([us[0], us.at(-1), us.length], ["2026-11-29", "2027-01-02", 35]);
  assert.equal(weeks("2027-02", 1).length, 28); // begins on a Monday and has four weeks
  assert.equal(weeks("2026-08", 1).length, 42);
  assert.deepEqual([addMonths("2026-12", 1), addMonths("2026-01", -1), inMonth("2027-01-31", "2027-02")], ["2027-01", "2025-12", "2027-02-28"]);
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

test("now is the day on the wall, not the one in Greenwich", () => {
  assert.equal(today(new Date(2026, 11, 23, 0, 5)), "2026-12-23");
  assert.equal(addMinutes("2026-12-31T23:30", 45), "2027-01-01T00:15");
});

test("dates that a month lacks are left out", () => {
  assert.deepEqual(days(every("month", "2027-01-31"), "2027-01-01", "2027-06-30"), ["2027-01-31", "2027-03-31", "2027-05-31"]);
  assert.deepEqual(days(every("year", "2028-02-29"), "2028-01-01", "2032-12-31"), ["2028-02-29", "2032-02-29"]);
});

test("an event keeps its time when the clocks change", () => {
  // In the Berlin of 2027 the clocks change on 28 March and on 31 October.
  for (const [from, to] of [["2027-03-27", "2027-03-29"], ["2027-10-30", "2027-11-01"]]) {
    const all = occurrences(every("day", "2027-01-01"), from, to);
    assert.deepEqual(all.map((o) => o.start.slice(11)), ["09:00", "09:00", "09:00"]);
    assert.deepEqual(all.map((o) => o.on), [from, addDays(from, 1), to]);
  }
});

test("over midnight it is on both days, and one that ends at midnight is not on the next", () => {
  const night = event({ start: "2026-12-31T22:00", end: "2027-01-01T02:00", repeat: { every: "week", until: null } });
  assert.deepEqual(days(night, "2027-01-01", "2027-01-01"), ["2026-12-31"]);
  assert.equal(lastDay(event({ end: "2026-12-24T00:00" })), "2026-12-23");
  assert.deepEqual(days(event({ end: "2026-12-24T00:00" }), "2026-12-24", "2026-12-24"), []);
  assert.equal(lastDay(event({ start: "2026-12-24T00:00", end: "2026-12-24T00:00" })), "2026-12-24");
  assert.equal(lastDay(event({ all_day: true, start: "2026-12-24", end: "2026-12-26" })), "2026-12-26");
});

test("a repeat begins, ends and leaves days out", () => {
  const e = every("week", "2026-12-02", "2026-12-23", { skip: ["2026-12-16"] });
  assert.deepEqual(days(e, "2026-11-01", "2027-02-01"), ["2026-12-02", "2026-12-09", "2026-12-23"]);
  assert.equal(occurrences(e, "2026-12-09", "2026-12-09")[0].end, "2026-12-09T10:00");
});

test("whole days come first, then the clock decides", () => {
  const list = [event({ title: "c" }), event({ title: "b", start: "2026-12-23T08:00" }), event({ title: "a", all_day: true, start: "2026-12-23", end: "2026-12-23" })];
  assert.deepEqual(sortDay(list).map((e) => e.title), ["a", "b", "c"]);
});

/** What the store would show after a request. */
const after = (event, { save, remove }, from = "2026-12-01", to = "2027-01-31") => {
  const all = new Map([[event.id, event]]);
  remove.forEach(({ id, rev }) => { assert.equal(rev, all.get(id).rev); all.delete(id); });
  save.forEach((e, i) => all.set(e.id ?? `new${i}`, e));
  return [...all.values()].flatMap((e) => occurrences(e, from, to)).sort((a, b) => (a.start < b.start ? -1 : 1)).map((o) => `${o.start.slice(5)} ${o.title}`);
};
const weekly = () => every("week", "2026-12-02", "2026-12-30", { skip: ["2026-12-16"] });

test("a change goes to one of a repeat, to all that follow, or to all", () => {
  const change = { title: "Moved", start: "2026-12-10T11:00", end: "2026-12-10T12:00" };
  assert.deepEqual(after(weekly(), split(weekly(), "2026-12-09", change, false)),
    ["12-02T09:00 Exam", "12-10T11:00 Moved", "12-23T09:00 Exam", "12-30T09:00 Exam"]);
  assert.deepEqual(after(weekly(), split(weekly(), "2026-12-09", change, true)),
    ["12-02T09:00 Exam", "12-10T11:00 Moved", "12-24T11:00 Moved"]); // the one that was deleted does not come back
  const other = split(weekly(), "2026-12-09", { repeat: { every: "day", until: "2026-12-11" } }, true);
  assert.deepEqual(other.save[1].skip, []);
  const same = split(weekly(), "2026-12-09", { title: "Renamed" , start: "2026-12-09T09:00", end: "2026-12-09T10:00" }, true);
  assert.deepEqual(after(weekly(), same), ["12-02T09:00 Exam", "12-09T09:00 Renamed", "12-23T09:00 Renamed", "12-30T09:00 Renamed"]);
  assert.deepEqual(after(weekly(), split(weekly(), "2026-12-09", { title: "Renamed" }, false)), ["12-02T09:00 Exam", "12-09T09:00 Renamed", "12-23T09:00 Exam", "12-30T09:00 Exam"]);
  assert.deepEqual(after(weekly(), split(weekly(), "2026-12-09", { title: "Renamed" }, true)), ["12-02T09:00 Exam", "12-09T09:00 Renamed", "12-23T09:00 Renamed", "12-30T09:00 Renamed"]);
  const first = split(weekly(), "2026-12-02", { title: "All" }, true);
  assert.equal(first.save.length, 1);
  assert.equal(first.save[0].id, "a");
  const once = split(event(), "2026-12-23", { title: "Once", repeat: { every: "day", until: null } }, false);
  assert.deepEqual([once.save.length, once.save[0].id, once.save[0].rev], [1, "a", 3]);
});

test("deleting takes one, all that follow, or everything", () => {
  assert.deepEqual(after(weekly(), cut(weekly(), "2026-12-23", false)), ["12-02T09:00 Exam", "12-09T09:00 Exam", "12-30T09:00 Exam"]);
  assert.deepEqual(after(weekly(), cut(weekly(), "2026-12-23", true)), ["12-02T09:00 Exam", "12-09T09:00 Exam"]);
  assert.deepEqual(cut(weekly(), "2026-12-02", true), { save: [], remove: [{ id: "a", rev: 3 }] });
  const last = every("day", "2026-12-02", "2026-12-03", { skip: ["2026-12-02"] });
  assert.deepEqual(cut(last, "2026-12-03", false), { save: [], remove: [{ id: "a", rev: 3 }] });
  assert.deepEqual(cut(event(), "2026-12-23", false).remove, [{ id: "a", rev: 3 }]);
});
