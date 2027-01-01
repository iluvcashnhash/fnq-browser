/** Live tables in a browser with fnq. The closed elements on pages are opened for the tests, and otherwise nothing differs. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";
import { LIVE, PAGES, flats } from "./table-pages.mjs";

const ALL = { ...PAGES, ...LIVE };
let b, home, PRICE;
before(async () => {
  b = await start({
    answer: (path) => { const u = new URL(path, "http://x"); return ALL[u.pathname.slice(1)]?.(Number(u.searchParams.get("p") ?? 1)) ?? "<!doctype html><p>warm"; },
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => { for (const file of ["page", "place"]) { const code = readFileSync(`${ext}/table/${file}.js`, "utf8"); assert.match(code, /mode: "closed"/); writeFileSync(`${ext}/table/${file}.js`, code.replaceAll('mode: "closed"', 'mode: "open"')); } },
  });
  home = await b.open(url("newtab.html"));
  PRICE = await text("tableName_price");
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v.map(String)), [key, values]);
const shot = (page, name) => process.env.FNQ_SHOTS && page.screenshot({ path: `${process.env.FNQ_SHOTS}/${name}.png` });
const ui = (page) => page.locator("fnq-table");
const press = async (page, key, ...values) => ui(page).getByRole("button", { name: await text(key, ...values), exact: true }).click();
const pick = async (page, key, ...values) => ui(page).getByRole("menuitem", { name: await text(key, ...values), exact: true }).click();
const chip = (page, name) => ui(page).locator("[data-id]", { has: page.locator(`button >> text="${name}"`) });
const sortBy = (page, name, how) => chip(page, name).locator("button").first().click(how);
const menuOf = (page, name) => chip(page, name).locator(".tip").click();
const says = (page) => ui(page).locator(".say");
const count = (page) => ui(page).locator(".count").innerText();
const rows = async (page, n, of) => until(async () => (await count(page).catch(() => "")) === await text(of ? "tableRowsOf" : "tableRows", n, ...(of ? [of] : [])), `rows: ${n} of ${of}`);
/** The addresses of the cards in the order in which a person sees them. */
const seen = (page) => page.evaluate(() => [...document.querySelectorAll("#list .card")].filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return [r.top, r.left, Number(c.querySelector("a").getAttribute("href").split("/").at(-1))]; }).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]));
async function ask(page) {
  await page.bringToFront();
  // A page of a test that failed may still be open. This one is in front.
  const tab = await home.evaluate((u) => chrome.tabs.query({ active: true }).then((all) => all.find((t) => t.url === u)), page.url());
  const answer = await b.send(home, { action: "table_open", tabId: tab.id });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
}
/** Opens a page and takes the list that is offered first. */
async function live(name, wait = true) {
  const page = await b.open(`${b.base}/${name}`);
  page.on("pageerror", (e) => assert.fail(`${name}: ${e.message}`));
  await ask(page);
  if (wait) { await press(page, "tableTake"); await ui(page).locator(".count").waitFor(); }
  return page;
}
const per = (f) => f.price / f.area;
const close = async (page) => { await page.keyboard.press("Escape"); await ui(page).waitFor({ state: "detached" }); };

test("forty flats get a price per square metre and are sorted by it, right on the page", async () => {
  const page = await b.open(`${b.base}/cards`);
  const html = () => page.evaluate(() => document.body.innerHTML);
  const before = await html();
  await ask(page);
  await ui(page).locator(".hint").waitFor();
  assert.equal(await ui(page).locator(".hint b").innerText(), await text("tableFoundList", 40));
  await shot(page, "table-1-choose");
  await page.locator("#list .card").nth(4).hover({ force: true });
  await page.mouse.click(300, 300);
  await rows(page, 40);
  const names = await ui(page).locator(".chips [data-id]").allInnerTexts();
  console.log("columns:", names.map((n) => n.trim()).join(" | "));
  const idea = ui(page).locator("[data-idea] button");
  console.log("idea:", await idea.innerText());
  await shot(page, "table-2-bar");
  await idea.click();
  await until(async () => (await seen(page))[0] !== 1, "the order changes");
  assert.deepEqual(await seen(page), flats.toSorted((x, y) => per(x) - per(y) || x.id - y.id).map((f) => f.id));
  assert.equal(await page.locator("fnq-value").count(), 40, "the new value stands on every card");
  await shot(page, "table-3-sorted");
  // Links and buttons of the site go on working.
  const [first] = await seen(page);
  await page.locator(`.card:has(a[href="/flat/${first}"]) .like`).click();
  assert.equal(await page.evaluate(() => window.liked), first);
  assert.equal(await page.locator(`.card a[href="/flat/${first}"]`).first().getAttribute("href"), `/flat/${first}`);
  await close(page);
  assert.equal(await html(), before.replace(/window\.liked/g, "window.liked"), "the page is as it was");
  // The same way in closes what it has opened.
  await ask(page);
  await ui(page).locator(".hint").waitFor();
  await ask(page);
  await ui(page).waitFor({ state: "detached" });
  await page.close();
});

