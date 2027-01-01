/** Pointing at blocks of made-up sites, and whether they stay as the owner wants them when the site changes. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const TEXT = "Gardens grow slowly, and nobody can hurry them along, however much one would like to see the first leaves of the year. ";
let load = 0;
/** Another class name on every load, as many builders make them. */
const c = (name) => `x${((load * 7919 + name.length * 104729 + name.charCodeAt(0) * 31) % 46655 + 46656).toString(36)}q${load}z`;
/** Counts the frames in which something could be seen that should not. Sizes are told last of all before the browser paints. */
const WATCH = `<script>window.seen = 0; window.frames_ = 0; {
  const probe = document.createElement("i"); probe.style.cssText = "position:fixed;height:1px;width:1px;left:-9px"; document.documentElement.append(probe);
  new ResizeObserver(() => { frames_++; const e = window.find?.(); if (e && e.getBoundingClientRect().height && getComputedStyle(document.documentElement).opacity !== "0" && getComputedStyle(e).visibility !== "hidden") seen++; }).observe(probe);
  (function tick() { probe.style.width = 1 + frames_ % 2 + "px"; requestAnimationFrame(tick); })(); }</script>`;
const box = (title, word, wrap = (s) => s) => wrap(`<div class="${c("box")}"><div class="${c("head")}"><h3 class="${c("title")}">${title}</h3></div><ul class="${c("list")}">${[1, 2, 3].map((i) => `<li class="${c("item")}"><a href="/story/${word}-${load}-${i}">${word} headline number ${load}${i} of the day</a></li>`).join("")}</ul></div>`);
const pages = {
  // Nothing on it keeps its class names. From the third load on the site has been rebuilt a little.
  news: (path) => `<!doctype html><meta charset="utf-8"><title>News</title><style>body{margin:0;font:16px sans-serif}.row{display:flex;gap:20px;width:1100px;margin:auto}article{width:640px}aside{width:340px}</style>${WATCH}
    <script>window.find = () => [...document.querySelectorAll("h3")].find((h) => h.textContent.startsWith("Читают"))?.parentElement.parentElement;</script>
    <header class="${c("top")}"><nav class="${c("nav")}"><a href="/">Home</a> <a href="/politics">Politics</a> <a href="/login">Sign in</a></nav></header>
    <div class="row"><article class="${c("art")}"><h1>Story ${path}</h1>${`<p>${TEXT.repeat(3)}</p>`.repeat(8)}</article>
    <aside class="${c("side")}">${load > 2 ? `<div class="${c("banner")}">New here</div>` : ""}${box("Читают сейчас", "read", load > 2 ? (s) => `<div class="${c("wrap")}">${s}</div>` : undefined)}${box("Выбор редакции", "best")}</aside></div>
    <footer class="${c("foot")}">Read now: <a href="/now">Читают сейчас</a></footer>`,
  feed: () => `<!doctype html><title>Feed</title><style>body{margin:0;font:16px sans-serif}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.card{height:120px;background:#ddd}</style>${WATCH}
    <script>window.find = () => [...document.querySelectorAll(".card")].find((e) => e.querySelector("a[href^='/shorts/']") && e.getBoundingClientRect().height);
      const card = (i) => { const short = i % 4 === 1; return '<div class="card"><a href="' + (short ? "/shorts/" : "/watch/") + 'v' + i + '"><img alt=""><span>Film ' + i + '</span></a><p>Author ' + i + '</p></div>'; };
      window.more = (from, n) => { const t = document.createElement("template"); t.innerHTML = Array.from({ length: n }, (_, i) => card(from + i)).join(""); document.querySelector(".grid").append(t.content); };</script>
    <nav><a href="/">Home</a></nav><main><div class="grid"></div></main><script>more(0, 16);</script>`,
  shadow: () => `<!doctype html><title>Shadow</title><body><news-app></news-app><p>${TEXT}</p>${WATCH}<script>
    window.find = () => window.inner?.querySelector("aside");
    setTimeout(() => customElements.define("news-app", class extends HTMLElement { constructor() { super(); const root = window.inner = this.attachShadow({ mode: "closed" });
      root.innerHTML = '<style>aside{display:block!important;width:300px}</style><section><aside><h2>Popular today</h2><p>One</p><p>Two</p></aside><div>Rest of the application</div></section>'; } }), 250);</script>`,
  plain: () => `<!doctype html><title>Plain</title><body><div>${[1, 2, 3].map((i) => `<div><p>${load}${i} ${TEXT}</p></div>`).join("")}</div>`,
  app: () => `<!doctype html><title>App</title><body><nav><a href="/app/a">A</a></nav><main id="view"></main><script>
    window.show = () => { document.querySelector("#view").innerHTML = location.pathname === "/app/list" ? '<section id="offers"><h2>Offers</h2><p>Buy something</p></section><p>List</p>' : '<section id="offers"><h2>Offers</h2><p>Buy something else</p></section><p>Other</p>'; };
    window.go = (path) => { history.pushState(null, "", path); show(); }; show();</script>`,
  whole: () => `<!doctype html><title>Whole</title><style>body{margin:0;font:16px sans-serif}.bar{position:sticky;top:0;height:50px;background:#eee}.col{width:900px;margin:0 auto}@keyframes spin{to{rotate:1turn}}.spin{width:50px;height:50px;background:red;animation:spin 1s linear infinite}</style>
    <div class="bar"><nav>Menu</nav></div><div class="col">${`<p>${TEXT.repeat(4)}</p>`.repeat(20)}</div><div class="spin"></div><video muted autoplay loop src="/clip"></video>`,
};
const answer = (path) => { load++; const [name] = path.split(/[/?]/).filter(Boolean); return (pages[name] ?? (() => "<!doctype html><title>Page</title>"))(path); };

