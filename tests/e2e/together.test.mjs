/** Features that work on the same page at the same time: clear sight, changed sites, live tables, changes since last time, and recording. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";
import { PAGES } from "./table-pages.mjs";

const HOUR = 3_600_000;
let b, home, ahead = 0;
/** Words around the list, so that the page is long enough to be remembered, and a block that is in the way. */
const site = () => PAGES.cards(1).replace("<footer>", `<section id="offer"><h2>Popular today</h2><p>Buy something else, and buy it soon.</p></section><p id="p">${"These flats were made up for a test, and nobody lives in them. ".repeat(8)}</p><button id="more">More</button><footer>`);
before(async () => {
  const open = (ext, file, ...more) => { let code = readFileSync(`${ext}/${file}`, "utf8"); for (const [from, to] of [['mode: "closed"', 'mode: "open"'], ...more]) { assert.ok(code.includes(from), `${file}: ${from}`); code = code.replaceAll(from, to); } writeFileSync(`${ext}/${file}`, code); };
  b = await start({
    answer: (path) => (path.startsWith("/flats") ? site() : "<!doctype html><p>warm"),
    args: ["--host-resolver-rules=MAP *.example 127.0.0.1"], // nothing is remembered of addresses in one's own network
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    // Nobody wants to wait for minutes until a page counts as read.
    prepare: (ext) => { open(ext, "table/page.js"); open(ext, "helper-page.js"); open(ext, "page-read.js", ["const ENOUGH = 20;", "const ENOUGH = 2;"], ["const AGAIN = 60;", "const AGAIN = 3;"]); },
  });
  home = await b.open(url("newtab.html"));
  await act("eyes_save", { use: "with", look: { paper: "navy", weight: 600, size: 1.3, ink: "bright", gap: 0.05, lead: 1.9, face: "sans" } });
  for (const turn of ["eyes_turn", "helper_turn", "mini_turn", "memory_turn", "video_turn", "upload_turn", "table_turn"]) await act(turn, { on: true });
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const act = async (action, more = {}) => { const r = await b.send(home, { action, ...more }); assert.equal(r.error, undefined, `${action}: ${JSON.stringify(r.error)}`); return r.ok; };
const shot = async (page, name) => { if (process.env.FNQ_SHOTS) { mkdirSync(process.env.FNQ_SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.FNQ_SHOTS, `${name}.png`) }); } };
const tabOf = (page) => b.worker.evaluate(async (u) => (await chrome.tabs.query({})).findLast((tab) => tab.url === u).id, page.url());
const newsOf = async (page) => { const id = await tabOf(page); return b.worker.evaluate(async (k) => (await chrome.storage.session.get(k))[k], `news:${id}`); };
const table = (page) => page.locator("fnq-table");
async function visit(path) {
  const page = await b.open(`http://flats.example:${new URL(b.base).port}${path}`);
  page.on("pageerror", (e) => assert.fail(`${path}: ${e.message}`));
  await page.bringToFront();
  await until(async () => { const news = await newsOf(page); return news && (news.left !== null || news.known !== undefined); }, "fnq has looked at the page");
  return page;
}
/** Stays on a page as a person does. */
const stay = async (page, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { await page.mouse.move(300 + Math.random() * 300, 20); await page.waitForTimeout(200); } };
async function live(page) {
  await act("table_open", { tabId: await tabOf(page) });
  await table(page).getByRole("button", { name: await text("tableTake"), exact: true }).click();
  await table(page).locator(".count").waitFor();
}