test("the choice gets wider and narrower with keys and the wheel", async () => {
  const page = await live("table", false);
  const words = () => ui(page).locator(".hint b").innerText();
  await page.mouse.move(120, 150);
  await until(async () => (await words()) === await text("tableFoundTable", 5) || (await words()) === await text("tableFoundTable", 4), "the table");
  const first = await words();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  assert.equal(await words(), first);
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -40);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Enter");
  await ui(page).locator(".count").waitFor();
  await close(page);
  await page.close();
});

test("filters, values, two sortings, renaming, hiding and joining", async () => {
  const page = await live("cards");
  const names = (await ui(page).locator(".chips [data-id]").allInnerTexts()).map((s) => s.trim());
  const [price, area] = [names.find((n) => n === PRICE), names.find((n) => /Площадь|Area/.test(n))];
  const metro = names.find((n) => /Метро/.test(n));
  assert.ok(price && area && metro, names.join());
  await menuOf(page, price);
  await shot(page, "table-4-menu");
  await ui(page).getByPlaceholder(await text("tableTo"), { exact: true }).fill("8 млн");
  const cheap = flats.filter((f) => f.price <= 8_000_000);
  await rows(page, cheap.length, 40);
  await page.keyboard.press("Escape");
  await menuOf(page, metro);
  await ui(page).locator(".values label", { hasText: "Динамо" }).locator("input").uncheck();
  const left = cheap.filter((f) => f.metro !== "Динамо");
  await rows(page, left.length, 40);
  await page.keyboard.press("Escape");
  await sortBy(page, metro);
  await sortBy(page, area, { modifiers: ["Shift"] });
  await sortBy(page, area, { modifiers: ["Shift"] });
  const collate = new Intl.Collator("ru");
  await until(async () => (await seen(page)).join() === left.toSorted((x, y) => collate.compare(x.metro, y.metro) || y.area - x.area || x.id - y.id).map((f) => f.id).join(), "by metro and then by area downwards");
  // A column of the site can be hidden and called something else.
  await menuOf(page, metro);
  await pick(page, "tableRename");
  await page.keyboard.type("Station");
  await page.keyboard.press("Enter");
  await chip(page, "Station").waitFor();
  await menuOf(page, "Station");
  await pick(page, "tableJoin");
  await ui(page).getByRole("menuitem", { name: area, exact: true }).click();
  await chip(page, `Station ${area}`).waitFor();
  // The two that were joined are hidden, in the bar and on the page.
  await until(() => page.evaluate(() => [...document.querySelectorAll("#list .card")].every((c) => !c.querySelector(".facts li:nth-child(2) span:last-child")?.getClientRects().length)), "hidden on the page too");
  await menuOf(page, PRICE);
  await pick(page, "tableHide");
  await ui(page).getByRole("button", { name: await text("tableHidden", 4) }).click();
  await ui(page).getByRole("menuitem", { name: "Station", exact: true }).click();
  await chip(page, "Station").waitFor();
  await close(page);
  await page.close();
});

