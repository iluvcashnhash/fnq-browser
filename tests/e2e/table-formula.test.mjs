/** Formulas in names of columns, and the sheet that they work on. Needs no browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import "../../extension/table/values.js";
import "../../extension/table/formula.js";
import "../../extension/table/sheet.js";

const { compile, rename, suggest, ideas } = globalThis.fnqTable.formula;
const sheets = globalThis.fnqTable.sheet;
const NAMES = ["Цена", "Цена за месяц", "Площадь", "Этаж-1", "Всё включено"];
const run = (text, row = {}, names = NAMES) => compile(text, names).run((name) => ({ n: row[name] ?? null, s: String(row[name] ?? ""), unit: "" })).n;
const fails = (text, code) => assert.throws(() => compile(text, NAMES), (e) => e.code === code, text);

test("names of columns, signs and numbers", () => {
  const row = { "Цена": 9_000_000, "Цена за месяц": 100, "Площадь": 45, "Этаж-1": 7, "Всё включено": 3 };
  assert.equal(run("цена ÷ площадь", row), 200_000);
  assert.equal(run("Цена за месяц * 12", row), 1200);
  assert.equal(run("[цена за месяц]×2", row), 200);
  assert.equal(run("этаж-1 - 1", row), 6);
  assert.equal(run("все включено + 1", row), 4);
  assert.equal(run("1,5 + 2.5"), 4);
  assert.equal(run("2 + 3 * 4 ^ 2 / 8"), 8);
  assert.equal(run("-(2 + 3) × −2"), 10);
  assert.equal(run("2 ^ 3 ^ 2"), 512);
  assert.equal(run("-2 ^ 2"), -4);
  assert.equal(run("20% * 50"), 10);
  assert.equal(run("1 500 000 / 3"), 500000);
});

test("functions and conditions, in both languages", () => {
  const row = { "Цена": 9_000_000, "Площадь": 45 };
  assert.equal(run("округл(цена / 7; 2)", row), 1285714.29);
  assert.equal(run("round(10 / 4)"), 3);
  assert.equal(run("макс(1; 2,5; 2)"), 2.5);
  assert.equal(run("min(3, 2, 7)"), 2);
  assert.equal(run("среднее(1; 2; 6)"), 3);
  assert.equal(run("если(площадь > 40 и цена < 10000000; 1; 0)", row), 1);
  assert.equal(run("if(площадь >= 46 or not 1 = 1; 1; 0)", row), 0);
  assert.equal(run("abs(-3)"), 3);
  assert.equal(compile("если(площадь > 40; \"большая\"; \"малая\")", NAMES).run(() => ({ n: 45, s: "45" })).s, "большая");
});

test("what is missing gives nothing, and nothing is ever run as code", () => {
  assert.equal(run("цена / площадь", { "Цена": 5 }), null);
  assert.equal(run("1 / 0"), null);
  for (const evil of ["constructor", "alert(1)", "globalThis", "цена.constructor", "цена[0]", "`x`", "(() => 1)()"]) assert.throws(() => compile(evil, NAMES), (e) => Boolean(e.code), evil);
  fails("", "empty"); fails("цена /", "end"); fails("(цена", "bracket"); fails("цена площадь", "sign"); fails("округл()", "arguments");
  assert.throws(() => compile(`${"(".repeat(100)}1${")".repeat(100)}`, NAMES), (e) => e.code === "deep");
  assert.throws(() => compile("цена / плщадь", NAMES), (e) => e.code === "name" && e.word === "плщадь" && e.near === "Площадь" && e.at === 7);
});

test("units come along", () => {
  const of = (text, units) => compile(text, Object.keys(units)).unit((name) => units[name]);
  const flat = { "Цена": { kind: "money", unit: "₽" }, "Площадь": { kind: "area", unit: "м²" }, "Старая": { kind: "money", unit: "₽" }, "Дата": { kind: "date", unit: "" } };
  assert.deepEqual(of("Цена / Площадь", flat), { kind: "money", unit: "₽/м²" });
  assert.deepEqual(of("округл(Цена / Площадь)", flat), { kind: "money", unit: "₽/м²" });
  assert.deepEqual(of("Цена * 2", flat), { kind: "money", unit: "₽" });
  assert.deepEqual(of("Цена / Старая", flat), { kind: "number", unit: "" });
  assert.deepEqual(of("Старая - Цена", flat), { kind: "money", unit: "₽" });
  assert.deepEqual(of("(Старая - Цена) / Старая * 100", flat), { kind: "number", unit: "" });
  assert.deepEqual(of("сегодня - Дата", flat), { kind: "number", unit: "" });
  assert.deepEqual(of("Дата + 7", flat), { kind: "date", unit: "" });
});

test("days between dates", () => {
  const day = (d) => new Date(2026, 11, d).getTime();
  const f = compile("дата - 7", ["Дата"]);
  assert.equal(f.run(() => ({ n: day(20), s: "", kind: "date" })).n, day(13));
  assert.equal(compile("сегодня() - дата", ["Дата"]).run(() => ({ n: day(20), s: "", kind: "date" }), { now: day(24) }).n, 4);
});

test("a renamed column keeps its formulas", () => {
  assert.equal(rename("цена / Площадь + [Цена за месяц]", NAMES, "Цена", "Стоимость"), "Стоимость / Площадь + [Цена за месяц]");
  assert.equal(rename("цена / площадь", NAMES, "Площадь", "м² (общая)"), "цена / [м² (общая)]");
  assert.equal(rename("цена / 2", NAMES, "Цена", "2 цена"), "[2 цена] / 2");
});

test("suggestions while typing, and ideas for the kinds that are there", () => {
  assert.deepEqual(suggest("цена / пл", 9, NAMES).map((s) => s.text), ["Площадь"]);
  assert.deepEqual(suggest("цена за", 7, NAMES).map((s) => [s.text, s.from, s.to]), [["Цена за месяц", 0, 7]]);
  assert.ok(suggest("окр", 3, NAMES).some((s) => s.text === "округл(" ));
  assert.ok(suggest("", 0, NAMES).length >= NAMES.length);
  const cols = [{ name: "Цена", kind: "money", unit: "₽" }, { name: "Старая цена", kind: "money", unit: "₽" }, { name: "Площадь", kind: "area", unit: "м²" }];
  assert.equal(ideas(cols)[0], "Цена ÷ Площадь");
  assert.deepEqual(ideas([{ name: "a", kind: "text" }]), []);
});

/* ---------- the sheet ---------- */

