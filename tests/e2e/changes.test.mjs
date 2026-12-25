/** "What changed since last time": what is remembered, what is left out, and that a site cannot tell whether it was remembered. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const HOUR = 3_600_000;
const WORDS = "service account payment notice content period change person country support product license review section update".split(" ");
/** Different sentences, always the same for one number. */
const paragraph = (n, more = "") => `Rule ${n}. ${Array.from({ length: 22 }, (_, i) => WORDS[(n * 7 + i * (n % 5 + 1)) % WORDS.length]).join(" ")}${more}.`;
const terms = () => Array.from({ length: 40 }, (_, i) => paragraph(i));
let [shown, b, home, panel, ahead] = [terms(), null, null, null, 0];
/** What a site can see of its own page. */
const SPY = `<script>window.spy = []; new MutationObserver((all) => { for (const m of all) if (m.type !== "childList" || m.target !== document.body) spy.push(m.type + " " + m.target.nodeName + " " + [...m.addedNodes].map((n) => n.nodeName)); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); addEventListener("message", (e) => spy.push("message"));</script>`;
const answer = (path) => `<!doctype html><title>Terms</title>${SPY}<body>${path.includes("signin") ? "<input type=password>" : ""}<article><h1>Terms of use</h1>${path.includes("clock") ? `<p>Updated ${new Date().toISOString().slice(11, 19)}, ${ahead / HOUR + 5} minutes ago</p>` : ""}${shown.map((p) => `<p>${p}</p>`).join("")}</article>`;
const at = (path, name = "terms") => `http://${name}.example:${new URL(b.base).port}${path}`;

before(async () => {
  b = await start({
    answer, args: ["--host-resolver-rules=MAP *.example 127.0.0.1"],
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      const file = `${ext}/page-read.js`;
      const code = readFileSync(file, "utf8");
      assert.match(code, /mode: "closed"/);
      assert.match(code, /const ENOUGH = 20;/);
      // Nobody wants to wait for twenty seconds on every page.
      writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"').replace("const ENOUGH = 20;", "const ENOUGH = 2;"));
    },
  });
  home = await b.open(url("newtab.html"));
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const later = (hours) => writeFileSync(join(b.tmp, "data/clock-ahead"), String(ahead += hours * HOUR));
const tabIdOf = (page) => b.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((tab) => tab.url === u).id, page.url());
const newsOf = async (page) => { const id = await tabIdOf(page); return b.worker.evaluate(async (k) => (await chrome.storage.session.get(k))[k], `news:${id}`); };
const badgeOf = async (page) => { const tabId = await tabIdOf(page); return b.worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId); };
/** Opens a page and stays there until fnq has decided. */
async function visit(address) {
  const page = await b.open(address);
  await page.bringToFront();
  await until(async () => { const news = await newsOf(page); return news && (news.left !== null || news.known !== undefined); }, "fnq has looked at the page");
  return page;
}
/** Reads as a person does, until it counts. */
async function read(page) {
  await until(async () => { await page.mouse.move(100 + Math.random() * 300, 300); return (await newsOf(page))?.kept; }, "it counts as read");
}
const onPanel = async (page) => {
  // The panel stands next to the page in real life. Here it is a tab, and gets the page from a question of its own.
  const id = await tabIdOf(page);
  return (await b.send(home, { action: "memory_page", tabId: id })).ok;
};

test("nothing runs before it is turned on, and it is not offered on the new tab", async () => {
  const page = await b.open(at("/terms"));
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(await newsOf(page), undefined);
  await page.close();
  await home.bringToFront();
  await options(home, "memory", flip);
  await until(async () => (await b.send(home, { action: "memory" })).ok.on, "it is on");
  assert.doesNotMatch(await home.locator("#options [data-part=memory]").textContent(), /null|undefined/);
});

test("new terms with two changed paragraphs of forty are shown word by word", async () => {
  let page = await visit(at("/terms"));
  assert.equal((await newsOf(page)).known, false);
  await read(page);
  await page.close();

  page = await visit(at("/terms"));
  assert.equal((await newsOf(page)).known, false, "five minutes later is the same visit");
  await page.close();

  later(24);
  page = await visit(at("/terms"));
  assert.deepEqual([(await newsOf(page)).found, await badgeOf(page)], ["nothing", ""]);
  await page.close();

  shown[11] = paragraph(11, " within 30 days");
  shown[30] = shown[30].replace("Rule 30. ", "Rule 30. Never ");
  shown.splice(20, 1);
  page = await visit(at("/terms"));
  const news = await newsOf(page);
  assert.equal(news.found, "changes");
  assert.deepEqual(news.changes.map((c) => c.what), ["changed", "removed", "changed"]);
  assert.match(news.changes[0].parts.filter((p) => p.how === "new").map((p) => p.text).join(""), /within 30 days/);
  assert.match(news.changes[1].parts.map((p) => p.text).join(""), /Rule 20/);
  assert.equal(await badgeOf(page), "3");

  // Nothing is put into the page until the owner asks for it.
  assert.equal(await page.locator("fnq-marks").count(), 0);
  const tabId = await tabIdOf(page);
  assert.equal((await b.send(home, { action: "memory_show", tabId, go: 2 })).ok, true);
  const marks = page.locator("fnq-marks");
  assert.equal(await marks.evaluate((e) => e.shadowRoot.textContent), "", "marks hold no words");
  await until(() => page.evaluate(() => { const r = [...document.querySelectorAll("p")].find((p) => p.textContent.includes("Never")).getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }), "the place is in view");
  const [front, word] = await page.evaluate(() => {
    const box = (r) => ({ x: r.x, y: r.y, w: r.width });
    const p = [...document.querySelectorAll("p")].find((e) => e.textContent.includes("Never"));
    const range = document.createRange(); const i = p.firstChild.data.indexOf("Never"); range.setStart(p.firstChild, i); range.setEnd(p.firstChild, i + 5);
    return [box(document.querySelector("fnq-marks").shadowRoot.querySelector(".front").getBoundingClientRect()), box(range.getBoundingClientRect())];
  });
  assert.ok(Math.abs(front.x - word.x) < 3 && Math.abs(front.y - word.y) < 3 && Math.abs(front.w - word.w) < 8, JSON.stringify([front, word]));
  await b.send(home, { action: "memory_hide", tabId });
  await marks.waitFor({ state: "detached" });
  await read(page);
  await page.close();
});

