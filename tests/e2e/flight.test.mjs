/** The flight through the solar system in a browser. Nothing of it needs the network, and it works without a city. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, page;
const asked = [], problems = [];
const MOSCOW = { name: "Москва", region: "", country: "Россия", latitude: 55.8, longitude: 37.6, zone: "Europe/Moscow" };
const NIGHT = "2026-12-23T19:00:00.000Z";
const msg = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const inside = (work, arg = null, from = page) => from.evaluate(`(async () => (${work})(await import(location.origin + "/planetarium.js"), ${JSON.stringify(arg)}))()`);
const view = (from = page) => inside((m) => m.picture.view, null, from);
const at = () => inside((m) => m.time.at.toISOString());
const go = (iso, from = page) => inside((m, when) => { if (!m.time.paused) m.time.toggle(); m.time.go(new Date(when)); }, iso, from);
/** Two pictures pass between two looks, or a slow computer that has not begun to turn the camera would seem to be done. */
const passed = (from) => from.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settled = async (from = page) => { let last, same = 0; await until(async () => { await passed(from); const now = JSON.stringify(await view(from)); same = now === last ? same + 1 : 0; last = now; return same >= 2; }, "the camera stands still"); };
const search = async (text) => { await page.locator("#find input").fill(text); await page.keyboard.press("Enter"); await settled(); };
const about = async () => (await page.locator("#about").innerText()).replace(/\s+/g, " ");
const name = () => page.locator("#about-name").innerText();
const change = async (to) => { await page.locator(`#views [value=${to}]`).click(); await settled(); };
const find = (id, from = page) => inside((m, x) => m.picture.find(x), id, from);

before(async () => {
  b = await start({ answer: () => "plain" });
  b.context.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(b.base)) asked.push(r.url()); });
  page = await b.open(url("planetarium.html"));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" || /fnq:|THREE/.test(m.text())) problems.push(m.text()); });
  await page.setViewportSize({ width: 1360, height: 860 });
});
after(() => b?.stop());