const flats = () => sheets.make({
  lang: "ru", now: Date.now(),
  columns: [{ id: "name", name: "Название" }, { id: "price", name: "Цена" }, { id: "area", name: "Площадь" }, { id: "metro", name: "Метро" }],
  rows: [["Б", "9 000 000 ₽", "45 м²", "Сокол"], ["А", "6 000 000 ₽", "40 м²", "Аэропорт"], ["В", "10 000 000 ₽", "40 м²", "Сокол"], ["Г", "по запросу", "50 м²", "Аэропорт"]]
    .map(([name, price, area, metro], i) => ({ id: i, cells: { name, price, area, metro } })),
});
const order = (sheet) => sheets.view(sheet).rows.map((r) => r.cells.name).join("");

test("sort by one and by several columns, with nothing at the end", () => {
  const s = flats();
  assert.equal(order(s), "БАВГ");
  s.sort = [{ id: "price", down: false }];
  assert.equal(order(s), "АБВГ");
  s.sort = [{ id: "price", down: true }];
  assert.equal(order(s), "ВБАГ");
  s.sort = [{ id: "area", down: false }, { id: "price", down: true }];
  assert.equal(order(s), "ВАБГ");
  s.sort = [{ id: "metro", down: false }, { id: "name", down: true }];
  assert.equal(order(s), "ГАВБ");
});