let b, home, slow;
before(async () => {
  b = await start({
    answer,
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      // Closed elements stay closed in real life. Here they have to be found and clicked.
      const file = `${ext}/reshape/point.js`;
      const code = readFileSync(file, "utf8");
      assert.match(code, /mode: "closed"/);
      writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"'));
    },
  });
  home = await b.open(url("newtab.html"));
});
/** What a failed test leaves behind must not trouble the next one. */
afterEach(async (t) => { if (t.name.startsWith("a block is hidden forever")) return; await wipe(); for (const page of b.context.pages()) if (page !== home && page.url() !== "about:blank") await page.close(); });
after(async () => { slow?.close(); await b?.stop(); });

const shot = async (page, name) => { if (process.env.FNQ_SHOTS) { mkdirSync(process.env.FNQ_SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.FNQ_SHOTS, `${name}.png`) }); } };
const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const act = async (action, fields = {}) => { const answered = await b.send(home, { action, ...fields }); assert.equal(answered.error, undefined, JSON.stringify(answered.error)); return answered.ok; };
const rules = async () => (await act("reshape_all")).rules;
const wipe = async () => { const all = await rules(); if (all.length) await act("reshape_remove", { ids: all.map((r) => r.id) }); };
const tabOf = async (page) => { await page.bringToFront(); return b.worker.evaluate(async () => (await chrome.tabs.query({ active: true })).find((t) => t.url.startsWith("http"))?.id); };
const card = (page) => page.locator("fnq-reshape .card");
const press = async (page, key, ...values) => card(page).getByRole("button", { name: await text(key, ...values) }).click();
/** Starts pointing and clicks on the middle of an element, whatever the shield above it is. */
async function pick(page, find, { start: begin = true } = {}) {
  if (begin) await act("reshape_point", { tabId: await tabOf(page) });
  await page.locator("fnq-reshape .hint").waitFor();
  const { x, y } = await page.evaluate(find);
  await page.mouse.move(x, y, { steps: 3 });
  await page.locator("fnq-reshape .frame").waitFor();
  await page.mouse.click(x, y);
}
const middle = (selector) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
const boxOf = `(() => { const e = window.find(); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 3 }; })()`;
const keep = async (page) => { await press(page, "reshapeKeep"); await until(async () => (await card(page).textContent()).includes(await text("reshapeKept")), "it is kept"); };
const height = (page, find = "window.find()") => page.evaluate(`${find}?.getBoundingClientRect().height ?? 0`);
const found = (page) => until(() => page.evaluate(() => Boolean(window.find())), "the block is in the page");
const quiet = (page) => page.waitForTimeout(150);