test("a formula is suggested, checked and explained", async () => {
  const page = await live("cards");
  await press(page, "tableNewColumn");
  const field = ui(page).getByRole("textbox", { name: await text("tableFormula"), exact: true }), proof = ui(page).locator(".proof");
  await page.keyboard.type(PRICE.slice(0, 3));
  await ui(page).getByRole("option", { name: PRICE, exact: true }).waitFor();
  await page.keyboard.press("Tab");
  assert.equal(await field.inputValue(), `${PRICE} `);
  await page.keyboard.type("/ 1000");
  await until(async () => /^= /.test(await proof.innerText()), "examples of the result");
  await shot(page, "table-5-formula");
  await field.fill(`${PRICE.slice(0, -1)}о * 2`);
  assert.equal(await proof.innerText(), `${await text("tableFault_name", `${PRICE.slice(0, -1)}о`)} ${await text("tableNear", PRICE)}`);
  await field.fill(`${PRICE} / 1000`);
  await ui(page).getByRole("textbox", { name: await text("tableColumnName") }).fill("Thousands");
  await page.keyboard.press("Enter");
  await chip(page, "Thousands").waitFor();
  assert.equal((await seen(page))[0], flats.toSorted((x, y) => x.price - y.price || x.id - y.id)[0].id);
  await close(page);
  await page.close();
});

test("a real table with joined cells, a grid and pairs are sorted and come back to the letter", async () => {
  for (const [name, want] of [["table", 4], ["rows", 4], ["cells", 4], ["turns", 4], ["blocks", 40]]) {
    const page = await b.open(`${b.base}/${name}`);
    const before = await page.evaluate(() => document.body.innerHTML);
    await ask(page);
    await press(page, "tableTake");
    await until(async () => (await count(page).catch(() => "")).includes(String(want)), `${name}: ${await count(page).catch(() => "")}`);
    await ui(page).locator(".chips [data-id]").first().locator("button").first().click();
    await ui(page).locator(".chips [data-id]").first().locator("button").first().click();
    await shot(page, `table-kind-${name}`);
    assert.notEqual(await page.evaluate(() => document.body.innerHTML), before, name);
    await close(page);
    assert.equal(await page.evaluate(() => document.body.innerHTML), before, name);
    await page.close();
  }
});

test("rows that an endless list loads join in, and a filter does not make it load everything", async () => {
  const page = await live("endless");
  await ui(page).locator("[data-idea] button").click();
  await page.locator("#end").scrollIntoViewIfNeeded();
  await until(async () => Number((await count(page)).match(/\d+/)[0]) >= 40, "more rows");
  await until(async () => { const all = await page.evaluate(() => [...document.querySelectorAll("#list .card")].map((c) => { const n = (s) => Number(c.querySelector(s).textContent.replace(/[^\d]/g, "")); return [c.getBoundingClientRect().top, n(".card__price span") / n(".facts li span + span")]; }).sort((x, y) => x[0] - y[0]).map((x) => x[1])); return all.length >= 40 && all.every((v, i) => !i || v >= all[i - 1] - 1e-6); }, "the new ones take their places");
  // With hardly a row left the end is always in sight, and the site would load on for ever.
  await page.evaluate(() => scrollTo(0, 0));
  await menuOf(page, await text("tableName_title"));
  await ui(page).getByPlaceholder(await text("tableContains")).fill("9/9");
  await page.keyboard.press("Escape");
  await menuOf(page, "Метро");
  await ui(page).getByPlaceholder(await text("tableContains")).fill("нет такого");
  await page.keyboard.press("Escape");
  const all = () => page.evaluate(() => document.querySelectorAll("#list .card").length);
  await page.waitForTimeout(3500);
  const then = await all();
  assert.ok(then < 300, `${then} rows were loaded`);
  await page.waitForTimeout(1000);
  assert.equal(await all(), then, "it has stopped");
  await page.mouse.move(600, 300);
  await page.mouse.wheel(0, 3000);
  await until(async () => (await all()) > then, "scrolling goes on loading");
  await close(page);
  await page.close();
});

test("a page that draws itself anew keeps its order", async () => {
  const page = await live("redraws");
  await sortBy(page, PRICE);
  const first = async (id, what) => until(async () => (await seen(page))[0] === id, what);
  await page.evaluate(() => window.change());
  await first(6, "a new price");
  await page.evaluate(() => window.add());
  await rows(page, 41);
  await page.evaluate(() => window.swap());
  await until(async () => (await seen(page)).slice(0, 2).join() === "6,3", "a card with new elements");
  await page.evaluate(() => window.renew());
  await until(async () => (await seen(page)).slice(0, 3).join() === "6,3,500", "a whole new list");
  await close(page);
  assert.deepEqual((await seen(page)).slice(0, 6), [500, 1, 3, 3, 4, 5], "its own order");
  await page.close();
});

