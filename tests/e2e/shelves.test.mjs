/** What a folder keeps for long: bookmarks in groups, repositories, vaults and books. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { shelved } from "../../extension/lib/shelved.js";
import { start, until, url } from "./browser.mjs";

const problems = [];
let b, home, page, work, other;
const msg = (key, ...v) => home.evaluate(([k, a, pc]) => (pc && chrome.i18n.getMessage(`${k}_pc`, a)) || chrome.i18n.getMessage(k, a), [key, v.map(String), process.platform !== "darwin"]);
async function shelf(folder = work) {
  const { entries } = await b.host(home, "shelf_list", { folder, offset: 0 });
  const groups = entries.filter((e) => e.type === "group");
  const things = entries.filter((e) => e.type === "thing");
  const name = (id) => groups.find((g) => g.id === id)?.name ?? "";
  return { groups, things, marks: things.filter((x) => x.what.kind === "bookmark").map((x) => [name(x.what.group), x.title]) };
}
const inside = async (group, folder) => (await shelf(folder)).marks.filter(([g]) => g === group).map(([, title]) => title).join();
const items = async (folder = work) => (await b.host(home, "folder_list")).find((f) => f.id === folder).items.map((i) => i.title).join();
const panel = (name, p = page) => p.locator(`[data-panel="${name}"]`);
const group = (name) => page.locator("#marks .group", { has: page.locator(".fold", { hasText: name }) });
const mark = (name) => page.locator("#marks .thing", { hasText: name });
const field = () => page.locator("#go textarea");
const undo = () => page.locator(".toast button").click();
const toast = async (text) => until(async () => (await page.locator(".toast.show").textContent({ timeout: 1000 }).catch(() => ""))?.includes(text), `the message "${text}"`);
const pickRow = (name, p = page) => p.locator(".menu").getByRole("menuitem", { name, exact: true }).click();
const choose = async (key) => pickRow(await msg(key));
const menuOf = async (thing) => { await thing.hover(); await thing.locator(".dots").click(); };
const front = () => home.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
const add = (links, groupId = null, folder = work) => b.host(home, "shelf_add", { folder, group: groupId, links: links.map(([title, address, kind = "bookmark"]) => ({ title, url: address, kind })) });
const makeFolder = async (name) => (await b.host(home, "folder_create", { name })).id;
const makeGroup = async (name, folder = work) => (await b.host(home, "shelf_group_add", { folder, name })).id;
async function ask(...values) {
  const fields = page.locator("#edit input[type=text], #edit input:not([type])");
  for (const [i, value] of values.entries()) await fields.nth(i).fill(value);
  await page.locator("#save").click();
}
async function drop(selector, text) {
  await page.evaluate(([where, value]) => {
    const data = new DataTransfer();
    data.setData("text/uri-list", value);
    document.querySelector(where).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  }, [selector, text]);
}

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title><main>text</main>` });
  b.context.on("page", (p) => {
    p.on("console", (m) => { if (m.type() === "error" && p.url().includes("chrome-extension")) problems.push(m.text()); });
    p.on("pageerror", (e) => problems.push(e.message));
  });
  home = await b.open(url("agents.html"));
  [work, other] = [await makeFolder("Work"), await makeFolder("Other")];
  page = await b.open(url(`space.html?folder=${work}`));
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.locator("#first").waitFor();
});
after(() => b?.stop());

test("a pasted address is a bookmark and not a saved tab", async () => {
  await field().fill(`${b.base}/article`);
  assert.ok((await page.locator("#will button").first().innerText()).includes(await msg("willMark")));
  await page.keyboard.press("Enter");
  await until(async () => (await shelf()).marks.length === 1, "the bookmark is there");
  assert.equal(await items(), "");
  await mark("127.0.0.1").locator(".main").click();
  await until(async () => (await front()).endsWith("/article"), "it opens");
  await page.bringToFront();
  // By now the browser knows how the page is called.
  await b.host(home, "shelf_remove", { ids: [(await shelf()).things[0].id] });
  await field().fill(`${b.base}/article`);
  await page.keyboard.press("Enter");
  await mark("Page article").waitFor();
  // Only what can be used is shown.
  for (const name of ["books", "repos", "vaults"]) {
    assert.equal(await panel(name).isVisible(), false, name);
    assert.equal(await page.locator(`#views [data-name="${name}"]`).isVisible(), false, name);
  }
});

test("a repository finds its own shelf, and an explicit bookmark stays one", async () => {
  await field().fill("git@github.com:rust-lang/rust.git");
  assert.ok((await page.locator("#will button").first().innerText()).includes(await msg("willRepo")));
  await page.keyboard.press("Enter");
  await panel("repos").locator(".thing", { hasText: "rust-lang/rust" }).waitFor();
  await field().fill("https://github.com/rust-lang/rust/issues");
  await page.keyboard.press("Enter");
  await mark("github.com").waitFor();

  await page.locator("#add-mark").click();
  await ask("https://github.com/tokio-rs/tokio", "Tokio");
  await mark("Tokio").waitFor();
  await menuOf(mark("Tokio"));
  await choose("toRepos");
  await panel("repos").locator(".thing", { hasText: "Tokio" }).waitFor();
  await menuOf(panel("repos").locator(".thing", { hasText: "Tokio" }));
  await choose("toMark");
  await mark("Tokio").waitFor();

  await page.locator("#add-any").click();
  await choose("addRepo");
  await ask("https://example.com/not/one");
  await toast(await msg("error_not_a_repo"));
  await page.locator("#edit").getByRole("button", { name: await msg("cancel") }).click();
  // The page and the host know the same special addresses of GitHub.
  const words = (text) => [...text.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort().join();
  const root = join(import.meta.dirname, "../..");
  assert.equal(words(/NOT_OWNERS[^=]*=([^;]+);/.exec(readFileSync(join(root, "extension/lib/shelves.js"), "utf8"))[1]), words(/NOT_OWNERS[^=]*=([^;]+);/.exec(readFileSync(join(root, "crates/fnq-core/src/shelf.rs"), "utf8"))[1]));
});

test("groups are made, folded, renamed, ordered, opened and removed", async () => {
  await page.locator("#add-group").click();
  await ask("Articles");
  await group("Articles").waitFor();
  const [articles] = (await shelf()).groups;
  await add([["One", `${b.base}/g1`], ["Two", `${b.base}/g2`]], articles.id);
  await mark("Two").waitFor();
  await group("Articles").locator(".fold").click();
  await mark("Two").waitFor({ state: "hidden" });
  await until(async () => (await shelf()).groups[0].folded, "it stays folded");
  await field().fill("Two"); // a search looks inside
  await mark("Two").waitFor();
  await field().fill("");
  await mark("Two").waitFor({ state: "hidden" });
  await group("Articles").locator(".fold").click();
  await mark("Two").waitFor();

  await group("Articles").locator(".open-group").click();
  await until(async () => { const open = await home.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url)); return ["/g1", "/g2"].every((p) => open.some((u) => u.endsWith(p))); }, "both open");
  await makeGroup("Tools");
  await group("Tools").waitFor();
  await group("Tools").locator(".fold").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await until(async () => (await shelf()).groups.map((g) => g.name).join() === "Tools,Articles", "ordered by keyboard");
  await group("Tools").locator(".group-dots").click();
  await choose("moveDown");
  await until(async () => (await shelf()).groups.map((g) => g.name).join() === "Articles,Tools", "ordered by menu");
  await group("Tools").locator(".group-dots").click();
  await choose("rename");
  await ask("Instruments");
  await group("Instruments").waitFor();

  await group("Articles").locator(".group-dots").click();
  await choose("removeGroup");
  await until(async () => (await inside("")).includes("One,Two"), "its bookmarks stay");
  await undo();
  await until(async () => await inside("Articles") === "One,Two", "the group is back");
});

test("bookmarks go from group to group by mouse, keys and menu", async () => {
  await mark("One").dragTo(group("Instruments").locator("h3"));
  await until(async () => await inside("Instruments") === "One", "dropped on the other group");
  await undo();
  await until(async () => await inside("Articles") === "One,Two", "and back");
  await group("Articles").locator(".thing", { hasText: "One" }).waitFor(); // the page shows it a moment later
  await mark("One").locator(".main").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await until(async () => await inside("Articles") === "Two,One", "moved by keyboard");
  await mark("One").dragTo(mark("Two"), { targetPosition: { x: 5, y: 20 } });
  await until(async () => await inside("Articles") === "One,Two", "moved by mouse");

  await b.host(home, "shelf_group_edit", { id: (await shelf()).groups[1].id, name: "Instruments", folded: true });
  await until(async () => await group("Instruments").locator(".fold").getAttribute("aria-expanded") === "false", "folded");
  for (const name of ["One", "Two"]) { await mark(name).hover(); await mark(name).locator(".check").click(); }
  await page.locator('#picked [data-do="group"]').click();
  await pickRow("Instruments");
  await until(async () => await inside("Instruments") === "One,Two", "moved by menu");
  await mark("Two").waitFor(); // the group unfolds, so that they are not lost from sight
  await menuOf(mark("Two"));
  await choose("toGroup");
  await choose("newGroup");
  await ask("Later");
  await until(async () => await inside("Later") === "Two", "into a new group");
});

test("tabs become bookmarks and stay where they are", async () => {
  await b.host(home, "item_add_site", { folder: work, title: "Kept tab", url: `${b.base}/kept` });
  const kept = page.locator('[data-group="saved"] .thing', { hasText: "Kept tab" });
  await kept.dragTo(group("Later").locator("h3"));
  await until(async () => await inside("Later") === "Two,Kept tab", "a saved one, dropped on a group");
  assert.equal(await items(), "Kept tab");
  const windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await b.send(home, { action: "open_in", folder: work, windowId, urls: [`${b.base}/live`] });
  const live = page.locator('[data-group="open"] .thing', { hasText: "Page live" });
  await menuOf(live);
  await choose("toMarks");
  await pickRow("Articles");
  await until(async () => await inside("Articles") === "Page live", "an open one, by menu");
  assert.equal(await live.count(), 1);

  // What is there already is not added again.
  const before = (await shelf()).things.length;
  await field().fill(`${b.base}/kept`);
  await page.keyboard.press("ControlOrMeta+a");
  await page.locator("#will button", { hasText: await msg("willMark") }).click();
  await toast(await msg("markKnown", "Later"));
  assert.equal((await shelf()).things.length, before);
  await field().fill("");
});

test("links from outside land in the group on which they are dropped", async () => {
  const later = (await shelf()).groups.find((g) => g.name === "Later").id;
  await drop(`[data-group="marks:${later}"] h3`, "https://github.com/a/dropped");
  await until(async () => (await inside("Later")).includes("github.com"), "a bookmark in the group, even of a repository");
  await drop("#panels", "https://github.com/b/dropped");
  await panel("repos").locator(".thing", { hasText: "b/dropped" }).waitFor();
  const before = (await shelf()).things.length;
  await field().fill("https://me:secret@site.example/");
  await page.keyboard.press("Enter");
  await toast(await msg("error_not_an_address"));
  assert.equal((await shelf()).things.length, before);
  await field().fill("");
});

test("a bookmark gets another name and address, and goes to another folder and back", async () => {
  await mark("Kept tab").locator(".main").focus();
  await page.keyboard.press("F2");
  await ask("Renamed", `${b.base}/moved`);
  await mark("Renamed").waitFor();
  assert.ok((await shelf()).things.find((x) => x.title === "Renamed").what.url.endsWith("/moved"));
  await mark("Renamed").locator(".main").focus();
  await page.keyboard.press("F2");
  await ask("Renamed", `${b.base}/live`);
  await toast(await msg("error_name_taken"));
  await page.locator("#edit").getByRole("button", { name: await msg("cancel") }).click();

  await mark("Renamed").dragTo(page.locator(`#folders [data-id="${other}"]`));
  await until(async () => await inside("", other) === "Renamed", "in the other folder");
  await undo();
  await until(async () => (await inside("Later")).includes("Renamed") && await inside("", other) === "", "back in its group");
  await mark("Renamed").locator(".main").focus();
  await page.keyboard.press("Delete");
  await until(async () => !(await inside("Later")).includes("Renamed"), "removed");
  await undo();
  await until(async () => (await inside("Later")).includes("Renamed"), "and back");
});

test("a vault is chosen from Obsidian's list and opens there", async () => {
  await page.locator("#add-any").click();
  await choose("addVault");
  await toast(await msg("noVaults"));
  writeFileSync(join(b.tmp, "data/obsidian.json"), JSON.stringify({ vaults: { ab12cd: { path: "/nowhere/My notes", ts: 1 } } }));
  await page.locator("#add-any").click();
  await choose("addVault");
  await pickRow("My notes");
  const vault = panel("vaults").locator(".thing", { hasText: "My notes" });
  await vault.locator(".main").click();
  const opened = join(b.tmp, "data/obsidian-opened");
  await until(() => existsSync(opened), "Obsidian is asked");
  assert.equal(readFileSync(opened, "utf8"), "obsidian://open?vault=ab12cd");
});

test("the panel shows the shelves and adds the open page to them", async () => {
  const panel = await b.open(url("panel.html"));
  await panel.locator(`.bead[data-id="${work}"]`).click();
  const desk = panel.locator(".desk:not([inert])", { hasText: "Work" });
  const later = desk.locator(".shelf", { hasText: "Later" });
  const row = later.locator(".item", { hasText: "Renamed" });
  await row.waitFor();
  await desk.locator(".item", { hasText: "My notes" }).waitFor();
  await later.locator(".shelf-name").click();
  await row.waitFor({ state: "detached" });
  await later.locator(".shelf-name").click();
  await row.click();
  await until(async () => (await front()).endsWith("/moved"), "the bookmark opens");
  await until(async () => (await home.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].title)).includes("Page"), "it has loaded");
  await b.host(home, "shelf_remove", { ids: [(await shelf()).things.find((x) => x.title === "Renamed").id] });
  await row.waitFor({ state: "detached" });
  // A click with the mouse would bring the page of the panel itself to the front.
  await desk.locator(".adders button", { hasText: await msg("toMarks") }).evaluate((n) => n.click());
  await until(async () => (await inside("")).includes("Page moved"), "the open page is a bookmark");
  const marked = desk.locator(".item", { hasText: "Page moved" });
  await marked.waitFor();
  await panel.locator(".toast button").evaluate((n) => n.click());
  await until(async () => !(await inside("")).includes("Page moved"), "taken back");
  await marked.waitFor({ state: "detached" }); // the panel has read the shelves after that change, so what it asks from now on is about the next one
  // Only a change of the shelves makes it read them again. There may be thousands of bookmarks.
  await panel.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    globalThis.asked = [];
    chrome.runtime.sendMessage = (m, ...more) => { if (m.request) asked.push(m.request.op); return send(m, ...more); };
  });
  const asked = () => panel.evaluate(() => asked.join());
  await b.host(home, "item_add_site", { folder: work, title: "Another tab", url: `${b.base}/another` });
  await desk.locator(".item", { hasText: "Another tab" }).waitFor();
  assert.match(await asked(), /folder_list/);
  assert.doesNotMatch(await asked(), /shelf_list/);
  assert.equal(await desk.locator(".item", { hasText: "My notes" }).count(), 1, "the shelves are still shown");
  await add([["Fresh", `${b.base}/fresh`]]);
  await desk.locator(".item", { hasText: "Fresh" }).waitFor();
  assert.match(await asked(), /shelf_list/);
  await panel.close();
});

test("the menu of a page has all folders and makes a bookmark", async () => {
  const has = (folder) => b.worker.evaluate((id) => chrome.contextMenus.update(`to-marks:${id}`, { enabled: true }).then(() => true, () => false), folder);
  const extra = await makeFolder("Extra");
  await until(() => has(extra), "a new folder is in the menu");
  await b.host(home, "folder_delete", { id: extra });
  await until(async () => !(await has(extra)) && await has(work), "a deleted one is not");
  const read = await b.open(`${b.base}/from-menu`);
  await b.worker.evaluate(async (id) => {
    const [tab] = (await chrome.tabs.query({})).filter((x) => x.url.endsWith("/from-menu"));
    chrome.contextMenus.onClicked.dispatch({ menuItemId: `to-marks:${id}`, frameId: 0 }, tab);
  }, other);
  await until(async () => await inside("", other) === "Page from-menu", "a bookmark");
  // An address that is too long is not kept, and the sign says so.
  const sign = () => b.worker.evaluate(() => chrome.action.getBadgeText({}));
  await until(async () => await sign() === "", "the sign is gone");
  await b.worker.evaluate((id) => chrome.contextMenus.onClicked.dispatch({ menuItemId: `to-marks:${id}`, frameId: 0 }, { title: "Long", url: `https://example.com/${"a".repeat(9000)}` }), other);
  await until(async () => await sign() === "!", "it failed");
  await read.close();
});

test("the new tab finds bookmarks, repositories and vaults", async () => {
  const tab = await b.open(url("newtab.html"));
  const search = tab.locator("#go textarea");
  await search.fill("dropped");
  await tab.locator(".hit", { hasText: "b/dropped" }).waitFor();
  await search.fill("my notes");
  const opened = join(b.tmp, "data/obsidian-opened");
  rmSync(opened, { force: true });
  await tab.locator(".hit", { hasText: "My notes" }).click();
  await until(() => existsSync(opened), "Obsidian is asked again");
  await search.fill("from-menu");
  await tab.locator(".hit", { hasText: "Page from-menu" }).first().click();
  await until(() => tab.url().endsWith("/from-menu"), "the bookmark opens");
  await tab.close();
});

test("deleting a folder tells what goes with it", async () => {
  await page.locator("#more").click();
  await choose("deleteFolder");
  const { marks, things } = await shelf();
  const repos = things.filter((x) => x.what.kind === "repo").length;
  assert.ok(marks.length && repos);
  const all = [await msg("countMarks", marks.length), await msg("countRepos", repos), await msg("countVaults", 1)].join(", ");
  assert.ok((await page.locator("#confirm").innerText()).includes(await msg("deleteFolderShelves", all)));
  await page.keyboard.press("Escape");
});

test("a host from before the shelves hides nothing else", async () => {
  const { error } = await b.send(home, { action: "host", request: { op: "no_such_request" } });
  const fail = async (e) => { throw Object.assign(new Error(e.message), { code: e.code }); };
  assert.deepEqual(await shelved(() => fail(error)), { groups: [], things: [], old: true });
  await assert.rejects(shelved(() => fail({ code: "locked", message: "no" })));
});

test("many bookmarks stay quick and fit a narrow window", async () => {
  const full = await makeFolder("Full");
  const [g1, g2] = [await makeGroup("First", full), await makeGroup("Second", full)];
  // The search looks into addresses too, so there is no id in them: some have the number that is looked for.
  for (const [g, at] of [[g1, "first"], [g2, "second"]]) await add(Array.from({ length: 1000 }, (_, i) => [`A bookmark with a rather long name, number ${i}`, `https://example.com/${at}/${i}`]), g, full);
  const p = await b.open(url(`space.html?folder=${full}`));
  await p.setViewportSize({ width: 1360, height: 860 });
  const first = p.locator(`[data-group="marks:${g1}"]`);
  await first.locator(".thing").first().waitFor();
  assert.equal(await first.locator(".thing").count(), 12);
  assert.equal(await first.locator("em").innerText(), "1000");
  await first.locator(".all").click();
  await until(async () => await first.locator(".thing").count() === 300, "a first part of them");
  const took = await p.evaluate(async () => {
    const box = document.querySelector("#go textarea");
    const from = performance.now();
    box.value = "number 99";
    box.dispatchEvent(new Event("input"));
    await new Promise((r) => requestAnimationFrame(r));
    return performance.now() - from;
  });
  assert.ok(took < 1500, `a search took ${Math.round(took)} ms`);
  assert.equal(await first.locator(".thing").count(), 19); // 99, 199 and so on, and 990 to 999
  await p.locator("#go textarea").fill("");
  await first.locator(".all").click();
  await until(async () => await first.locator(".thing").count() === 1000, "all of them");
  for (const width of [620, 380]) {
    await p.setViewportSize({ width, height: 800 });
    for (const name of ["all", "marks"]) {
      await p.locator(`#views [data-name="${name}"]`).click();
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`);
    }
  }
  const top = (what) => p.locator(`#marks > header ${what}`).evaluate((n) => Math.round(n.getBoundingClientRect().top / 10));
  assert.equal(await top("#add-group"), await top("#add-mark"), "both buttons stay side by side");
  await p.close();
});

test("the pages reported no errors", () => assert.deepEqual(problems, []));
