/** The planetarium in a browser. Nothing of it needs the network, and searching for a city has a stand-in. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as A from "../../extension/lib/sky/astronomy.js";
import { start, until, url } from "./browser.mjs";
import { TOKYO } from "./sky-samples.mjs";

let b, page;
const asked = [], problems = [];
const MOSCOW = { name: "Москва", region: "", country: "Россия", latitude: 55.8, longitude: 37.6, zone: "Europe/Moscow" };
const NIGHT = "2026-12-23T19:00:00.000Z";
const msg = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const store = (more, from = page) => from.evaluate((m) => chrome.storage.local.set(m), more);
/** Runs a function with what the page exports. */
const inside = (work, arg = null, from = page) => from.evaluate(`(async () => (${work})(await import(location.origin + "/planetarium.js"), ${JSON.stringify(arg)}))()`);
const at = () => inside((m) => m.time.at.toISOString());
const view = () => inside((m) => m.picture.view);
const go = (iso) => inside((m, when) => { if (!m.time.paused) m.time.toggle(); m.time.go(new Date(when)); }, iso);
/** Two pictures pass between two looks, or a slow computer that has not begun to turn the camera would seem to be done. */
const passed = (from) => from.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settled = async () => { let last, same = 0; await until(async () => { await passed(page); const now = JSON.stringify(await view()); same = now === last ? same + 1 : 0; last = now; return same >= 2; }, "the camera stands still"); };
const search = async (text) => { await page.locator("#find input").fill(text); await page.keyboard.press("Enter"); await settled(); };
/** The language of the browser is that of the computer. */
const russian = () => page.evaluate(() => chrome.i18n.getUILanguage().startsWith("ru"));
const about = () => page.locator("#about").innerText();
const free = () => page.evaluate(() => document.activeElement.blur());

before(async () => {
  b = await start({ answer: () => "plain" });
  b.context.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(b.base)) asked.push(r.url()); });
  await b.context.route(/open-meteo\.com/, (route) => route.fulfill({ json: { results: [TOKYO] }, headers: { "access-control-allow-origin": "*" } }));
  page = await b.open(url("planetarium.html"));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.setViewportSize({ width: 1360, height: 860 });
});
after(() => b?.stop());

test("without a place it asks for one", async () => {
  await page.locator("#empty input[name=city]").waitFor();
  for (const part of ["#time", "#find", "#stage", "#about"]) assert.equal(await page.locator(part).isVisible(), false, part);
  await page.locator("#empty input[name=city]").fill("Токио");
  await page.keyboard.press("Enter");
  await page.locator("#empty .found button").click();
  await page.locator("#time").waitFor();
  assert.equal(await page.locator("#empty").isVisible(), false);
  assert.equal(await page.locator("#place-open").innerText(), "Токио");
  await until(async () => await inside((m) => m.picture.frames) > 0, "the sky is drawn");
  assert.equal(asked.length, 1);
  assert.equal(await page.locator("#zone").innerText(), "UTC+9");
});

test("a place that is changed elsewhere changes the sky, and so does a UTC offset of one's own", async () => {
  await store({ skyPlace: MOSCOW });
  await until(async () => await page.locator("#place-open").innerText() === "Москва", "Moscow is there");
  assert.equal(await page.locator("#zone").innerText(), "UTC+3");
  await go(NIGHT);
  assert.equal(await page.locator("#when").inputValue(), "2026-12-23T22:00");
  await page.locator("#place-open").click();
  await page.locator("#place summary").click();
  await page.locator("#place [name=zone]").selectOption("+05:30");
  await page.locator("#place .button.main").click();
  await until(async () => await page.locator("#zone").innerText() === "UTC+5:30", "the offset counts");
  assert.equal(await page.locator("#when").inputValue(), "2026-12-24T00:30");
  assert.equal(await at(), NIGHT);
  assert.equal(await page.locator("#place").isVisible(), false);
  await store({ skyPlace: MOSCOW });
  await until(async () => await page.locator("#zone").innerText() === "UTC+3", "back in Moscow");
});

