/** The numbers of the flight through the solar system, against JPL Horizons and against what is known of the planets. */
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { test } from "node:test";
import * as A from "../../extension/lib/sky/astronomy.js";
import { ALL, AU, FACTS, layout, long, orbit, path, PLANETS, sizeOf, stretch, systemAt, yearOf } from "../../extension/lib/sky/system.js";
import { clock, FIRST, FLIGHT_SPEEDS, LAST, SKY_SPEEDS, toWall, withDay, yearDay } from "../../extension/lib/sky/time.js";

const DAY = 86_400_000;
const NOW = new Date("2026-12-23T18:00Z");
const RAD = Math.PI / 180;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const minus = (a, b) => a.map((v, i) => v - b[i]);
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / long(a) / long(b)))) / RAD;

// Places from the middle of the sun, ecliptic of J2000, AU, at a Julian date in TDB. From ssd.jpl.nasa.gov/horizons.
const HORIZONS = [
  ["Mercury", 2415171.5, [0.0500247, 0.3028371, 0.0200944]],
  ["Mercury", 2461398.5, [-0.109651, -0.4528175, -0.0269494]],
  ["Mercury", 2488220.5, [-0.2778619, -0.3609191, -0.0040986]],
  ["Venus", 2415171.5, [-0.4868827, -0.5352016, 0.0209777]],
  ["Venus", 2461398.5, [-0.4465613, 0.561832, 0.0334876]],
  ["Earth", 2415171.5, [-0.3231904, -0.9614257, -0.0002227]],
  ["Earth", 2461398.5, [-0.0308215, 0.9831131, -6.34e-05]],
  ["Earth", 2488220.5, [-0.3592064, -0.9479808, 0.0002252]],
  ["Moon", 2461398.5, [-0.030859, 0.9854921, 0.0001006]],
  ["Moon", 2488220.5, [-0.356547, -0.9483361, 0.0002687]],
  ["Mars", 2461398.5, [-0.9388578, 1.3455802, 0.0512187]],
  ["Mars", 2488220.5, [-1.2354432, 1.1037843, 0.0532608]],
  ["Jupiter", 2415171.5, [-2.0259274, -4.944305, 0.0655601]],
  ["Jupiter", 2461398.5, [-3.9503066, 3.5825146, 0.0735013]],
  ["Jupiter", 2488220.5, [-5.0872302, -1.9541449, 0.121889]],
  ["Saturn", 2415171.5, [0.4297499, -10.0592947, 0.1600198]],
  ["Saturn", 2461398.5, [9.1338497, 2.2234124, -0.4023054]],
  ["Saturn", 2488220.5, [-8.8961975, -3.8677109, 0.4215923]],
  ["Uranus", 2461398.5, [8.6330966, 17.4022181, -0.047306]],
  ["Uranus", 2488220.5, [18.658277, 7.0783065, -0.2150128]],
  ["Neptune", 2415171.5, [1.039735, 29.8484865, -0.6386513]],
  ["Neptune", 2461398.5, [29.8220335, 1.6448257, -0.7211171]],
];
test("everything stands where JPL Horizons has it, from 1900 to 2100", () => {
  for (const [id, day, [x, y, z]] of HORIZONS) {
    const { at } = systemAt(A.AstroTime.FromTerrestrialTime(day - 2_451_545))[id];
    const right = [x, z, -y];
    assert.ok(angle(at, right) < 0.02, `${id} ${day}: ${angle(at, right)}° off`);
    assert.ok(Math.abs(long(at) / long(right) - 1) < 1e-3, `${id} ${day}: ${long(at)} and not ${long(right)} AU`);
  }
});

