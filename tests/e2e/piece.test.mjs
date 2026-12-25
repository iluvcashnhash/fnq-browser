/** Finding a piece of a page again after the page has changed, and reading a page as blocks. No fnq is needed here, only a browser. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const code = ["page-parts.js", "page-piece.js"].map((f) => readFileSync(new URL(`../../extension/${f}`, import.meta.url), "utf8")).join("\n");
let browser, page;
before(async () => { browser = await chromium.launch({ executablePath: process.env.FNQ_CHROMIUM, headless: true }); page = await browser.newPage(); });
after(() => browser?.close());

async function show(html) {
  await page.setContent(`<!doctype html><meta charset=utf-8>${html}`);
  await page.evaluate(code);
}
const describe = (query) => page.evaluate((q) => fnqPiece.describe(document.querySelector(q)), query);
/** What fnq reads now: a value or the name of a trouble. */
const now = (piece) => page.evaluate((p) => { const { seen, trouble } = fnqPiece.find(p); return trouble ?? (seen.number ?? (seen.entries ? seen.entries.map((e) => e.text) : seen.text)); }, piece);
const number = (line) => page.evaluate((l) => fnqParts.numberIn(l), line);

const shop = (price, { extra = "", wrap = (x) => x, cls = "price-now", old = "" } = {}) => `<header><a href=/>Shop</a></header>${extra}
<main><h1>Flight Moscow to Rome</h1><p>One way, one adult, with a small bag.</p>
${wrap(`<div class="offer"><span class=label>Total for the trip</span> ${old}<b class="${cls}">${price}</b><button>Buy ticket</button></div>`)}</main>
<section><h2>Others looked at</h2><div class=card><a href=/paris>Flight Moscow to Paris</a><b class="${cls}">9 900 ₽</b></div><div class=card><a href=/oslo>Flight Moscow to Oslo</a><b class="${cls}">17 300 ₽</b></div></section>`;

test("numbers are read as people write them", async () => {
  await show("");
  for (const [line, value, unit] of [["14 200 ₽", 14200, "₽"], ["14\u00a0200\u00a0руб.", 14200, "₽"], ["$1,299.99", 1299.99, "$"], ["1.299,00 €", 1299, "€"], ["1'299 CHF", 1299, "CHF"], ["от 11 900 до 15 000 ₽", 11900, "₽"],
    ["0.299 €", .299, "€"], ["1.299 €", 1299, "€"], ["11 900 ₽ за 2 билета", 11900, "₽"], ["−5°", -5, "°"], ["12,5 %", 12.5, "%"], ["USD 40", 40, "$"], ["Осталось 3", 3, ""], ["1 234 567", 1234567, ""], ["10–12 €", 10, "€"]]) {
    assert.deepEqual(await number(line), { number: value, unit }, line);
  }
  for (const line of ["", "нет в наличии", "14 200 ₽ 11 900 ₽", "3 of 7", "A4 paper B12", "129 999 99"]) assert.equal(await number(line), null, line);
});

test("a price is found with another value, in a layout that has changed", async () => {
  await show(shop("14 200 ₽"));
  const { number: way } = await describe("main b");
  assert.equal(way.seen.number, 14200);
  await show(shop("11 900 ₽"));
  assert.equal(await now(way.piece), 11900);
  // A banner above, one more wrapper, and other names of classes.
  await show(shop("11 900 ₽", { extra: "<div class=sale><p>Winter sale</p><b>999 ₽</b></div>", wrap: (x) => `<div class=grid><div>${x}</div></div>`, cls: "css-1x9k2p" }));
  assert.equal(await now(way.piece), 11900);
});

test("a neighbor's price is never taken for it", async () => {
  await show(shop("14 200 ₽"));
  const { number: { piece } } = await describe("main b");
  await show(shop("14 200 ₽").replace(/<div class="offer">.*?<\/div>/s, "<p>Sold out</p>"));
  assert.equal(await now(piece), "gone");
  await show("<main><h1>Page not found</h1><p>Look at these</p><b class=price-now>5 000 ₽</b></main>");
  assert.equal(await now(piece), "gone");
  await show(shop("$150"));
  assert.equal(await now(piece), "unit");
});

