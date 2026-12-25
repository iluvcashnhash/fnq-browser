/** The sky and the living logo of the new tab. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

let b, page;
const asked = [], problems = [];
const HOUR = 3_600_000;
const seen = (ago) => page.evaluate((ms) => (ms === null ? chrome.storage.local.remove("homeSeen") : chrome.storage.local.set({ homeSeen: Date.now() - ms })), ago);
const opening = (p) => p.locator(".mark").getAttribute("data-opening");
const outline = (p) => p.locator(".mark g > path").last().getAttribute("d");
/** The real stars of this minute: from hour to hour there are many more or fewer of them. */
const SKY = 50;
/** How many pixels of the sky shine. */
const lit = (p) => p.evaluate(() => {
  const canvas = document.querySelector("#stars");
  if (!canvas) return -1;
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 60) count++;
  return count;
});
const frames = (p) => p.evaluate(() => window.framesAsked);
async function fresh() {
  const p = await b.context.newPage();
  p.on("pageerror", (e) => problems.push(e.message));
  p.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(b.base)) asked.push(r.url()); });
  await p.setViewportSize({ width: 1360, height: 860 });
  await p.goto(url("newtab.html"));
  return p;
}
const calm = (p) => until(async () => { const one = await frames(p); await p.waitForTimeout(700); return await frames(p) - one <= 1; }, "it comes to rest");

before(async () => {
  b = await start({ answer: () => "<title>Next</title>plain" });
  await b.context.addInitScript(() => {
    window.framesAsked = 0;
    const own = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => { window.framesAsked++; return own(f); };
  });
  page = await fresh();
});
after(() => b?.stop());

test("stars shine behind the page, and nobody is asked for them", async () => {
  await until(async () => await lit(page) > SKY, "the stars are there");
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("#stars")).zIndex), "-1");
  assert.equal(await page.evaluate(() => document.activeElement.name), "q", "one can type at once");
  assert.deepEqual(asked, []);
});

test("the first time of a day brings the six rays, later the logo turns with the sky", async () => {
  await seen(null);
  const first = await fresh();
  await until(async () => await opening(first) === "six", "the rays come");
  await first.close();
  const second = await fresh();
  await until(async () => await opening(second) === "sky", "it turns");
  await second.close();
  await seen(48 * HOUR);
  const later = await fresh();
  await until(async () => await opening(later) === "six", "a new day");
  await calm(later);
  assert.equal(await outline(later), await later.evaluate(async () => { const { outline, rest } = await import("./lib/star.js"); return outline(rest()); }), "the logo again");
  await later.close();
});

test("at rest there are no frames", async () => {
  const p = await fresh();
  await calm(p);
  const before = await frames(p);
  await p.waitForTimeout(3500);
  assert.ok(await frames(p) - before <= 2, `${await frames(p) - before} frames`);
  await p.close();
});

test("letters nudge the logo, and it settles", async () => {
  const p = await fresh();
  await calm(p);
  const logo = await outline(p);
  await p.keyboard.type("почему");
  await until(async () => await outline(p) !== logo, "the logo moves"); // with the next frame, which a busy computer draws late
  assert.equal(await p.locator("#go textarea").inputValue(), "почему");
  await calm(p);
  assert.equal((await outline(p)).length > 100, true);
  await p.close();
});

test("Enter opens the page and waits for nothing", async () => {
  const p = await fresh();
  await calm(p);
  await p.keyboard.type(`${b.base}/next`);
  await Promise.all([p.waitForURL(`${b.base}/next`), p.keyboard.press("Enter")]);
  await p.close();
});