test("a block is hidden forever, although the site gives it other class names on every load", async () => {
  const page = await b.open(`${b.base}/news/1`);
  assert.ok(await height(page) > 50);
  await pick(page, boxOf);
  await shot(page, "choose");
  assert.equal(await card(page).locator("h2").innerText(), "Читают сейчас");
  await press(page, "reshapeHide");
  assert.equal(await card(page).getByRole("status").innerText(), await text("reshapeHits", 1));
  assert.equal(await card(page).getByRole("alert").count(), 0);
  assert.equal(await height(page), 0, "one sees at once what happens");
  await shot(page, "offer");
  assert.equal((await rules()).length, 0, "nothing is kept before the answer");
  await keep(page);
  assert.equal((await rules()).length, 1);
  assert.equal((await rules())[0].name, "Читают сейчас");
  // Later the site has other class names, other headlines, a new wrapper and a banner above.
  for (let i = 0; i < 4; i++) {
    await page.goto(`${b.base}/news/${i + 2}`);
    await found(page);
    await quiet(page);
    assert.equal(await height(page), 0, `load ${i}`);
    assert.equal(await page.evaluate(() => window.seen), 0, "it does not flash");
    const others = await page.evaluate(() => ["h1", "nav", "footer a", "h3"].map((s) => [...document.querySelectorAll(s)].at(-1).getBoundingClientRect().height > 0));
    assert.deepEqual(others, [true, true, true, true], "the block next to it, the menu and a link with the same words stay");
  }
  await page.close();
});

test("it can be switched, shown as it is for now, removed and brought back", async () => {
  const page = await b.open(`${b.base}/news/9`);
  const tabId = await tabOf(page);
  const [{ id }] = await rules();
  await until(async () => await height(page) === 0, "hidden");
  await act("reshape_turn", { ids: [id], on: false });
  await until(async () => await height(page) > 0, "off");
  await act("reshape_turn", { ids: [id], on: true });
  await until(async () => await height(page) === 0, "on again");
  assert.equal((await act("reshape", { tabId })).page.rules[0].count, 1);
  await act("reshape_original", { tabId, on: true });
  assert.ok(await height(page) > 0);
  await act("reshape_original", { tabId, on: false });
  assert.equal(await height(page), 0);
  await wipe();
  await until(async () => await height(page) > 0, "removed");
  assert.deepEqual(await b.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts({ ids: ["reshape"] })), [], "no script is left on the site");
  await page.close();
});

test("everything like it goes, also what the site adds later, and its neighbors stay", async () => {
  const page = await b.open(`${b.base}/feed`);
  await pick(page, middle(".card a[href^='/shorts/']"));
  // The link is smaller than the card, so the block may have to be made larger first.
  for (let i = 0; i < 4 && !/4/.test(await card(page).innerText()); i++) await press(page, "reshapeWider");
  await press(page, "reshapeHideLike");
  assert.equal(await card(page).getByRole("status").innerText(), await text("reshapeHits", 4));
  await shot(page, "like");
  await keep(page);
  const count = () => page.evaluate(() => { const all = [...document.querySelectorAll(".card")]; const shown = all.filter((e) => e.getBoundingClientRect().height); return [all.length, shown.length, shown.filter((e) => e.querySelector("a[href^='/shorts/']")).length]; });
  assert.deepEqual(await count(), [16, 12, 0]);
  await page.evaluate(() => { window.seen = 0; });
  for (let i = 1; i < 6; i++) { await page.evaluate((n) => window.more(n * 16, 16), i); await page.waitForTimeout(40); }
  assert.deepEqual(await count(), [96, 72, 0]);
  assert.equal(await page.evaluate(() => window.seen), 0, "what is added does not flash");
  // The site uses an element anew for something else, and the other way round.
  await page.evaluate(() => { const a = document.querySelectorAll(".card a"); a[1].setAttribute("href", "/watch/other"); a[2].setAttribute("href", "/shorts/other"); });
  await quiet(page);
  assert.ok(await height(page, `document.querySelectorAll(".card")[1]`) > 0, "a film again");
  await wipe();
  await page.close();
});

test("blocks in closed shadow trees that come late are found, and do not flash", async () => {
  const page = await b.open(`${b.base}/shadow`);
  await found(page);
  await pick(page, boxOf);
  assert.equal(await card(page).locator("h2").innerText(), "Popular today");
  await press(page, "reshapeHide");
  assert.equal(await height(page), 0, "stronger than what the page calls important");
  await keep(page);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await found(page);
    await quiet(page);
    assert.equal(await height(page), 0);
    assert.equal(await page.evaluate(() => window.seen), 0);
  }
  await wipe();
  await page.close();
});