test("a column of one's own, sorted and filtered like the others", () => {
  const s = flats();
  const own = sheets.add(s, { name: "За метр", formula: "цена ÷ площадь" });
  assert.equal(own.unit, "₽/м²");
  assert.deepEqual(s.rows.map((r) => sheets.value(s, own, r).n), [200000, 150000, 250000, null]);
  s.sort = [{ id: own.id, down: false }];
  assert.equal(order(s), "АБВГ");
  s.filters[own.id] = { from: 160000 };
  assert.equal(order(s), "БВ");
  const half = sheets.add(s, { name: "Половина", formula: "За метр / 2" });
  assert.equal(sheets.value(s, half, s.rows[0]).n, 100000);
  assert.throws(() => sheets.edit(s, own.id, { formula: "половина * 2" }), (e) => e.code === "circle");
  sheets.edit(s, "price", { name: "Стоимость" });
  assert.equal(own.formula, "Стоимость ÷ площадь");
  assert.throws(() => sheets.edit(s, "area", { name: "стоимость" }), (e) => e.code === "taken");
  assert.throws(() => sheets.remove(s, own.id), (e) => e.code === "used" && e.by === "Половина");
});

test("filters by text, range and a set of values", () => {
  const s = flats();
  s.filters.metro = { text: "сок" };
  assert.equal(order(s), "БВ");
  s.filters = { metro: { values: ["Аэропорт"] } };
  assert.equal(order(s), "АГ");
  s.filters = { price: { from: 6e6, to: 9e6 } };
  assert.equal(order(s), "БА");
  assert.deepEqual(sheets.valuesOf(s, "metro"), [{ value: "Аэропорт", count: 2 }, { value: "Сокол", count: 2 }]);
});

test("groups with totals", () => {
  const s = flats();
  s.group = "metro"; s.sort = [{ id: "price", down: false }]; s.totals = { price: "avg", area: "sum", name: "count" };
  const v = sheets.view(s);
  assert.deepEqual(v.groups.map((g) => [g.name, g.rows.map((r) => r.cells.name).join(""), g.totals.price, g.totals.area, g.totals.name]), [["Аэропорт", "АГ", 6e6, 90, 2], ["Сокол", "БВ", 9.5e6, 85, 2]]);
  assert.equal(Math.round(v.totals.price), 8333333);
  assert.equal(v.rows.map((r) => r.cells.name).join(""), "АГБВ");
});

test("joined columns are read anew", () => {
  const s = sheets.make({ lang: "ru", columns: [{ id: "a", name: "Число" }, { id: "b", name: "Знак" }], rows: [{ id: 1, cells: { a: "5 000", b: "₽" } }, { id: 2, cells: { a: "700", b: "₽" } }] });
  const joined = sheets.join(s, ["a", "b"], "Цена");
  assert.equal(joined.kind, "money");
  assert.deepEqual(s.columns.filter((c) => !c.hidden).map((c) => c.name), ["Цена"]);
  assert.equal(sheets.value(s, joined, s.rows[0]).n, 5000);
});

test("new rows join in", () => {
  const s = flats();
  s.sort = [{ id: "price", down: false }];
  sheets.setRows(s, [...s.rows, { id: 9, cells: { name: "Д", price: "7 000 000 ₽", area: "70 м²", metro: "Сокол" } }]);
  assert.equal(order(s), "АДБВГ");
});

test("two thousand rows are worked out quickly", () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({ id: i, cells: { name: `Квартира ${i}`, price: `${(i * 7919) % 5000 + 5000} 000 ₽`, area: `${(i * 31) % 90 + 20},5 м²`, metro: `М${i % 40}` } }));
  const s = sheets.make({ lang: "ru", columns: flats().columns.map(({ id, name }) => ({ id, name })), rows });
  const from = performance.now();
  const own = sheets.add(s, { name: "За метр", formula: "цена ÷ площадь" });
  s.sort = [{ id: own.id, down: false }]; s.group = "metro"; s.totals = { [own.id]: "avg" };
  assert.equal(sheets.view(s).rows.length, 2000);
  const took = performance.now() - from;
  assert.ok(took < 400, `${took} ms`);
});