test("it works without a city, and the address keeps it", async () => {
  await page.locator("#empty").waitFor();
  await page.locator("#views [value=flight]").click();
  await page.locator("#time").waitFor();
  assert.equal(await page.locator("#empty").isVisible(), false);
  assert.equal(await page.locator("#place-open").isVisible(), false);
  assert.equal(await page.locator("#scale").innerText(), await msg("scaleSmall"));
  await until(async () => await inside((m) => m.picture.frames) > 0, "it is drawn");
  assert.ok(page.url().endsWith("#flight"));
  await page.reload();
  await page.locator("#time").waitFor();
  assert.equal(await page.locator("#views [value=flight]").getAttribute("aria-pressed"), "true");
  await go(NIGHT);
  await settled();
  for (const id of ["Sun", "Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]) assert.ok(await find(id), `${id} is in the picture`);
  const seen = await page.evaluate(() => {
    const gl = document.querySelector("#sky"); const copy = new OffscreenCanvas(gl.width, gl.height).getContext("2d");
    return new Promise((done) => requestAnimationFrame(() => { copy.drawImage(gl, 0, 0); done(copy.canvas.width); }));
  });
  assert.ok(seen > 0);
});

test("a click flies to a planet, and the details tell of it", async () => {
  const saturn = await find("Saturn");
  await page.mouse.click(saturn.x, saturn.y);
  await settled();
  assert.equal((await view()).body, "Saturn");
  const there = await find("Saturn");
  assert.ok(Math.hypot(there.x - 680, there.y - 430) < 2 && there.reach > 40, "it stands in the middle and is big");
  assert.equal(await name(), await msg("planet_Saturn"));
  const text = await about();
  // On this day Saturn is 9.42 AU from the sun.
  const [fromSun, fromEarth] = await page.locator("#about-facts dd").evaluateAll((list) => list.slice(1, 3).map((d) => Number(d.textContent.replace(/[^\d]/g, ""))));
  assert.ok(Math.abs(fromSun - 1407) < 3, `${fromSun}`);
  assert.ok(fromEarth > 1200 && fromEarth < 1560, `${fromEarth}`);
  assert.match(text.replace(/\D/g, ""), /120536/);
  assert.match(text, /29[.,]4|29[.,]5/);
  assert.match(await page.locator("#say").textContent(), new RegExp(await msg("planet_Saturn")));
  await page.mouse.click(1000, 700);
  assert.equal(await page.locator("#about").isVisible(), false);
  assert.equal((await view()).body, "Saturn", "the camera stays");
});

test("search and keys", async () => {
  await page.keyboard.press("/");
  await page.keyboard.type("venus");
  await page.keyboard.press("Enter");
  await settled();
  assert.equal((await view()).body, "Venus");
  await page.locator("#find input").fill("Sirius");
  assert.equal(await page.locator("#found [role=option]").count(), 0, "there are no stars to go to");
  await page.keyboard.press("Escape");
  const before = await view();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("+");
  await until(async () => { const now = await view(); return now.azimuth !== before.azimuth && now.height !== before.height && now.distance < before.distance; }, "the keys move the camera");
  for (let i = 0; i < 60; i++) await page.keyboard.press("+");
  await settled();
  const close = await find("Venus");
  assert.ok(close.reach > 430, "it does not go through the surface");
  await page.locator("#whole").click();
  await settled();
  assert.equal((await view()).body, "Sun");
  assert.ok(await find("Neptune"));
});

test("the true scale and the way back", async () => {
  await search("saturn");
  const small = await find("Saturn");
  await page.locator("#real").click();
  await settled();
  assert.equal((await view()).fold, 1);
  assert.equal(await page.locator("#scale").innerText(), await msg("scaleTrue"));
  const real = await find("Saturn");
  assert.ok(Math.abs(real.reach / small.reach - 1) < 0.02, "it stays as big in the picture");
  for (const body of ["moon", "neptune", "earth"]) {
    await search(body);
    const seen = await find({ moon: "Moon", neptune: "Neptune", earth: "Earth" }[body]);
    assert.ok(Math.hypot(seen.x - 680, seen.y - 430) < 2 && seen.reach > 40, body);
  }
  await page.locator("#real").click();
  await settled();
  assert.equal((await view()).fold, 0);
  assert.ok((await find("Earth")).reach > 40);
});

test("a click while it flies, and another scale on the way", async () => {
  await page.locator("#find input").fill("neptune");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("-");
  await page.locator("#find input").fill("mars");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.locator("#real").click();
  await page.waitForTimeout(200);
  await page.locator("#real").click();
  await settled();
  const now = await view();
  assert.deepEqual([now.body, now.fold, now.busy], ["Mars", 0, false]);
  assert.ok((await find("Mars")).reach > 40);
});

test("to the sky without a city: it asks for one and then shows what was chosen", async () => {
  await go(NIGHT);
  await search("jupiter");
  await page.locator("#about-go").click();
  await page.locator("#empty").waitFor();
  assert.equal(await page.locator("#about").isVisible(), false);
  assert.equal(await page.locator("#system").isVisible(), false);
  assert.equal(page.url().includes("#"), false);
  await change("flight");
  assert.equal(await name(), await msg("planet_Jupiter"), "it is there again on the way back");
  await page.locator("#about-go").click();
  await page.locator("#empty").waitFor();
  await page.evaluate((m) => chrome.storage.local.set({ skyPlace: m }), MOSCOW);
  await page.locator("#about").waitFor();
  await settled();
  assert.equal(await name(), await msg("planet_Jupiter"));
  assert.equal(await at(), NIGHT);
  const seen = await find("Jupiter");
  assert.ok(Math.hypot(seen.x - 680, seen.y - 430) < 3);
});

test("there and back: the moment and what is chosen stay", async () => {
  await search("moon");
  await page.locator("#about-go").click();
  await settled();
  assert.equal((await view()).body, "Moon");
  assert.equal(await page.locator("#about-go").innerText(), await msg("flightBack"));
  assert.equal(await page.evaluate(() => document.activeElement.id), "about-name");
  assert.equal(await at(), NIGHT);
  assert.equal(await page.locator("#zone").innerText(), "UTC+3");
  await page.locator("#about-go").click();
  await settled();
  assert.equal(await name(), await msg("moon"));
  // Mars is under the horizon in the afternoon: the sky says so and does not change the time.
  await go("2026-12-23T12:00:00Z");
  await change("flight");
  await search("mars");
  await page.locator("#about-go").click();
  await settled();
  assert.equal(await page.locator("#about-where button").innerText(), await msg("toRise"));
  assert.equal(await at(), "2026-12-23T12:00:00.000Z");
});

test("a star waits in the sky, and the earth is not in it", async () => {
  await go(NIGHT);
  await search("Sirius");
  const star = await name();
  assert.equal(await page.locator("#about-go").isVisible(), false);
  await change("flight");
  assert.equal(await page.locator("#about").isVisible(), false);
  await change("sky");
  assert.equal(await name(), star);
  await page.keyboard.press("Escape");
  await change("flight");
  await search("earth");
  assert.equal(await page.locator("#about-go").isVisible(), false);
  await change("sky");
  assert.equal(await page.locator("#about").isVisible(), false);
  await change("flight");
  assert.equal(await name(), await msg("planet_Earth"));
});

test("the camera is never inside of anything", async () => {
  await go(NIGHT);
  await search("moon");
  const least = await inside(async (m) => {
    const frame = () => new Promise(requestAnimationFrame);
    let near = Infinity;
    const look = async () => { await frame(); await frame(); near = Math.min(near, m.picture.view.clear); };
    for (const by of [1, 0.75, 0.75]) { m.picture.zoom(by); for (let i = 0; i < 24; i++) { m.picture.turn(50, 0); await look(); } }
    const start = m.time.at.getTime();
    for (let i = 0; i < 30; i++) { m.time.go(new Date(start + i * 86_400_000)); await look(); }
    return near;
  });
  assert.ok(least > 1.1, `the closest is ${least} radii away`);
  // Zooming on the way does not lead into the planet either.
  await page.locator("#find input").fill("saturn");
  await page.keyboard.press("Enter");
  const closest = await inside(async (m) => {
    let near = Infinity;
    for (let i = 0; i < 25; i++) m.picture.zoom(1.27);
    do { await new Promise(requestAnimationFrame); near = Math.min(near, m.picture.view.clear); } while (m.picture.view.busy);
    return near;
  });
  assert.ok(closest > 1.1, `${closest}`);
  await go(NIGHT);
});

test("space stops time also after a click on the scale", async () => {
  await page.locator("#real").click();
  await settled();
  const paused = await inside((m) => m.time.paused);
  await page.keyboard.press("Space");
  assert.equal(await inside((m) => m.time.paused), !paused);
  assert.equal((await view()).fold, 1);
  await page.locator("#real").click();
  await go(NIGHT);
  await settled();
});

test("the slider covers a year, and time runs faster", async () => {
  await go(NIGHT);
  assert.deepEqual(await page.locator("#day").evaluate((s) => [s.max, s.value]), ["364", "356"]);
  await page.locator("#day").evaluate((s) => { s.value = 0; s.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await at(), "2026-01-01T19:00:00.000Z");
  await page.locator("#faster").click();
  assert.equal(await page.locator("#pace").innerText(), await msg("pace_3"));
  for (let i = 0; i < 3; i++) await page.locator("#faster").click();
  assert.equal(await page.locator("#pace").innerText(), await msg("pace_6"));
  await until(async () => Date.parse(await at()) > Date.parse("2026-02-01T00:00Z"), "months go by");
  await change("sky");
  assert.equal(await page.locator("#pace").innerText(), await msg("pace_4"));
  await change("flight");
  await go(NIGHT);
});

test("the camera follows its planet through the year", async () => {
  await search("earth");
  await go("2026-06-01T00:00:00Z");
  await settled();
  const seen = await find("Earth");
  assert.ok(Math.hypot(seen.x - 680, seen.y - 430) < 2);
  await go(NIGHT);
});

test("nothing is drawn at rest", async () => {
  await search("saturn");
  const frames = () => inside((m) => m.picture.frames);
  let before;
  await until(async () => { const now = await frames(); const same = now === before; before = now; return same; }, "the last frame is drawn");
  await page.waitForTimeout(1500);
  assert.equal(await frames(), before);
});

test("with less motion the camera jumps and time stands still", async () => {
  const calm = await b.context.newPage();
  await calm.emulateMedia({ reducedMotion: "reduce" });
  await calm.goto(url("planetarium.html#flight"));
  await calm.locator("#time").waitFor();
  await go(NIGHT, calm);
  await calm.locator("#find input").fill("jupiter");
  await calm.keyboard.press("Enter");
  assert.deepEqual(await inside((m) => [m.picture.view.body, m.picture.view.busy], null, calm), ["Jupiter", false]);
  await calm.locator("#real").click();
  assert.deepEqual(await inside((m) => [m.picture.view.fold, m.picture.view.busy], null, calm), [1, false]);
  await calm.locator("#faster").click();
  assert.equal(await inside((m) => m.time.at.toISOString(), null, calm), "2026-12-24T19:00:00.000Z");
  await calm.close();
});

test("nothing covers anything in narrow windows", async () => {
  await search("saturn");
  for (const [width, height] of [[1360, 860], [900, 700], [680, 430], [420, 800], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const over = await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      const boxes = ["#home", "#views", "#find", "#look-open", "#sources-open", "#real", "#whole", "#scale", "#time", "#about"].map((s) => [s, document.querySelector(s).getBoundingClientRect()]);
      const found = boxes.filter(([, r]) => r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || !r.width).map(([s]) => `${s} is cut`);
      for (const [i, [a, p]] of boxes.entries()) for (const [c, q] of boxes.slice(i + 1)) if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) found.push(`${a} covers ${c}`);
      return found;
    });
    assert.deepEqual(over, [], `${width} × ${height}`);
  }
  await page.setViewportSize({ width: 1360, height: 860 });
});

test("graphics that go away come back", async () => {
  await inside(() => { globalThis.lose = document.querySelector("#sky").getContext("webgl2").getExtension("WEBGL_lose_context"); globalThis.lose.loseContext(); });
  await page.locator("#broken").waitFor();
  const before = await inside((m) => m.picture.frames);
  await page.evaluate(() => globalThis.lose.restoreContext());
  await page.locator("#broken").waitFor({ state: "hidden" });
  await until(async () => await inside((m) => m.picture.frames) > before, "it is drawn again");
});

test("the new tab finds it by its words", async () => {
  await page.evaluate(() => chrome.storage.local.remove("skyPlace")); // or the new tab would ask for the weather
  const home = await b.open(url("newtab.html"));
  await home.locator("#go textarea").fill("solar system");
  await home.locator("#hits .hit", { hasText: await msg("flightOpen") }).click();
  await home.waitForURL(/planetarium\.html#flight$/);
  await home.locator("#system").waitFor();
  await home.close();
});

test("nothing went wrong on the way, and nothing was asked of the network", () => {
  assert.deepEqual(problems.filter((p) => !/CONTEXT_LOST|Context Lost|context lost|Context Restored/i.test(p)), []);
  assert.deepEqual(asked, []);
});
