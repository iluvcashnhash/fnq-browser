/** The city and its weather, with stand-ins for the browser's storage and for the service. */
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { forecast, TOKYO } from "./sky-samples.mjs";

let data = {}, asked = [], answer;
const pick = (keys) => Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
globalThis.chrome = { storage: { local: {
  get: async (keys) => pick(keys),
  set: async (more) => { data = { ...data, ...structuredClone(more) }; },
  remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
  onChanged: { addListener() {} },
} } };
let last = Promise.resolve();
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request: (_, work) => (last = last.then(work, work)) } } });
const answering = globalThis.fetch = async (url, options) => { asked.push({ url: new URL(url), options }); return answer(new URL(url)); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const { findPlaces, kindOf, ownPlace, place, refresh: weather, setPlace, stored, turn } = await import("../../extension/lib/sky/weather.js");

const START = Date.parse("2026-12-23T13:00Z");
beforeEach(() => {
  data = {}; asked = []; answer = () => json(forecast(-4, 73));
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: START });
  mock.method(console, "warn", () => {});
});
const pass = (minutes) => mock.timers.setTime(Date.now() + minutes * 60_000);

test("without a city nothing is asked for", async () => {
  assert.equal(await weather(), null);
  assert.deepEqual(await findPlaces("  ", "ru"), []);
  assert.equal(asked.length, 0);
});

test("a city is found, and its place is rounded", async () => {
  answer = () => json({ results: [TOKYO, { ...TOKYO, timezone: "No/Where" }, { name: "Broken" }] });
  const found = await findPlaces(" Токио ", "ru");
  assert.deepEqual(found[0], { name: "Токио", region: "Токио", country: "Япония", latitude: 35.7, longitude: 139.7, zone: "Asia/Tokyo" });
  assert.deepEqual([found.length, found[1].zone], [2, undefined]);
  assert.equal(asked[0].url.origin, "https://geocoding-api.open-meteo.com");
  assert.equal(asked[0].url.searchParams.get("name"), "Токио");
  answer = () => json({});
  assert.deepEqual(await findPlaces("xyzzy", "ru"), []);
  answer = () => json({}, 500);
  await assert.rejects(findPlaces("Токио", "ru"), { code: "sky_unavailable" });
});

test("a place of one's own", () => {
  const typed = (more) => ownPlace({ name: " Дача ", latitude: "55,7558", longitude: "−37.64", zone: "+05:30", ...more });
  assert.deepEqual(typed(), { name: "Дача", region: "", country: "", latitude: 55.8, longitude: -37.6, zone: "+05:30" });
  assert.deepEqual([typed({ name: " " }).name, typed({ zone: "" }).zone, typed({ zone: "Moon/Base" }).zone], ["55.8°, −37.6°", undefined, undefined]);
  assert.ok(Object.is(typed({ latitude: "-0,01" }).latitude, 0));
  for (const latitude of ["", " ", "91", "-90,1", "север", "1e1", "0x10", "5 5"]) assert.throws(() => typed({ latitude }), { code: "sky_latitude", field: "latitude" }, latitude);
  for (const longitude of ["", "181", "-180.5"]) assert.throws(() => typed({ longitude }), { code: "sky_longitude" }, longitude);
  assert.equal(typed({ longitude: "180" }).longitude, 180);
});

test("only rounded coordinates go out", async () => {
  await setPlace({ name: "Дом", region: "Тайна", country: "", latitude: 35.7, longitude: 139.7, zone: "Asia/Tokyo" });
  const got = await weather();
  assert.deepEqual([got.now.temperature, got.now.kind, got.hours.length, got.days.length], [-4, "snow", 24, 5]);
  const { url, options } = asked[0];
  assert.equal(url.origin + url.pathname, "https://api.open-meteo.com/v1/forecast");
  assert.deepEqual([url.searchParams.get("latitude"), url.searchParams.get("longitude"), url.searchParams.get("timezone")], ["35.7", "139.7", "auto"]);
  assert.ok(!/Дом|Тайна|Tokyo/.test(decodeURIComponent(url.href)));
  assert.deepEqual([options.credentials, options.referrerPolicy, options.cache], ["omit", "no-referrer", "no-store"]);
});

test("one answer serves all tabs for half an hour", async () => {
  await setPlace({ latitude: 1, longitude: 2 });
  await Promise.all([weather(), weather(), weather()]);
  pass(29);
  await weather();
  assert.equal(asked.length, 1);
  pass(2);
  await weather();
  assert.equal(asked.length, 2);
  mock.timers.setTime(START - 86_400_000); // a clock that was set back must not stop it
  await weather();
  assert.equal(asked.length, 3);
});

test("a bad answer keeps the last weather, and the next try waits", async () => {
  await setPlace({ latitude: 1, longitude: 2 });
  const { at } = await weather();
  for (const bad of [() => json({}, 503), () => new Response("<html>"), () => json({ current: {} }), () => json({ ...forecast(1, 0), daily: null }), () => { throw new TypeError("offline"); }]) {
    pass(31);
    answer = bad;
    const before = asked.length;
    assert.equal((await weather()).at, at);
    pass(4);
    await weather();
    assert.equal(asked.length, before + 1);
  }
  pass(6);
  answer = () => json(forecast(5, 0));
  assert.equal((await weather()).now.temperature, 5);
});

test("an answer for a city that was changed or removed is dropped", async () => {
  await setPlace({ latitude: 1, longitude: 2 });
  answer = async () => { await setPlace(null); return json(forecast(9, 0)); };
  assert.equal(await weather(), null);
  assert.deepEqual(data, {});
  await setPlace({ latitude: 1, longitude: 2 });
  answer = async () => { await setPlace({ latitude: 3, longitude: 4 }); return json(forecast(9, 0)); };
  assert.equal(await weather(), null);
  assert.equal(data.skyWeather, undefined);
  answer = async () => { await setPlace(null); throw new Error("offline"); };
  await weather();
  assert.deepEqual(data, {});
});

test("what is known is there while the service is slow, and a new city does not wait for the old one", async () => {
  await setPlace({ latitude: 1, longitude: 2 });
  await weather();
  pass(31);
  let stopped = false;
  globalThis.fetch = (url, { signal }) => new Promise((_, no) => signal.addEventListener("abort", () => { stopped = true; no(signal.reason); }));
  const slow = weather();
  await new Promise((r) => setImmediate(r));
  assert.equal((await stored()).weather.now.temperature, -4);
  await setPlace({ latitude: 1, longitude: 2 });
  assert.equal(await slow, null);
  assert.deepEqual([stopped, data.skyFailed, await stored()], [true, undefined, { here: { latitude: 1, longitude: 2 }, weather: null, failed: false }]);
  globalThis.fetch = answering;
  assert.equal((await weather()).now.temperature, -4);
});

test("another city, no city and the switch", async () => {
  await setPlace({ latitude: 1, longitude: 2 });
  await weather();
  await setPlace({ latitude: 3, longitude: 4 });
  assert.equal(data.skyWeather, undefined);
  await turn(false);
  assert.equal(await weather(), null);
  assert.equal(asked.length, 1);
  await turn(true);
  await weather();
  assert.equal(asked.length, 2);
  await setPlace(null);
  assert.deepEqual([await place(), data], [null, {}]);
});

test("numbers of the weather have a kind", () => {
  assert.deepEqual([0, 1, 2, 3, 45, 53, 61, 81, 73, 86, 95, 99].map(kindOf), ["clear", "clear", "partly", "cloudy", "fog", "drizzle", "rain", "rain", "snow", "snow", "storm", "storm"]);
});
