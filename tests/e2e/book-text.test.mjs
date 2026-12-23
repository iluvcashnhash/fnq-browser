/** The arithmetic of places in a book, and the count of reading time, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Finder, chapterAt, chapterEnd, coverage, textOf, textOfPage, unwrap } from "../../extension/lib/book/text.js";
import { sentences } from "../../extension/lib/speech.js";

let data = {};
globalThis.chrome = { storage: { local: { get: async (key) => structuredClone(key in data ? { [key]: data[key] } : {}), set: async (more) => { data = { ...data, ...structuredClone(more) }; }, remove: async (key) => { delete data[key]; } } } };
const { addTime, dayOf, goal, lastDays, readDays, setGoal } = await import("../../extension/lib/goal.js");

test("text is counted like in the host: a letter after every block and for every break", () => {
  const body = [["h1", { o: 0 }, "Глава 🦊"], ["p", { o: 9 }, "один", ["br", {}], ["em", {}, "два"], ["img", { src: 0 }]], ["ul", {}, ["li", {}, ["p", { o: 18 }, "три"]]]];
  const text = textOf(body);
  assert.equal(text, "Глава 🦊\nодин\nдва\nтри\n");
  assert.equal(text.indexOf("один"), 9);
  assert.equal(text.indexOf("три"), 18);
});

test("a page puts a space inside a line and a break between lines", () => {
  const spans = [[0, 0.1, 0.1, 0.2, 0.02, "Первая"], [7, 0.4, 0.1, 0.2, 0.02, "строка"], [14, 0.1, 0.13, 0.2, 0.02, "вторая"]];
  assert.equal(textOfPage({ spans }), "Первая строка\nвторая");
});

test("every sentence that the voice gets is found in the text again, in order", () => {
  const page = "Лиса вышла на ули-\nцу и прислу-\nшалась. Тихо.\nТихо было и в парке, где ни-\nкто не гулял.\n\nНовый абзац 🦊 тут. Тихо.";
  const finder = new Finder(page);
  const list = sentences(unwrap(page));
  const found = list.map((s) => finder.find(s.text));
  assert.ok(found.every(Boolean));
  for (let i = 1; i < found.length; i++) assert.ok(found[i][0] >= found[i - 1][1], `${i}: ${found}`);
  assert.equal(page.slice(...found[0]).startsWith("Лиса вышла на ули-\nцу"), true);
});

test("chapters are found by place, and it is known how much of one was heard", () => {
  const toc = [["A", 0, [0, 0]], ["B", 0, null], ["C", 0, [2, 50]], ["D", 1, [2, 900]]];
  assert.deepEqual([[0, 0], [1, 5], [2, 49], [2, 50], [9, 0]].map((p) => chapterAt(toc, p)), [0, 0, 0, 2, 3]);
  assert.equal(chapterAt([], [0, 0]), -1);
  assert.deepEqual([0, 2, 3].map((i) => chapterEnd(toc, i, [9, 100])), [[2, 50], [9, 100], [9, 100]]);
  const sizes = [100, 50, 200];
  assert.equal(coverage([[0, 0, 100], [1, 0, 50], [2, 0, 25]], sizes, [0, 0], [2, 50]), 0.875);
  assert.equal(coverage([[0, 0, 100]], sizes, [1, 0], [2, 50]), 0);
  assert.equal(coverage([], sizes, [1, 5], [1, 5]), 0);
});

test("time is counted once for two books, and for the right day", async () => {
  const now = new Date(2026, 0, 31, 12).getTime();
  await Promise.all([addTime(now - 10_000, now), addTime(now - 10_000, now)]);
  await addTime(now - 4_000, now + 6_000);
  assert.deepEqual(await readDays(), { "2026-01-31": 16 });
  await addTime(now + 86_400_000 - 5_000, now + 86_400_000);
  assert.deepEqual(await readDays(), { "2026-01-31": 16, "2026-02-01": 5 });
  assert.deepEqual(lastDays(3, new Date(2026, 2, 1)), ["2026-02-27", "2026-02-28", "2026-03-01"]);
  assert.equal(dayOf(new Date(2026, 8, 5)), "2026-09-05");
});

test("a goal is any whole number of minutes in a day", async () => {
  assert.equal(await goal(), null);
  await setGoal(45);
  assert.deepEqual(await goal(), { minutes: 45 });
  for (const wrong of [0, -1, 1.5, NaN, 1441]) await assert.rejects(setGoal(wrong), { code: "invalid" });
  await setGoal(null);
  assert.equal(await goal(), null);
});
