/** However many pages of fnq stand side by side, what is read aloud has one player. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";
import { fb2 } from "./samples.mjs";

let b, home, fox;
const problems = [];
const shots = process.env.FNQ_SHOTS;
const models = mkdtempSync(join(tmpdir(), "fnq-models-"));
for (const name of ["qwen-tokenizer-12hz-Q8_0", "qwen-talker-1.7b-customvoice-Q8_0", "qwen-talker-0.6b-customvoice-Q8_0"]) writeFileSync(join(models, `${name}.gguf`), `${name}.gguf\n`.padEnd(name.length + 6, "x"));
for (const name of ["plan.onnx", "words.json", "accent.onnx", "yo.onnx", "homographs.onnx", "sound.onnx"]) writeFileSync(join(models, `russian-${name}`), `russian-${name}\n`);

before(async () => {
  b = await start({
    answer: (path) => `<!doctype html><title>${path}</title><h1>Site ${path}</h1>`,
    env: { FNQ_TEST_MODELS: pathToFileURL(models).href },
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => { const code = readFileSync(`${ext}/mini.js`, "utf8"); assert.match(code, /mode: "closed"/); writeFileSync(`${ext}/mini.js`, code.replace('mode: "closed"', 'mode: "open"')); },
  });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));
  const dir = join(b.tmp, "data/pick-books");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "лиса.fb2"), fb2());
  home = await b.open(url("newtab.html"));
  await b.host(home, "book_pick");
  fox = (await b.host(home, "book_list", { offset: 0 })).books[0].id;
  await order("download");
  await until(async () => (await b.host(home, "voice_status")).installed, "the voices are here");
  const a = await b.send(home, { action: "listen", id: fox });
  assert.equal(a.error, undefined, JSON.stringify(a.error));
  await order("pause");
});
after(async () => { await b?.stop(); rmSync(models, { recursive: true, force: true }); });

const order = async (what, more = {}) => { const a = await b.send(home, { action: "reading", order: what, ...more }); assert.equal(a.error, undefined, JSON.stringify(a.error)); return a.ok; };
/** The pages that are seen and have the player. */
async function players() {
  const all = await Promise.all(b.context.pages().map(async (page) => (await page.evaluate(() => !document.hidden && Boolean(document.querySelector("fnq-player")))) ? new URL(page.url()).pathname : null));
  return all.filter(Boolean);
}
/** Waits for the place, and that it stays there. */
async function only(where, why) {
  let now;
  await until(async () => { now = await players(); return String(now) === String(where); }, `${why}: ${where}`).catch((e) => { throw new Error(`${e.message}, but it was: ${now}`); });
  await home.waitForTimeout(400);
  assert.deepEqual(await players(), where, why);
}
const tabOf = (page) => page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
const split = (one, two) => b.worker.evaluate((ids) => chrome.tabs.createSplit(ids), [one, two]);
const panels = () => b.worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] })).map((c) => /\/\w+\.html/.exec(c.documentUrl ?? "")?.[0] ?? "coming").join());
const picture = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };

test("the worker knows every page that can show the player", async () => {
  const ext = join(b.tmp, "ext");
  const load = readdirSync(ext).filter((f) => f.endsWith(".html") && /src="mini\.js"/.test(readFileSync(join(ext, f), "utf8"))).map((f) => f.slice(0, -5)).sort();
  const code = readFileSync(join(ext, "lib/mini.js"), "utf8");
  assert.deepEqual([.../PLACES = new Set\(\[(.*?)\]\)/.exec(code)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), load);
});

test("a book and a board side by side have one player, and it does not lie on the words", async () => {
  const book = await b.open(url(`book.html?id=${fox}`));
  await book.locator("body[data-ready]").waitFor();
  await only(["/book.html"], "alone, the book has it");
  const board = await b.open(url("board.html"));
  await split(await tabOf(book), await tabOf(board));
  await until(async () => !await book.evaluate(() => document.hidden) && !await board.evaluate(() => document.hidden), "both are seen");
  await only(["/board.html"], "side by side");
  await order("resume");
  await only(["/board.html"], "while it sounds");
  // The player does not follow the clicks from one half to the other.
  for (const page of [book, board, book]) { await b.worker.evaluate((id) => chrome.tabs.update(id, { active: true }), await tabOf(page)); await only(["/board.html"], "after a click"); }
  await order("pause");
  await board.close();
  await only(["/book.html"], "the board is closed");
  await book.close();
});

