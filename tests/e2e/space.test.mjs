/** The page of a folder: its tabs, notes and files, by mouse and by keyboard. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const problems = [];
let b, home, page, trip, other;
const msg = (key, ...v) => home.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v.map(String)]);
const folderOf = async (id) => (await b.host(home, "folder_list")).find((f) => f.id === id);
const saved = async (id = trip) => (await folderOf(id)).items.map((i) => i.title).join();
const cards = async (id = trip) => (await b.host(home, "card_list", { folder: id, trashed: false, offset: 0 })).cards;
const marks = async () => (await b.host(home, "shelf_list", { folder: trip, offset: 0 })).entries.map((x) => x.what.url);
/** Addresses of the tabs that lie in the group of this folder, without its page. */
const inGroup = (title) => home.evaluate(async (name) => {
  const [g] = await chrome.tabGroups.query({ title: name });
  return g ? (await chrome.tabs.query({ groupId: g.id })).map((t) => t.pendingUrl || t.url).filter((u) => !u.includes("space.html")).map((u) => new URL(u).pathname) : null;
}, title);
const thing = (name, p = page) => p.locator(".thing", { hasText: name });
const type = async (text) => { await page.locator("#go textarea").fill(text); };
const undo = () => page.locator(".toast button").click();
const menu = async (key) => page.locator(".menu").getByRole("menuitem", { name: await msg(key), exact: true }).click();
const front = () => home.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
const spaceOf = (id) => b.context.pages().find((p) => p.url().includes(`space.html?folder=${id}`));
async function newSpace(name, color = "cyan") {
  const { id } = await b.host(home, "folder_create", { name });
  await b.host(home, "folder_update", { id, name, color });
  return id;
}
async function enter(id) {
  await b.send(home, { action: "space", folder: id, windowId: await home.evaluate(async () => (await chrome.windows.getCurrent()).id) });
  await until(() => spaceOf(id), "the page opens");
  const p = spaceOf(id);
  await p.locator("#counts:not(:empty)").waitFor({ state: "attached" });
  return p;
}

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title><main>text</main>` });
  b.context.on("page", (p) => {
    p.on("console", (m) => { if (m.type() === "error" && p.url().includes("chrome-extension")) problems.push(m.text()); });
    p.on("pageerror", (e) => problems.push(e.message));
  });
  home = await b.open(url("agents.html"));
  trip = await newSpace("Trip");
  other = await newSpace("Other", "pink");
});
after(() => b?.stop());

test("a click on a folder turns the new tab into its page and opens no sites", async () => {
  for (const n of ["one", "two", "three"]) await b.host(home, "item_add_site", { folder: trip, title: `Site ${n}`, url: `${b.base}/${n}` });
  page = await b.open(url("newtab.html"));
  await page.locator(".space-card", { hasText: "Trip" }).click();
  await page.locator("#head h1", { hasText: "Trip" }).waitFor();
  await page.setViewportSize({ width: 1360, height: 860 });
  assert.deepEqual(await inGroup("Trip"), []);
  assert.equal(await page.locator('[data-group="saved"] .thing').count(), 3);
  // Asking for it again leads to the same page.
  const again = await b.open(url("newtab.html"));
  await again.locator(".space-card", { hasText: "Trip" }).click();
  await until(async () => (await front()).includes(`space.html?folder=${trip}`), "the page is in front");
  assert.equal(b.context.pages().filter((p) => p.url().includes("space.html")).length, 1);
  if (!again.isClosed()) await again.close();
  await page.bringToFront();
});

test("saved sites open in the folder, and open tabs can be saved, closed and brought back", async () => {
  await thing("Site one").locator(".main").click();
  await until(async () => (await front()).endsWith("/one"), "the site is in front");
  assert.deepEqual(await inGroup("Trip"), ["/one"]);
  await page.bringToFront();
  await page.locator("#open-all").click(); // at once, before the page has heard of the new tab
  await until(async () => (await inGroup("Trip")).length === 3, "the others open, and the first one not twice");
  assert.ok((await front()).includes("space.html"), "the page stays in front");
  await home.evaluate((u) => chrome.tabs.create({ url: u, active: false }), `${b.base}/fresh`);
  const fresh = page.locator('[data-group="open"] .thing', { hasText: "Page fresh" });
  await fresh.hover();
  await fresh.locator(".dots").click();
  await menu("keepIt");
  await until(async () => /Page fresh/.test(await saved()), "saved");
  await fresh.locator(".main").focus();
  await page.keyboard.press("Delete");
  await until(async () => !(await inGroup("Trip")).includes("/fresh"), "closed");
  await undo();
  await until(async () => (await inGroup("Trip")).includes("/fresh"), "back in the folder");
  await until(async () => (await front()).includes("space.html"), "the page stays in front");
});

test("one field finds and adds", async () => {
  await type("two");
  await until(async () => (await page.locator(".thing:visible").count()) === 2, "one open and one saved");
  await type(`${b.base}/added`);
  assert.ok((await page.locator("#will button").first().innerText()).includes(await msg("willMark")));
  await page.keyboard.press("Enter");
  await until(async () => (await marks()).some((u) => u.endsWith("/added")), "the address is a bookmark");
  await until(async () => (await page.locator("#go textarea").inputValue()) === "", "the field is empty again");
  await type("Buy a rope\nand a map");
  await page.keyboard.press("Enter");
  await until(async () => (await cards()).some((c) => c.title === "Buy a rope" && c.body === "and a map"), "the note is on the board");
  // With something found, Enter opens it, and a note needs one more key.
  await type("rope");
  await until(async () => (await page.locator("#will button").first().innerText()).includes("Buy a rope"), "the note is found");
  await page.keyboard.press("ControlOrMeta+Enter");
  await until(async () => (await cards()).some((c) => c.title === "rope"), "a second note");
  await b.host(home, "item_add_search", { folder: trip, query: "weather in the hills" }); // from an earlier version
  await thing("weather in the hills").waitFor();
  await type("nothing like this");
  await page.locator("#nothing").waitFor();
  await page.keyboard.press("Escape");
  await page.locator('[data-group="saved"] .thing').first().waitFor();
});

test("things are renamed, put into order and moved to another folder", async () => {
  const start = await saved();
  assert.match(start, /^Site one,Site two,Site three/);
  const box = page.locator('[data-group="saved"]');
  await box.locator(".thing", { hasText: "Site one" }).locator(".main").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await until(async () => (await saved()).startsWith("Site two,Site one"), "moved by keyboard");
  assert.match(await page.evaluate(() => document.activeElement.closest(".thing")?.innerText), /Site one/, "the focus goes along");
  await box.locator(".thing", { hasText: "Site three" }).dragTo(box.locator(".thing", { hasText: "Site two" }), { targetPosition: { x: 5, y: 20 } });
  await until(async () => (await saved()).startsWith("Site three,Site two,Site one"), "moved by mouse");
  await box.locator(".thing", { hasText: "Site two" }).locator(".main").focus();
  await page.keyboard.press("F2");
  await page.locator("#edit input").fill("Second");
  await page.locator("#save").click();
  await until(async () => (await saved()).startsWith("Site three,Second,Site one"), "renamed");

  await box.locator(".thing", { hasText: "Second" }).dragTo(page.locator(`#folders [data-id="${other}"]`));
  await until(async () => (await saved(other)) === "Second", "dropped on the other folder");
  await undo();
  await until(async () => (await saved(other)) === "" && (await saved()).startsWith("Site three,Second,Site one"), "back in its place");
  // A tab and a note go together with it.
  for (const name of ["Second", "Page two", "Buy a rope"]) { const it = thing(name).first(); await it.hover(); await it.locator(".check").click(); }
  assert.ok((await page.locator("#picked b").innerText()).includes("3"));
  await page.locator('#picked [data-do="move"]').click();
  await page.locator(".menu").getByRole("menuitem", { name: "Other", exact: true }).click();
  await until(async () => (await inGroup("Other"))?.includes("/two") && (await cards(other)).length === 1 && (await saved(other)) === "Second", "all three have moved");
  await undo();
  await until(async () => (await inGroup("Trip")).includes("/two") && (await cards(other)).length === 0 && (await saved(other)) === "", "all three are back");
});

