/** Clear sight: all sites in the look that suits the person's eyes, how it is found, and clean reading. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const LONG = "A long paragraph with enough words to count as something that is read, not as the label of a button. ".repeat(3);
const PAGES = {
  "/light": `<title>Light page</title><style>body{background:#fff;color:#222;font:15px/20px Arial} .card{background:#f2f2f2} .faint{color:#888} a{color:#0645ad}
    .slow{background:#fff;color:#111;transition:all 3s} .icon{font-family:"Material Icons"} .tri{width:0;height:0;border:8px solid transparent;border-top-color:#333}
    .dark{background:#111;color:#fff} .late{background:#fffbe0} 
    .fade{position:relative} .fade::after{content:"";position:absolute;inset:0;background:linear-gradient(transparent,#fff)} .solid::before{content:"!";background:#fff;color:#222} .big{font-size:30px;font-weight:800}</style>
    <nav><a href="/x">Menu</a></nav><main><h1 class="big">Light page</h1><p id="p">${LONG}<a id="a" href="/light_(two)">link</a></p><div class="card" id="card">Card <b id="b">bold</b></div>
    <p class="faint" id="faint">Faint words</p><div class="slow" id="slow">Slow words</div><i class="icon" id="icon">home</i><div class="tri" id="tri"></div>
    <img id="img" alt="A cat" width="80" height="80" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">
    <div class="fade" id="fade">Fading words</div><div class="solid" id="solid">Sign</div><div class="dark" id="dark">White on black<span id="stroke" style="display:block;width:20px;height:2px;background:#fff"></span></div><div contenteditable id="edit"><p>Dear friend</p></div><div id="shadow"></div><script>window.ran = 1;
    document.getElementById("shadow").attachShadow({ mode: "closed" }).innerHTML = '<style>p{color:#333;background:#eee}</style><p>In the shadow</p>';</script></main>`,
  "/dark": `<title>Dark page</title><style>body{background:#121212;color:#ddd;font:16px Arial}.card{background:#222}</style><p id="p">Words</p><div class="card" id="card">Card</div>`,
};
let b, home;
before(async () => {
  b = await start({ answer: (path) => `<!doctype html><html lang="en">${PAGES[path] ?? "<title>Other</title>"}`, manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; } });
  home = await b.open(url("newtab.html"));
});
after(() => b?.stop());

const text = (key, ...v) => home.evaluate(([k, x]) => chrome.i18n.getMessage(k, x), [key, v]);
const act = async (action, more = {}) => { const r = await b.send(home, { action, ...more }); assert.equal(r.error, undefined, JSON.stringify(r.error)); return r.ok; };
const LOOK = { paper: "navy", weight: 600, size: 1.3, ink: "bright", gap: 0.05, lead: 1.9, face: "sans" };
/** Computed values, with colors as red, green and blue. */
const css = (page, id, ...names) => page.evaluate(([i, all]) => {
  const pen = new OffscreenCanvas(1, 1).getContext("2d");
  const style = getComputedStyle(document.getElementById(i));
  return Object.fromEntries(all.map((n) => { if (!/color/i.test(n)) return [n, style[n]]; pen.clearRect(0, 0, 1, 1); pen.fillStyle = style[n]; pen.fillRect(0, 0, 1, 1); return [n, [...pen.getImageData(0, 0, 1, 1).data]]; }));
}, [id, names]);
const light = ([r, g, b]) => [r, g, b].map((v) => (v /= 255, v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
const contrast = (x, y) => { const [hi, lo] = [light(x), light(y)].sort((p, q) => q - p); return (hi + .05) / (lo + .05); };
const mark = (page, id) => page.evaluate((i) => document.getElementById(i)?.getAttribute("data-fnq-eyes"), id);
const marks = (page) => page.evaluate(() => document.querySelectorAll("[data-fnq-eyes]").length);
const NAVY = [13, 16, 33, 255];
const body = (page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const worn = (page) => until(async () => (await mark(page, "p"))?.includes("c-"), "the page has the look");
const press = (page, key) => page.keyboard.press(`Control+Shift+${key}`);

test("turning it on for the first time opens the finding page, and what is found is kept", async () => {
  const [page] = await Promise.all([b.context.waitForEvent("page"), options(home, "eyes", flip)]);
  await page.waitForURL(url("eyes.html"));
  await page.locator("#pair .sample").first().waitFor();
  assert.equal((await act("eyes")).on, true);
  assert.equal(await page.locator("#pair .sample").count(), 2);
  await page.keyboard.press("ArrowRight"); // black instead of navy
  for (let i = 0; i < 30 && await page.locator("#find").isVisible(); i++) await page.keyboard.press("ArrowDown");
  await page.locator("#done").waitFor();
  const line = (name) => page.getByRole("group", { name });
  assert.equal(await line(await text("sight_paper")).getByRole("button", { pressed: true }).innerText(), await text("paper_black"));
  await line(await text("sight_weight")).getByRole("button", { name: "700" }).click();
  assert.equal(await page.locator("#sample .sample").evaluate((e) => getComputedStyle(e).fontWeight), "700");
  await line(await text("eyesFor")).getByRole("button", { name: await text("eyes_without") }).click();
  await page.locator("#save").click();
  await until(async () => (await act("eyes")).looks.without?.weight === 700, "it is saved");
  const { use, looks } = await act("eyes");
  assert.equal(use, "without");
  assert.equal(looks.without.paper, "black");
  assert.equal(looks.with, undefined);
  await page.close();
});

test("a light page becomes dark, with heavier, larger and clear letters", async () => {
  await act("eyes_save", { use: "with", look: LOOK });
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  const p = await css(page, "p", "color", "fontWeight", "fontSize", "letterSpacing", "lineHeight");
  assert.equal(await body(page), "rgb(13, 16, 33)");
  assert.equal(p.fontWeight, "600");
  assert.equal(parseFloat(p.fontSize), 19.5);
  assert.ok(Math.abs(parseFloat(p.letterSpacing) - .975) < .01, p.letterSpacing);
  assert.ok(Math.abs(parseFloat(p.lineHeight) - 19.5 * 1.9) < .1, p.lineHeight);
  assert.ok(contrast(p.color, NAVY) > 12);
  const card = await css(page, "card", "color", "backgroundColor");
  assert.ok(light(card.backgroundColor) < .05 && light(card.backgroundColor) > light(NAVY), "a box can still be told from the page");
  assert.ok(contrast(card.color, card.backgroundColor) > 9);
  for (const id of ["faint", "a"]) assert.ok(contrast((await css(page, id, "color")).color, NAVY) > 7, id);
  const dark = await css(page, "dark", "color", "backgroundColor");
  assert.ok(contrast(dark.color, dark.backgroundColor) > 7);
  assert.ok(contrast((await css(page, "stroke", "backgroundColor")).backgroundColor, dark.backgroundColor) > 7, "a drawn line can be seen");
  assert.equal((await css(page, "b", "fontWeight")).fontWeight, "700", "bold stays bold");
  const icon = await css(page, "icon", "fontWeight", "letterSpacing", "fontSize");
  assert.deepEqual(icon, { fontWeight: "400", letterSpacing: "normal", fontSize: "15px" }, "icons keep their form");
  assert.equal((await css(page, "tri", "borderLeftColor")).borderLeftColor[3], 0, "a drawn corner stays one");
  const after = (id, pseudo) => page.evaluate(([i, p]) => { const s = getComputedStyle(document.getElementById(i), p); return [s.backgroundImage, s.backgroundColor]; }, [id, pseudo]);
  const [veil] = await after("fade", "::after");
  assert.match(veil, /^linear-gradient\(oklch\(0\.\d+ [\d.]+ \d+ \/ 0\), oklch\(0\.1\d* /, "a veil fades into our background");
  assert.match(await after("solid", "::before").then((v) => v[1]), /^oklch\(0\.[12]/);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(13, 16, 33)");
  assert.equal((await css(page, "img", "filter")).filter, "none");
  await page.close();
});

test("the colors of the page are read, not those on their way", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  const first = await mark(page, "slow");
  assert.match(first, /b-ffffff14-9/);
  for (let i = 0; i < 3; i++) { await page.evaluate((n) => { document.getElementById("slow").className = `slow x${n}`; }, i); await page.waitForTimeout(250); }
  assert.equal(await mark(page, "slow"), first);
  await page.close();
});

test("a dark page stays dark and readable", async () => {
  const page = await b.open(`${b.base}/dark`);
  await worn(page);
  assert.equal(await body(page), "rgb(13, 16, 33)");
  const card = await css(page, "card", "color", "backgroundColor");
  assert.ok(light(card.backgroundColor) < .05);
  assert.ok(contrast(card.color, card.backgroundColor) > 9);
  await page.close();
});

test("what comes later gets the look, also when the page throws our rules out", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  await page.evaluate(() => { document.adoptedStyleSheets = []; const p = document.createElement("p"); p.id = "new"; p.className = "late"; p.textContent = "New words"; document.querySelector("main").append(p); });
  await until(async () => (await css(page, "new", "fontWeight")).fontWeight === "600", "new words are heavy");
  const now = await css(page, "new", "color", "backgroundColor");
  assert.ok(contrast(now.color, now.backgroundColor) > 7);
  // What comes into letters that are larger already must not grow twice.
  await page.evaluate(() => { const s = document.createElement("small"); s.id = "small"; s.textContent = "Small words"; document.getElementById("p").append(s); const b = document.createElement("span"); b.id = "same"; b.textContent = "Same words"; document.getElementById("p").append(b); });
  await until(async () => await mark(page, "small") !== null, "small words are read");
  assert.deepEqual([await css(page, "small", "fontSize"), await css(page, "same", "fontSize")].map((s) => parseFloat(s.fontSize)), [16.25, 19.5]);
  await page.evaluate(() => { document.getElementById("slow").className = "slow late"; });
  await until(async () => /b-ff\w*-9/.test(await mark(page, "slow")) && !(await mark(page, "slow")).includes("b-ffffff"), "a changed box is read with the colors of the page");
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-fnq-eyes-still]").length), 0);
  await page.evaluate(() => { document.getElementById("card").className = "dark"; });
  await until(async () => /b-0f0f0f|b-141414/.test(await mark(page, "card")), "another class is read again");
  await page.close();
});

test("a text that is being written gets no marks inside", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  await until(async () => await mark(page, "edit") === "e", "the field has the look");
  await page.locator("#edit").pressSequentially("More ");
  await page.waitForTimeout(400);
  assert.ok(!(await page.evaluate(() => document.getElementById("edit").innerHTML)).includes("fnq"));
  assert.ok(contrast((await css(page, "edit", "color")).color, NAVY) > 9);
  await page.close();
});

test("another look applies at once, and a site can keep its own", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  await act("eyes_use", { use: "without" });
  await until(async () => (await css(page, "p", "fontWeight")).fontWeight === "700", "the other look");
  assert.equal(await body(page), "rgb(0, 0, 0)");
  await act("eyes_use", { use: "with" });
  await press(page, "E");
  await until(async () => await marks(page) === 0, "the site has its own look");
  assert.equal((await css(page, "p", "fontSize")).fontSize, "15px");
  assert.deepEqual((await act("eyes")).hidden, ["127.0.0.1"]);
  await press(page, "E");
  await worn(page);
  assert.deepEqual((await act("eyes")).hidden, []);
  await page.close();
});

test("clean reading shows only the text, in the look, and goes back", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  const [clean] = await Promise.all([b.context.waitForEvent("page"), press(page, "R")]);
  await clean.waitForURL(url("clear.html"));
  await clean.getByRole("heading", { name: "Light page" }).waitFor();
  assert.equal(await clean.title(), "Light page");
  assert.equal(await clean.locator("main :is(h1, h3)").count(), 1, "the title stands there once");
  const seen = await clean.locator("main").innerText();
  assert.ok(seen.includes(LONG.trim()) && !seen.includes("Menu") && !seen.includes("A cat"), seen);
  assert.equal(await clean.locator("main a", { hasText: "link" }).getAttribute("href"), `${b.base}/light_%28two%29`);
  assert.ok(!seen.includes("link)"), "the end of an address does not leak into the text");
  assert.equal(await clean.locator("main img, main script").count(), 0);
  assert.deepEqual(await clean.locator("main").evaluate((e) => { const s = getComputedStyle(e); return [s.fontWeight, getComputedStyle(document.body).backgroundColor]; }), ["600", "rgb(13, 16, 33)"]);
  const kept = () => home.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("clear:")).length);
  assert.equal(await kept(), 1);
  await Promise.all([clean.waitForEvent("close"), clean.keyboard.press("Escape").catch(() => {})]);
  await until(async () => await kept() === 0, "the text is gone from memory");
  assert.equal(await page.evaluate(() => window.ran), 1, "the page itself was not loaded anew");
  await page.close();
});

