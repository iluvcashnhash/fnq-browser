/** The board's page as the apps show it, over a real core (examples/talk.rs) and in a browser without the extension. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { after, before, beforeEach, test } from "node:test";

const root = resolve(import.meta.dirname, "../..");
const engines = createRequire(join(root, "tests/e2e/browser.mjs"))("playwright-core");
const ENGINE = process.env.FNQ_ENGINE ?? "chromium"; // or webkit, or firefox
const only = (engine) => ({ skip: ENGINE !== engine && `only ${engine} can be driven like this` });
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let tmp, out, browser, core, server, SITE;
const open = [];
const build = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, "build.mjs"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** A real core in a folder of its own. */
function talk() {
  const child = spawn(join(process.env.CARGO_TARGET_DIR ?? join(root, "target"), "debug/examples/talk"), [mkdtempSync(join(tmp, "data-"))], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = [];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()(line));
  const ask = (text) => new Promise((done) => { waiting.push(done); child.stdin.write(`${text}\n`); });
  return { ask, stop: () => child.stdin.end(), async made(op, fields = {}) {
    const answer = JSON.parse(await ask(JSON.stringify({ op, ...fields })));
    assert.equal(answer.error, undefined, JSON.stringify(answer.error));
    return answer.ok;
  } };
}