test("the keyboard reaches and selects everything", async () => {
  const at = () => page.evaluate(() => document.activeElement.closest(".thing")?.dataset.id ?? document.activeElement.name);
  const now = () => page.evaluate(() => [...document.querySelectorAll("#panels .thing")].map((n) => n.dataset.id));
  let order = [];
  await until(async () => { const before = order.join(); order = await now(); return order.join() === before; }, "the order settles");
  await page.locator("#head h1").click();
  await page.keyboard.press("/");
  assert.equal(await at(), "q");
  await page.keyboard.press("ArrowDown");
  assert.equal(await at(), order[0]);
  await page.keyboard.press("ArrowRight");
  assert.equal(await at(), order[1]);
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+Space");
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".picked")].map((n) => n.dataset.id)), order.slice(1, 4));
  // The marks of the thing in focus are the next stop.
  await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("check")));
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#picked").isVisible(), false);
});

test("notes are written, changed and ticked in place", async () => {
  await page.locator("#new-note").click();
  await page.keyboard.type("- [ ] tent");
  await page.locator("#head h1").click();
  const note = page.locator(".papers .thing", { hasText: "tent" });
  await note.locator("input").check();
  await until(async () => (await cards()).some((c) => c.body === "- [x] tent"), "ticked");
  await note.locator(".words").click();
  await page.locator(".papers textarea").fill("- [x] tent\n- [ ] stove");
  // What happens elsewhere must not take the text away.
  await b.host(home, "item_add_site", { folder: trip, title: "Meanwhile", url: `${b.base}/meanwhile` });
  await thing("Meanwhile").waitFor();
  assert.match(await page.locator(".papers textarea").inputValue(), /stove/);
  await page.keyboard.press("Escape");
  await until(async () => !(await page.locator(".papers textarea").count()), "Escape gives up the change");
  await note.waitFor();
  assert.ok((await cards()).every((c) => !/stove/.test(c.body)));
});