test("a block without any name is held by its place, and fnq says so", async () => {
  const page = await b.open(`${b.base}/plain`);
  await pick(page, middle("div > div:nth-child(2)"));
  await press(page, "reshapeHide");
  assert.ok((await card(page).innerText()).includes(await text("reshapeByPlace")));
  await keep(page);
  await page.reload();
  await until(async () => (await page.locator("div > div").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height > 0).join())) === "true,false,true", "only the second one");
  await wipe();
  await page.close();
});

test("keys and the wheel make the block wider and narrower, and Escape goes back step by step", async () => {
  const page = await b.open(`${b.base}/news/1`);
  await act("reshape_point", { tabId: await tabOf(page) });
  await page.locator("fnq-reshape .hint").waitFor();
  const { x, y } = await page.evaluate(boxOf);
  await page.mouse.move(x, y);
  const frame = page.locator("fnq-reshape .frame");
  const size = async () => { await page.waitForTimeout(60); const f = await frame.boundingBox(); return f.width * f.height; };
  const first = await size();
  await shot(page, "aim");
  await page.keyboard.press("ArrowUp");
  await until(async () => await size() > first, "wider");
  await page.keyboard.press("ArrowDown");
  await until(async () => await size() === first, "as before");
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -60);
  await until(async () => await size() > first, "the wheel makes it wider");
  await page.keyboard.up("Alt");
  const [before, , ] = await page.evaluate(() => [scrollY]);
  await page.mouse.wheel(0, 200);
  await until(async () => await page.evaluate(() => scrollY) > before, "without the key the page scrolls");
  // The page hears nothing of the click.
  await page.evaluate(() => { window.clicks = 0; for (const name of ["click", "pointerdown", "mousedown"]) document.addEventListener(name, () => { window.clicks++; }, true); });
  await page.mouse.click(x, y - 60);
  await card(page).locator(".act").first().waitFor();
  assert.equal(await page.evaluate(() => window.clicks), 0);
  await press(page, "reshapeDim");
  await page.keyboard.press("Escape");
  await card(page).locator(".act").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator("fnq-reshape .hint").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("fnq-reshape").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-fnq-reshape]").length), 0, "nothing stays behind");
  assert.equal((await rules()).length, 0);
  await page.close();
});