test("turned off, nothing of it is left on a page", async () => {
  const page = await b.open(`${b.base}/light`);
  await worn(page);
  await options(home, "eyes", flip);
  await until(async () => await marks(page) === 0, "no marks");
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
  await page.close();
});

test("a book can have heavy letters on black", async () => {
  await home.evaluate(() => chrome.storage.local.set({ bookLook: { weight: 700, theme: "black" } }));
  const page = await b.open(url("eyes.html")); // any page of fnq that may load the styles of the reader
  await page.evaluate(async () => {
    for (const href of ["ui.css", "book.css"]) await new Promise((r) => { const l = document.createElement("link"); Object.assign(l, { rel: "stylesheet", href, onload: r }); document.head.append(l); });
    const { loadLook, viewLook } = await import("/lib/book/looks.js");
    document.body.innerHTML = '<div id="view" class="text"><div class="flow"><h2 id="h">Title</h2><p id="p">Words</p></div></div>';
    document.body.dataset.theme = (await loadLook()).theme;
    for (const [k, v] of Object.entries({ size: "19px", lead: 1.6, face: "serif", weight: viewLook().weight })) document.querySelector(".flow").style.setProperty(`--${k}`, v);
  });
  assert.equal((await css(page, "p", "fontWeight")).fontWeight, "700");
  assert.equal((await css(page, "h", "fontWeight")).fontWeight, "700");
  assert.deepEqual((await css(page, "view", "backgroundColor")).backgroundColor, [0, 0, 0, 255]);
  await page.close();
});