test("the old price that is struck through is told from the new one", async () => {
  await show(shop("14 200 ₽"));
  const { number: { piece } } = await describe("main b");
  await show(shop("11 900 ₽", { old: '<s><b class="price-now">14 200 ₽</b></s> ' }));
  assert.equal(await now(piece), 11900);
  // Both in one element: only the one that counts is read.
  await show("<main><h1>Boots</h1><p>Price today</p><div class=p><s>14 200 ₽</s> 11 900 ₽</div></main>");
  assert.equal((await describe(".p")).number.seen.number, 11900);
});

test("cents and doubled prices", async () => {
  await show(`<main><h1>Lamp</h1><p>Our price</p><div class=p><span style="position:absolute;width:1px;height:1px;overflow:hidden">$1,299.99</span><span aria-hidden=true><span>$</span><span>1,299</span><sup>99</sup></span></div></main>`);
  assert.equal((await describe(".p")).number.seen.number, 1299.99);
});

test("in a row of goods the right one is found after it has moved, and none when it has gone", async () => {
  const goods = (list) => `<h1>Boots</h1><ul>${list.map(([name, price]) => `<li><a href="/${name}">Boots ${name} winter edition</a><span class=cost>${price} ₽</span></li>`).join("")}</ul>`;
  await show(goods([["alpha", 100], ["bravo", 200], ["carol", 300], ["delta", 400]]));
  const { number: { piece } } = await describe("li:nth-child(2) .cost");
  await show(goods([["zebra", 50], ["alpha", 100], ["carol", 300], ["bravo", 180], ["delta", 400]]));
  assert.equal(await now(piece), 180);
  for (const left of [[["alpha", 100], ["carol", 300], ["delta", 400]], [["carol", 300]]]) {
    await show(goods(left));
    assert.equal(await now(piece), "gone");
  }
});

test("a piece that cannot be told from its neighbors is not offered", async () => {
  await show(`<h1>Numbers</h1><div class=x><i>10 ₽</i><i>20 ₽</i><i>30 ₽</i></div>`);
  assert.equal((await describe("i:nth-child(2)")).number, undefined);
});

test("a size is known by its own words, and one sees when it is back", async () => {
  const sizes = (list) => `<h1>Boots</h1><p>Choose a size</p><div class=sizes>${list.map(([s, off]) => `<button class="size" ${off ? "disabled" : ""}>${s}</button>`).join("")}</div>`;
  await show(sizes([[41, 0], [42, 1], [43, 0]]));
  const { text: way } = await describe("button:nth-child(2)");
  assert.deepEqual(way.seen, { what: "text", text: "42", off: true });
  await show(sizes([[40, 1], [41, 0], [42, 0], [43, 0]]));
  assert.deepEqual(await page.evaluate((p) => fnqPiece.find(p).seen, way.piece), { what: "text", text: "42", off: false });
  await show(sizes([[41, 0], [43, 0]]));
  assert.equal(await now(way.piece), "gone");
});

test("a line of words may change altogether", async () => {
  const stock = (line) => `<main><h1>Blue bicycle</h1><p>Pick up in the shop on Main Street</p><div class=stock>${line}</div><p>Delivery in three days</p></main>`;
  await show(stock("Нет в наличии"));
  const { text: { piece } } = await describe(".stock");
  await show(stock("В наличии"));
  assert.equal(await now(piece), "В наличии");
});

test("a list keeps its entries apart by their links", async () => {
  const jobs = (names, extra = "") => `<base href=https://jobs.example/><h1>Open positions</h1>${extra}<div class=jobs>${names.map((n) => `<article class=job><a href="/job/${n}?utm_source=${Math.random()}">Work as ${n}</a> <small>5 minutes ago</small></article>`).join("")}</div>`;
  await show(jobs(["baker", "pilot", "smith"]));
  const { list: way } = await describe(".jobs");
  assert.equal(way.piece.entry.by, "link");
  await show(jobs(["guide", "smith", "baker", "pilot"], "<p>News: we grow</p>"));
  assert.deepEqual(await now(way.piece), ["guide", "smith", "baker", "pilot"].map((n) => `Work as ${n} 5 minutes ago`));
  const keys = await page.evaluate((p) => fnqPiece.find(p).seen.entries.map((e) => new URL(e.key).pathname + new URL(e.key).search), way.piece);
  assert.equal(keys[0], "/job/guide");
});

