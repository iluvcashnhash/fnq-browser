/** The line with time, weather and moon on the new tab, and its card. The weather service is a stand-in. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";
import { forecast, TOKYO } from "./sky-samples.mjs";

let b, page, answer;
const asked = [], problems = [];
const HOUR = 3_600_000;
const msg = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const line = () => page.locator("#sky");
const card = () => page.locator("#sky-card");
const store = (more) => page.evaluate((m) => chrome.storage.local.set(m), more);
const weather = () => page.locator("#sky .weather").innerText();
const PLACE = { name: "Токио", region: "", country: "Япония", latitude: 35.7, longitude: 139.7, zone: "Asia/Tokyo" };
const kept = () => page.evaluate(async () => (await chrome.storage.local.get("skyWeather")).skyWeather);
const moonThere = () => page.locator("#sky .moon-disk").waitFor();

before(async () => {
  b = await start({ answer: () => "plain" });
  await b.context.route(/open-meteo\.com/, async (route) => {
    const to = new URL(route.request().url());
    asked.push(to);
    if (answer) return answer(route);
    await route.fulfill({ json: to.hostname.startsWith("geocoding") ? { results: [TOKYO] } : forecast(-4, 73), headers: { "access-control-allow-origin": "*" } });
  });
  page = await b.open(url("newtab.html"));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.setViewportSize({ width: 1360, height: 860 });
});
after(() => b?.stop());

test("without a city there is the time and the moon, and nothing is asked for", async () => {
  await moonThere();
  const { clock, day } = await page.evaluate(() => { const l = chrome.i18n.getUILanguage(), now = new Date(); return {
    clock: new Intl.DateTimeFormat(l, { hour: "numeric", minute: "2-digit" }).format(now), day: new Intl.DateTimeFormat(l, { weekday: "long", day: "numeric", month: "long" }).format(now) }; });
  assert.ok((await line().innerText()).includes(day));
  assert.match(clock, /\d/);
  assert.equal(await weather(), "");
  await line().click();
  await page.locator("#sky-place [name=city]").waitFor();
  assert.ok((await page.locator("#sky-moon").innerText()).includes(await msg("moonFolk")));
  assert.equal(await page.locator("#sky-there").innerText(), "");
  assert.equal(asked.length, 0);
});

test("a city is found and brings the weather, its sun and its planets", async () => {
  await page.locator("#sky-place [name=city]").fill("Токио");
  await page.waitForTimeout(300);
  assert.equal(asked.length, 0, "only Enter asks");
  await page.keyboard.press("Enter");
  await page.locator("#sky-place .found button").click();
  await until(async () => (await weather()).includes("−4°"), "the weather stands in the line");
  assert.ok((await weather()).includes(await msg("weather_snow")));
  assert.equal(await page.locator("#sky-title").innerText(), "Токио");
  assert.equal(await page.evaluate(() => document.activeElement.id), "sky-title");
  assert.equal(await page.locator("#sky-place").isVisible(), false);
  assert.equal(await page.locator(".days li").count(), 5);
  assert.ok(await page.locator(".hours li").count() >= 23);
  assert.match(await page.locator("#sky-there dl").first().innerText(), /\d:\d\d.*\d:\d\d/);
  const [button, box] = await Promise.all([line(), card()].map((l) => l.boundingBox()));
  assert.ok(Math.abs(button.x + button.width / 2 - box.x - box.width / 2) < 2 && box.y > button.y + button.height, "the card stands under the line");
  assert.equal(asked.length, 2);
  assert.deepEqual([asked[1].searchParams.get("latitude"), asked[1].searchParams.get("longitude")], ["35.7", "139.7"]);
});

test("Escape closes the card and gives the focus back", async () => {
  await page.keyboard.press("Escape");
  assert.equal(await card().isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), "sky");
  // The browser reports a closed card a moment after it has gone.
  await until(async () => await line().getAttribute("aria-expanded") === "false", "the line says that the card is closed");
  await page.keyboard.press("Enter");
  await page.locator(".days li").first().waitFor();
  await page.keyboard.press("Escape");
});

test("another tab uses the same weather", async () => {
  const other = await b.open(url("newtab.html"));
  await until(async () => (await other.locator("#sky .weather").innerText()).includes("−4°"), "the weather is there");
  await other.close();
  assert.equal(asked.length, 2);
});

test("old weather says how old it is, and very old weather goes", async () => {
  answer = (route) => route.abort();
  const { skyWeather } = await page.evaluate(() => chrome.storage.local.get("skyWeather"));
  await store({ skyWeather: { ...skyWeather, at: Date.now() - 3 * HOUR } });
  await until(async () => await page.locator("#sky .weather small").count() === 1, "the age is shown");
  await store({ skyWeather: { ...skyWeather, at: Date.now() - 13 * HOUR } });
  await until(async () => await weather() === "", "the weather is gone");
  await page.evaluate(() => chrome.storage.local.remove("skyWeather"));
  if (!await card().isVisible()) await line().click();
  await until(async () => (await page.locator("#sky-weather").innerText()) === await msg("skyNoWeather"), "the card says so");
  // A search that fails says so as well, and keeps what was typed.
  await page.locator("#sky-change").click();
  await page.locator("#sky-place [name=city]").fill("Осло");
  await page.keyboard.press("Enter");
  await page.locator(".toast.show", { hasText: await msg("error_sky_unavailable") }).waitFor();
  assert.equal(await page.locator("#sky-place [name=city]").inputValue(), "Осло");
  await page.keyboard.press("Escape");
  await store({ skyWeather });
  answer = null;
});

test("a slow service holds up nothing", async () => {
  await store({ skyPlace: PLACE, skyWeather: { ...(await kept()), at: Date.now() - 31 * 60_000 }, skyFailed: 0 });
  let go;
  answer = (route) => new Promise((r) => { go = r; }).then(() => route.fulfill({ json: forecast(7, 0), headers: { "access-control-allow-origin": "*" } }));
  await page.reload();
  await moonThere();
  assert.ok((await weather()).includes("−4°"));
  await until(() => go, "the service is asked");
  await line().click();
  await page.locator(".days li").first().waitFor();
  go();
  await until(async () => (await weather()).includes("7°"), "the news comes by itself");
  answer = null;
});

test("an open card keeps the place and the focus", async () => {
  const hours = page.locator(".hours");
  await hours.focus();
  await hours.evaluate((h) => { h.scrollLeft = 300; h.dataset.same = "yes"; });
  const tick = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await tick();
  await page.waitForTimeout(200);
  assert.deepEqual(await hours.evaluate((h) => [h.scrollLeft, h.dataset.same, h === document.activeElement]), [300, "yes", true]);
  // News replaces the list, but not the place in it.
  await store({ skyWeather: { ...(await kept()), at: Date.now() - 60_000 } });
  await until(() => hours.evaluate((h) => !h.dataset.same), "the list is new");
  assert.deepEqual(await hours.evaluate((h) => [h.scrollLeft, h === document.activeElement]), [300, true]);
});

test("the card says what day and whose time it is", async () => {
  const now = new Date();
  const texts = () => page.locator(".days li > :first-child").allInnerTexts();
  const today = await msg("today");
  assert.equal((await texts())[0], today);
  assert.equal((await texts()).filter((x) => x === today).length, 1);
  assert.ok((await page.locator("#sky-moon dl").innerText()).includes((await msg("macTime", "")).trim()));
  // The service cut the days in another zone than that of the city.
  const west = "Pacific/Honolulu";
  const cut = forecast(1, 0, { zone: west });
  await store({ skyWeather: { ...(await kept()), zone: west, days: cut.daily.time.map((x) => ({ when: x * 1000, low: 1, high: 2, kind: "clear", rain: null })), at: Date.now() - 1000 } });
  await until(async () => (await page.locator(".days li").first().innerText()).includes("1°"), "the other days are drawn");
  assert.equal((await texts())[0], today);
  const second = await page.evaluate(([x, z]) => new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { weekday: "short", day: "numeric", timeZone: z }).format(x), [cut.daily.time[1] * 1000, west]);
  assert.equal((await texts())[1], second);
  // Three days without a network: no temperature that looks like that of today, and the date of the data.
  answer = (route) => route.abort();
  await store({ skyWeather: { ...(await kept()), at: now - 72 * HOUR }, skyFailed: Date.now() });
  await until(async () => await page.locator("#sky-weather .sky-now").count() === 0, "the old temperature is gone");
  assert.equal(await page.locator(".hours").count(), 0);
  const day = await page.evaluate((x) => new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { day: "numeric", month: "long" }).format(x), now - 72 * HOUR);
  assert.ok((await page.locator("#sky-at").innerText()).includes(day));
  answer = null;
});

test("a place and a clock of one's own", async () => {
  if (!await card().isVisible()) await line().click();
  const own = page.locator(".own-place");
  const field = (name) => own.locator(`[name=${name}]`);
  const saved = () => page.evaluate(async () => (await chrome.storage.local.get("skyPlace")).skyPlace);
  const open = async () => { await page.locator("#sky-change").click(); await own.locator("summary").click(); };

  // The clock of a city that was found can be changed, and changed back.
  await store({ skyPlace: PLACE });
  await until(async () => await page.locator("#sky-title").innerText() === PLACE.name, "the city is there");
  await open();
  assert.deepEqual([await field("place").inputValue(), await field("zone").inputValue()], [PLACE.name, PLACE.zone]);
  await field("zone").selectOption("-03:30");
  await own.locator("button").click();
  await until(async () => (await saved()).zone === "-03:30", "the clock is saved");
  const there = (zone) => page.evaluate((z) => new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { hour: "numeric", minute: "2-digit", timeZone: z }).format(new Date()), zone);
  await until(async () => (await page.locator("#sky-zone").innerText()).includes(await there("-03:30")), "the card shows that clock");
  assert.equal((await saved()).country, PLACE.country);
  await open();
  await field("zone").selectOption(PLACE.zone);
  await own.locator("button").click();
  await until(async () => (await saved()).zone === PLACE.zone, "the city's own clock is back");

  await open();
  await field("place").fill("Дача");
  await field("latitude").fill("95");
  await field("longitude").fill("-0,04");
  await own.locator("button").click();
  await until(async () => await own.locator(".wrong").innerText() === await msg("error_sky_latitude"), "it says what is wrong");
  assert.equal(await page.evaluate(() => document.activeElement.name), "latitude");
  assert.equal((await saved()).name, PLACE.name);
  asked.length = 0;
  await field("latitude").fill("55,7558");
  await field("zone").selectOption("+05:30");
  await field("latitude").press("Enter");
  await until(async () => await page.locator("#sky-title").innerText() === "Дача", "the own place is there");
  assert.deepEqual(await saved(), { name: "Дача", region: "", country: "", latitude: 55.8, longitude: 0, zone: "+05:30" });
  await until(() => asked.length === 1, "its weather is asked for");
  assert.deepEqual([asked[0].searchParams.get("latitude"), asked[0].searchParams.get("longitude")], ["55.8", "0"]);
  assert.ok(!/Дача|55\.7558/.test(decodeURIComponent(asked[0].href)));
  await until(async () => (await page.locator("#sky-zone").innerText()).includes(await there("+05:30")), "its clock is there");
});

test("a city can be removed", async () => {
  await page.locator("#sky-forget").click();
  await until(async () => await page.locator("#sky-there").innerText() === "", "the card forgets the place");
  assert.deepEqual(await page.evaluate(() => chrome.storage.local.get(["skyPlace", "skyWeather", "skyFailed"])), {});
  assert.equal(await page.locator("#sky-place").isVisible(), true);
  await page.keyboard.press("Escape");
});

test("nothing covers anything in narrow windows and with large text", async () => {
  await store({ skyPlace: PLACE });
  await until(async () => (await weather()).includes("−4°"), "the weather is back");
  await store({ readGoal: { minutes: 30 } });
  await page.locator("#goal").waitFor();
  // A page at 200 % has half as many points in both directions.
  for (const [width, height] of [[1360, 700], [1160, 700], [760, 700], [420, 700], [340, 700], [680, 430], [350, 350]]) {
    await page.setViewportSize({ width, height });
    const found = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const it = box("#sky");
      const hit = (o) => o.width && it.left < o.right && o.left < it.right && it.top < o.bottom && o.top < it.bottom;
      return { covered: ["#books", "#flash", "#goal", "#side", "#side-open", ".rail", ".mark", "h1"].filter((s) => hit(box(s))), out: it.left < 0 || it.right > innerWidth + 1, lines: it.height, wide: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    assert.deepEqual([found.covered, found.out, found.wide], [[], false, false], `${width} × ${height}`);
    const top = await page.evaluate(() => { const all = ["#books", "#media", "#flash", "#goal", "#side-open"].map((s) => [s, document.querySelector(s).getBoundingClientRect()]).filter(([, r]) => r.width); return all.flatMap(([a, p], i) => all.slice(i + 1).filter(([, q]) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).map(([c]) => `${a} meets ${c}`)); });
    assert.deepEqual(top, [], `the buttons on top at ${width} px`);
    if (process.env.FNQ_SHOTS && width === 340) await page.screenshot({ path: `${process.env.FNQ_SHOTS}/newtab-340.png` });
    assert.ok(found.lines < 40, `one line at ${width} px: ${found.lines}`);
    await line().click();
    const inside = await card().evaluate((c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && c.scrollWidth <= c.clientWidth; });
    assert.ok(inside, `the card fits at ${width} × ${height}`);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1360, height: 860 });
});

test("the line is turned off and on in the settings", async () => {
  const logo = () => page.locator(".mark").evaluate((m) => m.getBoundingClientRect().top);
  const place = await logo();
  await options(page, "sky", flip);
  await until(async () => !await line().isVisible(), "the line is gone");
  assert.equal(await logo(), place, "nothing jumps");
  const before = asked.length;
  await page.evaluate(() => chrome.storage.local.remove("skyWeather"));
  await page.reload();
  await page.locator("#go textarea").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await line().isVisible(), false);
  assert.equal(asked.length, before);
  // It is not offered as a question.
  assert.ok(!(await page.locator("#ask").innerText()).includes(await msg("skyTitle")));
  await options(page, "sky", flip);
  await until(async () => (await weather()).includes("−4°"), "the line is back");
});

test("the field takes text before astronomy is there", async () => {
  const fresh = await b.context.newPage();
  await fresh.addInitScript(() => { globalThis.waiting = []; globalThis.requestIdleCallback = (fn) => waiting.push(fn); });
  await fresh.goto(url("newtab.html"));
  await fresh.keyboard.type("hello");
  assert.equal(await fresh.locator("#go textarea").inputValue(), "hello");
  assert.match(await fresh.locator("#sky .clock").innerText(), /\d/);
  assert.equal(await fresh.locator("#sky .moon-disk").count(), 0);
  await fresh.evaluate(() => waiting.forEach((fn) => fn()));
  await fresh.locator("#sky .moon-disk").waitFor();
  await fresh.close();
});

test("nothing went wrong on the way", () => assert.deepEqual(problems, []));