async function until(check, what) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${what}`);
}

/**
 * The page in a phone. `answer(request, next)` stands between the page and the core. `asked` are all requests,
 * `strange` all addresses outside the page's own.
 */
async function phone({ locale = "ru-RU", answer = (_, next) => next(), prepare, transport = true, context: more = {} } = {}) {
  const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 }, hasTouch: true, ...(ENGINE === "firefox" ? {} : { isMobile: true }), ...more });
  open.push(context);
  context.setDefaultTimeout(Number(process.env.FNQ_WAIT ?? 15_000));
  const [asked, strange, errors] = [[], [], []];
  context.on("request", (r) => { if (/^\w+:\/\//.test(r.url()) && new URL(r.url()).origin !== SITE) strange.push(r.url()); });
  if (prepare) await context.addInitScript(prepare);
  if (transport) {
    await context.exposeFunction("askPhone", async (text) => {
      const request = JSON.parse(text);
      asked.push(request);
      const result = await answer(request, () => core.ask(text));
      return typeof result === "string" ? result : JSON.stringify(result);
    });
    await context.addInitScript(() => {
      globalThis.fnqTransport = { send: (text) => (typeof text === "string" ? globalThis.askPhone(text) : Promise.reject(new Error("not a text"))), onEvent(fn) { globalThis.tellPage = fn; } };
    });
  }
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Viewport argument key/.test(m.text())) errors.push(m.text()); });
  const show = () => page.goto(`${SITE}/board.html`);
  await show();
  return { page, context, asked, strange, errors, show, of: (op) => asked.filter((r) => r.op === op) };
}
const card = (page, name) => page.locator(".item", { hasText: name });
const fields = { folder: null, parent: null, title: "", body: "", source: null, color: null, w: null, h: null, layer: 0, art: null };

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "fnq-pages-"));
  out = join(tmp, "out");
  build(out);
  server = createServer((req, res) => {
    const file = join(out, new URL(req.url, "http://x").pathname);
    if (!existsSync(file)) return res.writeHead(404).end();
    res.setHeader("content-type", TYPES[extname(file)] ?? "text/plain").end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  SITE = `http://127.0.0.1:${server.address().port}`;
  browser = await engines[ENGINE].launch({ headless: true, executablePath: process.env.FNQ_BROWSER || undefined });
});
beforeEach(() => { core?.stop(); core = talk(); });
after(async () => {
  core?.stop();
  for (const context of open) await context.close();
  await browser?.close();
  server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

/* ---------- making the pages ---------- */

test("the built page has all that it loads, and nothing of the extension's other pages", () => {
  const all = readdirSync(out, { recursive: true }).map(String);
  for (const file of ["board.html", "board.js", "phone.js", "touch.js", "phone.css", "messages.js", "icons/ui.svg", "lib/math/temml.js", "lib/math/math.css", "lib/math/LICENSE"]) assert.ok(all.includes(file), file);
  for (const file of ["mini.js", "background.js", "manifest.json", "panel.html", "lib/host.js"]) assert.ok(!all.includes(file), file);
  const html = readFileSync(join(out, "board.html"), "utf8");
  assert.ok(!html.includes("mini.js"));
  assert.ok(html.indexOf("phone.js") < html.indexOf("board.js"), "the stand-in runs first");
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self';/);
});

test("a script of the app goes in front, and a page that has changed is not built", () => {
  const first = join(tmp, "bridge.js");
  writeFileSync(first, "globalThis.bridge = 1;");
  build(join(tmp, "with"), "--first", first);
  const html = readFileSync(join(tmp, "with/board.html"), "utf8");
  assert.ok(html.indexOf('src="bridge.js"') > 0 && html.indexOf('src="bridge.js"') < html.indexOf('src="phone.js"'));
  assert.ok(existsSync(join(tmp, "with/bridge.js")));

  const old = join(tmp, "extension");
  execFileSync("cp", ["-R", join(root, "extension"), old]);
  writeFileSync(join(old, "board.html"), readFileSync(join(old, "board.html"), "utf8").replace('<script src="mini.js" defer></script>', ""));
  assert.throws(() => build(join(tmp, "bad"), "--from", old), /board\.html/);
  assert.ok(!existsSync(join(tmp, "bad")), "nothing half made is left");
});

test("a folder with something else in it is not replaced", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  writeFileSync(join(mine, "letter.txt"), "x");
  assert.throws(() => build(mine), /letter\.txt|not empty|not made/);
  assert.ok(existsSync(join(mine, "letter.txt")));
});

/* ---------- the board ---------- */

test("a card is made, written, dragged, and is there after the page loads again", async () => {
  const { page, show, strange, errors } = await phone();
  await page.locator("#new").click();
  await page.locator("#title").fill("Пчёлы");
  await page.locator("#body").click();
  await page.keyboard.type("Собирают мёд");
  await page.locator("#done").click();
  await card(page, "Собирают мёд").waitFor();
  const box = await card(page, "Пчёлы").boundingBox();
  await page.mouse.move(box.x + 60, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 112, { steps: 5 });
  await page.mouse.up();
  await until(async () => (await core.made("card_list", { folder: null, trashed: false, offset: 0 })).cards.some((c) => c.title === "Пчёлы" && c.body === "Собирают мёд"), "the core has the text");
  const [before] = (await core.made("card_list", { folder: null, trashed: false, offset: 0 })).cards;
  await show();
  await card(page, "Собирают мёд").waitFor();
  const [now] = (await core.made("card_list", { folder: null, trashed: false, offset: 0 })).cards;
  assert.deepEqual([now.x, now.y], [before.x, before.y]);
  assert.deepEqual(strange, [], "nothing is asked of any network");
  assert.deepEqual(errors, []);
});

test("all folders come, however many pages the core makes of them", async () => {
  const { page, of } = await phone({ answer: (r, next) => (r.op !== "folder_list" ? next() : { ok: r.offset ? { folders: [], next: null } : { folders: [], next: 1 } }) });
  await page.locator("#hint:not([hidden])").waitFor();
  assert.deepEqual(of("folder_list").slice(0, 2).map((r) => r.offset), [0, 1]);
});

test("a picture is put on the board, kept, and shown again", async () => {
  const { page, show, errors } = await phone();
  await page.locator("#hint:not([hidden])").waitFor();
  await page.locator("body > input[type=file]").setInputFiles({ name: "точка.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") });
  const shown = () => page.locator(".media img").evaluate((i) => i.complete && i.naturalWidth === 1);
  await page.locator(".media img").waitFor();
  await until(shown, "the picture is seen");
  await show();
  await page.locator(".media img").waitFor();
  await until(shown, "the picture came back from the core");
  assert.deepEqual(errors, []);
});