test("files are copied into the folder, removed and brought back", async () => {
  await page.locator("#files").setInputFiles([{ name: "lake.png", mimeType: "image/png", buffer: PNG }, { name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("tent") }]);
  await thing("lake.png").locator("img").waitFor();
  await thing("list.txt").waitFor();
  assert.equal((await cards()).filter((c) => c.art?.kind === "media").length, 2);
  await thing("lake.png").locator(".main").focus();
  await page.keyboard.press("Delete");
  await until(async () => (await cards()).filter((c) => c.art).length === 1, "removed");
  assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest(".thing"))), "the focus stays in the list");
  await undo();
  await until(async () => (await cards()).filter((c) => c.art).length === 2, "back");
  // Text and addresses that are dropped on the page are added too.
  await page.evaluate((u) => {
    const data = new DataTransfer();
    data.setData("text/uri-list", u);
    document.querySelector("#panels").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  }, `${b.base}/dropped`);
  await until(async () => (await marks()).some((u) => u.endsWith("/dropped")), "a dropped address is saved");
});

test("everything can be removed at once and comes back in order", async () => {
  const before = [await saved(), (await cards()).length, (await inGroup("Trip")).length];
  const kept = await marks();
  assert.equal(kept.length, 2);
  await page.locator("#head h1").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.locator('#picked [data-do="remove"]').click();
  await page.locator("#first").waitFor();
  assert.deepEqual([await saved(), (await cards()).length, (await inGroup("Trip")).length, (await marks()).length], ["", 0, 0, 0]);
  await undo();
  await until(async () => (await inGroup("Trip")).length === before[2], "the tabs are back");
  await until(async () => (await saved()) === before[0] && (await cards()).length === before[1] && (await marks()).join() === kept.join(), "the rest is back");
});

test("the rail of an empty folder leads to the others and home", async () => {
  const empty = await enter(other);
  await empty.locator("#first").waitFor();
  await empty.locator(`#folders [data-id="${trip}"]`).click();
  await until(async () => (await front()).includes(trip), "the rail leads to the other folder");
  await page.locator("#home").click();
  await until(async () => /newtab/.test(await front()), "home is a new tab");
  await page.bringToFront();
});

test("a full folder stays quick and fits a narrow window", async () => {
  const full = await newSpace("Full");
  await b.host(home, "item_add_sites", { folder: full, sites: Array.from({ length: 200 }, (_, i) => ({ title: `A site with a rather long name, number ${i}`, url: `${b.base}/s${i}` })) });
  for (let i = 0; i < 300; i += 20) await Promise.all(Array.from({ length: 20 }, (_, k) => b.host(home, "card_create", { folder: full, title: `Note ${i + k}`, body: "word ".repeat(30), x: 0, y: (i + k) * 200 })));
  const p = await enter(full);
  await p.setViewportSize({ width: 1360, height: 860 });
  assert.equal(await p.locator('[data-group="saved"] .thing').count(), 18);
  await p.locator('[data-group="saved"] .all').click();
  await until(async () => (await p.locator('[data-group="saved"] .thing').count()) === 200, "all of them");
  await p.locator('#views [data-name="notes"]').click();
  await until(async () => (await p.locator(".papers .thing").count()) === 300, "all notes");
  const took = await p.evaluate(async () => {
    const field = document.querySelector("#go textarea");
    const from = performance.now();
    field.value = "number 19";
    field.dispatchEvent(new Event("input"));
    await new Promise((r) => requestAnimationFrame(r));
    return performance.now() - from;
  });
  assert.ok(took < 1500, `a search took ${Math.round(took)} ms`);
  await p.locator("#go textarea").fill("");
  for (const width of [620, 380]) {
    await p.setViewportSize({ width, height: 800 });
    for (const name of ["all", "tabs", "marks", "notes", "files"]) {
      await p.locator(`#views [data-name="${name}"]`).click();
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`);
    }
  }
  await b.host(home, "folder_delete", { id: full });
  await until(() => /newtab/.test(p.url()), "the page of a deleted folder goes home");
});

test("the page reported no errors", () => assert.deepEqual(problems, []));
