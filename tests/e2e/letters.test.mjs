/** Text on a board: its size, its width and its look. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, page, folder;
const problems = [];
const things = async () => (await b.host(page, "card_list", { folder, trashed: false, offset: 0 })).cards;
const it = async () => (await things())[0];
const text = () => page.locator(".text-art");
const box = () => text().boundingBox();
const msg = (key) => page.evaluate((k) => chrome.i18n.getMessage(k), key);
const tool = async (key) => page.locator("#look").getByRole("button", { name: await msg(key), exact: true });
const row = async (key) => page.locator(".menu .menu-row", { hasText: await msg(key) });
const style = (name) => text().locator(".words").evaluate((e, n) => getComputedStyle(e)[n], name);
const near = (a, b, by = 2) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** Drags a dot in small steps and returns the box after each of them. */
async function pull(name, dx, dy, steps = 8) {
  const dot = await page.locator(`[data-handle="${name}"]`).boundingBox();
  const [x, y] = [dot.x + dot.width / 2, dot.y + dot.height / 2];
  const seen = [await box()];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x + (dx * i) / steps, y + (dy * i) / steps); seen.push(await box()); }
  await page.mouse.up();
  return seen;
}

before(async () => {
  b = await start({ answer: () => "" });
  page = await b.open(url("board.html"));
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  folder = (await b.host(page, "board_create", { name: "Letters" })).id;
  await page.goto(`${url("board.html")}?folder=${folder}`);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.keyboard.press("t");
  await page.mouse.click(400, 300);
  await page.keyboard.type("Monumental robotics");
  await page.keyboard.press("Escape");
  await text().waitFor();
});
after(() => b?.stop());

test("a corner makes text larger and smaller, evenly and under the pointer", async () => {
  const start = await box();
  const larger = await pull("se", start.width / 2, start.height / 2);
  near(larger.at(-1).width, start.width * 1.5, 4);
  for (const [i, now] of larger.entries()) {
    if (i) assert.ok(now.width > larger[i - 1].width && now.width - larger[i - 1].width < start.width / 8, "it grows without jumps");
    near(now.x, start.x); near(now.y, start.y);
    near(now.height / now.width, start.height / start.width, 0.01);
  }
  // To the side alone was not possible before.
  const smaller = await pull("se", -start.width * 0.6, 0);
  near(smaller.at(-1).width, start.width * 0.9, 6);
  // A little step down does not double it.
  const calm = await pull("se", 0, 20);
  assert.ok(calm.at(-1).width < calm[0].width * 1.1, "it stays calm");
  await until(async () => (await it()).w == null, "its width still follows the words");
});

test("the opposite corner stays in its place", async () => {
  const start = await box();
  for (const now of await pull("nw", -80, -10)) { near(now.x + now.width, start.x + start.width); near(now.y + now.height, start.y + start.height); }
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await until(async () => Math.abs((await box()).width - start.width) < 1, "one step back");
});

test("very long text does not break its lines anew while it grows", async () => {
  await b.host(page, "card_create", { folder, parent: null, title: "", body: "word ".repeat(60).trim(), source: null, x: 0, y: 200, art: { kind: "text", size: 18 } });
  await page.reload();
  const long = page.locator(".text-art", { hasText: "word" });
  await long.click();
  const lines = () => long.evaluate((e) => Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).fontSize) / 1.3));
  const before = await lines();
  assert.ok(before > 1);
  const dot = await page.locator('[data-handle="se"]').boundingBox();
  await page.mouse.move(dot.x + 5, dot.y + 5);
  await page.mouse.down();
  for (const by of [40, 90, 160]) { await page.mouse.move(dot.x + by, dot.y + by / 8); assert.equal(await lines(), before); }
  await page.mouse.up();
  await b.host(page, "card_trash", { id: (await things()).find((c) => c.body.startsWith("word")).id });
  await page.reload();
  await text().click();
});

test("a side changes the width, and the words flow", async () => {
  const start = await box();
  const size = (await it()).art.size;
  const narrow = (await pull("e", -start.width * 0.45, 30)).at(-1);
  near(narrow.width, start.width * 0.55, 8);
  assert.ok(narrow.height > start.height * 1.8, "two lines");
  assert.equal((await it()).art.size, size, "the letters stay as large");
  const right = narrow.x + narrow.width;
  near((await pull("w", -60, 0)).at(-1).x + (await box()).width, right);
  // And with a width of its own it still grows evenly.
  const now = await box();
  const grown = (await pull("se", now.width / 4, now.height / 4)).at(-1);
  near(grown.width / now.width, 1.25, 0.03);
  near(grown.height / now.height, 1.25, 0.05);
});

