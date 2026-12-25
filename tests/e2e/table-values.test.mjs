/** Reading numbers, money, areas and dates as sites write them. Needs no browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import "../../extension/table/values.js";

const { read, column, pieces, show } = globalThis.fnqTable.values;
const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const ru = { lang: "ru", now: NOW }, en = { lang: "en", now: NOW };
const day = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const is = (text, how, want) => {
  const got = read(text, how);
  for (const [k, v] of Object.entries(want)) assert.deepEqual(typeof v === "number" ? Math.round(got[k] * 1e6) / 1e6 : got[k], v, `${JSON.stringify(text)}: ${k} in ${JSON.stringify(got)}`);
};

test("money in Russian and English", () => {
  is("14 200 ₽", ru, { kind: "money", n: 14200, unit: "₽" });
  is("14\u00a0200\u202fруб.", ru, { kind: "money", n: 14200, unit: "₽" });
  is("от 1,5 млн ₽", ru, { kind: "money", n: 1500000 });
  is("9 500 000 ₽/мес.", ru, { kind: "money", n: 9500000, per: "мес" });
  is("211 111 ₽ за м²", ru, { kind: "money", n: 211111, per: "м²" });
  is("5–7 млн ₽", ru, { kind: "money", n: 5000000 });
  is("12,5 тыс. р.", ru, { kind: "money", n: 12500 });
  is("$1,234.50", en, { kind: "money", n: 1234.5, unit: "$" });
  is("US$ 1.2M", en, { kind: "money", n: 1200000, unit: "$" });
  is("$950k", en, { kind: "money", n: 950000 });
  is("€1.234,50", { lang: "de", now: NOW }, { kind: "money", n: 1234.5, unit: "€" });
  is("1 299,90 €", ru, { kind: "money", n: 1299.9 });
  is("$120 per night", en, { kind: "money", n: 120, per: "night" });
  is("−500 ₽", ru, { kind: "money", n: -500 });
  is("Цена: 5 000 ₽", ru, { kind: "money", n: 5000 });
});

test("areas, shares, sizes and counts", () => {
  is("45 м²", ru, { kind: "area", n: 45, unit: "м²" });
  is("45,5 кв. м", ru, { kind: "area", n: 45.5 });
  is("6 сот.", ru, { kind: "area", n: 6, unit: "сот." });
  is("1,200 sq ft", en, { kind: "area", n: 1200, unit: "ft²" });
  is("62 m2", en, { kind: "area", n: 62, unit: "m²" });
  is("−15 %", ru, { kind: "percent", n: -15 });
  is("+3.5%", en, { kind: "percent", n: 3.5 });
  is("1,2 кг", ru, { kind: "number", n: 1.2, unit: "кг", family: "mass" });
  is("128 отзывов", ru, { kind: "number", n: 128 });
  is("12К отзывов", ru, { kind: "number", n: 12000 });
  is("2-комн. квартира", ru, { kind: "number", n: 2, family: "rooms" });
  is("5/9 эт.", ru, { kind: "number", n: 5, family: "floor" });
  is("1 ч 20 мин", ru, { kind: "number", n: 80, family: "time" });
  is("2h 05m", en, { kind: "number", n: 125, family: "time" });
  is("14:30", ru, { kind: "time", n: 870 });
  is("0,125", en, { kind: "number", n: 0.125 });
});

test("ratings", () => {
  is("4,8 из 5", ru, { kind: "rating", n: 4.8 });
  is("4.8 out of 5 stars", en, { kind: "rating", n: 4.8 });
  is("★ 4,8", ru, { kind: "rating", n: 4.8 });
  is("★★★★☆", ru, { kind: "rating", n: 4 });
  is("8.7/10", en, { kind: "rating", n: 8.7 });
});

test("dates", () => {
  is("12 дек", ru, { kind: "date", n: day(2026, 12, 12) });
  is("3 марта", ru, { kind: "date", n: day(2027, 3, 3) });
  is("20 авг.", ru, { kind: "date", n: day(2026, 8, 20) });
  is("12 декабря 2025 г., 14:30", ru, { kind: "date", n: day(2025, 12, 12, 14, 30) });
  is("12.12.2025", ru, { kind: "date", n: day(2025, 12, 12) });
  is("2025-12-02", en, { kind: "date", n: day(2025, 12, 2) });
  is("2025-12-02T10:05:00Z", en, { kind: "date", n: Date.UTC(2025, 11, 2, 10, 5) });
  is("Dec 12, 2025", en, { kind: "date", n: day(2025, 12, 12) });
  is("12 Dec 2025", en, { kind: "date", n: day(2025, 12, 12) });
  is("31/12/2025", en, { kind: "date", n: day(2025, 12, 31) });
  is("сегодня, 14:30", ru, { kind: "date", n: day(2026, 12, 24, 14, 30) });
  is("вчера в 9:05", ru, { kind: "date", n: day(2026, 12, 23, 9, 5) });
  is("yesterday", en, { kind: "date", n: day(2026, 12, 23) });
  is("2 часа назад", ru, { kind: "date", n: NOW - 7200e3 });
  is("3 days ago", en, { kind: "date", n: NOW - 3 * 864e5 });
  is("an hour ago", en, { kind: "date", n: NOW - 3600e3 });
  is("декабрь 2025", ru, { kind: "date", n: day(2025, 12, 1) });
  is("32.13.2025", ru, { kind: "text" });
});

test("what only looks like a number stays text", () => {
  for (const s of ["+7 999 123-45-67", "iPhone 15 Pro", "ул. Ленина, 5", "3D-принтер", "Цена по запросу", "2-комн. кв., 45 м², 5/9 эт.", "A4", "1.2.3.4"]) is(s, ru, { kind: "text" });
  is("  \u00a0 ", ru, { kind: "empty" });
  is("—", ru, { kind: "empty" });
  is("н/д", ru, { kind: "empty" });
});

test("a column decides what a comma means", () => {
  const thousands = column(["1,200", "15,000", "1,234,567"], ru);
  assert.deepEqual(thousands.values.map((v) => v.n), [1200, 15000, 1234567]);
  const decimals = column(["1,200", "15,5"], en);
  assert.deepEqual(decimals.values.map((v) => v.n), [1.2, 15.5]);
  assert.deepEqual(column(["1,200", "3,500"], en).values.map((v) => v.n), [1200, 3500]);
  assert.deepEqual(column(["1,200", "3,500"], ru).values.map((v) => v.n), [1.2, 3.5]);
  // The order of day and month too.
  assert.deepEqual(column(["02/03/2025", "12/31/2025"], en).values.map((v) => v.n), [day(2025, 2, 3), day(2025, 12, 31)]);
  assert.deepEqual(column(["02/03/2025", "31/12/2025"], en).values.map((v) => v.n), [day(2025, 3, 2), day(2025, 12, 31)]);
});

test("a column brings units together, and does not mix currencies", () => {
  const mass = column(["500 г", "1,2 кг", "800 г", ""], ru);
  assert.equal(mass.unit, "г");
  assert.deepEqual(mass.values.map((v) => v.n), [500, 1200, 800, null]);
  const money = column(["5 000 ₽", "$20", "7 000 ₽", "по запросу", "9 000"], ru);
  assert.equal(money.kind, "money");
  assert.equal(money.unit, "₽");
  assert.equal(money.mixed, true);
  assert.deepEqual(money.values.map((v) => v.n), [5000, null, 7000, null, 9000]);
  assert.equal(column(["12 Angry Men", "Alien", "Heat"], en).kind, "text");
});

test("quantities inside a longer text", () => {
  const found = pieces("2-комн. квартира, 45,5 м², 5/9 эт., 9 500 000 ₽", ru);
  assert.deepEqual(found.map((p) => [p.family, p.text]), [["rooms", "2-комн."], ["area", "45,5 м²"], ["floor", "5/9 эт."], ["money", "9 500 000 ₽"]]);
  assert.deepEqual(pieces("Rent $1,200 for 3 bedrooms, 850 sq ft", en).map((p) => p.family), ["money", "rooms", "area"]);
  assert.deepEqual(pieces("just words", en), []);
});

test("numbers are shown as people write them", () => {
  const plain = (s) => s.replace(/[\u00a0\u202f]/g, " ");
  assert.equal(plain(show(211111.111, { kind: "money", unit: "₽/м²" }, "ru")), "211 111 ₽/м²");
  assert.equal(plain(show(1234.5, { kind: "money", unit: "$" }, "en")), "$1,234.50");
  assert.equal(plain(show(0.1234, { kind: "number", unit: "" }, "ru")), "0,1234");
  assert.equal(show(day(2025, 12, 12), { kind: "date" }, "en"), "Dec 12, 2025");
  assert.equal(show(null, { kind: "number" }, "en"), "");
});