test("a change from outside shows up", async () => {
  const { page } = await phone();
  await page.locator("#hint:not([hidden])").waitFor();
  await core.made("card_create", { ...fields, title: "Из обмена", x: 0, y: 0 });
  await page.evaluate(() => globalThis.tellPage('{"event":"data"}'));
  await card(page, "Из обмена").waitFor();
  await core.made("card_create", { ...fields, title: "И ещё", x: 0, y: 200 });
  await page.evaluate(() => globalThis.tellPage({ event: "data" }));
  await card(page, "И ещё").waitFor();
});

test("half an emoji reaches the core as valid text", async () => {
  const { page, of } = await phone();
  await page.locator("#hint:not([hidden])").waitFor();
  const answer = await page.evaluate(() => chrome.runtime.sendMessage({ action: "host", request: { op: "board_create", folder: null, name: "мёд \ud83d" } }));
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  assert.equal(of("board_create")[0].name, "мёд \ufffd");
});

/* ---------- what the app does for the page ---------- */

const app = (r, next) => (r.op.startsWith("phone_") ? { ok: null } : next());

test("links, books of a computer, pictures and files", async () => {
  await core.made("card_create", { ...fields, title: "Ссылка", body: "Смотри [сайт](https://example.com/a?b=1)", x: 0, y: 0 });
  await core.made("card_create", { ...fields, title: "Из книги", source: { url: "chrome-extension://ingainpadcimlnhjclcblcfhojochglh/book.html?id=0123456789abcdef0123456789abcdef&at=1.2", title: "Книга", quote: "Слова" }, x: 0, y: 220 });
  const { page, of, strange } = await phone({ answer: app });
  await page.locator(".text a").click();
  await until(() => of("phone_open").length === 1, "the link goes to the app");
  assert.equal(of("phone_open")[0].url, "https://example.com/a?b=1");
  assert.equal(new URL(page.url()).origin, SITE, "the page itself stays");

  await page.locator(".to-book").click();
  await page.locator(".toast.show", { hasText: "на компьютере" }).waitFor();

  await page.locator("body > input[type=file]").setInputFiles({ name: "письмо.txt", mimeType: "text/plain", buffer: Buffer.from("Привет") });
  await page.locator(".media .caption button").first().waitFor();
  await page.evaluate(() => { for (const b of document.querySelectorAll(".media .caption button")) b.click(); });
  await until(() => of("phone_open").length === 2, "the file goes to the app");
  const { url, name } = of("phone_open")[1];
  assert.equal(name, "письмо.txt");
  assert.equal(url, `data:application/octet-stream;base64,${Buffer.from("Привет").toString("base64")}`);
  assert.deepEqual(strange, []);
});

test("a file that is too large to hand over is refused in words", async () => {
  const { page, of } = await phone({ answer: app });
  await page.locator("#hint:not([hidden])").waitFor();
  const said = await page.evaluate(async () => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(33 * 1024 * 1024)]));
    return chrome.tabs.create({ url }).then(() => "opened", (e) => e.code);
  });
  assert.equal(said, "phone_large");
  // Saving goes through a link, where nobody waits for an answer.
  await page.evaluate(() => Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([new Uint8Array(33 * 1024 * 1024)])), download: "a.zip" }).click());
  await page.locator(".toast.show", { hasText: "32 МБ" }).waitFor();
  assert.equal(of("phone_open").length, 0);
});

test("copying works without a clipboard of the browser", async () => {
  await core.made("card_create", { ...fields, title: "Мёд", x: 0, y: 0 });
  const { page, of } = await phone({ answer: app, prepare: () => { Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); } });
  await card(page, "Мёд").waitFor();
  await page.locator("#copy").click();
  await until(() => of("phone_copy").length === 1, "the text goes to the app");
  assert.match(of("phone_copy")[0].text, /Мёд/);
  await page.locator(".toast.show").waitFor();
});