test("everything can be on at once, and a page comes to rest", async () => {
  const page = await visit("/flats/rest");
  await until(() => page.evaluate(() => { const [r, g, b] = getComputedStyle(document.documentElement).backgroundColor.match(/[\d.]+/g).map(Number); return `${r} ${g} ${b}` === "13 16 33" && document.querySelectorAll("[data-fnq-eyes]").length > 40; }), "the page has the look");
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.moves = 0; new MutationObserver((all) => { moves += all.length; }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); });
  await page.waitForTimeout(2000);
  const moves = await page.evaluate(() => window.moves);
  assert.ok(moves < 20, `the parts of fnq do not wake each other up: ${moves} changes in two seconds`);
  await live(page);
  await page.waitForTimeout(500);
  await shot(page, "together-table");
  await page.evaluate(() => { window.moves = 0; });
  await page.waitForTimeout(2000);
  assert.ok(await page.evaluate(() => window.moves) < 20, "nor with a live table");
  await page.keyboard.press("Escape");
  await table(page).waitFor({ state: "detached" });
  await page.close();
});

test("a list that is filtered with a live table is not remembered as if the site had fewer rows", async () => {
  const page = await visit("/flats/news");
  await stay(page, 3500);
  await until(async () => (await newsOf(page))?.kept, "it counts as read");
  await live(page);
  const price = await text("tableName_price");
  await table(page).locator("[data-id]", { has: page.locator(`button >> text="${price}"`) }).locator(".tip").click();
  await table(page).getByPlaceholder(await text("tableTo"), { exact: true }).fill("8 млн");
  const cards = () => page.evaluate(() => [...document.querySelectorAll("#list .card")].filter((c) => c.getClientRects().length).length);
  await until(async () => await cards() < 30, "the filter hides rows of the site");
  await page.keyboard.press("Escape");
  await stay(page, 6000);
  await page.close();
  writeFileSync(join(b.tmp, "data/clock-ahead"), String(ahead += 5 * HOUR));
  const again = await visit("/flats/news");
  const news = await newsOf(again);
  assert.equal(news.found, "nothing", JSON.stringify(news).slice(0, 400));
  await again.close();
});

test("what is pressed in fnq's own parts of a page is no step of the site", async () => {
  const page = await visit("/flats/record");
  await act("replay_record", { tabId: await tabOf(page) });
  const steps = async () => (await act("replay")).draft?.steps ?? [];
  await page.bringToFront();
  await page.locator("#p").click({ clickCount: 3 });
  const sign = page.locator("fnq-helper").getByRole("button", { name: "fnq", exact: true });
  await sign.click();
  await page.waitForTimeout(700);
  await page.locator("#more").click();
  await until(async () => (await steps()).some((s) => s.target?.name === "More"), "the button of the site is a step");
  assert.deepEqual((await steps()).filter((s) => s.do === "click").map((s) => s.target.name), ["More"], JSON.stringify(await steps()));
  await act("replay_drop");
  await page.close();
});

test("the side panel has room for all its buttons, also in a low window", async () => {
  const panel = await b.open(url("panel.html"));
  for (const height of [900, 700, 560]) {
    await panel.setViewportSize({ width: 360, height });
    await panel.waitForTimeout(150);
    await shot(panel, `together-panel-${height}`);
    const hidden = await panel.evaluate(() => [...document.querySelectorAll("#rail > button")].filter((e) => { e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight || r.height < 28 || !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).map((e) => e.id));
    assert.deepEqual(hidden, [], `at ${height}`);
  }
  await panel.close();
});

test("the settings name every part, and the search of the new tab leads to all pages", async () => {
  await home.bringToFront();
  await home.locator("#options-open").click();
  const read = () => home.locator("#options [data-part]").evaluateAll((all) => all.map((e) => [e.dataset.part, e.querySelector("h3")?.textContent, e.querySelector("p")?.textContent]));
  let parts;
  await until(async () => (parts = await read()).every(([, title, about]) => title && about), "every part is drawn").catch(() => {}); // below it is said which one is not
  for (const [key, title, about] of parts) assert.ok(title && about && !/undefined|null/.test(title + about), `${key}: ${title} ${about}`);
  for (const key of ["eyes", "memory", "table", "helper", "mini", "blocked"]) assert.ok(parts.some(([k]) => k === key), key);
  await shot(home, "together-options");
  await home.locator("#options").evaluate((d) => d.close());
  await shot(home, "together-home");
});
