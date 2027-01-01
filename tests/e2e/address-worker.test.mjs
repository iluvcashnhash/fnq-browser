/**
 * The address bar's side of fnq in a real browser with the real program. The engine of FnQ asks by the events of
 * chrome.omnibox, which an ordinary Chromium has as well if the manifest wants it, so the test sends them itself.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, home, folder, board, page;
before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Страница ${path}</title><p>Text`, manifest: (m) => { m.omnibox = { keyword: "fnq" }; } });
  home = await b.open(url("newtab.html"));
  folder = await b.host(home, "folder_create", { name: "Физика" });
  board = await b.host(home, "board_create", { name: "Формулы" });
  page = await b.open(`${b.base}/read`);
});
after(() => b?.stop());

const ask = (text) => b.worker.evaluate((text) => new Promise((resolve) => chrome.omnibox.onInputChanged.dispatch(text, (given) => resolve(JSON.parse(given[0].content)))), text);
const choose = (row, actionName = "open") => b.worker.evaluate((chosen) => chrome.omnibox.onActionExecuted.dispatch(chosen), { actionName, content: JSON.stringify(row) });
const tabs = () => b.worker.evaluate(async () => (await chrome.tabs.query({})).map((tab) => ({ id: tab.id, active: tab.active, url: tab.pendingUrl || tab.url, group: tab.groupId })));
const front = async () => (await tabs()).find((tab) => tab.active);

test("it finds folders, boards, open tabs and sums", async () => {
  const a = await ask("физика");
  assert.equal(a.rows.find((r) => r.kind === "folder").folder, folder.id);
  assert.equal((await ask("формулы")).rows[0].board, board.id);
  const other = await b.open(`${b.base}/other`);
  assert.equal((await ask("страница /read")).rows[0].kind, "tab");
  await other.close();
  assert.equal((await ask("2+2")).sum.copy, "4");
});
test("a new folder is found right away", async () => {
  await ask("физика");
  const made = await b.host(home, "folder_create", { name: "Химия" });
  assert.equal((await ask("химия")).rows[0].folder, made.id);
  assert.deepEqual((await ask("[bvbz")).fix, { text: "химия", found: true });
});
test("before typing it offers the other tabs", async () => {
  await page.bringToFront();
  const { rows } = await ask("");
  assert.ok(rows.every((r) => r.url !== page.url()));
});
test("an open tab comes to the front", async () => {
  const other = await b.open(`${b.base}/far`);
  const { rows: [row] } = await ask("страница /read");
  await choose(row);
  await until(async () => (await front()).url === page.url(), "the tab is in front");
  await other.close();
});
test("a board behind the page leaves the page in front", async () => {
  const { rows: [row] } = await ask("формулы");
  await choose(row, "back");
  await until(async () => (await tabs()).some((tab) => tab.url === url(`board.html?folder=${board.id}`) && !tab.active), "the board is open");
  assert.equal((await front()).url, page.url());
});
test("a folder is switched to", async () => {
  const { rows } = await ask("физика");
  await choose(rows.find((r) => r.kind === "folder"));
  await until(async () => (await front()).url.startsWith(url(`space.html?folder=${folder.id}`)), "the folder is in front");
});