test("what the page keeps for itself", async () => {
  const { page } = await phone();
  await page.locator("#hint:not([hidden])").waitFor();
  const got = await page.evaluate(async () => {
    const heard = [];
    chrome.storage.local.onChanged.addListener((c) => heard.push(c));
    await chrome.storage.local.set({ a: 1, b: { c: [2] } });
    const all = [await chrome.storage.local.get("a"), await chrome.storage.local.get(["a", "b", "no"]), await chrome.storage.local.get({ a: 0, no: 5 })];
    await chrome.storage.local.remove("a");
    return { all, heard, left: await chrome.storage.local.get("a") };
  });
  assert.deepEqual(got.all, [{ a: 1 }, { a: 1, b: { c: [2] } }, { a: 1, no: 5 }]);
  assert.deepEqual(got.heard, [{ a: { newValue: 1 }, b: { newValue: { c: [2] } } }, { a: { oldValue: 1 } }]);
  assert.deepEqual(got.left, {});
});

/* ---------- when something is wrong ---------- */

for (const [name, options] of [
  ["there is no transport", { transport: false }],
  ["the transport fails", { answer: () => { throw new Error("gone"); } }],
  ["the transport answers nonsense", { answer: () => "<html>" }],
  ["the transport answers nothing", { answer: () => "null" }],
]) test(`${name}: the page says so and does not hang`, async () => {
  const { page } = await phone(options);
  await page.locator("#hint", { hasText: "Закрой приложение" }).waitFor();
});

test("an error of the core is said in words", async () => {
  const { page } = await phone({ answer: (r, next) => (r.op === "card_create" ? { error: { code: "only_computer", message: "x" } } : next()) });
  await page.locator("#hint:not([hidden])").waitFor();
  await page.locator("#new").click();
  await page.locator(".toast.show", { hasText: "только в fnq на компьютере" }).waitFor();
});

/* ---------- languages and systems ---------- */

test("Russian and English, and nothing that only a computer has", async () => {
  const ru = await phone();
  await ru.page.locator("#hint", { hasText: "Дважды коснись" }).waitFor();
  assert.equal(await ru.page.locator("html").getAttribute("lang"), "ru");
  for (const id of ["#flash", "#export", "#help"]) assert.equal(await ru.page.locator(id).isVisible(), false, id);
  const en = await phone({ locale: "de-DE" });
  await en.page.locator("#hint:not([hidden])").waitFor();
  assert.equal(await en.page.locator("html").getAttribute("lang"), "en");
  assert.equal(await en.page.locator("#new").innerText(), "New card");
});

test("an older system (iOS 17)", async () => {
  await core.made("card_create", { ...fields, title: "Корень", x: 0, y: 0 });
  const { page, errors } = await phone({ prepare: () => {
    delete Map.groupBy; delete Uint8Array.fromBase64; delete Uint8Array.prototype.toBase64; delete Document.prototype.caretPositionFromPoint;
    const iterator = Object.getPrototypeOf(Object.getPrototypeOf(new Map().keys()));
    delete iterator.filter; delete iterator.toArray;
  } });
  await card(page, "Корень").waitFor();
  await page.locator("body > input[type=file]").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") });
  await page.locator(".media img").waitFor();
  const same = await page.evaluate(async () => {
    const bytes = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 256);
    const back = Uint8Array.fromBase64(bytes.toBase64());
    return back.length === bytes.length && back.every((b, i) => b === bytes[i]) && [...new Map([[1, 0], [2, 0]]).keys().filter((k) => k > 1)].join() === "2" && new Map([[1, 0]]).keys().filter(() => true).toArray().length === 1;
  });
  assert.ok(same);
  assert.deepEqual(errors, []);
});

/* ---------- fingers ---------- */

