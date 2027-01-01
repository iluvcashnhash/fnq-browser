/** Masks, as far as they need no browser: whether ready and random ones are believable, and what is refused. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MACHINES, PLACES } from "../../extension/lib/mask/data.js";
import { makeRandom, odd, ready, wrong } from "../../extension/lib/mask/make.js";

const real = { chrome: 159, dpr: 2, width: 1400, height: 850 };

test("every place has a real time zone, and its languages are written as browsers do", () => {
  assert.equal(new Set(PLACES.map((p) => p.id)).size, PLACES.length);
  for (const place of PLACES) {
    const mask = { ...ready(real)[0], timezone: place.timezone, languages: place.languages, location: { latitude: place.latitude, longitude: place.longitude, accuracy: 30 } };
    assert.deepEqual([wrong(mask), odd(mask)], [[], []], place.id);
  }
});

test("ready masks are right and differ from each other", () => {
  const all = ready(real, { language: "ru" });
  for (const mask of all) assert.deepEqual([wrong(mask), odd(mask, real).filter((h) => h !== "screen")], [[], []], mask.name);
  assert.equal(new Set(all.map((m) => m.id)).size, all.length);
  assert.equal(all[0].name, "Берлин");
  assert.equal(ready(real, { language: "de" })[0].name, "Berlin");
});

test("a thousand random masks hold together, on a fine and on an ordinary screen", () => {
  for (const dpr of [1, 2]) {
    const seen = new Set();
    for (let n = 0; n < 500; n++) {
      const mask = makeRandom({ ...real, dpr });
      assert.deepEqual([wrong(mask), odd(mask, { ...real, dpr })], [[], []], JSON.stringify(mask));
      seen.add(JSON.stringify({ ...mask, id: 0, color: 0, name: 0 }));
    }
    assert.ok(seen.size > 490, `${seen.size} different ones`);
  }
});

test("a screen is taken that the window fits into", () => {
  for (let n = 0; n < 200; n++) {
    const { screen, os } = makeRandom({ ...real, width: 1900, height: 1000 });
    if (os !== "macos") assert.ok(screen.width >= 1900, JSON.stringify(screen));
  }
});

test("a mask can stay in one country, and an unknown country leaves the choice open", () => {
  for (let n = 0; n < 50; n++) assert.equal(makeRandom(real, { country: "JP" }).timezone, "Asia/Tokyo");
  assert.deepEqual(wrong(makeRandom(real, { country: "XX" })), []);
});

test("wrong fields are named one by one", () => {
  const good = makeRandom(real);
  const bad = {
    id: "../x", name: " ", color: "red", timezone: "Europe/Nowhere", languages: ["de_DE"], os: "ios", osVersion: "15", chrome: "159", screen: { width: 10, height: 10, taskbar: 0 },
    cores: 0, memory: 7, gpu: { vendor: "a\r\nX-Header: 1", renderer: "b" }, location: { latitude: 91, longitude: 0, accuracy: 5 }, proxy: "socks5://user:secret@host:1",
  };
  for (const [field, value] of Object.entries(bad)) assert.deepEqual(wrong({ ...good, [field]: value }), [field], field);
  assert.deepEqual(wrong({ ...good, location: null, proxy: "socks5://127.0.0.1:4180" }), []);
});

test("what does not fit together is said", () => {
  const berlin = ready(real)[0];
  const mac = MACHINES.find((m) => m.os === "macos");
  assert.deepEqual(odd({ ...berlin, gpu: mac.gpu, cores: mac.cores[0] }), ["gpu"]);
  assert.deepEqual(odd({ ...berlin, languages: ["ja"] }), ["languages"]);
  assert.deepEqual(odd({ ...berlin, location: { latitude: 35, longitude: 139, accuracy: 20 } }), ["location"]);
  assert.deepEqual(odd({ ...berlin, chrome: 120 }, { chrome: 159 }), ["chrome"]);
});