test("the picture shows a sky", async () => {
  await inside((m) => m.picture.look({ azimuth: 150, altitude: 32 }, 70));
  await settled();
  const colors = await page.evaluate(async () => {
    const { picture } = await import(`${location.origin}/planetarium.js`);
    const spot = picture.find("star0"); // Sirius
    picture.turn(0, 0);
    await new Promise((r) => requestAnimationFrame(() => {
      const c = new OffscreenCanvas(40, 40).getContext("2d");
      const canvas = document.querySelector("#sky"), scale = canvas.width / canvas.clientWidth;
      c.drawImage(canvas, (spot.x - 20) * scale, (spot.y - 20) * scale, 40 * scale, 40 * scale, 0, 0, 40, 40);
      globalThis.around = c.getImageData(0, 0, 40, 40).data;
      r();
    }));
    const light = (x, y) => [0, 1, 2].reduce((sum, i) => sum + globalThis.around[(y * 40 + x) * 4 + i], 0);
    return { star: light(20, 20), dark: light(32, 33) };
  });
  assert.ok(colors.star > 600 && colors.dark < 200, JSON.stringify(colors));
});

test("search finds, turns and tells", async () => {
  await search("сир");
  assert.ok((await about()).includes(await page.evaluate(() => chrome.i18n.getUILanguage().startsWith("ru") ? "Сириус" : "Sirius")));
  const { azimuth, altitude } = await view();
  // Sirius by its coordinates of the year 2026.
  const right = A.Horizon(new Date(NIGHT), new A.Observer(MOSCOW.latitude, MOSCOW.longitude, 0), 6.7715, -16.750, "normal");
  assert.ok(Math.abs(azimuth - right.azimuth) < 0.1 && Math.abs(altitude - right.altitude) < 0.1, `${azimuth} ${altitude}`);
  const middle = await inside((m) => m.picture.find("star0"));
  assert.ok(Math.abs(middle.x - 680) < 2 && Math.abs(middle.y - 430) < 2);
  assert.match(await page.locator("#say").textContent(), /°/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "about-name");
  await page.locator("#find input").fill("qqqq");
  assert.equal(await page.locator("#found").innerText(), await msg("domeNothing"));
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#found").isVisible(), false);
  assert.equal(await page.locator("#about").isVisible(), true);
});

test("what is below the horizon says when it rises, and only the button changes the time", async () => {
  await search(await russian() ? "венера" : "venus");
  assert.equal(await at(), NIGHT);
  const { altitude } = await view();
  assert.ok(altitude < 0, "the camera looks below the horizon");
  await page.locator("#about-where button").click();
  await settled();
  assert.ok(await at() > NIGHT);
  assert.equal(await page.locator("#about-where button").count(), 0);
  assert.ok(Math.abs((await view()).altitude) < 1.5);
  await go(NIGHT);
  await search("canopus");
  assert.equal(await page.locator("#about-where").innerText(), await msg("risesNever"));
  await search("polaris");
  assert.equal(await page.locator("#about-where").innerText(), await msg("setsNever"));
  assert.ok((await about()).includes(await msg("domeTop")) && !(await about()).includes(await msg("domeSet")));
});

test("date, slider, speeds and now", async () => {
  await go(NIGHT);
  await page.locator("#when").fill("1987-07-15T04:20");
  await free();
  assert.equal(await at(), "1987-07-15T00:20:00.000Z");
  await page.locator("#day").fill("60");
  assert.equal(await at(), "1987-07-14T21:00:00.000Z");
  assert.equal(await page.locator("#when").inputValue(), "1987-07-15T01:00");
  await page.locator("#when").fill("0002-07-15T04:20");
  await free();
  await page.locator(".toast.show", { hasText: await msg("timeRange") }).waitFor();
  assert.equal(await page.locator("#when").inputValue(), "1987-07-15T01:00");
  await page.locator("#faster").click();
  assert.equal(await page.locator("#pace").innerText(), await msg("pace_1"));
  const before = await at();
  await until(async () => Date.parse(await at()) - Date.parse(before) > 60_000, "time runs");
  await page.locator("#slower").click();
  await page.locator("#slower").click();
  assert.equal(await page.locator("#pace").innerText(), `−${await msg("pace_1")}`);
  const later = await at();
  await until(async () => await at() < later, "time runs backwards");
  await page.locator("#pause").click();
  assert.equal(await page.locator("#pace").innerText(), await msg("timePaused"));
  // The space bar stops time also after the slider or a button was used.
  const paused = () => inside((m) => m.time.paused);
  await page.locator("#faster").click();
  await page.keyboard.press(" ");
  assert.equal(await paused(), true);
  await page.locator("#day").click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "day");
  await page.keyboard.press(" ");
  assert.equal(await paused(), false);
  await page.locator("#now").click();
  assert.ok(Math.abs(Date.parse(await at()) - Date.now()) < 5000);
  assert.equal(await page.locator("#now").getAttribute("aria-pressed"), "true");
});