/** Real touches, as the system gives them to the page. */
async function hand(context, page) {
  const cdp = await context.newCDPSession(page);
  // The browser tells the page of a move only with the next picture.
  const send = async (type, ...points) => {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  return { down: (...p) => send("touchStart", ...p), move: (...p) => send("touchMove", ...p), up: (...p) => send("touchEnd", ...p), cancel: () => send("touchCancel") };
}
const take = (page, tool) => page.locator(`#tools button:has(use[href$="#${{ pen: "pencil" }[tool] ?? tool}"])`).click();
const zoom = (page) => page.locator("#zoom").innerText().then(parseFloat);
const all = async () => (await core.made("card_list", { folder: null, trashed: false, offset: 0 })).cards;

test("two fingers zoom and move the board, and nothing else happens", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Стоит на месте", x: 0, y: 0 });
  for (const tool of ["select", "pen", "eraser", "hand"]) {
    const { page, context, of } = await phone();
    const box = await card(page, "Стоит").boundingBox();
    const touch = await hand(context, page);
    if (tool !== "select") await take(page, tool);
    const [x, y] = [box.x + 40, box.y + 20];
    const before = await zoom(page);
    await touch.down([x, y]);
    await touch.move([x + 3, y]); // one finger is there first and trembles
    await touch.down([x + 3, y], [x + 60, y + 60]);
    for (let i = 1; i <= 10; i++) await touch.move([x - i * 2, y - i * 2], [x + 60 + i * 5, y + 60 + i * 5]);
    await touch.up([x, y]); // one finger leaves first
    await touch.move([x + 30, y + 30]);
    await touch.up();
    assert.ok(await zoom(page) > before, `${tool}: it is larger`);
    await page.waitForTimeout(300);
    assert.equal(of("card_arrange").length + of("card_create").length + of("card_save").length + of("card_trash").length, 0, tool);
    assert.equal(await page.locator("#editor").isVisible(), false, tool);
    assert.equal(await page.locator(".draft").count(), 0, tool);
  }
  const [{ x, y }] = await all();
  assert.deepEqual([x, y], [0, 0]);
});

test("a finger that leaves and comes back goes on zooming, without a jump", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Стоит", x: 0, y: 0 });
  const { page, context } = await phone();
  await card(page, "Стоит").waitFor();
  const touch = await hand(context, page);
  await touch.down([100, 300], [200, 400]);
  await touch.move([100, 300], [220, 420]);
  await touch.up([100, 300]);
  const before = await card(page, "Стоит").boundingBox();
  await touch.down([30, 200], [220, 420]); // the other one comes back somewhere else
  await touch.move([30, 200], [222, 422]);
  const now = await card(page, "Стоит").boundingBox();
  assert.ok(Math.hypot(now.x - before.x, now.y - before.y) < 10, "no jump");
  await touch.move([30, 200], [300, 520]);
  assert.ok((await card(page, "Стоит").boundingBox()).width > now.width + 10, "it zooms again");
  await touch.up();
});

test("a finger works on links, boxes and buttons of cards", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Дела", body: "- [ ] Глава\n\n[сайт](https://example.com/)", x: 0, y: 0 });
  const { page, context, of } = await phone({ answer: app });
  const touch = await hand(context, page);
  const tap = async (place) => { const b = await place.boundingBox(); await touch.down([b.x + b.width / 2, b.y + b.height / 2]); await touch.up(); };
  await card(page, "Дела").waitFor();
  await tap(page.locator(".text a"));
  await until(() => of("phone_open").length === 1, "the link opens");
  await tap(page.locator(".text input"));
  await until(async () => (await all())[0].body.startsWith("- [x]"), "the box is ticked");
  assert.equal(await page.locator("#editor").isVisible(), false);
});

