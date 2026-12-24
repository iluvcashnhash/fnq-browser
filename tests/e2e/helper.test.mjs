/** The sign next to selected text, on real pages. Its elements are closed to the page, so the tests look at it from fnq's own world. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const PAGE = `<!doctype html><title>Garden</title><meta http-equiv="Content-Security-Policy" content="default-src 'self'; require-trusted-types-for 'script'"><body>
<p id="a">Gardens grow slowly.</p><p id="b">Neighbors planted them.</p>
<input id="i" value="typed text"><textarea id="t">typed area</textarea><div id="e" contenteditable>typed rich</div>
<iframe id="f" src="/frame" width="600" height="200"></iframe>${"<br>".repeat(150)}`;
let b, home;
before(async () => {
  b = await start({
    answer: (path) => (path === "/frame" ? "<!doctype html><p id=in>Inside a frame.</p>" : PAGE),
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    // Closed elements stay closed in real life. Here they have to be found and clicked.
    prepare: (ext) => opened(`${ext}/helper-page.js`),
  });
  home = await b.open(url("newtab.html"));
});
after(() => b?.stop());

function opened(file) {
  const code = readFileSync(file, "utf8");
  assert.match(code, /mode: "closed"/);
  writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"'));
}

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const sign = (page) => page.locator("fnq-helper").getByRole("button", { name: "fnq", exact: true });
const action = async (page, key) => page.locator("fnq-helper").getByRole("button", { name: await text(key), exact: true });
/** Selects with the mouse, as a person does. */
async function select(page, id) {
  await page.locator(id).click({ clickCount: 3 });
}
async function act(page, id, ...keys) {
  await select(page, id);
  await sign(page).click();
  for (const key of keys) await (await action(page, key)).click();
}
const said = (page) => page.locator("fnq-helper").getByRole("status");
const cards = async (folder) => (await b.host(home, "card_list", { folder, trashed: false, offset: 0 })).cards;
const stay = () => new Promise((r) => setTimeout(r, 400));
let page;

test("nothing runs on pages until it is turned on, and then it is there without a reload", async () => {
  page = await b.open(`${b.base}/garden`);
  await select(page, "#a");
  await stay();
  assert.equal(await page.locator("fnq-helper").count(), 0);
  await home.bringToFront();
  await options(home, "helper", flip);
  await until(async () => (await b.send(home, { action: "helper" })).ok.on, "it is on");
  assert.doesNotMatch(await home.locator("#options [data-part=helper]").textContent(), /null|undefined/);
  await page.bringToFront();
  await select(page, "#a");
  await sign(page).waitFor();
  const [box, words] = [await sign(page).boundingBox(), await page.locator("#a").boundingBox()];
  assert.ok(box.y >= words.y && box.y < words.y + 80, "it stands next to the text");
  assert.equal(await sign(page).evaluate((e) => getComputedStyle(e).color), "rgb(232, 234, 247)");
});

test("a quote, a task and a sticker land in their places", async () => {
  await act(page, "#a", "toBoard");
  await until(async () => /./.test(await said(page).textContent()), "it says what happened");
  const [quote] = await cards(null);
  assert.equal(quote.source.quote.trim(), "Gardens grow slowly.");
  assert.equal(quote.source.url, `${b.base}/garden`);
  await act(page, "#b", "helperTask");
  await until(async () => (await cards("home")).some((c) => c.body.includes("- [ ] Neighbors planted them.")), "the task is there");
  await act(page, "#a", "helperSticker");
  await until(async () => (await cards("home")).some((c) => c.title === "Gardens grow slowly."), "the sticker is there");
});

test("with several boards one picks where the quote goes, and the last choice stands first", async () => {
  const study = await b.host(home, "folder_create", { name: "Study" });
  await b.host(home, "folder_update", { id: study.id, name: "Study", color: "purple" });
  const maths = await b.host(home, "board_create", { name: "Maths", folder: study.id });
  for (let i = 0; i < 8; i++) await b.host(home, "board_create", { name: `Board ${i}`, folder: null });
  const list = page.locator("fnq-helper .boards");
  const names = () => list.locator(".name").allInnerTexts();
  await act(page, "#a", "toBoard");
  await list.locator("button").first().waitFor();
  assert.equal((await names())[0], await text("sharedBoard"));
  assert.equal((await names()).length, 11, "without the board of tasks and stickers");
  assert.equal(await list.locator("button", { hasText: "Maths" }).locator("small").innerText(), "Study");
  assert.ok((await list.boundingBox()).height <= 190, "it stays small");
  if (process.env.FNQ_SHOTS) await page.screenshot({ path: `${process.env.FNQ_SHOTS}/boards.png`, clip: { x: 0, y: 0, width: 700, height: 330 } });
  // The other list takes its place, and a second click folds it.
  await (await action(page, "more")).click();
  await list.waitFor({ state: "hidden" });
  await (await action(page, "toBoard")).click();
  await list.waitFor();
  await (await action(page, "toBoard")).click();
  await list.waitFor({ state: "hidden" });
  const before = (await cards(null)).length;
  await (await action(page, "toBoard")).click();
  await list.locator("button", { hasText: "Maths" }).click();
  await until(async () => (await said(page).textContent()) === await text("noteSavedOn", "Maths"), "it says where");
  assert.deepEqual((await cards(maths.id)).map((c) => c.source.quote.trim()), ["Gardens grow slowly."]);
  assert.equal((await cards(null)).length, before);
  await act(page, "#b", "toBoard");
  await list.locator("button").first().waitFor();
  assert.deepEqual((await names()).slice(0, 2), ["Maths", await text("sharedBoard")]);
  // A board that is gone by now takes nothing.
  await b.host(home, "board_delete", { id: maths.id });
  await list.locator("button", { hasText: "Maths" }).click();
  await until(async () => (await said(page).textContent()) === await text("error_not_found"), "it says so");
});

