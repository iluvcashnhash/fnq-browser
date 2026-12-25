/** The board opens next to the page that one is reading, in the browser's own split view. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, home, page, windowId;
before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>${path}</title><p>Text` });
  home = await b.open(url("newtab.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  page = await b.open(`${b.base}/read`);
});
after(() => b?.stop());

const tabs = () => b.worker.evaluate(async () => (await chrome.tabs.query({})).map(({ id, index, active, groupId, splitViewId, url: address, pendingUrl }) => ({ id, index, active, groupId, split: splitViewId, address: pendingUrl || address })));
const isBoard = (tab) => tab.address.startsWith(url("board.html"));
const tabOf = async (path) => (await tabs()).find((tab) => tab.address === `${b.base}${path}`);
const openBoard = async () => { const { error } = await b.send(home, { action: "board", windowId }); assert.equal(error, undefined, JSON.stringify(error)); };
const front = (id) => b.worker.evaluate((id) => chrome.tabs.update(id, { active: true }).then(() => {}), id);

test("the board stands to the right of the page, once", async () => {
  await openBoard();
  const [read, board] = [await tabOf("/read"), (await tabs()).find(isBoard)];
  assert.notEqual(read.split, -1);
  assert.equal(board.split, read.split);
  assert.equal(board.index, read.index + 1);
  assert.equal(board.active, true);
  await front(read.id);
  await openBoard();
  const all = (await tabs()).filter(isBoard);
  assert.equal(all.length, 1);
  assert.equal(all[0].active, true);
});

test("a board that is open elsewhere comes to the page, and stays in the page's folder", async () => {
  const { split } = (await tabs()).find(isBoard);
  await b.open(`${b.base}/other`);
  const { id } = await tabOf("/other");
  await b.worker.evaluate(async ([id, split]) => {
    await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: id }), { title: "group" });
    await chrome.tabs.unsplit(split);
    await chrome.tabs.update(id, { active: true });
  }, [id, split]);
  await openBoard();
  const [now, boards] = [await tabOf("/other"), (await tabs()).filter(isBoard)];
  assert.equal(boards.length, 1);
  assert.notEqual(now.split, -1);
  assert.equal(boards[0].split, now.split);
  assert.notEqual(now.groupId, -1);
  assert.equal(boards[0].groupId, now.groupId);
  // A new one joins the folder too.
  await b.worker.evaluate((id) => chrome.tabs.remove(id), boards[0].id);
  await front(id);
  await openBoard();
  await until(async () => (await tabs()).find(isBoard)?.groupId === now.groupId, "the new board is in the page's folder");
});

test("a board that stands next to one page moves on to the next", async () => {
  await b.open(`${b.base}/third`);
  await openBoard();
  const [third, other, boards] = [await tabOf("/third"), await tabOf("/other"), (await tabs()).filter(isBoard)];
  assert.equal(boards.length, 1);
  assert.notEqual(third.split, -1);
  assert.equal(boards[0].split, third.split);
  assert.equal(other.split, -1);
});

test("without a page, or next to two pages, it opens as a tab of its own", async () => {
  await b.worker.evaluate(async (base) => { for (const tab of await chrome.tabs.query({})) if (tab.url.startsWith(base)) await chrome.tabs.remove(tab.id); }, url("board.html"));
  await front((await tabs()).find((tab) => tab.address === url("newtab.html")).id);
  await openBoard();
  assert.equal((await tabs()).find(isBoard).split, -1);
  const [read, third] = [await tabOf("/read"), await tabOf("/third")];
  await b.worker.evaluate(async ([a, c]) => {
    const { index } = await chrome.tabs.get(a);
    await chrome.tabs.move(c, { index: index + 1 });
    await chrome.tabs.createSplit([a, c]);
    await chrome.tabs.update(a, { active: true });
  }, [read.id, third.id]);
  await openBoard();
  const board = (await tabs()).find(isBoard);
  assert.deepEqual([board.split, board.active], [-1, true]);
  assert.equal((await tabOf("/read")).split, (await tabOf("/third")).split);
});

test("in half a window every button of the board can be reached, and the middle stays in the middle", async () => {
  const board = await b.open(url("board.html"));
  await board.setViewportSize({ width: 1200, height: 800 });
  await board.locator("#view").dblclick({ position: { x: 600, y: 300 } });
  await board.locator("#title").fill("Middle");
  await board.locator("#done").click();
  await board.locator("#editor").waitFor({ state: "hidden" });
  const middle = async () => { const box = await board.locator(".card", { hasText: "Middle" }).boundingBox(); return box.x + box.width / 2; };
  const before = await middle() - 600;
  await board.setViewportSize({ width: 560, height: 800 });
  await until(async () => Math.abs(await middle() - 280 - before) < 2, "the card is where it was, seen from the middle");
  for (const button of await board.locator("header button").all()) {
    const { x, width } = await button.boundingBox();
    assert.ok(x >= 0 && x + width <= 560, await button.getAttribute("id"));
  }
  await board.getByRole("button", { name: await board.evaluate(() => chrome.i18n.getMessage("newCard")) }).click();
  await board.locator("#editor").waitFor(); // the card is saved first
  assert.ok((await board.locator("#body").boundingBox()).width > 480, "the text has room");
});