test("a second finger that comes late does not lose what the first one does", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Едет", x: 0, y: 0 });
  const { page, context } = await phone();
  const box = await card(page, "Едет").boundingBox();
  const touch = await hand(context, page);
  const [x, y] = [box.x + 40, box.y + 12];
  await touch.down([x, y]);
  for (let i = 1; i <= 10; i++) { await touch.move([x, y + i * 6]); await page.waitForTimeout(50); }
  await touch.down([x, y + 60], [x + 100, y + 200]);
  await touch.move([x, y + 80], [x + 100, y + 230]);
  await touch.up([x, y + 80]);
  await touch.up();
  await until(async () => (await all())[0].y > 40, "the card is where the first finger left it");
});

test("one finger: a tap opens a card, a drag moves it, a stroke is drawn", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Одна", x: 0, y: 0 });
  const { page, context, errors } = await phone();
  const box = await card(page, "Одна").boundingBox();
  const touch = await hand(context, page);
  await touch.down([box.x + 40, box.y + 12]);
  await touch.move([box.x + 44, box.y + 15]); // a finger is never quite still
  await touch.up();
  await page.locator("#editor").waitFor();
  assert.equal(await page.locator("#title").inputValue(), "Одна");
  await page.locator("#done").click();
  await page.locator("#editor").waitFor({ state: "hidden" });
  assert.equal((await all())[0].x, 0, "it did not move");

  const now = await card(page, "Одна").boundingBox();
  assert.deepEqual(now, box, "the board is where it was before the editor covered it");
  await touch.down([now.x + 40, now.y + 12]);
  for (let i = 1; i <= 5; i++) await touch.move([now.x + 40, now.y + 12 + i * 20]);
  await touch.up();
  await until(async () => (await all())[0].y >= 99, "it moved");

  await take(page, "pen");
  await touch.down([100, 600]);
  for (let i = 1; i <= 3; i++) await touch.move([100 + i * 2, 600 + i]); // as small as a comma
  await touch.up();
  await until(async () => (await all()).some((c) => c.art?.points?.length >= 4), "the small stroke is a stroke and no dot");
  assert.deepEqual(errors, []);
});

test("a long press opens the menu once, and chooses nothing in it", only("chromium"), async () => {
  await core.made("card_create", { ...fields, title: "Меню", x: 0, y: 0 });
  for (const system of ["Android", "iPhone"]) {
    const { page, context, of } = await phone();
    const box = await card(page, "Меню").boundingBox();
    const touch = await hand(context, page);
    const [x, y] = [box.x + 40, box.y + 12];
    await touch.down([x, y]);
    await page.waitForTimeout(700);
    if (system === "Android") { // tells the page of a long press itself, and takes the finger away from it
      await page.evaluate(([clientX, clientY]) => document.elementFromPoint(clientX, clientY).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY })), [x, y]);
      await touch.cancel();
    } else await touch.up();
    await page.locator(".menu").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.locator(".menu").count(), 1, system);
    assert.equal(await page.locator("#editor").isVisible(), false, system);
    assert.equal(of("card_create").length + of("card_arrange").length, 0, system);
    // And then a finger chooses.
    const row = await page.locator(".menu-row").first().boundingBox();
    await touch.down([row.x + 30, row.y + 20]);
    await touch.up();
    await page.locator("#editor").waitFor();
  }
});