test("it works in frames and in the keyboard's selection", async () => {
  const frame = page.frameLocator("#f");
  await frame.locator("#in").click({ clickCount: 3 });
  await frame.locator("fnq-helper").getByRole("button", { name: "fnq", exact: true }).waitFor();
  // The browser only makes a selection longer with the keyboard. It does not begin one.
  await page.locator("#a").dblclick();
  await page.keyboard.press("Escape");
  await sign(page).waitFor({ state: "hidden" });
  await page.keyboard.press("Shift+ArrowDown");
  await sign(page).waitFor();
});

test("it leaves with the selection, on Escape and in fields, and follows the scrolling", async () => {
  await select(page, "#a");
  await sign(page).waitFor();
  const before = (await sign(page).boundingBox()).y;
  await page.mouse.wheel(0, 30);
  await until(async () => (await sign(page).boundingBox())?.y === before - 30, "it moves with the text");
  await page.keyboard.press("Escape");
  await sign(page).waitFor({ state: "hidden" });
  await select(page, "#a");
  await sign(page).waitFor();
  await page.mouse.click(5, 5);
  await sign(page).waitFor({ state: "hidden" });
  for (const field of ["#i", "#t", "#e"]) {
    await select(page, field);
    await stay();
    assert.equal(await sign(page).isVisible(), false, field);
  }
});

test("a page can neither click it nor reach fnq through it", async () => {
  await select(page, "#a");
  await sign(page).waitFor();
  const count = (await cards(null)).length;
  await page.evaluate(() => {
    const root = document.querySelector("fnq-helper").shadowRoot;
    root.querySelector("button").click();
    for (const button of root.querySelectorAll("button")) button.click();
  });
  await stay();
  assert.equal((await cards(null)).length, count);
  // The list for pages is short, even for a script in fnq's own world.
  const tried = await b.worker.evaluate(async (address) => {
    const [tab] = await chrome.tabs.query({ url: address });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => [
      await chrome.runtime.sendMessage({ action: "host", request: { op: "folder_list" } }).catch((e) => "refused"),
      await chrome.runtime.sendMessage({ helper: "toString", text: "x" }).catch((e) => "refused"),
      await chrome.runtime.sendMessage({ helper: "board", text: "x".repeat(60_000) }).catch((e) => "refused"),
    ] });
    return result;
  }, `${b.base}/garden`);
  assert.ok(tried.every((r) => !r?.ok), JSON.stringify(tried));
});

test("the text can be looked up among one's own things", async () => {
  const next = b.context.waitForEvent("page");
  await act(page, "#a", "more", "helperFind");
  const tab = await next;
  await until(async () => (await tab.locator("#go textarea").inputValue()) === "Gardens grow slowly.", "the search has the text");
  await tab.locator("#hits .hit").first().waitFor();
  assert.doesNotMatch(tab.url(), /Gardens/);
  await tab.close();
});

test("a site can be hidden and brought back, and it can be turned off", async () => {
  await act(page, "#a", "more", "helperHide");
  await sign(page).waitFor({ state: "hidden" });
  await until(async () => (await b.send(home, { action: "helper" })).ok.hidden.join() === "127.0.0.1", "the choice is stored");
  await until(async () => { await select(page, "#b"); await stay(); return !await sign(page).isVisible(); }, "it stays away");
  await home.bringToFront();
  await options(home, "helper", async (part) => {
    await part.getByText(await text("helperHidden", "1")).waitFor();
    await part.getByRole("button", { name: await text("helperShowAgain", "127.0.0.1") }).click();
  });
  await page.bringToFront();
  await until(async () => { await select(page, "#a"); await stay(); return sign(page).isVisible(); }, "it is back");
  await act(page, "#a", "more", "helperOff");
  await sign(page).waitFor({ state: "hidden" });
  const other = await b.open(`${b.base}/other`);
  for (const p of [page, other]) {
    await p.bringToFront();
    await select(p, "#a");
    await stay();
    assert.equal(await sign(p).isVisible(), false);
  }
});

test("its pictures are the ones of fnq", () => {
  const read = (file) => readFileSync(new URL(`../../extension/${file}`, import.meta.url), "utf8");
  const all = read("icons/ui.svg");
  const own = [...read("helper-page.js").matchAll(/^  (\w+): '(<.+)',$/gm)];
  assert.ok(own.length >= 6);
  for (const [, name, shape] of own) assert.ok(all.includes(`<symbol id="${name}" viewBox="0 0 24 24">${shape}</symbol>`), name);
});