test("after a reload in the same visit the marks can still be seen", async () => {
  const page = await visit(at("/terms"));
  assert.equal((await newsOf(page)).found, "changes");
  await page.close();
});

test("the panel lists the places, with removed words struck through", async () => {
  const page = await visit(at("/terms"));
  // As a tab the panel would be in front of the page itself, so the page is put in a window next to it.
  panel = await b.open(url("watch.html"));
  await panel.evaluate(async (id) => { const real = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async (q) => (q.active ? [await chrome.tabs.get(id)] : real(q)); chrome.runtime.sendMessage({ event: "x" }).catch(() => {}); }, await tabIdOf(page));
  await b.worker.evaluate(() => chrome.runtime.sendMessage({ event: "news" }).catch(() => {}));
  await panel.locator("#changes li").nth(2).waitFor();
  assert.match(await panel.locator("#changes del").allTextContents().then((a) => a.join(" ")), /Rule 20/);
  assert.match(await panel.locator("#changes ins").allTextContents().then((a) => a.join(" ")), /within 30 days/);
  assert.match(await panel.locator("#changes").textContent(), /review update within 30 days/);
  assert.doesNotMatch(await panel.locator("#page").textContent(), /undefined|null/);
  if (process.env.FNQ_SHOTS) await panel.screenshot({ path: `${process.env.FNQ_SHOTS}/changes-panel.png` });
  await panel.locator("#changes button").first().click();
  await page.bringToFront();
  await page.locator("fnq-marks").waitFor({ state: "attached" });
  if (process.env.FNQ_SHOTS) await page.screenshot({ path: `${process.env.FNQ_SHOTS}/changes-page.png` });
  await page.close();
  await panel.close();
});

test("a time that runs on is no news", async () => {
  let page = await visit(at("/clock"));
  await read(page);
  await page.close();
  later(24);
  page = await visit(at("/clock"));
  assert.equal((await newsOf(page)).found, "nothing");
  await page.close();
});

test("when nearly everything is new, fnq says so and marks nothing", async () => {
  later(24);
  const old = shown;
  shown = Array.from({ length: 40 }, (_, i) => `Story ${i}. ${"fresh words about gardens rivers mountains and trains ".repeat(3)}${i}`);
  const page = await visit(at("/terms"));
  assert.deepEqual([(await newsOf(page)).found, await badgeOf(page)], ["everything", "•"]);
  assert.equal((await b.send(home, { action: "memory_show", tabId: await tabIdOf(page), go: 0 })).ok, false);
  assert.equal(await page.locator("fnq-marks").count(), 0);
  await page.close();
  shown = old;
});

test("banks, sign-in pages and pages with a password are left out", async () => {
  for (const [address, why] of [[at("/terms", "my-bank"), "bank"], [at("/login"), "signin"], [at("/signin-box"), "password"]]) {
    const page = await visit(address);
    const { left, known } = await newsOf(page);
    assert.ok(left, `${address} is left out`);
    if (why === "password") assert.ok(["password", "signin"].includes(left), left);
    assert.equal(known, undefined);
    await page.close();
  }
});

test("a site sees the same whether its page is known or not", async () => {
  const views = [];
  for (const path of ["/terms", "/never-seen"]) {
    const page = await visit(at(path));
    await new Promise((r) => setTimeout(r, 1500));
    views.push(await page.evaluate(() => ({ spy, extra: [...document.documentElement.children].map((e) => e.nodeName), names: Object.keys(window).filter((k) => /fnq/i.test(k)) })));
    await page.close();
  }
  assert.deepEqual(views[0], views[1]);
  assert.deepEqual(views[0].names, []);
});

test("a site that is never remembered loses what was kept, and everything can be erased", async () => {
  const page = await visit(at("/terms"));
  assert.ok((await onPanel(page)).page.last > 0);
  await b.host(home, "memory_rule", { site: "terms.example", rule: "never" });
  const now = await onPanel(page);
  assert.deepEqual([now.page.left, now.page.last], ["never", null]);
  assert.equal(await badgeOf(page), "");
  await b.host(home, "memory_rule", { site: "terms.example", rule: null });
  assert.equal((await onPanel(page)).page.left, null);
  await page.close();
  await b.host(home, "memory_wipe");
  assert.equal((await b.send(home, { action: "memory" })).ok.pages, 0);
  assert.ok(!readFileSync(join(b.tmp, "data/memory.fnq")).toString("latin1").includes("Terms of use"));
});

test("turned off, the script is gone from new pages and says nothing on old ones", async () => {
  const page = await b.open(at("/other"));
  assert.equal((await b.send(home, { action: "memory_turn", on: false })).error, undefined);
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(await newsOf(page), undefined);
  assert.equal((await b.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts({ ids: ["memory"] }))).length, 0);
});
