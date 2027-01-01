/** The page with the news in a real browser: played by hand, its buttons, and when it comes after a start. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { APART, browser, loading, onlyMac, start, until, UNWANTED, url } from "./browser.mjs";

const LOOK = process.env.FNQ_LOOK; // a folder for pictures
let b, page, again;
const text = (key) => page.evaluate((k) => chrome.i18n.getMessage(k), key);
const data = (name) => join(b.tmp, "data", name);
const feature = (id) => page.locator(`[data-id=${id}]`);
const name = (id) => feature(id).locator("h2 button");
const scene = (id) => page.locator(`#scene-${id}`);
const picture = async (title) => { if (LOOK) { await page.waitForTimeout(900); await page.screenshot({ path: join(LOOK, `${title}.png`) }); } };
const ready = () => page.locator("body.ready").waitFor();

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Site</title>", prepare: (ext) => {
    // As if masks had been tried, in a browser that has them.
    const list = join(ext, "lib/news/list.js"), able = join(ext, "lib/mask/able.js");
    writeFileSync(list, readFileSync(list, "utf8").replaceAll("ready: false", "ready: true"));
    writeFileSync(able, "export const able = async () => true;\n");
    const keep = join(ext, "lib/news/keep.js");
    const code = readFileSync(keep, "utf8"), asks = "Boolean(chrome.omnibox?.onActionExecuted)";
    assert.ok(code.includes(asks));
    writeFileSync(keep, code.replace(asks, "true"));
  } });
  mkdirSync(data("Test.app"), { recursive: true });
  writeFileSync(data("pdf-viewer"), "/System/Applications/Preview.app");
  page = await b.open(url("news.html"));
  await ready();
});
after(async () => { await again?.close(); await b?.stop(); });

test("one feature is open at a time, and every text is there", async () => {
  assert.equal(await name("address").getAttribute("aria-expanded"), "true", "the newest is open");
  await name("masks").click();
  await until(() => scene("masks").isVisible(), "its scene is there");
  await picture("news-masks");
  await name("vpn").click();
  assert.equal(await name("masks").getAttribute("aria-expanded"), "false");
  await until(async () => await scene("vpn").isVisible() && !await scene("masks").isVisible(), "the scene changes");
  await until(async () => !await feature("masks").locator(".try").isVisible(), "the button goes with its feature");
  assert.doesNotMatch(await page.locator("main").textContent(), /news[A-Z_]|mask[A-Z]|null|undefined/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
});

test("a mask changes what the site sees, but not the address", async () => {
  await name("masks").click();
  const seen = () => scene("masks").locator("dd").allTextContents();
  const own = await seen();
  await scene("masks").locator(".picks button").nth(1).click();
  await until(async () => (await seen())[3] === "Windows", "the mask is on");
  const masked = await seen();
  assert.notEqual(masked[0], own[0]);
  assert.equal(masked[4], own[4]);
  await scene("masks").locator(".picks button").nth(0).click();
  await until(async () => (await seen())[0] === own[0], "it is off again");
});

test("without the server only its own tab is offline", async () => {
  await name("vpn").click();
  await picture("news-vpn");
  const server = scene("vpn").getByRole("switch");
  await server.click();
  assert.equal(await server.getAttribute("aria-checked"), "false");
  assert.equal(await scene("vpn").locator(".tab .state").textContent(), await text("newsNoNet"));
  assert.equal(await scene("vpn").getByText(await text("newsUsual"), { exact: true }).count(), 2);
  await server.click();
  assert.equal(await scene("vpn").locator(".tab .state").textContent(), await text("newsByVpn"));
});

test("by keyboard a file opens in its scene, and the button really turns PDFs on", onlyMac, async () => {
  await name("pdf").focus();
  await page.keyboard.press("Enter");
  await until(() => scene("pdf").locator(".files button").nth(1).isVisible(), "the scene is there");
  await scene("pdf").locator(".files button").nth(1).focus();
  await page.keyboard.press("Enter");
  await until(async () => (await scene("pdf").locator(".sheet h3").textContent()) === await text("newsContract"), "the file is open");
  await picture("news-pdf");
  const on = async () => (await b.send(page, { action: "pdf", sure: true })).ok.on;
  assert.equal(await on(), false, "a scene changes nothing");
  await feature("pdf").locator(".try").click();
  await feature("pdf").getByText(await text("pdfIsOn")).waitFor();
  assert.equal(await on(), true);
  await page.reload();
  await ready();
  assert.equal(await feature("pdf").locator(".try").count(), 0, "what is on is not offered again");
});

test("the address bar types its examples and shows what comes first", async () => {
  await name("address").click();
  const rows = scene("address").locator(".rows b");
  for (const [i, n] of [[1, 2], [0, 1]]) {
    await scene("address").locator(".picks button").nth(i).click();
    await until(async () => (await rows.first().textContent({ timeout: 300 }).catch(() => "")) === await text(`newsFind${n}`), "the find stands first");
    assert.equal(await rows.nth(1).textContent(), await text(`newsType${n}`), "the search is right below");
  }
  assert.equal(await feature("address").locator(".try").count(), 0);
  await picture("news-address");
});

test("a locked folder shows nothing of what is in it", async () => {
  await name("lock").click();
  const inside = scene("lock").getByText(await text("newsTaxes"));
  await until(() => inside.isVisible(), "the scene is there");
  await scene("lock").locator(".safe > button").click();
  assert.equal(await inside.isVisible(), false);
  await picture("news-lock");
  const end = await page.locator("#close").boundingBox();
  assert.ok(end.y + end.height < 800, "all of it fits into a usual window");
  await scene("lock").locator(".safe > button").click();
  assert.equal(await inside.isVisible(), true);
});

test("the button for masks leads to the new tab", async () => {
  await name("masks").click();
  const opened = b.context.waitForEvent("page");
  await feature("masks").locator(".try").click();
  const home = await opened;
  await home.waitForURL(/newtab\.html/);
  await home.close();
});

test("on a narrow window nothing sticks out, and without movement all is there at once", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const id of ["address", "masks", "vpn", "lock"]) {
    await name(id).click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  }
  await name("masks").click();
  await scene("masks").locator(".picks button").nth(2).click();
  assert.equal((await scene("masks").locator("dd").allTextContents())[3], "Linux");
  await picture("news-narrow");
  await page.emulateMedia({ reducedMotion: null });
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("the settings open it again, and its button closes it", async () => {
  const home = await b.open(url("newtab.html"));
  await home.locator("#options-open").click();
  const opened = b.context.waitForEvent("page");
  await home.locator("#options [data-part=news] button").click();
  const news = await opened;
  await news.locator("body.ready").waitFor();
  const closed = news.waitForEvent("close");
  await news.locator("#close").click();
  await closed;
  await home.close();
});

test("a new person has met everything, and no page came", async () => {
  const { news } = await page.evaluate(() => chrome.storage.local.get("news"));
  assert.ok(news.seen.includes("masks"));
  assert.deepEqual(news.last, []);
});

test("after an update it comes at the start of the browser, once, and the other tabs stay", async () => {
  // Somebody from before this page existed.
  await page.evaluate(async () => { await chrome.storage.local.remove("news"); await chrome.storage.local.set({ homeSeen: Date.now() }); });
  await b.context.close();
  const launch = () => browser(join(b.tmp, "profile"), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, env: b.env, viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: UNWANTED, args: [...loading(join(b.tmp, "ext")), APART],
  });
  const news = () => again.pages().filter((p) => p.url() === url("news.html")).length;
  again = await launch();
  await until(() => news() === 1, "the page comes");
  assert.ok(again.pages().length > 1, "the first tab is still there");
  page = again.pages().find((p) => p.url() === url("news.html"));
  await ready();
  assert.equal(await page.locator("article").count(), process.platform === "darwin" ? 5 : 3);
  const kept = await page.evaluate(() => chrome.storage.local.get("news"));
  assert.ok(kept.news.seen.includes("masks"));
  await again.close();
  again = await launch();
  const home = await again.newPage();
  await home.goto(url("newtab.html"));
  await home.waitForTimeout(3000);
  assert.equal(news(), 0, "and not a second time");
});