test("a site that insists on its order, and one that draws only what is in sight, get a table of their own", async () => {
  const page = await live("stubborn");
  await sortBy(page, PRICE);
  await ui(page).locator(".grid .line.head").waitFor();
  assert.equal(await says(page).locator("span").innerText(), await text("tableFight"));
  await close(page);
  await page.close();

  const other = await live("sight");
  await ui(other).locator(".grid .line.head").waitFor();
  assert.equal(await says(other).locator("span").innerText(), await text("tableOnly_absolute"));
  for (let y = 0; y <= 6000; y += 700) { await other.evaluate((to) => scrollTo(0, to), y); await other.waitForTimeout(150); }
  await other.waitForTimeout(400);
  assert.equal(await count(other), await text("tableRows", 40));
  await close(other);
  await other.close();
});

test("the table view has groups, totals and links, and shows where a row stands", async () => {
  const page = await live("cards");
  await press(page, "tableAsTable");
  await ui(page).locator(".grid .body .line").first().waitFor();
  await ui(page).locator("[data-idea] button").click();
  await shot(page, "table-6-table");
  await menuOf(page, PRICE);
  await press(page, "tableSum_avg");
  await ui(page).locator(".foot").waitFor();
  const metro = "Метро";
  await menuOf(page, metro);
  await pick(page, "tableGroup");
  await until(async () => (await ui(page).locator(".part").count()) >= 1, "groups");
  await shot(page, "table-7-groups");
  await press(page, "tableDock_side");
  await ui(page).locator(".body .line:not(.part)").nth(2).click({ position: { x: 5, y: 10 } });
  await until(async () => (await ui(page).locator(".flash").count()) === 1, "a frame around the card");
  await shot(page, "table-8-side");
  await press(page, "tableDock_full");
  await shot(page, "table-9-full");
  await close(page);
  await page.close();
});

test("further pages come only after a click, stop at a limit and can be stopped", async () => {
  const page = await live("paged?p=1");
  await page.waitForTimeout(400);
  await rows(page, 10);
  await press(page, "tableMore");
  await shot(page, "table-10-more");
  await pick(page, "tableCollect_link");
  await until(async () => Number((await count(page)).match(/\d+/)[0]) >= 20, "a second page");
  assert.equal(await page.evaluate(() => window.ran), 1, "nothing of the next page runs");
  await press(page, "tableStop");
  await until(async () => (await says(page).innerText()).endsWith((await text("tableEnd_stopped", 0)).split(". ")[1]), "it stops");
  const [n] = (await count(page)).match(/\d+/);
  await page.waitForTimeout(1800);
  assert.equal((await count(page)).match(/\d+/)[0], n);
  await press(page, "tableMore");
  await pick(page, "tableCollect_link");
  await until(async () => (await says(page).innerText()).includes((await text("tableEnd_pages", 0)).split(". ")[1]), "ten pages at most");
  assert.ok(Number((await count(page)).match(/\d+/)[0]) <= 140);
  await close(page);
  await page.close();

  const other = await live("button");
  await press(other, "tableMore");
  await pick(other, "tableCollect_button", "Показать ещё");
  await rows(other, 40);
  await close(other);
  await other.close();
});

test("export: files, the clipboard and a card on the board", async () => {
  const page = await live("cards");
  await ui(page).locator("[data-idea] button").click();
  const file = async (key) => {
    await press(page, "tableExport");
    if (key === "tableXlsx") await shot(page, "table-11-export");
    const [download] = await Promise.all([page.waitForEvent("download"), pick(page, key)]);
    return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
  };
  const xlsx = await file("tableXlsx");
  assert.equal(xlsx.name, "Квартиры.xlsx");
  assert.equal(xlsx.bytes.subarray(0, 4).toString("latin1"), "PK\u0003\u0004");
  const csv = (await file("tableCsvComma")).bytes.toString("utf8");
  assert.match(csv, /^\ufeff[^\n]+;[^\n]+\r\n/);
  assert.equal(csv.trim().split("\r\n").length, 41);
  await press(page, "tableExport");
  await pick(page, "tableCopyMarkdown");
  await until(async () => (await says(page).innerText()).includes(await text("tableCopied", 40)), "copied");
  await b.host(home, "board_create", { folder: null, name: "Flats" }).catch((e) => console.log("no second board:", e.message));
  await press(page, "tableExport");
  await pick(page, "toBoard");
  await ui(page).getByRole("menuitem").first().click();
  await until(async () => (await b.host(home, "card_list", { folder: null, trashed: false, offset: 0 })).cards.length === 1, "the card");
  const [card] = (await b.host(home, "card_list", { folder: null, trashed: false, offset: 0 })).cards;
  assert.equal(card.title, "Квартиры");
  assert.equal(card.source.url, `${b.base}/cards`);
  const board = await b.open(url("board.html"));
  // The card shows the beginning. All rows are in it.
  await board.locator(".card table tbody tr").first().waitFor();
  assert.equal(card.body.split("\n").length, 42);
  assert.match(await board.locator(".card table a").first().getAttribute("href"), /\/flat\/\d+$/);
  await shot(board, "table-12-board");
  await board.close();
  await close(page);
  await page.close();
});