test("it warns before the only menu, the way to sign in, or most of the page is gone", async () => {
  const page = await b.open(`${b.base}/news/1`);
  await pick(page, middle("nav"));
  await press(page, "reshapeHide");
  const warned = async () => (await card(page).getByRole("alert").allInnerTexts()).join();
  assert.ok((await warned()).includes(await text("reshapeOnlyMenu")));
  assert.ok((await warned()).includes(await text("reshapeOnlyLogin")));
  await shot(page, "warning");
  assert.equal(await card(page).getByRole("button", { name: await text("reshapeKeep"), exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await pick(page, middle("article"), { start: false });
  while (!await card(page).getByRole("button", { name: await text("reshapeWider") }).isDisabled()) await press(page, "reshapeWider");
  await press(page, "reshapeHide");
  assert.ok((await warned()).includes(await text("reshapeMost")));
  await press(page, "cancel");
  await page.close();
});

test("the other changes do what they say, and can be undone right away", async () => {
  const page = await b.open(`${b.base}/news/1`);
  const box = () => page.evaluate(() => { const r = window.find().getBoundingClientRect(); let opacity = 1; for (let e = window.find(); e; e = e.parentElement) opacity *= getComputedStyle(e).opacity; return { width: r.width, height: r.height, top: r.top, opacity }; }); // a wrapper with the same outline may carry the change
  await pick(page, boxOf);
  const before = await box();
  await press(page, "reshapeLarger");
  await press(page, "reshapeLarger");
  assert.equal(await card(page).locator("output").innerText(), "120%");
  assert.ok((await box()).height > before.height * 1.1);
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-fnq-reshape]").length), 1, "nothing around it is meant as well");
  await press(page, "back");
  await press(page, "reshapeDim");
  await page.mouse.move(5, 400);
  await until(async () => (await box()).opacity < .2, "dim");
  await press(page, "back");
  await press(page, "reshapePin");
  await page.evaluate(() => scrollTo(0, 400));
  await until(async () => Math.abs(await page.evaluate(() => window.find().closest("[data-fnq-reshape*=pin]")?.getBoundingClientRect().top ?? 99)) < 2, "it stays at the top");
  assert.ok(await page.evaluate(() => scrollY) > 60, "although the page has moved");
  await shot(page, "pin");
  await keep(page);
  assert.equal((await rules())[0].change.kind, "pin");
  await press(page, "undo");
  await page.locator("fnq-reshape").waitFor({ state: "detached" });
  assert.deepEqual(await rules(), []);
  await page.evaluate(() => scrollTo(0, 0));
  await until(async () => (await box()).top > 20, "back in its place");
  await pick(page, middle("article p"));
  while (await card(page).locator("h2").innerText() !== "Story /news/1") await press(page, "reshapeWider");
  await page.evaluate(() => { document.querySelector("aside").style.display = "none"; });
  await press(page, "reshapeWide");
  assert.ok(await page.evaluate(() => document.querySelector("article").getBoundingClientRect().width) > 700);
  await press(page, "cancel");
  assert.equal(await page.evaluate(() => document.querySelector("article").getBoundingClientRect().width), 640);
  await page.close();
});

test("a rule can hold for one page or a kind of pages, also where the address changes without loading", async () => {
  const page = await b.open(`${b.base}/app/list`);
  const shown = () => height(page, `document.querySelector("#offers")`);
  await pick(page, middle("#offers p"));
  while (await card(page).locator("h2").innerText() !== "Offers") await press(page, "reshapeWider");
  await press(page, "reshapeHide");
  await card(page).getByText(await text("reshapePage")).click();
  await keep(page);
  assert.equal(await shown(), 0);
  await page.evaluate(() => window.go("/app/other"));
  await until(async () => await shown() > 0, "another page");
  await page.evaluate(() => window.go("/app/list"));
  assert.equal(await shown(), 0, "and back");
  await wipe();
  const news = await b.open(`${b.base}/news/story-2026-1`);
  await pick(news, boxOf);
  await press(news, "reshapeHide");
  await card(news).getByText(await text("reshapeKind", "/news/…")).click();
  await keep(news);
  await news.goto(`${b.base}/news/story-2026-2`);
  await found(news);
  assert.equal(await height(news), 0);
  await news.goto(`${b.base}/news`);
  await found(news);
  assert.ok(await height(news) > 0);
  await wipe();
  await news.close();
  await page.close();
});

test("a rule that finds nothing any more is marked, and its block can be pointed at again", async () => {
  const page = await b.open(`${b.base}/app/list`);
  await pick(page, middle("#offers p"));
  while (await card(page).locator("h2").innerText() !== "Offers") await press(page, "reshapeWider");
  await press(page, "reshapeHide");
  await keep(page);
  const [{ id }] = await rules();
  const say = (ids, name) => b.worker.evaluate(async ([list, key, address]) => {
    const [tab] = await chrome.tabs.query({ url: address });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [list, key], func: (l, k) => chrome.runtime.sendMessage({ reshape: "report", found: [], missed: [], [k]: l }) });
  }, [ids, name, `${b.base}/app/list`]);
  await say([id], "found");
  assert.equal((await rules())[0].seen?.length, 10);
  for (let i = 0; i < 3; i++) { assert.equal((await rules())[0].lost, false); await say([id], "missed"); }
  assert.equal((await rules())[0].lost, true);
  // The site has renamed everything.
  await page.evaluate(() => { document.querySelector("#view").innerHTML = '<div id="deals"><h2>Bargains</h2><p>Buy a thing</p></div>'; });
  const panel = await b.open(url("panel.html"));
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#reshape").click());
  await until(async () => (await panel.locator("#reshape-sheet").textContent()).includes(await text("reshapeLost")), "the panel says so");
  await panel.getByRole("button", { name: await text("reshapeAgain") }).evaluate((e) => e.click());
  await pick(page, middle("#deals p"), { start: false });
  await keep(page);
  const [now] = await rules();
  assert.deepEqual([now.id, now.lost, now.name, now.change.kind], [id, false, "Bargains", "hide"]);
  assert.equal(await height(page, `document.querySelector("#deals")`), 0);
  await wipe();
  await panel.close();
  await page.close();
});

