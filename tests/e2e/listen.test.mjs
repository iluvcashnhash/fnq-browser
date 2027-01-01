/** Listening to a book while doing something else. The voice program makes tones, and the models are tiny files. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, afterEach, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";
import { epub, fb2, pdf, tale } from "./samples.mjs";

let b, home, site, boats, sails, fox;
const problems = [];
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
const models = mkdtempSync(join(tmpdir(), "fnq-models-"));
for (const name of ["qwen-tokenizer-12hz-Q8_0", "qwen-talker-1.7b-customvoice-Q8_0", "qwen-talker-0.6b-customvoice-Q8_0"]) writeFileSync(join(models, `${name}.gguf`), `${name}.gguf\n`.padEnd(name.length + 6, "x"));
for (const name of ["plan.onnx", "words.json", "accent.onnx", "yo.onnx", "homographs.onnx", "sound.onnx"]) writeFileSync(join(models, `russian-${name}`), `russian-${name}\n`);

before(async () => {
  b = await start({
    answer: (path) => `<!doctype html><title>${path}</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><h1>Сайт ${path}</h1><p id="words">Эти слова стоят на странице, а не в книге, и их тоже можно прочитать вслух.</p>`,
    env: { FNQ_TEST_MODELS: pathToFileURL(models).href },
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    // The player stays closed in real life. Here it has to be found and clicked.
    prepare: (ext) => { const code = readFileSync(`${ext}/mini.js`, "utf8"); assert.match(code, /mode: "closed"/); writeFileSync(`${ext}/mini.js`, code.replace('mode: "closed"', 'mode: "open"')); },
  });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));
  const dir = join(b.tmp, "data/pick-books");
  mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries({ "лодки.fb2": tale(), "паруса.fb2": tale("Паруса"), "лиса.fb2": fb2(), "harbour.pdf": pdf(6), "silent.epub": epub({ "a.xhtml": "<html><body><p>* * *</p><p>* * *</p></body></html>" }) })) writeFileSync(join(dir, name), bytes);
  home = await b.open(url("newtab.html"));
  await b.host(home, "book_pick");
  const { books } = await b.host(home, "book_list", { offset: 0 });
  [boats, sails, fox] = ["Лодки", "Паруса", "Лиса в городе"].map((title) => books.find((x) => x.title === title).id);
});
afterEach(async (t) => {
  if (t.passed || !shots) return;
  for (const [i, page] of b.context.pages().entries()) await page.screenshot({ path: join(shots, `failed-${t.name.slice(0, 24).replace(/\W+/g, "-")}-${i}.png`) }).catch(() => {});
});
after(async () => { await b?.stop(); rmSync(models, { recursive: true, force: true }); });

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
/** The answer comes at once or when the book has begun, and not when somebody has given up waiting. */
async function quick(message) {
  const from = Date.now();
  const answer = await b.send(home, message);
  assert.ok(Date.now() - from < 10_000, `${JSON.stringify(message)} took ${Date.now() - from} ms`);
  return answer;
}
const order = async (what, more = {}) => { const a = await quick({ action: "reading", order: what, ...more }); assert.equal(a.error, undefined, JSON.stringify(a.error)); return a.ok; };
const state = () => order("state");
async function listen(id, at) {
  const answer = await quick({ action: "listen", id, at });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
}
const book = (id) => b.host(home, "book_get", { id });
const read = async (id) => { const page = await b.open(url(`book.html?id=${id}`)); await page.locator("body[data-ready]").waitFor(); return page; };
const sounds = (what = "it sounds") => until(async () => (await state()).status === "playing", what);
const player = (page) => page.locator("fnq-player .box");
const press = async (page, name) => { await player(page).hover(); await player(page).locator(`[data-do="${name}"]`).click(); };
const painted = (page) => page.evaluate(() => [...(CSS.highlights.get("said") ?? [])].map(String).join("|"));

test("the first book offers the voices, and then sounds without its tab", async () => {
  const page = await read(boats);
  await order("change", { change: { speed: 2.5 } });
  await page.locator("#speak").click();
  await until(async () => (await state()).status === "download", "the voices are offered");
  await order("download");
  await sounds();
  await until(async () => (await painted(page)).length > 0, "the sentence is painted");
  await page.close();
  const before = (await state()).book.from;
  await until(async () => { const { book } = await state(); return book && (book.from[0] > before[0] || book.from[1] > before[1]); }, "the voice goes on");
  await order("pause");
  const { book: now, status, text: words } = await state();
  assert.equal(status, "paused");
  assert.doesNotMatch(words, /XIX|1 на берегу/);
  await until(async () => String((await book(boats)).place) === String(now.from), "the place is kept");
  assert.equal(await home.evaluate(async () => JSON.stringify(await chrome.storage.local.get()).includes("Лодки")), false, "the title stays in the encrypted database");
  // The voices were offered in the side panel. While it is open, the player is there and on no page.
  const windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await home.bringToFront();
  await home.waitForTimeout(500);
  assert.equal(await player(home).count(), 0);
  await b.worker.evaluate((id) => chrome.sidePanel.close({ windowId: id }), windowId);
});

