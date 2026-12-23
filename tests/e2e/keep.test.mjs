/** Tabs and whole windows are kept in a folder, and come back from it. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, home, page, folder, here;
const msg = (key, ...v) => home.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v.map(String)]);
const items = async () => (await b.host(home, "folder_list")).find((f) => f.id === folder).items;
const windows = () => home.evaluate(async () => (await chrome.windows.getAll({ populate: true })).map((w) => ({ id: w.id, focused: w.focused, tabs: w.tabs.map((tab) => new URL(tab.pendingUrl || tab.url).pathname) })));
const withTab = async (path) => (await windows()).filter((w) => w.tabs.includes(path));
const box = () => page.locator("#keep-tabs");
const part = (i) => box().locator(".window").nth(i);
const save = async () => box().getByRole("button", { name: await msg("keepPicked") }).click();
const undo = () => page.locator(".toast button").click();

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title>` });
  home = await b.open(url("agents.html"));
  folder = (await b.host(home, "folder_create", { name: "Thesis" })).id;
  here = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  for (const path of ["/a", "/b"]) await b.open(b.base + path);
  await home.evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), ["/x", "/y", "/z"].map((p) => b.base + p));
  await until(async () => (await withTab("/z")).length === 1, "the second window");
  await b.send(home, { action: "space", folder, windowId: here });
  await until(() => b.context.pages().some((p) => p.url().includes("space.html")), "the page of the folder");
  page = b.context.pages().find((p) => p.url().includes("space.html"));
  await page.bringToFront();
  page.setDefaultTimeout(8000);
});
after(() => b?.stop());

test("an empty folder offers to keep tabs and windows, and no searches", async () => {
  await page.locator("#first").waitFor();
  await page.locator("#start-tabs small", { hasText: await msg("startTabsHow", 5, 2) }).waitFor();
  assert.equal(await page.locator(".starts button").count(), 3);
  assert.doesNotMatch(await page.locator("body").innerText(), /google/i);
  assert.equal(await page.locator("#start-tabs .icon").evaluate((e) => getComputedStyle(e).stroke !== "none"), true, "pictures do not depend on the look in their file");
  await page.locator("#start-tabs").click();
  await until(async () => (await box().locator(".window").count()) === 2, "both windows are listed");
  assert.equal(await part(0).locator("h3").innerText(), await msg("thisWindowTitle"));
  assert.deepEqual(await part(1).locator("li b").allInnerTexts(), ["Page x", "Page y", "Page z"]);
  assert.ok(await box().getByRole("button", { name: await msg("keepPicked") }).isDisabled(), "nothing is picked yet");
});

test("single tabs are kept and stay open, and that can be undone", async () => {
  await part(0).locator("li", { hasText: "Page a" }).click();
  await part(1).locator("li", { hasText: "Page y" }).click();
  await save();
  await box().waitFor({ state: "detached" });
  assert.deepEqual((await items()).map((i) => i.title), ["Page a", "Page y"]);
  assert.equal((await withTab("/y")).length, 1);
  await undo();
  await until(async () => !(await items()).length, "nothing is kept any more");
});

test("kept tabs are closed when asked, and come back to their places", async () => {
  await page.locator("#start-tabs").click();
  await part(0).locator("li", { hasText: "Page a" }).click();
  await part(1).locator("li", { hasText: "Page y" }).click();
  await box().locator("[name=close]").check();
  await save();
  await until(async () => !(await withTab("/a")).length && !(await withTab("/y")).length, "both are closed");
  assert.equal((await items()).length, 2);
  await undo();
  await until(async () => (await withTab("/a"))[0]?.id === here && (await withTab("/y"))[0]?.tabs.includes("/x"), "both are back in their windows");
  await until(async () => !(await items()).length, "and not in the folder");
  await page.locator("#first").waitFor(); // nor among its open tabs
});

test("a whole window is kept, closed, and opens again with one click", async () => {
  await page.locator("#start-tabs").click();
  await box().locator("[name=close]").check();
  await part(1).locator(".whole-window").click();
  await until(async () => !(await withTab("/x")).length, "the window is closed");
  const [kept] = await items();
  assert.deepEqual([kept.target.kind, kept.target.tabs.map((x) => x.title)], ["window", ["Page x", "Page y", "Page z"]]);
  const tile = page.locator('[data-group="saved"] .thing', { hasText: kept.title });
  assert.ok((await tile.innerText()).includes(await msg("tabCount", 3)));
  await tile.locator(".main").click();
  await until(async () => (await withTab("/x"))[0]?.tabs.join() === "/x,/y,/z", "the window is back");
  await page.bringToFront();
  await tile.locator(".main").click();
  await page.waitForTimeout(500);
  assert.equal((await withTab("/x")).length, 1, "an open window comes to the front and does not open twice");
});

test("a closed window comes back with undo, and the folder's own page is never closed", async () => {
  await page.bringToFront();
  await page.locator("#keep").click();
  await box().locator("[name=close]").check();
  await part(0).locator(".whole-window").click();
  await until(async () => !(await withTab("/a")).length && !(await withTab("/b")).length, "the tabs of this window are closed");
  assert.equal(page.isClosed(), false);
  await undo();
  await until(async () => (await withTab("/a"))[0]?.id === here && (await withTab("/b")).length === 1, "they are back");
  await page.bringToFront();
  await page.locator("#keep").click();
  await box().locator("[name=close]").check();
  await part(1).locator("h3 input").check();
  await save();
  await until(async () => !(await withTab("/x")).length, "all tabs of the other window are closed");
  await undo();
  await until(async () => (await withTab("/x"))[0]?.tabs.join() === "/x,/y,/z", "the window is back as it was");
});

test("a kept window opens from the side panel and is found by its tabs", async () => {
  const [other] = await withTab("/x");
  await home.evaluate((id) => chrome.windows.remove(id), other.id);
  const panel = await b.open(url("panel.html"));
  panel.setDefaultTimeout(8000);
  const row = panel.locator(".items .item", { hasText: (await items())[0].title });
  await row.waitFor({ state: "attached" });
  await row.evaluate((e) => e.click());
  await until(async () => (await withTab("/x")).length === 1, "the window opens");
  await home.evaluate((id) => chrome.windows.remove(id), (await withTab("/x"))[0].id);
  await panel.close();
  const start = await b.open(url("newtab.html"));
  await start.locator("#form textarea, form textarea").first().fill("page y");
  const hit = start.locator(".hit", { hasText: "Thesis" });
  await hit.waitFor();
  await hit.click();
  await until(async () => (await withTab("/x")).length === 1, "the window opens again");
});
