/** Several tabs stand side by side in windows of their own, and come back to one window. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, panel, here;
const AREA = { left: 0, top: 0, width: 1700, height: 900 };
const msg = (key, ...v) => panel.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v.map(String)]);
const path = (address) => { if (!address) return "loading"; const { protocol, pathname } = new URL(address); return protocol === "http:" ? pathname : "fnq"; };
const windows = async () => (await panel.evaluate(async () => (await chrome.windows.getAll({ populate: true })).map((w) => ({ id: w.id, type: w.type, left: w.left, top: w.top, width: w.width, height: w.height, tabs: w.tabs.map(({ id, active, pinned, groupId, url }) => ({ id, active, pinned, groupId, url })) }))))
  .map((w) => ({ ...w, paths: w.tabs.map((tab) => path(tab.url)), front: path(w.tabs.find((tab) => tab.active)?.url ?? "") }));
const home = async () => (await windows()).find((w) => w.id === here);
const idOf = async (p) => (await windows()).flatMap((w) => w.tabs).find((tab) => path(tab.url) === p).id;
const ok = async (message) => { const answer = await b.send(panel, message); assert.equal(answer.error, undefined, JSON.stringify(answer.error)); return answer.ok; };
const arrange = async (...paths) => ok({ action: "columns", windowId: here, tabs: await Promise.all(paths.map(idOf)), area: AREA });
const gather = (windowId = here) => ok({ action: "gather", windowId });
const groupsNow = () => panel.evaluate(async () => Promise.all((await chrome.tabGroups.query({})).map(async (g) => ({ title: g.title, color: g.color, tabs: (await chrome.tabs.query({ groupId: g.id })).map((tab) => tab.id) }))));

before(async () => {
  b = await start({ args: ["--window-size=1700,900", "--screen-info={1700x900}"], answer: (p) => `<!doctype html><title>Page ${p.slice(1)}</title><input><script>window.born = Math.random()</script>` });
  panel = await b.open(url("panel.html"));
  panel.setDefaultTimeout(8000);
  here = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await panel.evaluate(async () => { for (const tab of await chrome.tabs.query({ url: "about:blank" })) await chrome.tabs.remove(tab.id); });
  for (const p of ["/a", "/b", "/c", "/d", "/e", "/f"]) await b.open(b.base + p);
});
after(() => b?.stop());

test("the screen is divided without gaps, and narrow columns do without a row of tabs", async () => {
  const divide = (width, count) => panel.evaluate(async ([w, n]) => (await import("./lib/columns.js")).places({ left: 10, top: 39, width: w, height: 900 }, n), [width, count]);
  for (const width of [1280, 1470, 1710, 2560]) for (const count of [2, 3, 4, 5]) {
    const all = await divide(width, count);
    assert.equal(all.length, count);
    let edge = 10;
    for (const { type, bounds } of all) {
      assert.equal(bounds.left, edge, "each column begins where the last one ends");
      assert.ok(type === "popup" || bounds.width >= 400, `${count} on ${width}: an ordinary window of ${bounds.width}`);
      edge += bounds.width;
    }
    assert.equal(edge, 10 + width);
    assert.equal(all[0].type, "normal");
  }
  assert.deepEqual((await divide(1710, 4)).map((c) => c.type), ["normal", "normal", "normal", "normal"]);
  assert.deepEqual((await divide(1710, 5)).map((c) => c.type), ["normal", "popup", "popup", "popup", "popup"]);
});

test("three tabs become three columns without loading again, and come back in their order", async () => {
  const was = await home();
  const page = b.context.pages().find((p) => p.url().endsWith("/c"));
  const born = await page.evaluate(() => window.born);
  await page.locator("input").fill("half a thought");
  await arrange("/b", "/c", "/e");
  const now = await windows();
  assert.equal(now.length, 3);
  assert.deepEqual(now.map((w) => [w.front, w.type]).sort(), [["/b", "normal"], ["/c", "normal"], ["/e", "normal"]]);
  assert.deepEqual((await home()).paths, ["fnq", "/a", "/b", "/d", "/f"], "the other tabs stay");
  const row = now.sort((x, y) => x.left - y.left);
  assert.deepEqual(row.map((w) => w.front), ["/b", "/c", "/e"], "from left to right as in the row of tabs");
  assert.deepEqual(row.map((w) => w.left), [0, 567, 1133]);
  assert.deepEqual(row.slice(1).map((w) => w.width), [566, 567]);
  assert.ok(row[0].width < 650, `the first window makes room: ${row[0].width}`); // Chromium, unlike Helium, keeps it a little wider
  await gather();
  assert.equal((await windows()).length, 1);
  const back = await home();
  assert.deepEqual(back.paths, was.paths);
  assert.deepEqual([back.left, back.top, back.width, back.height], [was.left, was.top, was.width, was.height]);
  assert.equal(await page.evaluate(() => window.born), born, "the page was not loaded again");
  assert.equal(await page.locator("input").inputValue(), "half a thought");
});

test("five tabs fit, and any of the columns brings them back", async () => {
  const was = (await home()).paths;
  await arrange("/a", "/b", "/c", "/d", "/e");
  const now = await windows();
  assert.equal(now.length, 5);
  assert.equal(now.filter((w) => w.type === "popup").length, 4);
  await gather(now.find((w) => w.front === "/d").id);
  assert.equal((await windows()).length, 1);
  assert.deepEqual((await home()).paths, was);
  assert.equal((await home()).front, "/d", "the page in which one asked stays in front");
});

test("folders, groups and pinned tabs are as before", async () => {
  const folder = (await b.host(panel, "folder_create", { name: "Physics" })).id;
  await ok({ action: "move_tabs", tabs: [await idOf("/c"), await idOf("/d")], folder, windowId: here });
  await panel.evaluate(async ([e, f, a]) => {
    await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: [e, f] }), { title: "Own", color: "red" });
    await chrome.tabs.update(a, { pinned: true });
  }, [await idOf("/e"), await idOf("/f"), await idOf("/a")]);
  const was = await home(), groups = await groupsNow();
  // Both folder tabs and both tabs of the group leave, so the groups disappear meanwhile.
  await arrange("/a", "/c", "/d", "/e", "/f");
  assert.equal((await groupsNow()).length, 0);
  await gather();
  const back = await home();
  assert.deepEqual(back.paths, was.paths);
  assert.deepEqual(back.tabs.map((tab) => tab.pinned), was.tabs.map((tab) => tab.pinned));
  assert.deepEqual(await groupsNow(), groups);
  assert.equal((await ok({ action: "folder_tabs", folder, windowId: here })).length, 2, "the folder knows its tabs");
  // Helium shows pinned tabs in every window. No copies may be left of them, whether they stay or leave.
  await panel.evaluate((id) => chrome.tabs.update(id, { pinned: true }), await idOf("/b"));
  const pins = await home();
  for (const tabs of [["/b", "/c"], ["/a", "/b", "/c"]]) {
    await arrange(...tabs);
    await gather();
    const now = await home();
    assert.equal((await windows()).length, 1);
    assert.deepEqual(now.tabs.map(({ id, pinned }) => [id, pinned]), pins.tabs.map(({ id, pinned }) => [id, pinned]), String(tabs));
  }
});

test("nothing is lost when windows are closed or tabs are added meanwhile", async () => {
  await arrange("/a", "/b", "/c");
  const second = (await windows()).find((w) => w.front === "/b");
  await panel.evaluate(([windowId, address]) => chrome.tabs.create({ windowId, url: address }), [second.id, `${b.base}/new`]);
  await until(async () => (await windows()).some((w) => w.paths.includes("/new")), "a new tab in a column");
  await panel.evaluate((id) => chrome.windows.remove(id), (await windows()).find((w) => w.front === "/c").id);
  await gather();
  assert.equal((await windows()).length, 1);
  assert.ok((await home()).paths.includes("/new"));
  assert.ok(!(await home()).paths.includes("/c"), "a column that a person closed stays closed");
  assert.equal(await ok({ action: "window", windowId: here }).then((w) => w.columns), false);
});

test("a quiet window has quiet columns", async () => {
  await ok({ action: "modes", windowId: here, change: { quiet: true } });
  await arrange("/a", "/b");
  const muted = (p) => panel.evaluate(async (id) => (await chrome.tabs.get(id)).mutedInfo.muted, p);
  const id = await idOf("/b");
  await until(() => muted(id), "the column is quiet");
  await gather();
  await until(() => muted(id), "and stays quiet");
  await ok({ action: "modes", windowId: here, change: { quiet: false } });
  await until(async () => !await muted(id), "the sound is back");
});

test("too few or too many tabs are refused and nothing moves", async () => {
  for (const tabs of [["/a"], ["/a", "/b", "/d", "/e", "/f", "/new"]]) {
    const answer = await b.send(panel, { action: "columns", windowId: here, tabs: await Promise.all(tabs.map(idOf)), area: AREA });
    assert.equal(answer.error?.code, "columns_count");
  }
  assert.equal((await windows()).length, 1);
});

test("the button in the panel asks for the tabs, and the same button brings them back", async () => {
  const button = panel.locator("#columns"), box = panel.locator("#pick-columns");
  await panel.bringToFront();
  await button.click();
  await box.waitFor();
  assert.equal(await box.locator("input:checked").count(), 3, "the page in front and the last used ones are offered");
  while (await box.locator("input:checked").count()) await box.locator("input:checked").first().uncheck();
  const place = box.getByRole("button", { name: await msg("columnsPlace") });
  assert.ok(await place.isDisabled());
  const rows = ["a", "b", "d", "e", "f"].map((p) => box.locator("li", { hasText: `Page ${p}` }).locator("input"));
  await rows[0].check();
  assert.ok(await place.isDisabled(), "one tab is no column");
  for (const row of rows.slice(1)) await row.check();
  assert.ok(await box.locator("li", { hasText: "Page new" }).locator("input").isDisabled(), "five are enough");
  await rows[3].uncheck();
  await rows[4].uncheck();
  await place.click();
  await box.waitFor({ state: "detached" });
  await until(async () => (await windows()).length === 3, "three columns");
  await until(async () => await button.getAttribute("aria-pressed") === "true", "the button shows it");
  await button.click();
  await until(async () => (await windows()).length === 1, "one window again");
  await until(async () => await button.getAttribute("aria-pressed") === "false", "the button shows it");
});

test("the new tab has the button too, and does not offer itself", async () => {
  const page = await b.open(url("newtab.html"));
  const button = page.locator("#columns"), box = page.locator("#pick-columns");
  await button.click();
  await box.waitFor();
  const offered = await box.locator("li:has(input:checked)").allInnerTexts();
  assert.equal(offered.length, 3);
  assert.ok(offered.every((name) => name.trim().startsWith("Page ") || name.trim() === "fnq"), offered.join());
  const own = await page.evaluate(async () => (await chrome.tabs.getCurrent()).index);
  assert.equal(await box.locator("li").nth(own).locator("input").isChecked(), false);
  await box.locator(".main").click();
  await until(async () => (await windows()).length === 3, "three columns");
  await until(async () => await button.getAttribute("aria-pressed") === "true", "the button shows it");
  assert.equal(await button.getAttribute("aria-label"), await msg("columnsGather"));
  await button.click();
  await until(async () => (await windows()).length === 1, "one window again");
  await until(async () => await button.getAttribute("aria-label") === await msg("columnsMenu"), "the button asks again");
  await page.close();
});

test("the menu of a page asks in a small window, which goes away by itself", async () => {
  const choose = (menuItemId) => b.worker.evaluate(async ([item, windowId]) => {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    chrome.contextMenus.onClicked.dispatch({ menuItemId: item, frameId: 0 }, tab);
  }, [menuItemId, here]);
  const small = () => b.context.pages().find((p) => p.url().includes("columns.html"));
  await choose("columns");
  await until(() => small(), "the small window");
  await small().locator("#pick-columns").waitFor();
  await small().locator("#pick-columns").getByRole("button", { name: await msg("cancel") }).click();
  await until(async () => (await windows()).length === 1, "cancelled");

  await choose("columns");
  await until(() => small(), "the small window");
  await small().locator("#pick-columns").waitFor();
  assert.equal(await small().locator("#pick-columns li").count(), (await home()).tabs.length, "the tabs of the page's window");
  await small().locator("#pick-columns .main").click();
  await until(async () => !small() && (await windows()).length === 3, "three columns and no small window");
  await choose("gather");
  await until(async () => (await windows()).length === 1, "one window again");
});

test("when the first window is closed, the others still come together", async () => {
  const [one, two, three] = await panel.evaluate(async (base) => {
    const win = await chrome.windows.create({ url: ["/x", "/y", "/z"].map((p) => base + p), focused: false });
    return [win.id, ...win.tabs.slice(-2).map((tab) => tab.id)];
  }, b.base);
  await until(async () => (await windows()).find((w) => w.id === one).paths.slice(-3).join() === "/x,/y,/z", "a second window");
  await ok({ action: "columns", windowId: one, tabs: (await windows()).find((w) => w.id === one).tabs.slice(-3).map((tab) => tab.id), area: AREA });
  await panel.evaluate((id) => chrome.windows.remove(id), one);
  const left = (await windows()).find((w) => w.front === "/z").id;
  await gather(left);
  const now = (await windows()).filter((w) => w.id !== here);
  assert.deepEqual(now.map((w) => w.type), ["normal"]);
  assert.deepEqual(now[0].tabs.filter((tab) => !tab.pinned).map((tab) => tab.id), [two, three]);
  assert.equal(new Set(now[0].paths).size, now[0].paths.length, "pinned tabs are there once");
});