test("font, weight, line, side, color and background can be chosen", async () => {
  await (await tool("textFont")).click();
  await (await row("font_serif")).click();
  await until(async () => /serif|Georgia/i.test(await style("fontFamily")), "another font");
  for (const name of ["bold", "italic", "underline", "strike"]) await (await tool(`text_${name}`)).click();
  assert.equal(await style("fontWeight"), "700");
  assert.equal(await style("fontStyle"), "italic");
  assert.match(await style("textDecorationLine"), /underline line-through/);
  await page.keyboard.press("ControlOrMeta+KeyB");
  await until(async () => await style("fontWeight") === "400", "the usual keys work too");
  await (await tool("textAlign")).click();
  await (await row("align_center")).click();
  await until(async () => await style("textAlign") === "center", "in the middle");
  await page.locator("#look .colors .swatch[data-color=red]").click();
  await until(async () => await style("color") === "rgb(255, 122, 112)", "red letters");
  await (await tool("textBack")).click();
  await page.locator(".menu .swatch[data-color=yellow]").click();
  await until(async () => await style("backgroundColor") !== "rgba(0, 0, 0, 0)", "a background");
  await (await tool("textBack")).click();
  await (await row("textSolid")).click();
  await until(async () => await style("backgroundColor") === "rgb(247, 199, 68)", "a solid one");
  assert.equal(await style("color"), "rgb(255, 122, 112)", "the letters keep their color");
  await until(async () => (await it()).art.look?.solid, "it is saved");
  assert.deepEqual((await it()).art.look, { font: "serif", bold: false, italic: true, underline: true, strike: true, align: "center", back: "yellow", solid: true });
  await page.reload();
  await text().waitFor();
  assert.match(await style("fontFamily"), /serif|Georgia/i);
});

test("the size is set by steps and by number, and the next text looks the same", async () => {
  await text().click();
  const { size } = (await it()).art;
  await (await tool("textLarger")).click();
  await until(async () => (await it()).art.size > size, "larger");
  await (await tool("textSize")).click();
  await page.locator(".menu .menu-row", { hasText: /^36$/ }).click();
  await until(async () => (await it()).art.size === 36, "36");
  await page.keyboard.press("t");
  await page.mouse.click(300, 600);
  assert.match(await page.locator("textarea.write").evaluate((e) => getComputedStyle(e).fontFamily), /serif|Georgia/i);
  await page.keyboard.type("Next");
  await page.keyboard.press("ControlOrMeta+KeyB");
  assert.equal(await page.locator("textarea.write").evaluate((e) => getComputedStyle(e).fontWeight), "700");
  await page.keyboard.press("Escape");
  await until(async () => (await things()).length === 2, "it is saved");
  const next = (await things()).find((c) => c.body === "Next");
  assert.deepEqual([next.art.size, next.art.look.font, next.art.look.bold, next.color], [36, "serif", true, "red"]);
});

test("a menu does not end the writing, and old text can be dressed while it is changed", async () => {
  const field = page.locator("textarea.write");
  const pickFont = async (name) => { await (await tool("textFont")).click(); await (await row(name)).click(); };
  await page.keyboard.press("t");
  await page.mouse.click(700, 600);
  await pickFont("font_mono");
  assert.match(await field.evaluate((e) => getComputedStyle(e).fontFamily), /mono/i);
  await page.keyboard.type("let a");
  await (await tool("textFont")).click();
  await page.keyboard.press("Escape"); // closes the menu only
  await page.keyboard.type(" = 1;");
  await (await tool("textFont")).click();
  await page.mouse.click(60, 120); // ends the writing too
  await until(async () => !await field.count(), "nothing stays open");
  const find = async () => (await things()).find((c) => c.body.startsWith("let a"));
  await until(async () => (await find())?.body === "let a = 1;", "all of it is saved");
  assert.equal((await find()).art.look.font, "mono");

  await page.waitForTimeout(350); // a button does not open again the menu that its own click closed
  await page.locator(".text-art", { hasText: "let a" }).dblclick();
  await pickFont("font_hand");
  await page.keyboard.press("End");
  await page.keyboard.type(" // one");
  await page.keyboard.press("Escape");
  await until(async () => (await find())?.body === "let a = 1; // one", "the change is saved");
  assert.equal((await find()).art.look.font, "hand");
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await until(async () => (await find()).art.look.font === "mono", "the font goes one step back");
});

test("in half a window everything of the bar can be reached", async () => {
  await page.setViewportSize({ width: 520, height: 800 });
  await text().first().click({ force: true });
  for (const button of await page.locator("#look button:visible").all()) {
    const { x, width } = await button.boundingBox();
    assert.ok(x >= 0 && x + width <= 520, await button.getAttribute("aria-label"));
  }
  const [look, tools] = [await page.locator("#look").boundingBox(), await page.locator("#tools").boundingBox()];
  assert.ok(look.y + look.height <= tools.y, "the bars do not overlap");
  assert.deepEqual(problems, []);
});
