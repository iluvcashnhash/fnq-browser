/** A locked folder in the browser: its tabs close when it shuts, and nothing of it is shown until it is opened. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { onlyMac, start, until, url } from "./browser.mjs";

const problems = [];
let b, home, secret, other, windowId;
const folders = () => b.host(home, "folder_list");
const row = async (id) => (await folders()).find((f) => f.id === id);
const addresses = () => b.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl || t.url));
const groups = () => b.worker.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.title));
const has = async (part) => (await addresses()).some((a) => a.includes(part));
/** What the person answers when the computer asks who they are. */
const answers = (yes) => (yes ? rmSync(join(b.env.FNQ_TEST_DIR, "confirm"), { force: true }) : writeFileSync(join(b.env.FNQ_TEST_DIR, "confirm"), "no"));
const lock = (id) => b.host(home, "lock_set", { id, on: true });
const openIn = (folder, ...paths) => b.send(home, { action: "open_in", folder, windowId, urls: paths.map((p) => `${b.base}/${p}`) });
const tile = (page, name) => page.locator("#spaces .tile", { has: page.locator("b", { hasText: name }) });
/** Both tabs of the folder are there, and a lock is on it. */
async function filled() {
  answers(true);
  await b.host(home, "lock_open", { id: secret });
  await openIn(secret, "one", "two");
  await until(async () => await has("/one") && await has("/two"), "the tabs are open");
}
async function gone(what) {
  await until(async () => !await has("/one") && !await has("/two") && !await has(secret), what);
  await until(async () => (await row(secret)).lock === "shut", "and it is shut");
}

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title><main>text</main>` });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(e.message)));
  home = await b.open(url("agents.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  secret = (await b.host(home, "folder_create", { name: "Secret" })).id;
  other = (await b.host(home, "folder_create", { name: "Open" })).id;
  await b.host(home, "item_add_site", { folder: secret, title: "hidden site", url: `${b.base}/hidden` });
});
after(() => b?.stop());

test("locking closes its tabs and its pages, and the card shows a lock and nothing else", onlyMac, async () => {
  await b.send(home, { action: "space", folder: secret, windowId });
  await b.send(home, { action: "board", board: secret, windowId });
  await openIn(secret, "one", "two");
  await until(async () => await has("/one") && await has(`board.html?folder=${secret}`), "all is open");
  // A new tab opened now would be a tab of the folder, and would close with it.
  await b.send(home, { action: "go_home", windowId });
  const page = await b.open(url("newtab.html"));
  await tile(page, "Secret").locator(".pic").first().waitFor();

  await lock(secret);
  await gone("everything of it closes");
  assert.deepEqual(await groups(), []);
  await tile(page, "Secret").locator(".space-card[data-lock=shut] .lock-sign").waitFor();
  assert.equal(await tile(page, "Secret").locator(".pic:not(.avatar)").count(), 0);
  assert.equal((await page.content()).includes("hidden site"), false);
  await page.close();
});

test("a click on it asks, and a refusal opens nothing", onlyMac, async () => {
  const page = await b.open(url("newtab.html"));
  answers(false);
  await tile(page, "Secret").locator(".space-card").click();
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(page.url().endsWith("newtab.html"));
  assert.equal((await row(secret)).lock, "shut");
  assert.equal(await b.send(home, { action: "switch", folder: secret, windowId }).then((r) => r.ok), null);
  assert.deepEqual(await groups(), []);
  // Who does not ask gets nothing at all.
  assert.equal((await openIn(secret, "one")).error.code, "folder_locked");
  assert.equal(await has("/one"), false);

  answers(true);
  await tile(page, "Secret").locator(".space-card").click();
  await until(() => page.url().includes(`space.html?folder=${secret}`), "it opens");
  assert.equal((await row(secret)).lock, "open");
});

test("the tabs it had come back by one button", onlyMac, async () => {
  const page = b.context.pages().find((p) => p.url().includes(`space.html?folder=${secret}`));
  const button = page.locator("#back-tabs");
  await button.waitFor();
  assert.match(await button.innerText(), /2/);
  await button.click();
  await until(async () => await has("/one") && await has("/two"), "both are back");
  await until(async () => !(await row(secret)).kept, "and are not offered twice");
  assert.equal(await has("/hidden"), false);
});

test("a window that held nothing else stays", onlyMac, async () => {
  await filled();
  const own = await b.worker.evaluate(async () => {
    const window = await chrome.windows.create({ focused: false });
    return window.id;
  });
  await b.send(home, { action: "switch", folder: secret, windowId: own });
  await b.worker.evaluate(async (id) => {
    const tabs = await chrome.tabs.query({ windowId: id, groupId: chrome.tabGroups.TAB_GROUP_ID_NONE });
    await chrome.tabs.remove(tabs.map((t) => t.id));
  }, own);
  await lock(secret);
  await gone("its tabs close in both windows");
  assert.equal(await b.worker.evaluate(async (id) => (await chrome.tabs.query({ windowId: id })).length, own), 1);
  await b.worker.evaluate((id) => chrome.windows.remove(id), own);
});

test("a page of flashcards forgets what it held", onlyMac, async () => {
  await filled();
  await b.send(home, { action: "go_home", windowId });
  const page = await b.open(url("flash.html"));
  await page.evaluate(() => { window.held = true; });
  await lock(secret);
  await until(() => page.evaluate(() => window.held !== true).catch(() => false), "it is drawn anew");
  await page.close();
});

test("five minutes without anybody shut it", onlyMac, async () => {
  await filled();
  await b.worker.evaluate(() => {
    chrome.idle.queryState = async () => "idle";
    return chrome.alarms.create("lock-idle", { when: Date.now() + 300 });
  });
  await gone("the idle computer shuts it");
});

test("a host that starts anew shuts it, and the tabs close", onlyMac, async () => {
  await filled();
  execFileSync("pkill", ["-f", join(b.env.FNQ_TEST_DIR, "bin/fnq-host")]);
  await gone("the tabs do not stay");
});

test("without a lock nothing of this happens, and taking it off asks", onlyMac, async () => {
  await openIn(other, "kept");
  await b.host(home, "lock_shut");
  assert.equal(await has("/kept"), true);
  answers(false);
  await b.host(home, "lock_set", { id: secret, on: false });
  assert.equal((await row(secret)).lock, "shut");
  answers(true);
  await b.host(home, "lock_set", { id: secret, on: false });
  assert.equal((await row(secret)).lock, undefined);
  assert.deepEqual(problems, []);
});

// The last one: after it the pages of fnq that the test holds are gone.
test("fnq that reloads itself shuts the folder and closes its tabs", onlyMac, async () => {
  await b.host(home, "lock_set", { id: secret, on: true });
  await filled();
  const left = () => b.context.pages().filter((p) => /\/(one|two)$/.test(p.url())).length;
  await until(() => left() === 2, "both pages are there");
  // Without this the test browser does not bring back an extension that is loaded from a folder.
  const settings = await b.open("chrome://extensions");
  await settings.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await settings.close();
  const said = [];
  b.context.on("serviceworker", (w) => w.on("console", (m) => said.push(m.text())));
  const again = b.context.waitForEvent("serviceworker", { timeout: 40_000 });
  await b.worker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 100); });
  await again; // on a slow computer the old fnq still answers for a while
  await until(async () => {
    const page = await b.context.newPage();
    const ok = await page.goto(url("agents.html")).then(() => true, () => false);
    if (!ok) await page.close();
    return ok;
  }, "fnq is back");
  await until(() => left() === 0, "the tabs do not stay open").catch(async (e) => {
    const page = await b.open(url("agents.html"));
    const now = await page.evaluate(async () => ({ state: await chrome.runtime.sendMessage({ action: "host", request: { op: "lock_state" } }), groups: await chrome.tabGroups.query({}), tabs: (await chrome.tabs.query({})).map((t) => [t.url, t.groupId]), session: await chrome.storage.session.get(null) }));
    throw new Error(`${e.message}: ${JSON.stringify({ now, said })}`);
  });
  // It looks a few more times, which must not take away what somebody types meanwhile.
  const page = await b.open(url("newtab.html"));
  await page.locator("#go textarea").fill("half a word");
  await new Promise((r) => setTimeout(r, 6000));
  assert.equal(await page.locator("#go textarea").inputValue(), "half a word");
});
