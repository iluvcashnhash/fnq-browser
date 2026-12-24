/** What learning asks and how it judges an answer. No browser is needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { gapIn, isRight, plainText, slips } from "../../extension/lib/flash/check.js";
import { daysUntil, FIRST, KINDS, lures, pickRound, questionFor, rank, Round, roundsToday } from "../../extension/lib/flash/plan.js";

/** The same numbers every time. */
const dice = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
const card = (id, more = {}) => ({ id, front: `Question ${id}?`, back: `Answer number ${id}`, set: "a", level: 0, ...more });

test("small slips count as right", () => {
  for (const [given, right] of [
    ["париж", "Париж."], ["the Mitochondrion", "mitochondrion"], ["елка", "Ёлка"], ["Дисперсея", "Дисперсия"], ["единица", "Единице"], ["ноль целых, 0.5", "Ноль целых, 0,5"],
    ["recieve", "receive"], ["Извлечь корень квадратный из дисперсии", "Извлечь квадратный корень из дисперсии."], ["photosynthesis", "**Photosynthesis**"], ["100", "100%"],
    ["мера разброса исходов относительно мат ожидания, средний квадрат отклонений", "Мера разброса исходов относительно математического ожидания. Она равна среднему квадрату отклонений исходов от среднего значения."],
    ["чтобы плюсы и отрицательные отклонения не компенсировали друг друга, а выбросы имели больший вес", "Чтобы положительные и отрицательные отклонения не компенсировали друг друга, а сильные выбросы имели больший вес."],
    ["Σ", "Σ"], ["x = -5", "x=-5"],
  ]) assert.equal(isRight(given, right), true, `${given} / ${right}`);
});

test("another meaning is no slip", () => {
  for (const [given, right] of [
    ["", "Paris"], ["Лондон", "Париж"], ["Paris London", "Paris"], ["микроэкономика", "Макроэкономика"], ["decrease", "increase"], ["1914", "1915"], ["5", "-5"], ["a - b", "a + b"],
    ["Риск возрастает", "Риск не возрастает"], ["кот", "код"], ["мера", "Мера разброса исходов относительно математического ожидания"], ["2 и 4", "2 и 3"],
    ["риск уменьшается", "Риск возрастает"], ["unstable", "stable"],
  ]) assert.equal(isRight(given, right), false, `${given} / ${right}`);
  // A word of another card was meant, even if one letter would make it right.
  assert.equal(isRight("полис", "Полюс"), true);
  assert.equal(isRight("полис", "Полюс", { known: new Set(["полис"]) }), false);
});

test("the exact check wants every letter", () => {
  assert.equal(isRight("paris", "Paris", { smart: false }), false);
  assert.equal(isRight(" Paris ", "Paris", { smart: false }), true);
  assert.equal(slips("ab", "ba"), 1);
  assert.equal(plainText("- [x] **a** `b` [c](https://d.e)\n> f"), "a b c f");
});

test("a gap hides one telling word that the question does not have", () => {
  for (let seed = 0; seed < 30; seed++) {
    const { before, word, after } = gapIn("Мера разброса исходов и 42 примера", "Что такое разброса?", dice(seed));
    assert.equal(before + word + after, "Мера разброса исходов и 42 примера");
    assert.ok(["Мера", "исходов", "42", "примера"].includes(word), word);
  }
  assert.equal(gapIn("Париж", "Столица?"), null);
  assert.equal(gapIn("это не он", "?"), null);
});

test("questions grow harder with the level, and only the wanted kinds come", () => {
  const pool = Array.from({ length: 8 }, (_, i) => card(`${i}`));
  const kinds = (level, wanted = KINDS, all = pool) => {
    const seen = new Set();
    for (let seed = 1; seed < 60; seed++) seen.add(questionFor(card("0", { level }), { ...FIRST, kinds: wanted }, all, null, dice(seed)).kind);
    return [...seen].sort();
  };
  assert.deepEqual([0, 1, 2].map((l) => kinds(l)), [["card", "choice", "truth"], ["blank", "choice", "truth"], ["blank", "written"]]);
  assert.deepEqual([kinds(0, ["written"]), kinds(2, ["choice"]), kinds(0, ["choice", "truth"], [card("0")])], [["written"], ["choice"], ["card"]]);
  assert.equal(questionFor(card("0", { level: 2 }), FIRST, pool, "written", dice(1)).kind, "blank"); // not the same twice

  const q = questionFor(card("0"), { ...FIRST, kinds: ["choice"] }, pool, null, dice(4));
  assert.equal(new Set(q.options).size, 4);
  assert.ok(q.options.includes("Answer number 0"));
  const turned = questionFor(card("0"), { ...FIRST, kinds: ["choice"], answer: "front" }, pool, null, dice(4));
  assert.deepEqual([turned.prompt, turned.right], ["Answer number 0", "Question 0?"]);
  // Neither the same answer in other letters nor the answer of the same question is offered as wrong.
  assert.deepEqual(lures(card("0"), "back", [card("1", { back: "answer NUMBER 0" }), card("2", { front: "Question 0?" }), card("3")], 3), ["Answer number 3"]);
});

test("a round has missed and begun cards first, but always new ones too", () => {
  const cards = Array.from({ length: 30 }, (_, i) => card(`${i}`, { level: i < 10 ? 1 : i < 12 ? 3 : 0 }));
  const ids = (list) => list.map((c) => Number(c.id));
  const round = ids(pickRound(cards, { length: 7, shuffle: false }, { missed: new Set(["20"]), last: new Set(["0", "1", "2"]) }));
  assert.deepEqual(round, [3, 4, 5, 6, 12, 13, 20]);
  assert.equal(pickRound(cards.slice(0, 12), { length: 7, shuffle: true }).length, 7); // no new ones are left
  assert.equal(pickRound(cards.slice(10, 12), { length: 7, shuffle: true }).length, 0); // all is learned
});

test("a missed card comes back until it is known, and its first answer decides", () => {
  const round = new Round([card("a", { level: 2 }), card("b"), card("c"), card("d")]);
  assert.equal(round.answer(false), 1);
  assert.equal(round.answer(true), 1);
  assert.equal(round.answer(false), null); // c is new already
  assert.equal(round.card.id, "a");
  assert.equal(round.answer(true), null);
  assert.deepEqual([round.answer(true), round.card.id, round.done], [1, "c", 3]);
  round.answer(true);
  assert.deepEqual([round.card, round.missed.map((c) => c.id)], [null, ["a", "c"]]);
});

test("the exam sets the pace", () => {
  const cards = Array.from({ length: 70 }, (_, i) => card(`${i}`)); // 210 steps, 30 rounds of 7
  assert.equal(daysUntil("2027-03-01", "2027-02-27"), 2);
  assert.deepEqual(["2027-01-11", "2027-01-31", "2027-01-02", "2027-01-01", "2026-12-31"].map((exam) => roundsToday(cards, 7, exam, "2027-01-01")), [3, 1, 30, 30, 0]);
  assert.deepEqual(rank(260), { level: 3, have: 60, of: 100 });
});
