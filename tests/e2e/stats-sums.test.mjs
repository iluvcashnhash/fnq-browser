/** The arithmetic of the statistics, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answers, csv, goalLines, goals, passed, periodOf, reached, screenAverage, screenChange, step, streak, sum, ticks } from "../../extension/lib/stats/sums.js";
import { added, whatIs } from "../../extension/lib/stats/screen.js";

const day = (day, more = {}) => ({ day, read: 0, books: {}, goal: null, cards: [0, 0, 0, 0], learn: [0, 0], blocked: {}, ...more });
const at = (days, today = "2026-12-23") => ({ first: 1, days, today });

test("a period has all its days, and long ones go by month and by year", () => {
  const week = periodOf("week", "2026-12-23", at([]));
  assert.deepEqual([week.from, week.until, week.parts.length], ["2026-12-21", "2026-12-27", 7]);
  assert.equal(periodOf("week", "2026-12-27", { ...at([]), first: 0 }).from, "2026-12-27", "a week that begins on Sunday");
  assert.equal(periodOf("month", "2024-02-10", at([])).until, "2024-02-29");
  assert.deepEqual(periodOf("year", "2026-05-01", at([])).parts.at(-1), { key: "2026-12", from: "2026-12-01", until: "2026-12-31" });
  assert.deepEqual([periodOf("all", "", at([])).unit, periodOf("all", "", at([])).parts.length], ["month", 1]);
  const long = periodOf("all", "", at([day("2016-03-01")]));
  assert.deepEqual([long.unit, long.from, long.until, long.parts.length], ["year", "2016-01-01", "2026-12-31", 11]);
  assert.deepEqual([step("month", "2026-01-31", 1), step("year", "2024-02-29", -1), step("week", "2026-01-03", -1)], ["2026-02-28", "2023-02-28", "2025-12-27"]);
});

test("sums take both ends of a period, and answers know what was right", () => {
  const days = [day("2026-12-01", { read: 60, books: { a: 60 }, cards: [1, 0, 2, 1] }), day("2026-12-02", { read: 30, books: { a: 10, b: 20 }, learn: [1, 5], blocked: { ads: 3 } }), day("2026-12-03", { read: 5 })];
  const s = sum(days, "2026-12-01", "2026-12-02");
  assert.deepEqual([s.read, s.books, s.blocked], [90, { a: 70, b: 20 }, { ads: 3 }]);
  assert.deepEqual(answers(s), { count: 10, repeated: 4, learned: 6, right: 8 });
  assert.equal(days[0].books.a, 60, "nothing is changed");
});

test("a streak is broken by a day without reading or below its goal, but not by a today that is not over", () => {
  const min = (d, minutes, goal = null) => day(d, { read: minutes * 60, goal });
  const days = [min("2026-12-10", 5), min("2026-12-11", 5), min("2026-12-12", 5), min("2026-12-20", 30, 30), min("2026-12-21", 29, 30), min("2026-12-22", 31, 30), min("2026-12-23", 1, 30)];
  assert.deepEqual(streak(days, "2026-12-23"), { now: 1, best: 3 });
  assert.deepEqual(streak(days, "2026-12-24"), { now: 0, best: 3 });
  assert.deepEqual(streak([], "2026-12-23"), { now: 0, best: 0 });
  assert.equal(reached(day("2026-12-23", { blocked: { ads: 9 } })), false);
  assert.deepEqual(goals(days, "2026-12-01", "2026-12-31", "2026-12-24"), { of: 5, done: 2 }, "days before there was a goal do not count, and an empty one after it does");
  assert.deepEqual(goals(days, "2026-12-24", "2026-12-24", "2026-12-24"), { of: 1, done: 0 });
  const { parts, from } = periodOf("month", "2026-12-01", at([]));
  assert.deepEqual(goalLines([...days.slice(0, 5), min("2026-12-24", 1, 10)], from, parts), [{ goal: 30, at: 19, to: 23 }, { goal: 10, at: 23, to: 31 }], "an earlier goal keeps its own line");
  assert.equal(passed(days, "2026-12-01", "2026-12-31", "2026-12-23"), 14);
  assert.equal(passed(days, "2027-01-01", "2027-01-31", "2026-12-23"), 0);
});

test("the axis has a few round numbers and room for the largest value", () => {
  for (const most of [0, 0.4, 1, 3, 7, 29, 30, 61, 100, 999, 1234567]) {
    const all = ticks(most);
    assert.ok(all[0] === 0 && all.at(-1) >= most && all.length >= 2 && all.length <= 5, `${most}: ${all}`);
    assert.ok(all.every(Number.isInteger));
  }
});

test("the file has a line for each day, and no title becomes a formula", () => {
  const words = { day: "Day", read: "Reading", goal: "Goal", screen: "Screen", browser: "Browser", minutes: "min", book: "Gone", cards: ["1", "2", "3", "4"], learn: ["no", "yes"], blocked: { ads: "Ads" } };
  const text = csv([day("2026-12-23", { read: 90, goal: 30, screen: 120, browser: 60, books: { a: 60, b: 30, c: 5 }, blocked: { ads: 7 } })], { a: "=1+1", b: 'So, "this"' }, words);
  assert.equal(text, `\ufeffDay,Reading,Goal,Screen,Browser,1,2,3,4,no,yes,Ads,"'=1+1, min","So, ""this"", min","Gone, min"\r\n2026-12-23,1.5,30,2,1,0,0,0,0,0,0,7,1,0.5,0.1\r\n`);
});

test("the average screen time leaves out a today that is not over, and is compared with the period before", () => {
  const min = (d, minutes) => day(d, { screen: minutes * 60, browser: minutes * 30 });
  const week = [min("2026-12-14", 60), min("2026-12-20", 80), min("2026-12-21", 30), min("2026-12-22", 30), min("2026-12-23", 1)];
  assert.equal(screenAverage(week, "2026-12-21", "2026-12-27", "2026-12-23"), 1800);
  assert.equal(screenAverage(week, "2026-12-14", "2026-12-20", "2026-12-23"), 1200, "days away from the computer count too");
  assert.equal(screenChange("week", "2026-12-23", at(week)), 0.5);
  assert.equal(screenAverage([min("2026-12-23", 7)], "2026-12-21", "2026-12-27", "2026-12-23"), 420, "the first day of all");
  assert.equal(screenAverage([day("2026-12-22", { read: 60 })], "2026-12-21", "2026-12-27", "2026-12-23"), null);
  assert.equal(screenChange("week", "2026-12-23", at(week.slice(2))), null, "nothing to compare with");
  assert.equal(screenChange("week", "2026-12-21", at(week.slice(0, 3), "2026-12-21")), null, "no day of this week is over");
  assert.equal(screenChange("all", "2026-12-23", at(week)), null);
  const { screen, browser } = sum(week, "2026-12-14", "2026-12-20");
  assert.deepEqual([screen, browser], [8400, 4200]);
});

test("time counts by what was seen last, and neither over a sleep nor on the wrong day", () => {
  const when = (h, m, s = 0) => new Date(2026, 11, 23, h, m, s).getTime();
  const seen = (at, screen = true, browser = true) => ({ at, screen, browser });
  assert.deepEqual(added(seen(when(12, 0)), when(12, 1)), [{ day: "2026-12-23", screen: 60, browser: 60 }]);
  assert.deepEqual(added(seen(when(12, 0), true, false), when(12, 1)), [{ day: "2026-12-23", screen: 60, browser: 0 }]);
  assert.deepEqual(added(seen(when(23, 59, 40)), when(24, 0, 30)), [{ day: "2026-12-23", screen: 20, browser: 20 }, { day: "2026-12-24", screen: 30, browser: 30 }]);
  for (const [last, now] of [[undefined, when(12, 0)], [seen(when(12, 0), false, false), when(12, 1)], [seen(when(12, 0)), when(13, 0)], [seen(when(12, 0)), when(11, 59)]]) assert.deepEqual(added(last, now), []);
  const film = { focused: true, tabs: [{ active: true, audible: true }] };
  assert.deepEqual(whatIs("idle", film), { screen: true, browser: true });
  assert.deepEqual(whatIs("locked", film), { screen: false, browser: false });
  assert.deepEqual(whatIs("idle", { ...film, focused: false }), { screen: false, browser: false });
  assert.deepEqual(whatIs("active", { ...film, focused: false }), { screen: true, browser: false });
  assert.deepEqual(whatIs("active", null), { screen: true, browser: false });
});