test("the star comes back when no other page comes", async () => {
  const p = await fresh();
  await p.route(`${b.base}/nothing`, (route) => route.fulfill({ status: 204 }));
  await calm(p);
  await p.keyboard.type(`${b.base}/nothing`);
  const [place, style] = await p.locator(".mark").evaluate((m) => [JSON.stringify(m.getBoundingClientRect()), m.getAttribute("style")]);
  await p.keyboard.press("Enter");
  await until(() => p.evaluate(() => document.querySelector(".mark > g").getAttribute("opacity") === "0"), "it has flown off");
  assert.deepEqual(await p.locator(".mark").evaluate((m) => [JSON.stringify(m.getBoundingClientRect()), m.getAttribute("style")]), [place, style], "its place on the page stays");
  await until(() => p.evaluate(() => { const m = document.querySelector(".mark"); const g = m.firstChild; return !g.hasAttribute("opacity") && !g.hasAttribute("transform") && m.dataset.opening === "six"; }), "it is back");
  await p.close();
});

test("it flies past the texts and the field, never through them", async () => {
  // Another hour brings other stars to the front.
  const p = await fresh();
  await calm(p);
  const bad = await p.evaluate(async () => {
    const { sky } = await import("./lib/home-sky.js");
    const now = Date.now, middle = document.querySelector("main").getBoundingClientRect(), line = document.querySelector("#sky").getBoundingClientRect();
    const found = [];
    for (let hour = 0; hour < 24; hour++) {
      Date.now = () => now() + hour * 3_600_000;
      const to = sky.target();
      if (to && to[1] > line.top && to[0] > middle.left && to[0] < middle.right) found.push([hour, ...to]);
      if (!to) found.push([hour, "none"]);
    }
    Date.now = now;
    return found;
  });
  assert.deepEqual(bad, []);
  await p.close();
});

test("with less movement the sky stands and the logo does not turn", async () => {
  const p = await b.context.newPage();
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto(url("newtab.html"));
  await until(async () => await lit(p) > SKY, "the stars are there");
  const logo = await outline(p);
  await p.keyboard.type("почему");
  await p.waitForTimeout(200);
  assert.equal(await outline(p), logo);
  assert.equal(await opening(p), null);
  await p.close();
});

test("one switch turns it off and on in all tabs", async () => {
  const p = await fresh();
  await until(async () => await lit(p) > SKY, "the stars are there");
  await options(p, "stars", flip);
  await until(async () => await lit(p) === -1 && await lit(page) === -1, "the sky is gone");
  await p.reload();
  await p.locator(".mark.still").waitFor();
  assert.equal(await lit(p), -1);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector(".mark")).opacity), "1");
  await options(p, "stars", flip);
  await until(async () => await lit(p) > SKY, "the sky is back");
  await p.close();
});

test("south of the equator there are stars as well", async () => {
  await page.evaluate(() => chrome.storage.local.set({ skyOff: true, skyPlace: { name: "Sydney", region: "", country: "", latitude: -33.9, longitude: 151.2, zone: "Australia/Sydney" } }));
  const p = await fresh();
  await until(async () => await lit(p) > SKY, "the stars are there");
  await p.close();
});

test("the sky takes no clicks and a hidden tab draws nothing", async () => {
  const p = await b.context.newPage();
  // As if the tab had been opened in the background.
  await p.addInitScript(() => { window.away = true; for (const [name, value] of [["hidden", () => window.away], ["visibilityState", () => (window.away ? "hidden" : "visible")]]) Object.defineProperty(document, name, { get: value }); });
  await p.goto(url("newtab.html"));
  await p.locator("#spaces .add").waitFor();
  await p.waitForTimeout(1200);
  assert.equal(await lit(p), -1, "nothing yet");
  assert.equal(await opening(p), null);
  const show = (away) => p.evaluate((v) => { window.away = v; document.dispatchEvent(new Event("visibilitychange")); }, away);
  await show(false);
  await until(async () => await lit(p) > SKY, "the stars come when somebody looks");
  await calm(p);
  await show(true);
  await p.waitForTimeout(300);
  const before = await frames(p);
  await p.waitForTimeout(4500);
  assert.equal(await frames(p), before, "no frames for nobody");
  assert.equal(await p.evaluate(() => document.elementsFromPoint(30, innerHeight - 200).some((n) => n.id === "stars")), false);
  await p.close();
});

test("nothing went wrong on the way", () => { assert.deepEqual(problems, []); assert.deepEqual(asked, []); });