test("width and size of the text and calm hold for the whole site", async () => {
  const page = await b.open(`${b.base}/whole`);
  const site = "127.0.0.1";
  const width = () => page.evaluate(() => document.querySelector(".col").getBoundingClientRect().width);
  await act("reshape_whole", { site, kind: "column", change: { kind: "column", px: 640 } });
  await until(async () => await width() === 640, "narrow");
  await act("reshape_whole", { site, kind: "column", change: { kind: "column", px: 1120 } });
  await until(async () => await width() === 1120, "wide");
  await act("reshape_whole", { site, kind: "font", change: { kind: "font", percent: 130 } });
  await until(() => page.evaluate(() => getComputedStyle(document.documentElement).zoom === "1.3"), "larger");
  await act("reshape_whole", { site, kind: "font", change: null });
  await act("reshape_whole", { site, kind: "calm", change: { kind: "calm" } });
  await until(() => page.evaluate(() => document.querySelector(".spin").getAnimations().length === 0), "no animation");
  await page.evaluate(() => scrollTo(0, 600));
  await until(() => page.evaluate(() => document.querySelector(".bar").getBoundingClientRect().bottom < 0), "the bar scrolls away");
  assert.equal((await rules()).length, 2, "one rule of each kind");
  await wipe();
  await until(async () => await width() === 900, "as before");
  await until(() => page.evaluate(() => document.querySelector(".bar").getBoundingClientRect().top === 0), "the bar is back");
  await page.close();
});

test("a page that arrives slowly does not show the block before its title is there", async () => {
  slow = createServer(async (req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    res.write(`<!doctype html><title>Slow</title>${WATCH}<script>window.find = () => document.querySelector(".popular");</script><p>${TEXT.repeat(20)}</p><section class="popular widget" style="min-height:100px">`);
    await wait(300);
    res.write(`<h2>Popular</h2>`);
    await wait(100);
    res.end(`<ul><li>One</li><li>Two</li></ul></section><section class="widget"><h2>Weather</h2><ul><li>Rain</li></ul></section>`);
  });
  await new Promise((r) => slow.listen(0, "127.0.0.1", r));
  const page = await b.open(`http://127.0.0.1:${slow.address().port}/`);
  await pick(page, boxOf);
  await press(page, "reshapeHide");
  await keep(page);
  await page.reload();
  assert.equal(await height(page), 0);
  assert.ok(await page.evaluate(() => window.frames_) > (process.env.CI ? 2 : 10)); // the computers of GitHub draw slowly
  assert.equal(await page.evaluate(() => window.seen), 0);
  assert.ok(await height(page, `document.querySelectorAll(".widget")[1]`) > 0);
  await wipe();
  await page.close();
});

test("neither a page nor a script in it can add or read rules, and a file may carry nothing unknown", async () => {
  const page = await b.open(`${b.base}/news/1`);
  const print = { many: false, tag: "aside", attrs: [], classes: [], starts: [], title: { text: "Offers", tag: "h2", up: 1 }, link: null, path: [], n: 0, shape: [], hosts: [] };
  const good = { site: "example.com", reach: { kind: "site" }, change: { kind: "hide" }, name: "Offers", on: true, ready: null, at: null, print };
  const tried = await b.worker.evaluate(async ([address, rule]) => {
    const [tab] = await chrome.tabs.query({ url: address });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [rule], func: async (r) => [
      await chrome.runtime.sendMessage({ reshape: "keep", rule: r }).catch(() => null), await chrome.runtime.sendMessage({ reshape: "undo" }).catch(() => null),
      await chrome.runtime.sendMessage({ action: "reshape_all" }).catch(() => null), await chrome.runtime.sendMessage({ reshape: "constructor" }).catch(() => null),
    ] });
    return result;
  }, [`${b.base}/news/1`, good]);
  assert.ok(tried.every((r) => !r || r.error), JSON.stringify(tried));
  assert.deepEqual(await rules(), []);

  const all = await b.open(url("reshape.html"));
  const put = async (value) => {
    await all.locator("#take").waitFor({ state: "detached" }); // the one before may still be closing
    await all.locator("#file").setInputFiles({ name: "rules.json", mimeType: "application/json", buffer: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)) });
  };
  const file = (...list) => ({ fnq: "reshape", version: 1, rules: list });
  const refused = async (value, what) => {
    await all.locator("#take").waitFor({ state: "detached" });
    await all.evaluate(() => document.querySelector(".toast")?.remove());
    await put(value);
    await Promise.race([all.locator("#take").waitFor(), all.locator(".toast.show").waitFor()]);
    if (await all.locator("#take").count()) await all.locator("#take").click();
    await until(async () => (await all.locator(".toast.show").textContent().catch(() => "")) === await text("error_reshape_file"), `refused: ${what}`);
    assert.deepEqual(await rules(), [], what);
  };
  await refused("{", "no JSON");
  await refused(file({ ...good, site: "*" }), "every site");
  await refused(file(good, { ...good, css: "body{background:url(//evil.example)}" }), "a field that nobody knows");
  await refused(file({ ...good, change: { kind: "css", text: "x" } }), "a change that nobody knows");
  await refused(file({ ...good, print: { ...print, attrs: [["onclick", "x"]] } }), "an attribute that runs");
  await refused(file({ ...good, print: { ...print, link: { start: "https://evil.example/", up: 1 } } }), "an address");
  await put(file(good, { ...good, name: "<img src=x onerror=alert(1)>" }));
  await all.locator("#take").waitFor();
  assert.equal(await all.locator("#incoming img").count(), 0);
  assert.ok((await all.locator("#incoming").innerText()).includes("example.com"));
  await shot(all, "incoming");
  await all.locator("#take").click();
  await until(async () => (await rules()).length === 2, "honest rules come in");
  await shot(all, "all");
  // What goes out can come in again.
  const download = all.waitForEvent("download");
  await all.locator("#export").click();
  const saved = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  assert.deepEqual(saved.rules.map((r) => r.name).sort(), ["<img src=x onerror=alert(1)>", "Offers"]);
  await wipe();
  await put(saved);
  await all.locator("#take").click();
  await until(async () => (await rules()).length === 2, "and back");
  await wipe();
  await all.close();
  await page.close();
});

