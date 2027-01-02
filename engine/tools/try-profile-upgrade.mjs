/** Exercise an old and new packaged app against the same disposable profile and data. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { browser, id, until, url, UNWANTED } from "../../tests/e2e/browser.mjs";

const [old, fresh] = process.argv.slice(2).map((app) => resolve(app));
assert.ok(old && fresh, "pass the old and new FnQ.app paths");
const tmp = mkdtempSync(join(tmpdir(), "fnq-upgrade-profile-"));
const env = { ...process.env, FNQ_TEST_DIR: join(tmp, "data") };
const site = createServer((_, res) => res.end("<!doctype html><title>Kept page</title>Kept page"));
await new Promise((done) => site.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${site.address().port}/kept`;
let context, worker, home;

async function launch(app) {
  context = await browser(join(tmp, "profile"), {
    executablePath: join(app, "Contents/MacOS/FnQ"), headless: true,
    viewport: { width: 1280, height: 800 }, env,
    ignoreDefaultArgs: UNWANTED,
    args: ["--restore-last-session"],
  });
  const ours = (w) => w.url().includes(id);
  worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", { predicate: ours });
  home = await context.newPage();
  for (let n = 0; ; n++) {
    try { await home.goto(url("agents.html")); break; }
    catch (e) { if (n === 5) throw e; await home.waitForTimeout(500); }
  }
  const version = await home.evaluate(() => chrome.runtime.getManifest().version);
  console.log(`Started ${version}`);
  return version;
}
const ask = async (op, fields = {}) => {
  const answer = await home.evaluate((request) => chrome.runtime.sendMessage({ action: "host", request }), { op, ...fields });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  return answer.ok;
};
const tabs = () => worker.evaluate(() => chrome.tabs.query({}));
const byUrl = (all, address) => all.filter((tab) => (tab.pendingUrl || tab.url) === address);
const close = async () => { await context.close(); context = undefined; };

try {
  const oldVersion = await launch(old);
  // Use only made-up items, and mark this profile as one that already knows fnq.
  const folder = await ask("folder_create", { name: "Upgrade folder" });
  await ask("item_add_site", { folder: folder.id, title: "Kept link", url: address });
  const board = await ask("board_create", { name: "Upgrade board", folder: folder.id });
  await ask("card_create", { folder: board.id, parent: null, title: "Kept card", body: "Synthetic text", source: null, x: 0, y: 0 });
  await home.evaluate(() => chrome.storage.local.set({ homeSeen: Date.now(), homeStill: true }));
  const ordinary = await context.newPage();
  await ordinary.goto(address);
  const discard = (await tabs()).filter((tab) => (tab.pendingUrl || tab.url)?.includes("welcome.html"));
  await worker.evaluate((ids) => ids.length ? chrome.tabs.remove(ids) : null, discard.map((tab) => tab.id));
  await close();

  const newVersion = await launch(fresh);
  assert.notEqual(newVersion, oldVersion);
  const row = () => ask("folder_list").then((all) => all.find((f) => f.id === folder.id));
  const saved = await row();
  assert.equal(saved.name, "Upgrade folder");
  assert.ok(saved.items.some((item) => item.title === "Kept link"));
  assert.ok((await ask("board_list")).boards.some((b) => b.id === board.id && b.folder === folder.id));
  assert.ok((await ask("card_list", { folder: board.id, trashed: false, offset: 0 })).cards.some((c) => c.title === "Kept card" && c.body === "Synthetic text"));
  console.log("ok    old folders, links, boards and cards are readable after upgrade");
  await until(async () => byUrl(await tabs(), url("news.html")).length === 1, "news appears after the upgrade");
  assert.ok(byUrl(await tabs(), address).length > 0, "the ordinary tab survives");
  const newsPage = () => context.pages().find((page) => page.url() === url("news.html"));
  await until(() => newsPage(), "news page has loaded");
  const news = newsPage();
  await news.locator("body.ready").waitFor();
  const kept = await home.evaluate(() => chrome.storage.local.get("news"));
  for (const feature of ["masks", "vpn", "lock", "links"]) assert.ok(kept.news.last.includes(feature), feature);
  await news.close();
  console.log("ok    release news appears once and the old tab remains");

  await ask("lock_set", { id: folder.id, on: true });
  assert.equal((await row()).lock, "shut");
  assert.deepEqual((await row()).items, []);
  await close();
  await launch(old);
  const oldRow = await row();
  assert.ok(oldRow.items.some((item) => item.title === "Kept link"), "the older version can still read the folder");
  await ask("folder_update", { id: folder.id, name: "Renamed in old FnQ", color: oldRow.color });
  await close();
  console.log("ok    the older version can read and edit the same saved data");

  await launch(fresh);
  assert.equal((await row()).name, "Renamed in old FnQ");
  assert.equal((await row()).lock, "shut", "the older version did not erase the lock");
  await ask("lock_open", { id: folder.id });
  assert.ok((await row()).items.some((item) => item.title === "Kept link"));
  assert.ok((await ask("card_list", { folder: board.id, trashed: false, offset: 0 })).cards.some((c) => c.title === "Kept card" && c.body === "Synthetic text"));
  await home.waitForTimeout(3000);
  assert.equal(byUrl(await tabs(), url("news.html")).length, 0, "news does not return on a second start");
  console.log("ok    the new version retains the lock and the data, with no repeated news");
} finally {
  await context?.close().catch(() => {});
  site.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