test("a table in a note is drawn, and what only looks like one is not", async () => {
  const board = await b.open(url("board.html"));
  const got = await board.evaluate(async () => {
    const { markdown } = await import("./lib/markdown.js");
    const html = (text) => { const box = document.createElement("div"); box.append(...markdown(text)); return box.innerHTML; };
    return [html("a\n| x | y |\n| --- | ---: |\n| \\*1\\* \\| 2 | **b** |\n| [t \\[1\\]](https://a.example/x) |\nend"), html("| no | table |\nhere"), html("| x |\n| --- |\n| [z](javascript:alert) <b>q</b> |")];
  });
  assert.equal(got[0], '<p>a</p><div class="table"><table><thead><tr><th>x</th><th class="n">y</th></tr></thead><tbody><tr><td>*1* | 2</td><td class="n"><strong>b</strong></td></tr><tr><td><a href="https://a.example/x" target="_blank" rel="noreferrer noopener" draggable="false">t [1]</a></td><td class="n"></td></tr></tbody></table></div><p>end</p>');
  assert.equal(got[1], "<p>| no | table |</p><p>here</p>");
  assert.match(got[2], /<td>\[z\]\(javascript:alert\) &lt;b&gt;q&lt;\/b&gt;<\/td>/);
  await board.close();
});