test("what stands in fields is never read", async () => {
  await show(`<main><h1>Form</h1><div class=f>Your card <input value="4111 1111 1111 1111"><textarea>secret words</textarea><p contenteditable>draft 77 ₽</p></div></main>`);
  assert.equal(await page.evaluate(() => fnqParts.text(document.querySelector(".f"))), "Your card");
  assert.deepEqual(await page.evaluate(() => fnqParts.blocks().map((b) => b.text)), ["Form", "Your card"]);
});

test("a page becomes blocks, and every place in them leads back to the page", async () => {
  await show(`<nav>Menu</nav><article><h1>New   terms</h1><p>You have <b>14 days</b> to
 return&nbsp;it.<br>Then not.</p><ul><li>First</li><li>Second <i>one</i></li></ul><table><tr><th>Fee</th><td>5 %</td></tr></table><p hidden>Not shown</p>
 <div>Loose words <div>and a part</div> and the rest</div><pre>a  b
 c</pre></article><footer>Address</footer>`);
  const blocks = await page.evaluate(() => fnqParts.blocks().map(({ kind, text }) => [kind, text]));
  assert.deepEqual(blocks, [["heading", "New terms"], ["text", "You have 14 days to return it. Then not."], ["item", "First"], ["item", "Second one"], ["row", "Fee 5 %"], ["text", "Loose words"], ["text", "and a part"], ["text", "and the rest"], ["code", "a b c"]]);
  const words = await page.evaluate(() => { const b = fnqParts.blocks()[1]; const at = b.text.indexOf("days to return"); return fnqParts.rangeOf(b, at, at + 14).toString().replace(/\s+/g, " "); });
  assert.equal(words, "days to return");
});

test("a page can say itself that it is private", async () => {
  for (const [html, why] of [["<input type=password>", "password"], ["<input autocomplete=cc-number>", "card"], ["<input autocomplete=one-time-code>", "card"], ["<meta name=robots content='noindex, follow'>", "noindex"], ["<textarea style='width:900px;height:600px'></textarea>", "editor"], ["<p>Words</p><input type=password hidden><input type=search>", null]]) {
    await show(html);
    assert.equal(await page.evaluate(() => fnqParts.secretive()), why, html);
  }
});

test("a robot check, a sign-in and a slow page are told apart, and a slow one is waited for", async () => {
  await show(shop("14 200 ₽"));
  const { number: { piece } } = await describe("main b");
  const look = (ms) => page.evaluate(([p, ms]) => fnqPiece.look(p, ms), [piece, ms]);
  await show("<title>Just a moment...</title><p>Checking your browser</p>");
  assert.deepEqual(await look(0), { trouble: "captcha" });
  await show("<title>Вход</title><h1>Войдите</h1><input type=password>");
  assert.deepEqual(await look(0), { trouble: "signin" });
  await show("<div id=app></div>");
  await page.evaluate((html) => { setTimeout(() => { document.querySelector("#app").innerHTML = html.replace("X ₽", "0 ₽"); }, 300); setTimeout(() => { document.querySelector("#app").innerHTML = html.replace("X ₽", "11 900 ₽"); }, 900); }, shop("X ₽"));
  assert.equal((await look(8000)).seen.number, 11900);
});

test("a large page is searched in reasonable time", async () => {
  await show(`<main><h1>Prices</h1>${Array.from({ length: 1500 }, (_, i) => `<div class=row><span>Article w${String.fromCharCode(97 + i % 26, 97 + (i / 26 | 0) % 26, 97 + (i / 676 | 0))} name</span><b class=cost>${i + 1} ₽</b></div>`).join("")}</main>`);
  const { number: way } = await describe(".row:nth-of-type(700) .cost");
  const started = Date.now();
  assert.equal(await now(way.piece), 700);
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});