test("keys", async () => {
  await go(NIGHT);
  await free();
  await settled();
  const from = await view();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("+");
  let to;
  await until(async () => { to = await view(); return to.azimuth !== from.azimuth && to.altitude > from.altitude && to.fov < from.fov; }, "the keys move the camera");
  await settled();
  to = await view();
  await page.keyboard.press("-");
  await until(async () => (await view()).fov > to.fov, "and back");
  const paused = () => inside((m) => m.time.paused);
  assert.equal(await paused(), true);
  await page.keyboard.press(" ");
  assert.equal(await paused(), false);
  await page.keyboard.press(" ");
  assert.equal(await page.locator("#about").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#about").isVisible(), false);
  await page.keyboard.press("/");
  assert.equal(await page.evaluate(() => document.activeElement.type), "search");
  await page.keyboard.type("+ -");
  assert.equal(await page.locator("#find input").inputValue(), "+ -", "keys belong to the field while it is used");
  await page.keyboard.press("Escape");
});

test("the pointer turns, zooms and chooses", async () => {
  await inside((m) => m.picture.look({ azimuth: 150, altitude: 32 }, 70));
  await settled();
  const from = await view();
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(800, 450, { steps: 4 });
  await page.mouse.up();
  let to;
  await until(async () => { to = await view(); return to.azimuth < from.azimuth - 3 && to.altitude > from.altitude + 1; }, "the pointer turns the sky");
  await settled();
  to = await view();
  assert.equal(await page.locator("#about").isVisible(), false, "dragging chooses nothing");
  await page.mouse.wheel(0, -100);
  await until(async () => (await view()).fov < to.fov, "the wheel comes closer");
  await settled();
  const moon = await inside((m) => m.picture.find("Moon"));
  await page.mouse.click(moon.x, moon.y);
  assert.ok((await about()).includes(await msg("moon")));
  assert.ok((await about()).includes(await msg("phase_full")));
  await inside((m) => m.picture.look({ azimuth: 0, altitude: -80 }, 20));
  await settled();
  await page.mouse.click(680, 200);
});

test("nothing is drawn at rest", async () => {
  await go(NIGHT);
  await settled();
  const frames = () => inside((m) => m.picture.frames);
  // The last frame of what was done before may still be on its way.
  let before;
  await until(async () => { const now = await frames(); const same = now === before; before = now; return same; }, "the last frame is drawn");
  await page.waitForTimeout(1500);
  assert.equal(await frames(), before);
  // At its real pace the sky is drawn once in ten seconds.
  await page.locator("#now").click();
  await page.waitForTimeout(300);
  const live = await frames();
  await page.waitForTimeout(700);
  assert.ok(await frames() - live <= 1);
});

test("what is shown is kept", async () => {
  await page.locator("#look-open").click();
  await page.locator("#look [name=lines]").uncheck();
  await until(async () => await page.evaluate(async () => (await chrome.storage.local.get("skyView")).skyView?.lines) === false, "it is kept");
  const again = await b.open(url("planetarium.html"));
  await again.locator("#look-open").click();
  assert.equal(await again.locator("#look [name=lines]").isChecked(), false);
  assert.equal(await again.locator("#look [name=names]").isChecked(), true);
  await again.close();
  await page.keyboard.press("Escape");
});

test("with less motion the camera jumps and time stands still", async () => {
  const calm = await b.context.newPage();
  await calm.emulateMedia({ reducedMotion: "reduce" });
  await calm.goto(url("planetarium.html"));
  await calm.locator("#time").waitFor();
  await inside((m, when) => m.time.go(new Date(when)), NIGHT, calm);
  assert.equal(await inside((m) => { m.picture.look({ azimuth: 10, altitude: 60 }, 30); return Math.round(m.picture.view.altitude); }, null, calm), 60);
  await calm.locator("#faster").click();
  const one = await inside((m) => m.time.at.toISOString(), null, calm);
  assert.ok(Math.abs(Date.parse(one) - Date.parse(NIGHT) - 3_600_000) < 5000);
  await calm.waitForTimeout(300);
  assert.equal(await inside((m) => m.time.at.toISOString(), null, calm), one);
  await calm.close();
});

test("nothing covers anything in narrow windows and with large text", async () => {
  await search("moon");
  for (const [width, height] of [[1360, 860], [900, 700], [680, 430], [420, 800], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const over = await page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); // the page fits itself to its new size
      const boxes = ["#home", "#place-open", "#find", "#look-open", "#sources-open", "#time", "#about"].map((s) => [s, document.querySelector(s).getBoundingClientRect()]);
      const found = boxes.filter(([, r]) => r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || !r.width).map(([s]) => `${s} is cut`);
      for (const [i, [a, p]] of boxes.entries()) for (const [c, q] of boxes.slice(i + 1)) if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) found.push(`${a} covers ${c}`);
      return found;
    });
    assert.deepEqual(over, [], `${width} × ${height}`);
  }
  await page.setViewportSize({ width: 1360, height: 860 });
});