test("two quick taps on an empty place make one card", only("chromium"), async () => {
  let made = 0;
  for (const told of [true, false]) { // not every system tells the page of a double click by itself
    const { page, context } = await phone(told ? {} : { prepare: () => addEventListener("dblclick", (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true) });
    await page.locator(made ? ".item" : "#hint:not([hidden])").waitFor();
    const touch = await hand(context, page);
    for (let i = 0; i < 2; i++) { await touch.down([200, 650]); await touch.up(); await page.waitForTimeout(60); }
    await until(async () => (await all()).length === made + 1, "a card is made");
    await page.waitForTimeout(400);
    assert.equal((await all()).length, ++made, `told: ${told}`);
  }
});

/* ---------- pictures to look at ---------- */

test("everything fits on the screen of a phone, and fingers can hit it", async () => {
  await core.made("card_create", { ...fields, title: "План диплома", body: "- [x] Введение\n- [ ] Глава 1\n- [ ] Глава 2", color: "blue", x: 0, y: 0 });
  await core.made("card_create", { ...fields, title: "Пчёлы", body: "Собирают **мёд** и $E = mc^2$", x: 0, y: 220 });
  const { page, errors } = await phone();
  await card(page, "Пчёлы").waitFor();
  const shot = async (name) => {
    if (!process.env.FNQ_SHOTS) return;
    const before = errors.length;
    await page.screenshot({ path: join(process.env.FNQ_SHOTS, `${ENGINE}-${name}.png`) });
    // For a picture Playwright puts a style of its own into the page, which our policy refuses in WebKit.
    errors.push(...errors.splice(before).filter((e) => !e.startsWith("Refused to apply a stylesheet")));
  };
  const small = () => page.evaluate(() => [...document.querySelectorAll("header button, header input, #tools button, #editor:not([hidden]) :is(button, input)")].filter((b) => b.checkVisibility?.() ?? b.offsetParent).map((b) => ({ id: b.id || b.title, r: b.getBoundingClientRect() }))
    .filter(({ r }) => r.width < 43.5 || r.height < 43.5 || r.left < 0 || r.top < 0 || r.bottom > innerHeight).map(({ id, r }) => `${id} ${Math.round(r.left)} ${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`));
  const wide = () => page.evaluate(() => [document.documentElement.scrollWidth, document.body.scrollWidth].filter((w) => w > innerWidth));
  await shot("board");
  assert.deepEqual(await small(), []);
  assert.deepEqual(await wide(), []);
  await card(page, "Пчёлы").locator("h2").click();
  await page.locator("#editor").waitFor();
  await shot("editor");
  assert.deepEqual(await small(), []);
  assert.deepEqual(await wide(), []);
  const editor = await page.locator("#editor").boundingBox();
  assert.deepEqual([editor.x, editor.y, editor.width, editor.height], [0, 0, 390, 844], "the editor covers the board");
  await page.locator("#done").click();
  await page.locator("#where").click();
  await shot("boards");
  await page.keyboard.press("Escape");
  const header = await page.locator("header").boundingBox();
  assert.ok(header.height < 110, `the header leaves room for the board: ${header.height}`);
  await page.locator("#find").click();
  await page.keyboard.type("мёд");
  await page.locator(".hit", { hasText: "Пчёлы" }).waitFor();
  assert.ok((await page.locator("#find").boundingBox()).width > 300, "there is room to type");
  await shot("find");
  await page.locator(".hit", { hasText: "Пчёлы" }).click();
  await page.locator("#editor").waitFor();
  await page.locator("#done").click();
  // Long press, as somebody does it who wants the menu of a card.
  await card(page, "План диплома").locator("h2").click({ button: "right" });
  await page.locator(".menu").waitFor();
  await page.waitForTimeout(300); // for its icons
  await shot("menu");
  await page.keyboard.press("Escape");
  // The looks of what is drawn: every button is on the screen and large enough.
  for (const tool of ["pen", "text"]) {
    await take(page, tool);
    await page.locator("#look:not([hidden])").waitFor();
    const off = await page.evaluate(() => [...document.querySelectorAll("#look button")].filter((b) => b.offsetParent).map((b) => ({ id: b.title || b.textContent || b.className, r: b.getBoundingClientRect(), swatch: b.classList.contains("swatch") }))
      .filter(({ r, swatch }) => r.left < 0 || r.right > innerWidth || r.top < 110 || (!swatch && (r.width < 43.5 || r.height < 43.5))).map(({ id, r }) => `${id} ${Math.round(r.left)} ${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`));
    await page.waitForTimeout(200);
    await shot(`look-${tool}`);
    assert.deepEqual(off, [], tool);
  }
  assert.deepEqual(errors, []);
});