test("everything is turned the right way", () => {
  const noon = systemAt(new Date("2026-04-15T12:00Z")); // the clock and the sun agree on this day
  const toSun = noon.Earth.at.map((v) => -v);
  assert.ok(Math.abs(angle(noon.Earth.north, toSun) - 80.3) < 0.5); // the sun stands at 9.7° north
  const east = [1, 2, 0].map((i, k) => noon.Earth.north[i] * noon.Earth.prime[(i + 1) % 3] - noon.Earth.north[(i + 1) % 3] * noon.Earth.prime[i]);
  assert.ok(Math.abs(Math.atan2(dot(toSun, east), dot(toSun, noon.Earth.prime)) / RAD) < 1, "noon is in Greenwich");
  const evening = systemAt(new Date("2026-04-15T18:00Z"));
  const [n, p] = [evening.Earth.north, evening.Earth.prime];
  const e = [1, 2, 0].map((i) => n[i] * p[(i + 1) % 3] - n[(i + 1) % 3] * p[i]);
  const s = evening.Earth.at.map((v) => -v);
  assert.ok(Math.abs(Math.atan2(dot(s, e), dot(s, p)) / RAD + 90) < 1, "six hours later it is noon at 90° west");
  for (let i = 0; i < 40; i++) {
    const { Moon } = systemAt(new Date(NOW.getTime() + i * 3 * DAY));
    assert.ok(angle(Moon.prime, Moon.from.map((v) => -v)) < 10.5, "the moon shows its near side");
  }
  const { Saturn } = systemAt(NOW);
  const up = [1, 2, 0].map((i) => Saturn.speed[i] * Saturn.from[(i + 1) % 3] - Saturn.speed[(i + 1) % 3] * Saturn.from[i]);
  const tilt = angle(Saturn.north, up);
  assert.ok(Math.abs(Math.min(tilt, 180 - tilt) - 26.7) < 0.2, `Saturn leans by ${tilt}°`);
  for (const id of ALL) { const b = systemAt(NOW)[id]; assert.ok(Math.abs(dot(b.north, b.prime)) < 1e-9 && Math.abs(long(b.prime) - 1) < 1e-9, id); }
});

test("an orbit goes through its body, now and later", () => {
  const system = systemAt(NOW);
  for (const id of ALL.slice(1)) {
    const line = orbit(id, system[id]);
    const point = (i) => [...line.slice(i * 3, i * 3 + 3)];
    const count = line.length / 3;
    for (const i of [0, count - 1]) assert.ok(long(minus(point(i), system[id].from)) < 1e-9, id);
    assert.ok(dot(minus(point(1), point(0)), system[id].speed) > 0, `${id} goes forward along its orbit`);
    const later = systemAt(new Date(NOW.getTime() + yearOf(id) * DAY / 10))[id].from;
    const miss = Math.min(...Array.from({ length: count }, (_, i) => long(minus(point(i), later)))) / long(later);
    assert.ok(miss < 0.03, `${id} is ${miss} off its orbit`);
  }
});

test("days follow from how the planets turn", () => {
  for (const id of [...PLANETS, "Moon"]) {
    const [a, b] = [0, 1].map((day) => A.RotationAxis(id, new Date(NOW.getTime() + day * DAY)).spin);
    const around = id === "Moon" ? yearOf("Earth") : yearOf(id);
    const days = Math.abs(1 / ((b - a) / 360 - 1 / around));
    assert.ok(Math.abs(days * 24 / FACTS[id].day - 1) < 0.02, `${id}: ${days * 24} and not ${FACTS[id].day} hours`);
  }
});

test("compressed, nothing touches anything, and at the true scale all is as it is", () => {
  for (let i = 0; i < 1100; i++) {
    const places = layout(systemAt(new Date(NOW.getTime() + i * 10 * DAY)), 0);
    for (const [k, a] of ALL.entries()) for (const b of ALL.slice(k + 1)) {
      const wide = (id) => sizeOf(id, 0) * (id === "Saturn" ? 2.35 : 1);
      assert.ok(long(minus(places[a], places[b])) > (wide(a) + wide(b)) * 1.1, `${a} and ${b}`);
    }
  }
  const system = systemAt(NOW);
  const places = layout(system, 1);
  for (const id of ALL) assert.ok(long(minus(places[id], system[id].at.map((v) => v * AU))) < 1e-9, id);
  assert.ok(Math.abs(sizeOf("Earth", 1) / AU * A.KM_PER_AU - 6378.1) < 1e-6);
  assert.ok(stretch("Mars", 1.5, 0.5) > 0);
});