test("graphics that go away come back, and without them there are words", async () => {
  await inside(() => { const gl = document.querySelector("#sky").getContext("webgl2"); globalThis.lose = gl.getExtension("WEBGL_lose_context"); globalThis.lose.loseContext(); });
  await page.locator("#broken").waitFor();
  await page.evaluate(() => globalThis.lose.restoreContext());
  await page.locator("#broken").waitFor({ state: "hidden" });
  const none = await b.context.newPage();
  const errors = [];
  none.on("pageerror", (e) => errors.push(e.message));
  await none.addInitScript(() => { const old = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...more) { return /webgl/.test(kind) ? null : old.call(this, kind, ...more); }; });
  await none.goto(url("planetarium.html"));
  await none.locator("#broken").waitFor();
  assert.equal(await none.locator("#time").isVisible(), false);
  await none.keyboard.press("ArrowUp");
  await none.mouse.click(300, 700);
  await none.mouse.wheel(0, 100);
  assert.deepEqual(errors, []);
  await none.close();
});

test("the new tab leads here", async () => {
  const home = await b.open(url("newtab.html"));
  await home.locator("#sky .moon-disk").waitFor();
  await home.locator("#sky").click();
  await home.locator("#sky-dome").click();
  await home.waitForURL(/planetarium\.html/);
  await home.locator("#home").click();
  await home.waitForURL(/newtab\.html/);
  for (const word of await russian() ? ["планетарий", "небо", "planetarium"] : ["planetarium", "sky"]) {
    await home.locator("#go textarea").fill(word);
    await home.locator("#hits .hit", { hasText: await msg("planetarium") }).waitFor();
  }
  await home.close();
});

test("what was chosen before the place was removed leaves no ring behind", async () => {
  await search("Sirius");
  await page.evaluate(() => chrome.storage.local.remove("skyPlace"));
  await page.locator("#empty").waitFor();
  await store({ skyPlace: MOSCOW });
  await page.locator("#time").waitFor();
  assert.equal(await page.locator("#about").isVisible(), false);
  assert.equal(await inside((m) => m.picture.selected), null);
});

test("without a place it asks again", async () => {
  await page.evaluate(() => chrome.storage.local.remove("skyPlace"));
  await page.locator("#empty").waitFor();
  for (const part of ["#time", "#stage", "#about"]) assert.equal(await page.locator(part).isVisible(), false, part);
});

test("nothing went wrong on the way, and only the city was asked for", () => {
  assert.deepEqual(problems, []);
  assert.ok(asked.every((a) => a.includes("open-meteo.com")), asked.join(" "));
});
