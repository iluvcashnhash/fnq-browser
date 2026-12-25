/** Finding lists on made-up pages and reading their fields. The parts run in an ordinary page here, without the extension. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { LIVE, PAGES, flats } from "./table-pages.mjs";

const ext = resolve(import.meta.dirname, "../../extension");
const words = JSON.parse(readFileSync(join(ext, "_locales/ru/messages.json"), "utf8"));
let browser, page;
before(async () => { browser = await chromium.launch({ executablePath: process.env.FNQ_CHROMIUM, headless: true }); page = await browser.newPage(); });
after(() => browser?.close());

async function show(html) {
  await page.setContent(html);
  await page.evaluate((w) => { globalThis.chrome = { ...globalThis.chrome, i18n: { getMessage: (k, v = []) => (w[k]?.message ?? "").replace(/\$(\d)/g, (_, n) => v[n - 1] ?? "") } }; }, words);
  for (const part of ["values", "find"]) await page.addScriptTag({ content: readFileSync(join(ext, `table/${part}.js`), "utf8") });
}
/** What the best list of the page says, without its elements. */
const best = () => page.evaluate(() => {
  const { find } = fnqTable, [list] = find.survey();
  const { rows, columns } = find.readList(list);
  return { kind: list.kind, box: list.box.id, head: Boolean(list.head), columns, names: columns.filter((c) => !c.hidden).map((c) => c.name), rows: rows.map((r) => Object.fromEntries(columns.map((c) => [c.name, r.cells[c.id]]))), hrefs: rows.map((r) => r.href) };
});

test("cards of flats", async () => {
  for (const name of ["cards", "blocks"]) {
    await show(PAGES[name]());
    const got = await best();
    assert.deepEqual([got.kind, got.box, got.rows.length], ["cards", "list", 40], name);
    for (const n of ["Название", "Цена", "Старая цена", "Площадь", "Метро", "Комнаты", "Этаж"]) assert.ok(got.names.includes(n), `${n} in ${got.names}`);
    got.rows.forEach((r, i) => {
      const f = flats[i];
      assert.equal(Number(r["Цена"].replace(/\D/g, "")), f.price, JSON.stringify(r));
      assert.equal(r["Площадь"], `${f.area} м²`);
      assert.equal(r["Метро"], f.metro);
      assert.equal(Number.parseInt(r["Комнаты"], 10), f.rooms);
      assert.equal(Boolean(r["Старая цена"]), f.old);
    });
    assert.equal(got.names.length, 7, got.names.join());
  }
});

test("a few cards are enough to know that a lowered price is a price and a badge is none", async () => {
  const wrong = [];
  for (let p = 1; p <= 14; p++) {
    await show(LIVE.paged(p));
    const got = await best();
    if (got.names.filter((n) => n.startsWith("Цена")).length !== 1 || got.rows.some((r) => !/^[\d\s]+₽$/.test(r["Цена"]))) wrong.push(`${p}: ${got.names} ${got.rows.map((r) => r["Цена"]).join("|")}`);
  }
  assert.deepEqual(wrong, []);
  // What comes later goes into the same columns, also with classes that the first cards did not have.
  await show(LIVE.paged(1));
  const later = await page.evaluate((all) => {
    const { find } = fnqTable, [list] = find.survey();
    for (const c of [...document.querySelectorAll("#list .card--sold, #list .card:has(.card__price--sale)")]) c.remove();
    const before = find.readList(find.renew(list));
    document.querySelector("#list").insertAdjacentHTML("beforeend", all);
    const { rows, columns } = find.readList(find.renew(list), { before });
    const { id } = columns.find((c) => c.name === "Цена");
    return rows.map((r) => r.cells[id]);
  }, LIVE.paged(2).match(/<article[^]*<\/article>/)[0]);
  assert.ok(later.length > 14 && later.every((s) => /^[\d\s]+₽$/.test(s)), later.join("|"));
});

test("a table with joined cells and two rows of headers", async () => {
  await show(PAGES.table());
  const got = await best();
  assert.equal(got.kind, "table");
  assert.deepEqual(got.names, ["Город", "Округ", "Население / 2015", "Население / 2025"]);
  assert.deepEqual(got.rows.map((r) => [r["Город"], r["Округ"]]), [["Москва", "Центр"], ["Тула", "Центр"], ["Казань", "Поволжье"], ["Псков", "Северо-Запад"]]);
});

test("rows of divs, cells that lie flat, and terms with their meanings", async () => {
  await show(PAGES.rows());
  let got = await best();
  assert.deepEqual([got.head, got.names, got.rows.length], [true, ["Товар", "Вес", "Цена"], 4]);
  assert.equal(got.rows[1]["Вес"], "1,5 кг");
  await show(PAGES.cells());
  got = await best();
  assert.deepEqual([got.kind, got.names, got.rows.length, got.rows[0]["Валюта"]], ["flat", ["Валюта", "Курс", "Дата"], 4, "Доллар"]);
  await show(PAGES.turns());
  got = await best();
  assert.deepEqual([got.kind, got.rows.length], ["turns", 4]);
  assert.deepEqual(Object.values(got.rows[2]).slice(0, 2), ["Вологда", "307 000 жителей"]);
});

test("wider and narrower around the pointer", async () => {
  await show(PAGES.cards());
  const kinds = await page.evaluate(() => fnqTable.find.around(document.querySelector(".facts span")).map((l) => [l.box.id || l.box.className, l.items.length]));
  assert.ok(kinds.some(([box, n]) => box === "list" && n === 40), JSON.stringify(kinds));
  await show(PAGES.table());
  const table = await page.evaluate(() => fnqTable.find.around(document.querySelector("td")).map((l) => [l.kind, l.items.length]));
  assert.deepEqual(table[0], ["table", 4]);
});

test("the same list is found again on another page, also without being drawn", async () => {
  await show(PAGES.cards());
  const got = await page.evaluate((html) => {
    const { find } = fnqTable, [list] = find.survey(), seen = find.readList(list);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const other = find.again(JSON.parse(JSON.stringify(find.tokenOf(list))), doc, false);
    const read = find.readList(other, { before: { columns: seen.columns, map: seen.map }, live: false, base: "https://example.org/two/" });
    return { n: read.rows.length, first: read.rows[0].cells, was: seen.rows[0].cells, href: read.rows[0].href };
  }, PAGES.cards());
  assert.equal(got.n, 40);
  assert.deepEqual(got.first, got.was);
  assert.equal(got.href, "https://example.org/flat/1");
});

test("two thousand cards are read quickly", async () => {
  await show(PAGES.cards().replace(/(<div id="list"[^>]*>)([\s\S]*)(<\/div><footer>)/, (_, a, b, c) => a + b.repeat(50) + c));
  const [n, took] = await page.evaluate(() => { const { find } = fnqTable; const [list] = find.around(document.querySelector("#list > article")).filter((l) => l.box.id === "list"); const from = performance.now(); const { rows } = find.readList(list); return [rows.length, performance.now() - from]; });
  assert.equal(n, 2000);
  console.log(`# reading 2000 cards: ${Math.round(took)} ms`);
  assert.ok(took < 1500, `${took} ms`);
});
