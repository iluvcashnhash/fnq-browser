/** Boards inside folders: the list, moving by mouse and menu, the folder's page and where quotes go. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const problems = [];
let b, home, page, physics, films, windowId;
const msg = (key, ...v) => home.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v.map(String)]);
const boards = async () => (await b.host(home, "board_list")).boards;
const folderOf = async (id) => (await boards()).find((x) => x.id === id)?.folder;
const make = async (name, folder = null) => (await b.host(home, "board_create", { name, folder })).id;
const note = async (text) => (await b.send(home, { action: "note", windowId, text })).ok.board;
const list = () => page.locator(".boards");
const row = (id) => list().locator(`[data-board="${id}"]`);
const folderRow = (id) => list().locator(`[data-folder="${id}"]`);
const choose = async (key) => page.locator(".menu .menu, .menu").last().getByRole("menuitem", { name: await msg(key), exact: true }).click();
const title = () => page.locator("#where b").textContent();
// The button does not open a list again that has just been closed, so it may take a second click.
const unfold = () => until(async () => { if (!await list().count()) await page.locator("#where").click(); return await list().count(); }, "the list is open");
// A closed list is still on the page for a moment.
async function fold() { if (await list().count()) { await page.keyboard.press("Escape"); await list().waitFor({ state: "detached" }); } }

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Page</title><main>text</main>" });
  b.context.on("page", (p) => {
    p.on("console", (m) => { if (m.type() === "error" && p.url().includes("chrome-extension")) problems.push(m.text()); });
    p.on("pageerror", (e) => problems.push(e.message));
  });
  home = await b.open(url("agents.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  [physics, films] = [(await b.host(home, "folder_create", { name: "Physics" })).id, (await b.host(home, "folder_create", { name: "Films" })).id];
  await b.host(home, "home", { board: "Home", tasks: "Tasks" });
});
after(() => b?.stop());

test("a board is dragged into a folder and out of it, and its cards stay", async () => {
  const optics = await make("Optics");
  await b.host(home, "card_create", { folder: optics, parent: null, title: "Lens", body: "", source: null, x: 0, y: 0 });
  page = await b.open(url(`board.html?folder=${optics}`));
  await until(async () => await title() === "Optics", "the board is open");
  await unfold();
  assert.equal(await folderRow(physics).getAttribute("aria-expanded"), "false");
  await row(optics).dragTo(folderRow(physics));
  await until(async () => await folderOf(optics) === physics, "the board is in the folder");
  // The list stays open and shows the board at its new place.
  await list().locator(`[data-zone="${physics}"] [data-board="${optics}"]`).waitFor();
  await until(async () => await title() === "Physics / Optics", "the header names the folder");
  assert.equal(await page.locator(".card", { hasText: "Lens" }).count(), 1);

  await row(optics).dragTo(row(""));
  await until(async () => await folderOf(optics) === null, "the board is out again");
  await page.locator(".toast button").click();
  await until(async () => await folderOf(optics) === physics, "the move is taken back");

  // The board of the new tab and the shared one do not move.
  await fold();
  await unfold();
  assert.equal(await row("home").getAttribute("draggable"), "false");
  assert.equal(await row("").getAttribute("draggable"), "false");
  await fold();
});

test("a right click moves a board, and a folder makes boards of its own", async () => {
  const drama = await make("Drama");
  await until(async () => { await fold(); await unfold(); return await row(drama).count(); }, "the new board is listed");
  await row(drama).click({ button: "right" });
  await choose("boardToFolder");
  await page.locator(".menu .menu").getByRole("menuitem", { name: "Films", exact: true }).click();
  await until(async () => await folderOf(drama) === films, "moved to Films");
  await row(drama).waitFor({ state: "detached" }); // that folder is folded
  await folderRow(films).click();
  await row(drama).click({ button: "right" });
  await choose("boardOut");
  await until(async () => await folderOf(drama) === null, "taken out");

  await list().getByRole("menuitem", { name: await msg("newBoardIn", "Physics"), exact: true }).click();
  await page.locator("#edit input[name=name]").fill("Mechanics");
  await page.locator("#save").click();
  await until(async () => await title() === "Physics / Mechanics", "the new board is open");
  assert.equal((await boards()).find((x) => x.name === "Mechanics").folder, physics);
});

test("the keyboard folds and unfolds, and [ ] go through the boards of a folder", async () => {
  await unfold();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.folder), physics);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await folderRow(physics).getAttribute("aria-expanded"), "false");
  await page.keyboard.press("ArrowRight");
  assert.equal(await folderRow(physics).getAttribute("aria-expanded"), "true");
  await fold();
  await page.keyboard.press("BracketLeft");
  await until(async () => await title() === "Physics / Optics", "the board before");
  await page.keyboard.press("BracketLeft");
  await until(async () => await title() === "Physics", "the folder's own board");
});

test("notes go to the board of the folder that was open last", async () => {
  await b.send(home, { action: "switch", folder: physics, windowId });
  assert.equal(await note("one"), "Physics");
  await page.bringToFront();
  await page.keyboard.press("BracketRight");
  await until(async () => await title() === "Physics / Optics", "Optics is open");
  await b.send(home, { action: "switch", folder: physics, windowId });
  assert.equal(await note("two"), "Optics");
  // Another folder does not get them, and neither does a folder that the board has left.
  await b.send(home, { action: "switch", folder: films, windowId });
  assert.equal(await note("three"), "Films");
  const optics = (await boards()).find((x) => x.name === "Optics").id;
  await b.host(home, "board_move", { id: optics, folder: films });
  await b.send(home, { action: "switch", folder: physics, windowId });
  assert.equal(await note("four"), "Physics");
  await b.host(home, "board_move", { id: optics, folder: physics });
});

test("the folder's page lists its boards, opens and moves them", async () => {
  const space = await b.open(url(`space.html?folder=${physics}`));
  const names = () => space.locator("#boards [data-board] .ellipsis").allTextContents();
  const main = await msg("mainBoard");
  await until(async () => (await names()).join() === [main, "Optics", "Mechanics"].join(), "all boards are listed");
  await space.locator("#boards [data-board]", { hasText: "Mechanics" }).click({ button: "right" });
  await space.locator(".menu").getByRole("menuitem", { name: await msg("boardOut"), exact: true }).click();
  await until(async () => (await names()).join() === [main, "Optics"].join(), "Mechanics is gone from the list");
  await space.locator("#new-board").click();
  await space.locator("#edit input[name=name]").fill("Waves");
  await space.locator("#save").click();
  await until(async () => (await names()).includes("Waves"), "the new board is listed");
  assert.equal((await boards()).find((x) => x.name === "Waves").folder, physics);
  await space.close();
});

test("an empty folder starts with a board", async () => {
  const { id } = await b.host(home, "folder_create", { name: "Empty" });
  const space = await b.open(url(`space.html?folder=${id}`));
  await space.locator("#start-board").click();
  await space.locator("#edit input[name=name]").fill("First");
  await space.locator("#save").click();
  await space.locator("#boards [data-board]", { hasText: "First" }).waitFor();
  assert.equal((await boards()).find((x) => x.name === "First").folder, id);
  await space.close();
});

test("a deleted folder gives its boards back", async () => {
  const optics = (await boards()).find((x) => x.name === "Optics").id;
  await page.goto(url(`board.html?folder=${optics}`));
  await until(async () => await title() === "Physics / Optics", "open");
  await b.host(home, "folder_delete", { id: physics });
  await until(async () => await title() === "Optics", "the open board is a loose one now");
  assert.equal(await page.locator(".card", { hasText: "Lens" }).count(), 1);
  await unfold();
  await list().locator(`[data-zone=""] [data-board="${optics}"]`).waitFor();
  assert.deepEqual(problems, []);
});