test("the way of the camera begins and ends where it should", () => {
  for (const [from, to, far] of [[1, 1, 0], [100, 2, 0], [1, 2, 50], [90, 1, 55], [1e-3, 5e-3, 300], [5e-3, 1e-4, 0.0257], [2000, 1e-3, 300], [1, 1, 1e-6]]) {
    const way = path(from, to, far);
    assert.ok(way.length >= 0 && Number.isFinite(way.length), `${from} ${to} ${far}`);
    let last = -1;
    for (let i = 0; i <= 200; i++) {
      const { gone, wide } = way.at(i / 200);
      assert.ok(gone >= last - 1e-12 && gone <= 1 && wide > 0 && Number.isFinite(wide), `${from} ${to} ${far} at ${i}: ${gone} ${wide}`);
      last = gone;
    }
    const near = way.at(1 - 1e-9);
    assert.ok(Math.abs(near.wide / to - 1) < 1e-3 && (1 - near.gone) * far < to * 1e-3, `it arrives: ${near.wide} ${near.gone}`);
    assert.ok(Math.abs(way.at(1e-9).wide / from - 1) < 1e-3 && way.at(1e-9).gone * far < from * 1e-3);
  }
});

test("the slider of the year", () => {
  assert.deepEqual(yearDay(new Date("2028-02-29T10:00Z"), "UTC"), { day: 59, days: 366 });
  assert.deepEqual(yearDay(new Date("2026-12-31T22:00Z"), "Europe/Moscow"), { day: 0, days: 365 });
  assert.equal(toWall(withDay(new Date("2028-05-05T10:20Z"), 59, "UTC"), "UTC"), "2028-02-29T10:20");
  assert.equal(toWall(withDay(new Date("2026-01-10T20:00Z"), 200, "Europe/Oslo"), "Europe/Oslo"), "2026-07-20T21:00");
  for (const edge of [FIRST, LAST]) for (const zone of ["Pacific/Kiritimati", "Etc/GMT+12", undefined]) {
    const { day, days } = yearDay(new Date(edge), zone);
    assert.ok(day >= 0 && day < days);
    for (const d of [0, days - 1]) assert.ok(!Number.isNaN(withDay(new Date(edge), d, zone).getTime()));
  }
});

test("each view has its speeds", () => {
  let now = NOW.getTime();
  const time = clock({ now: () => now });
  time.faster(1, FLIGHT_SPEEDS);
  assert.equal(time.pace, 3600);
  for (let i = 0; i < 9; i++) time.faster(1, FLIGHT_SPEEDS);
  assert.equal(time.pace, 2_629_800);
  time.fit(SKY_SPEEDS);
  assert.equal(time.pace, 86_400);
  for (let i = 0; i < 9; i++) time.faster(-1);
  assert.equal(time.pace, -86_400);
  time.faster(1); time.faster(1);
  time.fit(FLIGHT_SPEEDS);
  assert.equal(time.pace, -3600);
  const calm = clock({ now: () => now, still: () => true });
  calm.faster(1, FLIGHT_SPEEDS, DAY);
  assert.equal(calm.at - NOW, DAY);
});

test("the pictures are there and not too big", () => {
  const folder = new URL("../../extension/lib/sky/planets/", import.meta.url);
  const files = readdirSync(folder);
  for (const id of ALL) assert.ok(files.includes(`${id}.webp`), id);
  for (const more of ["Earth-night.webp", "Earth-clouds.webp", "Saturn-rings.png", "LICENSE.txt"]) assert.ok(files.includes(more), more);
  assert.ok(files.reduce((all, f) => all + statSync(new URL(f, folder)).size, 0) < 8 * 1024 * 1024);
});