test("what a page writes stays text everywhere", async () => {
  const page = await live("strict");
  const name = "<img src=x onerror=alert(1)>";
  await chip(page, name).waitFor();
  assert.equal(await ui(page).locator("img[src=x]").count(), 0);
  await press(page, "tableExport");
  const [download] = await Promise.all([page.waitForEvent("download"), pick(page, "tableCsv")]);
  const lines = readFileSync(await download.path(), "utf8").trim().split("\r\n").slice(1);
  assert.equal(lines.length, 4);
  assert.ok(lines.every((l) => !/^"?[=@+-]/.test(l)), lines.join("\n"));
  await close(page);
  await page.close();
});

test("a setup is remembered for the site, offered next time when that is on, and forgotten", async () => {
  const page = await live("cards");
  await ui(page).locator("[data-idea] button").click();
  const order = await seen(page);
  await press(page, "tableMore");
  await pick(page, "tableRemember");
  await until(async () => (await says(page).innerText()) === await text("tableRemembered"), "remembered");
  await close(page);
  const { setups } = await b.host(home, "table_list", { site: "127.0.0.1", offset: 0 });
  assert.equal(setups.length, 1);
  assert.equal(setups[0].path, "/cards");
  // Choosing offers it too, without any switch.
  await ask(page);
  await press(page, "tableAgain", setups[0].name);
  await until(async () => (await seen(page)).join() === order.join(), "the same order again");
  await close(page);

  await page.reload();
  await page.waitForTimeout(1200);
  assert.equal(await ui(page).count(), 0, "nothing by itself while that is off");
  await home.bringToFront();
  await options(home, "table", flip);
  await until(async () => (await b.send(home, { action: "table" })).ok.on, "it is on");
  await page.bringToFront();
  await page.reload();
  await ui(page).locator(".hint").waitFor();
  await shot(page, "table-13-offer");
  await ui(page).getByRole("button", { name: setups[0].name, exact: true }).click();
  await until(async () => (await seen(page)).join() === order.join(), "in one click");
  await close(page);

  await home.bringToFront();
  await options(home, "table", async (part) => {
    await part.scrollIntoViewIfNeeded();
    await part.locator(".sites button").waitFor();
    await part.locator(".sites button").scrollIntoViewIfNeeded();
    await shot(home, "table-14-options");
    await part.locator(".sites button").click();
    await until(async () => (await part.locator(".sites button").count()) === 0, "gone from the list");
  });
  assert.deepEqual((await b.host(home, "table_sites")).sites, []);
  await page.bringToFront();
  await page.reload();
  await page.waitForTimeout(1200);
  assert.equal(await ui(page).count(), 0);
  await page.close();
});

test("a page into which fnq has put no table may ask for nothing", async () => {
  const page = await b.open(`${b.base}/turns`);
  const [tab] = await home.evaluate(() => chrome.tabs.query({ url: "http://127.0.0.1/turns" }));
  const answer = await b.worker.evaluate(async (tabId) => (await chrome.scripting.executeScript({ target: { tabId }, func: () => chrome.runtime.sendMessage({ table: "clip", text: "x" }) }))[0].result, tab.id);
  assert.equal(answer.error.code, "table_stranger");
  await page.close();
});

test("the button in the panel, the menu of a page and the shortcut open it", async () => {
  const panel = await b.open(url("panel.html"));
  await panel.locator("#table").waitFor();
  const page = await b.open(`${b.base}/rows`);
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#table").click());
  await ui(page).locator(".hint").waitFor();
  await close(page);
  await panel.bringToFront();
  await shot(panel, "table-15-panel");
  await panel.close();
  const commands = await home.evaluate(() => chrome.commands.getAll());
  assert.deepEqual(commands.filter((c) => c.name === "table").map((c) => [c.description, c.shortcut]), [[await text("tableMenu"), ""]]);
  // Nobody can click the browser's own menus here, so their events are sent to the worker.
  for (const send of ["menu", "command"]) {
    await page.bringToFront();
    await b.worker.evaluate(async (how) => {
      const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1/rows" });
      if (how === "menu") chrome.contextMenus.onClicked.dispatch({ menuItemId: "table", pageUrl: tab.url }, tab); else chrome.commands.onCommand.dispatch("table", tab);
    }, send);
    await ui(page).locator(".hint").waitFor();
    await close(page);
  }
  await page.close();
});

test("two thousand rows stay smooth", async () => {
  const page = await b.open(`${b.base}/big`);
  await ask(page);
  await ui(page).locator(".hint").waitFor();
  const timed = async (what, act) => { const from = Date.now(); await act(); const ms = Date.now() - from; console.log(`2000 rows, ${what}: ${ms} ms`); return ms; };
  await timed("taking the list", async () => { await press(page, "tableTake"); await rows(page, 2000); });
  // The longest time in which the page could not answer.
  await page.evaluate(() => { window.long = []; new PerformanceObserver((l) => window.long.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({ type: "longtask" }); });
  await timed("a column and sorting on the page", async () => { await ui(page).locator("[data-idea] button").click(); await until(() => page.evaluate(() => document.querySelectorAll("fnq-value").length === 2000), "values"); });
  await timed("sorting on the page again", async () => { await sortBy(page, PRICE); });
  console.log("long tasks on the page:", await page.evaluate(() => window.long.splice(0).join()));
  await timed("as a table", async () => { await press(page, "tableAsTable"); await ui(page).locator(".body .line").first().waitFor(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.long.splice(0));
  const frames = await page.evaluate(async () => {
    const grid = document.querySelector("fnq-table").shadowRoot.querySelector(".grid"), out = [];
    let last = performance.now();
    for (let i = 0; i < 120; i++) { grid.scrollTop += 400; await new Promise(requestAnimationFrame); const now = performance.now(); out.push(now - last); last = now; }
    return out.toSorted((a, c) => a - c);
  });
  console.log(`scrolling the table: middle ${frames[60].toFixed(1)} ms, 95% ${frames[114].toFixed(1)} ms, longest ${frames.at(-1).toFixed(1)} ms; long tasks: ${await page.evaluate(() => window.long.splice(0).join() || "none")}`);
  // The computers of GitHub draw without a graphics card.
  assert.ok(frames[60] < (process.env.CI ? 150 : 34), "scrolling the table is smooth");
  await timed("closing", () => close(page));
  await page.close();
});
