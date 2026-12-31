/** New files of fnq have to replace the worker that the browser keeps from before, without losing tabs. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { browser, start, until, url } from "./browser.mjs";

let b, context, code;
const file = (path) => join(b.tmp, "ext", path);
/** Changes the worker on disk. The new one tells its number and counts how often it was loaded anew. */
const put = (number, extra = "") => writeFileSync(file("background.js"), `${extra}${code}
chrome.runtime.onMessage.addListener((m, _, respond) => { if (m === "number") respond(${number}); });
self.addEventListener("install", (e) => e.waitUntil(chrome.storage.local.get("loads").then(({ loads = 0 }) => chrome.storage.local.set({ loads: loads + 1 }))));`);
const number = (page) => page.evaluate(() => chrome.runtime.sendMessage("number"));
const ready = (page) => page.evaluate(() => chrome.runtime.sendMessage({ action: "update_ready" })).then((a) => a?.ok);
const loads = (page) => page.evaluate(async () => (await chrome.storage.local.get("loads")).loads);
const pageAt = (address) => context.pages().find((p) => p.url() === address);

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Site</title>", prepare: (ext) => {
    code = readFileSync(join(ext, "background.js"), "utf8");
    b = { tmp: join(ext, "..") };
    put(1);
  } });
  context = b.context;
  // The browser loads an unpacked extension again only in developer mode, which everyone with an unpacked fnq has on.
  const page = await b.open("chrome://extensions");
  await page.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await page.close();
});
after(async () => { await context?.close(); await b?.stop(); });

test("new files wait for a click while the browser is running, and the tabs stay", async () => {
  const page = await b.open(url("newtab.html"));
  await b.open(url("board.html"));
  await b.open(`${b.base}/site`);
  await b.open("chrome://newtab/");
  const tabs = () => context.pages().find((p) => p.url() === url("newtab.html")).evaluate(async () => {
    const all = await chrome.tabs.query({});
    return all.filter((tab) => /^chrome-extension:|^chrome:\/\/newtab|\/site$/.test(tab.url)).map(({ id, index, windowId, groupId, url: address }) => ({ id, index, windowId, groupId, address }));
  });
  await page.evaluate(async () => {
    const [board] = await chrome.tabs.query({ url: chrome.runtime.getURL("board.html") });
    await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: board.id }), { title: "group" });
  });
  const old = await tabs();
  assert.equal(old.length, 4);
  assert.equal(await ready(page), false);

  put(2, 'import "./lib/not-there-yet.js";\n');
  assert.equal(await ready(page), false, "files that are still being replaced do not count");

  put(2);
  await page.reload();
  const offer = page.locator(".toast.show button");
  await offer.waitFor();
  assert.equal(await number(page), 1);
  await offer.click();
  // Playwright calls the browser's own new tab by the address of the page that fnq puts there.
  await until(() => pageAt(url("board.html")) && context.pages().filter((p) => p.url() === url("newtab.html")).length === 2, "fnq's tabs are back");
  const fresh = pageAt(url("newtab.html"));
  await until(async () => await number(fresh).catch(() => 0) === 2, "the new worker runs");
  assert.deepEqual(await tabs(), old);
  assert.equal(await ready(fresh), false);
});

test("text that could not be saved is not given up for an update", async () => {
  const board = pageAt(url("board.html"));
  await board.bringToFront();
  board.on("dialog", (dialog) => dialog.dismiss()); // stays on the page
  // The page was loaded anew, and a click that comes before its script is lost.
  await until(async () => {
    await board.locator("#view").dblclick({ position: { x: 300, y: 300 } });
    return board.locator("#title").waitFor({ timeout: 3000 }).then(() => true, () => false);
  }, "a new card is open");
  await board.locator("#title").fill("Saved");
  await until(async () => /./.test(await board.locator("#state").textContent()), "the card is saved");
  await board.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (m) => (m.request?.op === "card_save" ? { error: { code: "host_stopped", message: "" } } : send(m));
  });
  await board.locator("#title").fill("Not saved");
  put(3);
  const page = pageAt(url("newtab.html"));
  // Its own tab leaves for a moment too, so the answer cannot come back here.
  page.evaluate(() => chrome.runtime.sendMessage({ action: "update" })).catch(() => {});
  await until(() => page.url() === "chrome://version/", "the other tabs make room");
  await until(() => page.url() === url("newtab.html"), "and come back");
  assert.equal(await number(page), 2);
  assert.equal(await board.locator("#title").inputValue(), "Not saved");
});

test("files that changed while the browser was closed are used after the next start", async () => {
  await b.open(url("archive.html"));
  await context.close();
  put(4);
  context = await browser(join(b.tmp, "profile"), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, env: b.env, ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${file("")}`, `--load-extension=${file("")}`, "--restore-last-session"],
  });
  await until(async () => {
    const page = pageAt(url("archive.html"));
    return page && await number(page).catch(() => 0) === 4;
  }, "the new worker runs and the restored tab is still there");
  const page = pageAt(url("archive.html"));
  const count = await loads(page);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(await loads(page), count, "it is loaded once, not again and again");
});