test("while the side panel is open, only the panel has the player", async () => {
  await home.bringToFront();
  await only(["/newtab.html"], "before");
  // The browser opens the panel only from a real click.
  await home.evaluate(async () => { const { id: windowId } = await chrome.windows.getCurrent(); document.body.addEventListener("click", () => chrome.sidePanel.open({ windowId }), { once: true, capture: true }); });
  await home.mouse.click(640, 5);
  await until(async () => await panels() === "/panel.html", "the panel is open");
  await only([], "with the panel");
  const board = await b.open(url("board.html"));
  await only([], "another tab of this window");
  await board.close();
  await home.bringToFront();
  const windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await b.worker.evaluate((id) => chrome.sidePanel.close({ windowId: id }), windowId);
  await until(async () => await panels() === "", "the panel is closed");
  await only(["/newtab.html"], "after");
  // The archive stands in the panel instead, and there is no player in it.
  await home.locator("#archive").click();
  await until(async () => await panels() === "/archive.html", "the archive is open");
  await only(["/newtab.html"], "with the archive");
  await b.worker.evaluate((id) => chrome.sidePanel.close({ windowId: id }), windowId);
});

test("a site next to the book leaves the player to the book", async () => {
  if (await home.locator("fnq-player .ask").isVisible().catch(() => false)) await b.send(home, { action: "mini_turn", on: true });
  else await options(home, "mini", flip);
  const site = await b.open(`${b.base}/site`);
  await only(["/site"], "alone, the site has it");
  const book = await b.open(url(`book.html?id=${fox}`));
  await split(await tabOf(book), await b.worker.evaluate(async () => (await chrome.tabs.query({ url: "http://127.0.0.1/*" })).at(-1).id));
  await only(["/book.html"], "side by side");
  await book.close();
  await only(["/site"], "alone again");
  await site.close();
  await b.send(home, { action: "mini_turn", on: false });
});

test("of several windows, one has the player", async () => {
  await home.bringToFront();
  const [other] = await Promise.all([b.context.waitForEvent("page"), b.worker.evaluate((u) => chrome.windows.create({ url: u, focused: true }), url("board.html"))]);
  await other.waitForLoadState();
  await until(async () => (await players()).length === 1, "one of them");
  await home.waitForTimeout(600);
  assert.equal((await players()).length, 1);
  await other.close();
  await only(["/newtab.html"], "the other window is gone");
});

test("the player of the panel can do what the small one can", async () => {
  await order("resume");
  const panel = await b.open(url("panel.html"));
  await panel.setViewportSize({ width: 360, height: 760 });
  const button = (what) => panel.locator(`#player [data-order="${what}"]`);
  for (const what of ["back15", "back", "next", "next15", "chapter", "sleep"]) await button(what).waitFor();
  const wide = await panel.locator("#player").evaluate((e) => [...e.querySelectorAll(".row > *")].filter((c) => c.checkVisibility() && c.getBoundingClientRect().right > innerWidth - 4).map((c) => c.title || c.className));
  assert.deepEqual(wide, [], "nothing is cut off");
  await button("sleep").selectOption("30");
  await until(async () => (await order("state")).book.sleep?.until > Date.now() + 28 * 60_000, "it falls silent in half an hour");
  await until(async () => /30/.test(await button("sleep").evaluate((s) => s.selectedOptions[0].text)), "and says so");
  await picture(panel, "panel-player");
  await button("sleep").selectOption("chapter");
  await until(async () => { const { sleep } = (await order("state")).book; return sleep && !sleep.until; }, "to the end of the chapter");
  await button("sleep").selectOption("off");
  await until(async () => !(await order("state")).book.sleep, "off");
  const { chapter } = (await order("state")).book;
  if (await button("chapter").isEnabled()) { await button("chapter").click(); await until(async () => (await order("state")).book.chapter !== chapter, "the next chapter"); }
  await panel.locator("#player .book").click();
  await until(() => b.context.pages().some((p) => p.url().includes(`book.html?id=${fox}`)), "the book opens");
  await panel.close();
});

test("no page of fnq had an error", () => assert.deepEqual(problems, []));