test("the small player lies over fnq's pages and moves to the corner where it is put", async () => {
  await home.bringToFront();
  await player(home).waitFor();
  assert.match(await player(home).innerText(), /Лодки/);
  await listen(fox);
  await until(async () => (await state()).book?.id === fox, "the longer book");
  await order("pause");
  await until(async () => /Лиса в городе/.test(await player(home).innerText()), "the player has it too");
  await shot(home, "mini-ask");
  await press(home, "no");
  await until(async () => (await home.evaluate(async () => (await chrome.storage.local.get("mini")).mini))?.asked, "the answer is kept");
  await home.mouse.move(600, 300);
  await until(async () => (await player(home).getAttribute("class")) === "box", "it folds");
  await shot(home, "mini");
  await press(home, "resume");
  await sounds();
  // The player listens only to a person, and a list that is set by a script does not count.
  await player(home).hover();
  await player(home).locator("select").first().selectOption("0.75");
  await home.waitForTimeout(300);
  assert.equal((await state()).settings.speed, 2.5);
  await player(home).locator("select").first().focus();
  await home.keyboard.type("1");
  await home.keyboard.press("Enter");
  await until(async () => (await state()).settings.speed < 2, "the speed");
  await shot(home, "mini-open");
  const box = await player(home).locator(".words").boundingBox();
  await home.mouse.move(box.x + 20, box.y + 5);
  await home.mouse.down();
  await home.mouse.move(200, 150, { steps: 6 });
  await home.mouse.up();
  await until(async () => { const b = await player(home).boundingBox(); return b.x < 120 && b.y < 160; }, "in the other corner");
  await home.reload();
  await until(async () => (await player(home).boundingBox().catch(() => null))?.x < 120, "and there after a reload");
  await home.evaluate(() => chrome.storage.local.set({ miniCorner: "br" }));
  await order("pause");
});

test("fifteen seconds back and forward are one click in the small player", async () => {
  await listen(fox, [0, 0]);
  await sounds();
  await until(async () => (await state()).index >= 4, "some sentences later");
  await press(home, "pause");
  await until(async () => (await state()).status === "paused", "it rests");
  const before = (await state()).index;
  await press(home, "back15");
  await until(async () => (await state()).index < before, "back");
  const there = (await state()).index;
  assert.equal((await state()).status, "paused");
  await press(home, "next15");
  await until(async () => (await state()).index > there, "forward");
  const row = await player(home).locator(".row").first().evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(row[0] <= row[1], `all buttons fit: ${row}`);
  await shot(home, "mini-fifteen");
});

test("sites get the player only when that is wanted", async () => {
  site = await b.open(`${b.base}/first`);
  await order("resume");
  await sounds();
  await site.waitForTimeout(500);
  assert.equal(await site.locator("fnq-player").count(), 0, "not wanted");
  await home.bringToFront();
  await options(home, "mini", flip);
  await until(async () => (await home.evaluate(async () => (await chrome.storage.local.get("mini")).mini)).on, "turned on");
  await site.bringToFront();
  await player(site).waitFor();
  assert.match(await player(site).innerText(), /Лиса в городе/);
  await until(async () => await player(site).locator("canvas").count() === 1, "the cover is drawn although the page forbids pictures");
  await player(site).hover();
  await shot(site, "mini-site");
  // Only a person can press it.
  await site.evaluate(() => document.querySelector("fnq-player").shadowRoot.querySelector('[data-do="pause"]').click());
  await site.waitForTimeout(300);
  assert.equal((await state()).status, "playing");
  await press(site, "pause");
  await until(async () => (await state()).status === "paused", "paused from the site");
  await site.goto(`${b.base}/second`);
  await player(site).waitFor();
  await press(site, "resume");
  await sounds("from the next page");
  const answer = await b.worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, url: "http://127.0.0.1/*" }); const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => Promise.all([chrome.runtime.sendMessage({ mini: "state" }), chrome.runtime.sendMessage({ mini: "toString" }), chrome.runtime.sendMessage({ action: "host", request: { op: "book_list", offset: 0 } }).catch(() => null)]) }); return result; });
  assert.equal(answer[0].ok.id, undefined, "the page's script does not get the number of the book");
  assert.equal(answer[1].error.code, "invalid");
  assert.equal(answer[2] ?? null, null);
});