test("the panel shows the rules of the site in front, and ready-made ones only as an offer", async () => {
  const page = await b.open(`${b.base}/news/1`);
  await pick(page, boxOf);
  await press(page, "reshapeHide");
  await keep(page);
  const panel = await b.open(url("panel.html"));
  await panel.setViewportSize({ width: 380, height: 800 });
  await page.bringToFront();
  const click = (locator) => locator.evaluate((e) => e.click()); // the panel stands next to the page in real life
  await click(panel.locator("#reshape"));
  const row = panel.locator("#reshape-sheet .rule");
  await until(async () => (await row.textContent()).includes(await text("reshapeFound", 1)), "it is at work");
  assert.equal(await panel.locator("#reshape-point").count(), 1, "one can point again");
  await shot(panel, "panel");
  await click(row.getByRole("switch"));
  await until(async () => await height(page) > 0, "off");
  await click(row.getByRole("switch"));
  await until(async () => await height(page) === 0, "on");
  await click(panel.locator("#reshape-original"));
  await until(async () => await height(page) > 0, "the original");
  await panel.locator("#reshape-original[aria-pressed=true]").waitFor({ state: "attached" });
  await click(panel.locator("#reshape-original"));
  await until(async () => await height(page) === 0, "back");
  await click(row.getByRole("button", { name: await text("remove", "Читают сейчас") }));
  await until(async () => (await rules()).length === 0, "removed");
  await panel.locator(".toast button").waitFor({ state: "attached" });
  await home.evaluate(() => chrome.runtime.sendMessage({ event: "reshape" }).catch(() => {}));
  await page.waitForTimeout(300);
  await click(panel.locator(".toast button")); // it outlives a new drawing
  await until(async () => (await rules()).length === 1 && await height(page) === 0, "undone");
  await wipe();
  const { offers } = await act("reshape_all");
  assert.ok(offers.some((o) => o.ready === "youtube-shorts"));
  await act("reshape_ready", { ready: "youtube-shorts" });
  assert.ok((await rules()).every((r) => r.site === "youtube.com" && r.ready === "youtube-shorts" && r.on));
  await wipe();
  await panel.close();
  await page.close();
});

test("its pictures are the ones of fnq", () => {
  const read = (file) => readFileSync(new URL(`../../extension/${file}`, import.meta.url), "utf8");
  const all = read("icons/ui.svg");
  const own = [...read("reshape/point.js").matchAll(/^  (\w+): '(<.+)',$/gm)];
  assert.ok(own.length >= 10);
  for (const [, name, shape] of own) assert.ok(all.includes(`<symbol id="${name}" viewBox="0 0 24 24">${shape}</symbol>`), name);
});
