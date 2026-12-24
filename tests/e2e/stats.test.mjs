/** The statistics: what is counted in the browser goes to the store and stays there, and the page shows it. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { addDays, today } from "../../extension/lib/calendar/days.js";
import { start, until, url } from "./browser.mjs";

let b, page;
const NOW = today();
const A = "a".repeat(32);
const say = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const days = async () => (await b.host(page, "stat_list", { offset: 0 })).days;
const local = (values) => page.evaluate((v) => chrome.storage.local.set(v), values);
const shot = async (name) => { if (process.env.FNQ_SHOTS) { mkdirSync(process.env.FNQ_SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.FNQ_SHOTS, `${name}.png`), fullPage: true }); } };
const open = async () => { await page.goto(url("stats.html")); await page.locator("#facts").waitFor(); };
const kind = (name) => page.locator(`#kinds [data-kind=${name}]`).click();
const fact = async (key) => page.locator("#facts div", { has: page.locator("dt", { hasText: await say(key) }) }).locator("dd").innerText();
const more = async (label) => { await page.locator("#more").click(); await page.locator(".menu").getByRole("menuitem", { name: label }).click(); };

before(async () => {
  b = await start({
    answer: () => "<!doctype html><title>Page</title>",
    // Whoever sits at the computer while the tests run must not be counted.
    prepare: (ext) => {
      const file = `${ext}/lib/stats/screen.js`;
      const code = readFileSync(file, "utf8");
      assert.ok(code.includes("chrome.idle.queryState(QUIET)"));
      writeFileSync(file, code.replace("chrome.idle.queryState(QUIET)", 'globalThis.usedNow ?? "locked"'));
    },
  });
  page = await b.open(url("newtab.html"));
});
after(() => b?.stop());

test("what was counted before moves to the store, once, and a loss in the browser loses nothing", async () => {
  await local({ readGoal: { minutes: 10 }, readTime: { until: 0, days: { "2019-05-01": 125.4, [NOW]: 600.2 }, books: { [NOW]: { [A]: 300 } } },
    blocked: { on: false, since: "2019-05-01", days: { "2019-05-01": { ads: 4, trackers: 6, danger: 0, other: 0, files: 0 } }, total: { ads: 4, trackers: 6, danger: 0, other: 0, files: 0 } } });
  for (let i = 0; i < 2; i++) assert.equal((await b.send(page, { action: "stats_hand" })).error, undefined);
  const all = await days();
  assert.deepEqual(all.map((d) => [d.day, d.read, d.goal]), [["2019-05-01", 125, null], [NOW, 600, 10]]);
  assert.deepEqual([all[0].blocked.trackers, all[1].books], [6, { [A]: 300 }]);
  await page.evaluate(() => chrome.storage.local.remove(["readTime", "blocked"]));
  await b.send(page, { action: "stats_hand" });
  assert.deepEqual(await days(), all);
});

test("reading is counted for its book, and answers to flashcards for their day", async () => {
  await page.evaluate(async (id) => { const { addTime } = await import("./lib/goal.js"); const now = Date.now(); await addTime(now - 20_000, now, id); await addTime(now - 20_000, now, "b".repeat(32)); }, A);
  const kept = await page.evaluate(async () => (await chrome.storage.local.get("readTime")).readTime);
  assert.deepEqual(kept.books[NOW], { [A]: 20 }, "two books side by side count once");
  await b.host(page, "flash_add", { board: null, cards: [{ front: "One", back: "Eins", card: null }], seen: [], draft: false });
  const p = await b.open(url("flash.html"));
  await p.locator("#modes [data-mode=go]").click();
  await p.locator(".set .button").first().click();
  await p.locator(".reveal").click();
  await p.locator(".grades button").nth(2).click();
  await until(async () => (await days()).at(-1).cards[2] === 1, "the answer is counted");
  await p.locator("#undo").click();
  await until(async () => (await days()).at(-1).cards[2] === 0, "and taken back");
  await p.close();
});

test("the page is a click away and shows every period", async () => {
  const many = [];
  for (let i = 1; i < 500; i++) many.push({ day: addDays(NOW, -i), read: i % 9 === 0 ? 0 : (i * 397) % 4200, books: { [A]: (i * 131) % 900 }, goal: i < 40 ? 30 : null, blocked: { ads: (i * 7) % 90, trackers: (i * 31) % 400, other: 3 } });
  await b.host(page, "stat_keep", { days: many });
  for (const right of [true, true, true, false]) await b.host(page, "stat_learn", { day: NOW, right });
  await page.goto(url("newtab.html"));
  await page.locator("#calendar + #stats").click();
  await page.locator("#facts").waitFor();
  assert.equal(await page.locator("h1").innerText(), await say("stats"));
  assert.equal(await page.locator("#reading .bars button").count(), 7);
  assert.ok(await page.locator("#reading .goal-line").count() >= 1);
  assert.match(await page.locator("#cards header").innerText(), /75/);
  await shot("stats-week");
  await kind("month");
  assert.equal(await page.locator("#reading .bars button").count(), new Date(Number(NOW.slice(0, 4)), Number(NOW.slice(5, 7)), 0).getDate());
  await page.locator("#before").click();
  await shot("stats-month");
  await kind("year");
  assert.equal(await page.locator("#reading .bars button").count(), 12);
  await shot("stats-year");
  await page.locator("#reading .bars button").nth(0).click();
  assert.equal(await page.locator("#kinds [aria-pressed=true]").getAttribute("data-kind"), "month", "a column of a year opens its month");
  await kind("all");
  assert.equal(await page.locator("#reading .bars button").count(), Number(NOW.slice(0, 4)) - 2019 + 1);
  assert.equal(await page.locator("#before").isHidden(), true);
  await page.locator("#table summary").click();
  assert.equal(await page.locator("#table tbody tr").count(), new Set((await days()).filter((d) => d.read || Object.values(d.blocked).some(Boolean)).map((d) => d.day.slice(0, 4))).size);
  await shot("stats-all");
  await page.reload();
  await page.locator("#facts").waitFor();
  assert.equal(await page.locator("#kinds [aria-pressed=true]").getAttribute("data-kind"), "all", "the choice stays");
});

test("a column tells its numbers to the pointer and to the keys", async () => {
  await kind("month");
  const buttons = page.locator("#reading .bars button");
  await buttons.nth(0).hover();
  assert.ok((await page.locator("#reading .tip b").innerText()).length);
  await buttons.last().focus();
  await page.keyboard.press("ArrowLeft");
  const label = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
  assert.equal(label.split(": ")[0], await page.locator("#reading .tip span").innerText());
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#reading .tip").isHidden(), true);
});

test("screen time is counted, kept, shown with the browser's part, and compared", async () => {
  await open();
  const used = await b.worker.evaluate(async () => {
    globalThis.usedNow = "active";
    await chrome.storage.session.set({ screenSeen: { at: Date.now() - 60_000, screen: true, browser: false } });
    return { alarm: (await chrome.alarms.get("screen"))?.periodInMinutes, real: ["active", "idle", "locked"].includes(await chrome.idle.queryState(180)) };
  });
  assert.deepEqual(used, { alarm: 1, real: true });
  assert.equal((await b.send(page, { action: "stats_hand" })).error, undefined);
  const now = (await days()).at(-1);
  assert.ok(now.screen >= 60 && now.screen < 120 && now.browser <= now.screen - 60, JSON.stringify(now));
  assert.equal((await b.worker.evaluate(async () => (await chrome.storage.session.get("screenSeen")).screenSeen)).screen, true);
  await b.worker.evaluate(() => { delete globalThis.usedNow; });
  await b.send(page, { action: "stats_hand" });

  const many = [];
  for (let i = 1; i < 60; i++) { const screen = i % 8 === 0 ? 0 : 9000 + (i * 2711) % 21000; many.push({ day: addDays(NOW, -i), screen, browser: Math.round(screen * (0.3 + (i % 5) / 10)) }); }
  await b.host(page, "stat_keep", { days: many });
  await open();
  await kind("month");
  await page.locator("#before").click();
  await until(() => page.locator("#screen .bars s").first().isVisible(), "the parts are there");
  assert.equal(await page.locator("#screen .legend span").count(), 2);
  const buttons = page.locator("#screen .bars button");
  const at = await buttons.evaluateAll((all) => all.findLastIndex((x) => x.querySelector("s")));
  await buttons.nth(at).hover();
  assert.match(await page.locator("#screen .tip small").innerText(), new RegExp((await say("statsInBrowser", "~")).split("~")[0]));
  const [whole, part] = [await buttons.nth(at).locator("i").boundingBox(), await buttons.nth(at).locator("s").boundingBox()];
  assert.ok(part.height > 0 && part.height < whole.height && Math.abs(part.y + part.height - whole.y - whole.height) < 1, "the browser stands at the bottom");
  await shot("stats-screen-month");
  await kind("month");
  await page.locator("#after").click();
  await shot("stats-screen-now");
  assert.notEqual(await fact("statsScreen"), "0");
});

test("nothing sticks out of a narrow window", async () => {
  await page.setViewportSize({ width: 380, height: 800 });
  for (const name of ["week", "month", "year", "all"]) {
    await kind(name);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
  }
  await kind("month");
  await shot("stats-narrow");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("all of it is saved as a table", async () => {
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#save").click()]);
  const lines = readFileSync(await file.path(), "utf8").trimEnd().split("\r\n");
  assert.equal(lines.length, (await days()).length + 1);
  assert.match(lines[1], /^2019-05-01,2.1,,/);
  assert.match(file.suggestedFilename(), /\.csv$/);
});

test("a period is deleted, then everything, and none of it comes back", async () => {
  await local({ blocked: { on: true, since: "2019-05-01", days: { [NOW]: { ads: 5, trackers: 0, danger: 0, other: 0, files: 0 }, "2019-05-01": { ads: 1, trackers: 0, danger: 0, other: 0, files: 0 } }, total: { ads: 6, trackers: 0, danger: 0, other: 0, files: 0 } } });
  await open();
  await kind("week");
  const { from } = await page.evaluate(async ([day]) => { const { periodOf } = await import("./lib/stats/sums.js"); const { firstWeekday } = await import("./lib/calendar/days.js"); return periodOf("week", day, { first: firstWeekday(chrome.i18n.getUILanguage()), days: [], today: day }); }, [NOW]);
  const before = await days();
  await more(await say("statsDeletePeriod", await page.locator("#name").innerText()));
  await shot("stats-delete");
  assert.equal((await days()).length, before.length, "it asks first");
  await page.locator("#confirm .danger").click();
  await until(async () => (await days()).every((d) => d.day < from), "the week has gone");
  await b.send(page, { action: "stats_hand" });
  assert.equal((await days()).length, before.filter((d) => d.day < from).length);
  assert.deepEqual(await page.evaluate(async () => (await chrome.storage.local.get("blocked")).blocked.total.ads), 1);
  assert.equal(await page.evaluate(async (day) => (await chrome.storage.local.get("screenTime")).screenTime[day], NOW), undefined);

  await more(await say("statsDeleteAll"));
  await page.locator("#confirm .danger").click();
  await until(async () => (await days()).length === 0, "everything has gone");
  await b.send(page, { action: "stats_hand" });
  assert.deepEqual([await days(), (await b.host(page, "stat_books")).books], [[], {}]);
  await until(() => page.locator("#reading .muted").isVisible(), "the page says so");
  assert.equal(await fact("statsStreak"), "0");
  assert.equal((await b.host(page, "flash_list", { offset: 0 })).flashes.length, 1, "the flashcards stay");
  await shot("stats-empty");
});

test("the numbers of what was blocked can be reset on their own", async () => {
  await b.host(page, "stat_keep", { days: [{ day: NOW, read: 60, blocked: { ads: 5 } }] });
  assert.equal((await b.send(page, { action: "blocked_clear" })).error, undefined);
  assert.deepEqual((await days()).map((d) => [d.read, d.blocked]), [[60, {}]]);
});

test("right after an update it says what to do", async () => {
  const other = await b.open("about:blank");
  // A worker from before does not know the question and stays silent.
  await other.addInitScript(() => { const ask = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = async (m) => (m.action === "stats_hand" ? undefined : ask(m)); });
  await other.goto(url("stats.html"));
  await until(async () => await other.locator("#problem").innerText() === await say("statsOld"), "the reason");
  assert.equal(await other.locator("#all").isHidden(), true);
  await other.close();
});

test("the dialog of the daily goal leads here too", async () => {
  await page.goto(url("newtab.html"));
  await page.locator("#goal").click();
  await shot("stats-goal");
  await page.locator("#goal-stats").click();
  await page.locator("#facts").waitFor();
});