test("the player opens the book at the voice, and who scrolls away stays there", async () => {
  await b.host(home, "book_place", { id: fox, place: [0, 0], done: 0 });
  await listen(fox, [0, 900]);
  await until(async () => (await state()).book?.id === fox, "the other book sounds");
  await press(site, "open");
  await until(() => b.context.pages().some((p) => p.url().includes(fox)), "the book opens");
  const page = b.context.pages().find((p) => p.url().includes(fox));
  await page.locator("body[data-ready]").waitFor();
  await until(async () => (await painted(page)).length > 0, "painted");
  const said = async () => (await state()).text;
  await until(async () => { const [a, z] = [await said(), await painted(page)]; return a.replace(/\s+/g, " ").trim() === z.replace(/\s+/g, " ").trim(); }, "the same sentence");
  await shot(page, "listen-book");
  await page.locator("#view").click({ position: { x: 300, y: 300 } });
  await page.keyboard.press("End");
  await page.locator("#way").waitFor();
  await shot(page, "listen-away");
  await page.waitForTimeout(1500);
  assert.ok((await book(fox)).done < 0.2, "looking somewhere else does not move the place");
  assert.equal(await page.locator("#way").isVisible(), true);
  await page.locator('[data-do="toVoice"]').click();
  await until(async () => await page.locator("#way").isHidden(), "back at the voice");
  // Silent, the page leads again, and the voice goes on where the eyes are.
  await order("pause");
  await page.locator("#view").click({ position: { x: 300, y: 300 } });
  for (let i = 0; i < 4; i++) await page.keyboard.press("PageDown");
  const place = async () => (await book(fox)).place;
  const from = (await state()).book.from;
  await until(async () => (await place())[0] > from[0] || (await place())[1] > from[1] + 500, "the page has moved the place");
  await page.waitForTimeout(900);
  const eyes = await place();
  await order("resume");
  await sounds();
  const voice = (await state()).book.from;
  assert.ok(voice[0] === eyes[0] && Math.abs(voice[1] - eyes[1]) < 200, `${voice} ${eyes}`);
  await page.keyboard.press("Home");
  await page.locator('[data-do="listenHere"]').click();
  await until(async () => { const { book } = await state(); return book?.from[0] === 0 && book.from[1] < 100; }, "from the beginning");
  await page.close();
});

test("chapters that were heard get their sign, and the timer stops at the end of one", async () => {
  await order("change", { change: { speed: 2.5 } });
  await listen(sails, [0, 0]);
  await until(async () => (await state()).book?.chapter === "Глава I", "the first chapter");
  await order("sleep", { what: "chapter" });
  await until(async () => (await state()).status === "paused", "it stops by itself");
  const now = await state();
  assert.deepEqual([now.book.chapter, now.book.sleep], ["Глава II", null]);
  await order("chapter");
  await until(async () => (await state()).book?.chapter === "Глава III", "the next chapter");
  await order("pause");
  const page = await read(sails);
  await page.locator('#toc [data-mark="chapterHeard"]').waitFor();
  assert.deepEqual(await page.locator("#toc li").evaluateAll((rows) => rows.slice(0, 4).map((r) => r.querySelector("[data-mark]")?.dataset.mark ?? null)), ["chapterHeard", "chapterRead", null, null]);
  await shot(page, "listen-chapters");
  await page.close();
});

test("the shelf shows what sounds and starts a book without opening it", async () => {
  await home.bringToFront();
  await order("close");
  await home.locator("#books").click();
  await home.locator('.now [data-do="listen"]').click();
  await sounds();
  assert.equal(b.context.pages().some((p) => p.url().startsWith(url("book.html"))), false);
  await home.locator("#shelf .book", { hasText: "Лиса в городе" }).click({ button: "right" });
  await home.locator(".menu").getByText(await text("listen"), { exact: true }).click();
  await home.locator("#shelf").getByText(new RegExp(await text("listening"))).or(home.locator('.now [data-do="listen"][title="' + await text("readPause") + '"]')).first().waitFor();
  await until(async () => (await state()).book?.id === fox, "the other book");
  await shot(home, "listen-shelf");
  await home.keyboard.press("Escape");
});

