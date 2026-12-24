/** What the numbers of blocked requests are made of. Helium blocks by itself; other browsers get a small blocker. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { kindOf, parse } from "../../extension/lib/blocked.js";
import { start, until, url } from "./browser.mjs";

const lists = parse(readFileSync(new URL("../../extension/lists/blocked.txt", import.meta.url), "utf8"));

test("addresses are told apart by the lists", () => {
  for (const [address, kind] of [["https://googleads.g.doubleclick.net/pagead/ads?x=1", "ads"], ["https://www.google-analytics.com/analytics.js", "trackers"],
    ["https://connect.facebook.net/signals/config/1", "trackers"], ["https://connect.facebook.net/en_US/fbevents.js", "trackers"], ["https://harmless.example/a.png", "other"], ["http://10.0.0.1/x", "other"]]) assert.equal(kindOf(address, lists), kind, address);
  const own = parse("! note\n[ads]\n*/banner-ads/\n0.0.1\na.example\n[trackers]\na.example/t/*/pixel\nb.a.example\n[danger]\nbad.example/x");
  for (const [address, kind] of [["https://a.example/t/1/pixel.gif", "trackers"], ["https://a.example/t/1", "ads"], ["https://b.a.example/", "trackers"], ["https://nota.example/", "other"], ["https://bad.example/y", "other"], ["https://c.example/x/banner-ads/1", "ads"], ["https://bad.example/x?1", "danger"]]) {
    assert.equal(kindOf(address, own), kind, address);
  }
});

const BUSY = `<!doctype html><title>Busy</title><script src="https://www.google-analytics.com/analytics.js"></script><img src="https://connect.facebook.net/en_US/fbevents.js">
  <script src="https://static.hotjar.com/c/hotjar-1.js"></script><img src="https://harmless.example/a.png"><img src="https://an.yandex.ru/count/1">`;
const rule = (id, urlFilter, action) => ({ id, condition: { urlFilter }, action });
const BLOCKER = {
  "manifest.json": { manifest_version: 3, name: "blocker", version: "1", permissions: ["declarativeNetRequest"], host_permissions: ["<all_urls>"],
    web_accessible_resources: [{ resources: ["empty.js"], matches: ["<all_urls>"] }], declarative_net_request: { rule_resources: [{ id: "r", enabled: true, path: "rules.json" }] } },
  "empty.js": "// nothing",
  "rules.json": [rule(1, "||google-analytics.com^", { type: "redirect", redirect: { extensionPath: "/empty.js" } }),
    ...["||facebook.net^", "||hotjar.com^", "||an.yandex.ru^"].map((f, i) => rule(i + 2, f, { type: "block" }))],
};
let b, page;
before(async () => {
  b = await start({
    answer: (path) => (path === "/busy" ? BUSY : "plain"),
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"], // the test never leaves this computer
    ignore: ["--disable-component-extensions-with-background-pages"],
    extra: /helium/i.test(process.env.FNQ_CHROMIUM) ? {} : { blocker: BLOCKER },
  });
  page = await b.open(url("newtab.html"));
});
after(() => b?.stop());

const sums = (days) => page.evaluate(async (d) => (await import("./lib/blocked.js")).sums(d), days);
async function visit() {
  const busy = await b.open(`${b.base}/busy`);
  await busy.waitForTimeout(1500);
  await busy.close();
}
const EXPECTED = { ads: 1, trackers: 3, danger: 0, other: 0, files: 0 };

test("nothing is counted until it is turned on, and only what was blocked", async () => {
  await visit(); // the blocker of a fresh Helium also needs a page to get going
  assert.deepEqual(await sums(), { on: false, since: null, counts: { ads: 0, trackers: 0, danger: 0, other: 0, files: 0 } });
  // As a part of FnQ, fnq has the right from the start.
  if (!await page.evaluate(() => chrome.permissions.contains({ permissions: ["webRequest"] }))) {
    assert.equal((await b.send(page, { action: "blocked_turn", on: true })).error.code, "blocked_access");
    // The worker is already running when the owner agrees, just as in real life.
    assert.equal(await page.evaluate(() => askBrowser({ permissions: ["webRequest"] })), true);
  }
  assert.equal((await b.send(page, { action: "blocked_turn", on: true })).error, undefined);
  await visit();
  await until(async () => (await sums(1)).counts.trackers === 3, "the numbers arrive");
  assert.deepEqual((await sums(1)).counts, EXPECTED);
  await visit();
  await until(async () => (await sums(1)).counts.trackers === 6, "a second visit counts again");
});

test("days add up, no address is kept, and it can be cleared and turned off", async () => {
  await page.evaluate(async () => {
    const { blocked } = await chrome.storage.local.get("blocked");
    blocked.days["2020-01-01"] = { ads: 5, trackers: 0, danger: 0, other: 0, files: 1 };
    blocked.total.ads += 5;
    await chrome.storage.local.set({ blocked });
  });
  assert.equal((await sums(7)).counts.ads, 2);
  assert.equal((await sums()).counts.ads, 7);
  assert.doesNotMatch(JSON.stringify(await page.evaluate(() => chrome.storage.local.get())), /yandex|google|hotjar|127\.0/);
  await b.send(page, { action: "blocked_clear" });
  assert.equal((await sums()).counts.ads, 0);
  await b.send(page, { action: "blocked_turn", on: false });
  await visit();
  const off = await sums();
  assert.deepEqual([off.on, off.counts.trackers], [false, 0]);
});
