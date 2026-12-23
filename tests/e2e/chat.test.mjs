/** The chat of one's choice opens next to the page. The browser of this test cannot reach the real sites, so only their addresses count. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, home, windowId;
before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>${path}</title><p>Text`, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
  home = await b.open(url("newtab.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await b.open(`${b.base}/read`);
});
after(() => b?.stop());

const tabs = () => b.worker.evaluate(async () => (await chrome.tabs.query({})).map(({ id, index, active, splitViewId, windowId, url: address, pendingUrl }) => ({ id, index, active, windowId, split: splitViewId, address: pendingUrl || address })));
const isChat = (tab) => /^https:\/\/(chatgpt\.com|gemini\.google\.com)\//.test(tab.address);
/** The chats, once their tabs have come to rest: while a tab starts to load, its address comes and goes. */
async function chats() {
  let [now, same] = ["", 0];
  await until(async () => {
    const next = JSON.stringify(await tabs());
    same = next === now ? same + 1 : 0;
    now = next;
    return same >= 3;
  }, "the tabs come to rest");
  return JSON.parse(now).filter(isChat);
}

const tabOf = async (path) => (await tabs()).find((tab) => tab.address === `${b.base}${path}`);
const openChat = async (chat) => { const { error } = await b.send(home, { action: "chat", windowId, chat }); assert.equal(error, undefined, JSON.stringify(error)); };
const front = (id) => b.worker.evaluate((id) => chrome.tabs.update(id, { active: true }).then(() => {}), id);
const msg = (page, key) => page.evaluate((k) => chrome.i18n.getMessage(k), key);

test("the panel offers the chats at first, and later opens the last one at once", async () => {
  const panel = await b.context.newPage();
  await panel.goto(url("panel.html"));
  await front((await tabOf("/read")).id);
  await panel.locator("#chat").dispatchEvent("click");
  const rows = panel.locator(".menu .menu-row");
  assert.deepEqual(await rows.evaluateAll((all) => all.map((r) => r.querySelector(".ellipsis").textContent)), ["ChatGPT", "Codex", "Gemini"]);
  await rows.nth(2).dispatchEvent("click");
  await until(async () => (await chats()).length === 1, "Gemini is open");
  const [[chat], read] = [await chats(), await tabOf("/read")];
  assert.equal(chat.address, "https://gemini.google.com/app");
  assert.notEqual(chat.split, -1);
  assert.deepEqual([chat.split, chat.index, chat.active], [read.split, read.index + 1, true]);
  await front(read.id);
  await panel.locator("#chat").dispatchEvent("click");
  await until(async () => (await chats())[0].active, "it is in front");
  assert.equal((await chats()).length, 1);
  assert.match(await panel.locator("#chat").getAttribute("title"), /Gemini/);
  await panel.close();
});

test("the chat goes along to the next page with what was said in it", async () => {
  await b.worker.evaluate(async (id) => { await chrome.tabs.update(id, { url: "https://gemini.google.com/app/some-talk" }); }, (await chats())[0].id);
  await until(async () => (await chats())[0].address.endsWith("some-talk"), "a talk is open");
  await b.open(`${b.base}/other`);
  await openChat();
  const [[chat], other] = [await chats(), await tabOf("/other")];
  assert.equal(chat.address, "https://gemini.google.com/app/some-talk");
  assert.notEqual(chat.split, -1);
  assert.equal(chat.split, other.split);
});

test("another chat takes a tab of its own", async () => {
  await b.open(`${b.base}/third`);
  await openChat("chatgpt");
  // A tab that was just made has no address for a moment.
  await until(async () => (await chats()).map((c) => new URL(c.address).host).sort().join() === "chatgpt.com,gemini.google.com", "both are open");
  // ChatGPT and Codex live on one site, and one is not taken for the other.
  await b.open(`${b.base}/fourth`);
  await openChat("codex");
  await until(async () => (await chats()).length === 3, "all three are open");
  assert.equal((await chats()).find((c) => c.active).address, "https://chatgpt.com/codex");
});

test("when both halves are taken, the chat opens in a small window at the right", async () => {
  await b.open(`${b.base}/fifth`);
  await b.send(home, { action: "board", windowId });
  const before = (await chats()).length;
  const { split } = await tabOf("/fifth");
  await openChat("gemini");
  const chat = (await chats()).find((c) => c.windowId !== windowId);
  assert.ok(chat, "it has a window of its own");
  assert.equal((await tabOf("/fifth")).split, split, "the page and the board stay together");
  const [small, large] = await b.worker.evaluate(async (ids) => Promise.all(ids.map((id) => chrome.windows.get(id))), [chat.windowId, windowId]);
  assert.equal(small.type, "popup");
  assert.equal(chat.address, "https://gemini.google.com/app/some-talk", "the talk came along");
  assert.equal((await chats()).length, before);
  assert.ok(small.width < large.width);
  await openChat("gemini");
  assert.equal((await chats()).filter((c) => c.windowId !== windowId).length, 1, "it is not opened twice");
});

test("it stands next to a board too", async () => {
  await b.worker.evaluate(async () => { for (const tab of await chrome.tabs.query({})) if (/gemini|board\.html/.test(tab.url)) await chrome.tabs.remove(tab.id); });
  await b.open(url("board.html"));
  await openChat("gemini");
  const [[chat], board] = [(await chats()).filter((c) => c.active && c.windowId === windowId), (await tabs()).find((tab) => tab.address.startsWith(url("board.html")))];
  assert.notEqual(chat.split, -1);
  assert.equal(chat.split, board.split);
});

test("the field of the new tab finds the chats by name", async () => {
  await b.worker.evaluate(async () => { for (const tab of await chrome.tabs.query({})) if (/chatgpt|gemini/.test(tab.url)) await chrome.tabs.remove(tab.id); });
  await home.bringToFront();
  await home.locator("textarea[name=q]").fill("gemi");
  await home.locator("[role=option]", { hasText: "Gemini" }).first().click();
  await until(async () => (await chats()).length === 1, "it is open");
  assert.equal((await chats())[0].address, "https://gemini.google.com/app", "nothing about the page or the person is in the address");
});