test("the last words are kept when the book ends, is closed or gives way to another one", async () => {
  await order("change", { change: { speed: 2.5 } });
  const { sizes } = await book(boats);
  await listen(boats, [sizes.length - 2, 0]); // the last chapter before the notes
  await until(async () => (await state()).status === "idle", "heard to its end");
  await until(async () => (await book(boats)).done === 1, "and marked so");
  await listen(sails, [0, 0]);
  await until(async () => (await state()).index >= 2, "it goes on");
  const { from } = (await state()).book;
  await listen(fox);
  await until(async () => (await state()).book?.id === fox, "the other book");
  await until(async () => { const { place } = await book(sails); return place[0] > from[0] || place[1] >= from[1]; }, "the place of the first one");
  await until(async () => (await state()).index >= 1, "a sentence later");
  const last = (await state()).book.from;
  await order("close");
  await until(async () => { const { place } = await book(fox); return place[0] > last[0] || place[1] >= last[1]; }, "the place at the end");
  // A book without words says so and takes nothing away.
  await listen(fox);
  const silent = (await b.host(home, "book_list", { offset: 0 })).books.find((x) => x.title === "The Quiet Harbour").id;
  assert.equal((await quick({ action: "listen", id: silent })).error?.code, "book_silent");
  assert.equal((await state()).offer?.id, fox);
  await order("resume");
  await until(async () => (await state()).book?.id === fox, "it goes on");
});

test("a selection is read in between, and one click goes on with the book", async () => {
  await sounds();
  const { from } = (await state()).book;
  await site.bringToFront();
  await site.evaluate(() => getSelection().selectAllChildren(document.querySelector("#words")));
  await b.worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, url: "http://127.0.0.1/*" }); chrome.contextMenus.onClicked.dispatch({ menuItemId: "read-aloud", frameId: 0, selectionText: "?" }, tab); });
  await until(async () => /Эти слова стоят/.test((await state()).text), "the selection is read");
  assert.equal((await state()).book, null);
  await until(async () => (await state()).status === "idle", "read to its end");
  assert.equal((await state()).offer?.id, fox);
  const panel = await b.open(url("panel.html"));
  await panel.locator('#player [data-order="resume"]').waitFor();
  await shot(panel, "listen-offer");
  await panel.close();
  await press(site, "resume");
  await sounds();
  const now = (await state()).book;
  assert.ok(now.id === fox && (now.from[0] > from[0] || now.from[1] >= from[1]), "from the same place");
});

test("listening counts for the goal of the day, and a lost hidden page loses nothing", async () => {
  const seconds = () => home.evaluate(async () => Object.values((await chrome.storage.local.get("readTime")).readTime?.days ?? {}).reduce((a, n) => a + n, 0));
  await home.bringToFront();
  const before = await seconds();
  await until(async () => await seconds() > before + 5, "the time grows");
  assert.ok(await home.evaluate(async (id) => Object.values((await chrome.storage.local.get("readTime")).readTime.books).some((day) => day[id] > 5), fox), "and it is known which book it was");
  await order("pause");
  const { from } = (await state()).book;
  await until(async () => String((await book(fox)).place) === String(from), "saved");
  await b.worker.evaluate(() => chrome.offscreen.closeDocument());
  await until(async () => (await state()).status === "idle", "nothing sounds");
  assert.equal((await state()).offer.id, fox, "it can go on, but does not start by itself");
  await player(home).waitFor();
  await b.worker.evaluate(() => chrome.offscreen.hasDocument());
  await press(home, "resume");
  await sounds();
  assert.deepEqual((await state()).book.from[0], from[0]);
});

test("a PDF is read over its pages, and a book that is deleted falls silent", async () => {
  const { books } = await b.host(home, "book_list", { offset: 0 });
  const { id } = books.find((x) => x.paged);
  await b.send(home, { action: "listen", id, at: [1, 0] });
  await until(async () => (await state()).book?.id === id, "the PDF sounds");
  assert.match((await state()).text, /Chapter 2|Page 2/);
  const page = await read(id);
  await until(async () => (await painted(page)).length > 0, "painted on the page");
  await shot(page, "listen-pdf");
  await page.close();
  await b.host(home, "book_remove", { id });
  await until(async () => { const s = await state(); return s.status === "idle" && !s.offer; }, "silent");
  await until(async () => await player(home).count() === 0 && await player(site).count() === 0, "the player goes");
  await site.reload();
  await site.waitForTimeout(400);
  assert.equal(await site.locator("fnq-player").count(), 0);
  assert.equal(await b.worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts({ ids: ["mini"] })).length), 0, "no script stays in the pages");
});

test("no page of fnq had an error", () => assert.deepEqual(problems, []));
