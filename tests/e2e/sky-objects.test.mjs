/** The catalog and the time of the planetarium, against Astronomy Engine's own way from a star to the horizon. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as A from "../../extension/lib/sky/astronomy.js";
import { riseSet, startOfDay, where } from "../../extension/lib/sky/astro.js";
import { anglesOf, catalogOf, details, direction, search, skyAt } from "../../extension/lib/sky/objects.js";
import { clock, dayOf, FIRST, fromWall, LAST, toWall } from "../../extension/lib/sky/time.js";

const data = JSON.parse(readFileSync(new URL("../../extension/lib/sky/stars.json", import.meta.url)));
const RU = { Sun: "Солнце", Moon: "Луна", Mercury: "Меркурий", Venus: "Венера", Mars: "Марс", Jupiter: "Юпитер", Saturn: "Сатурн", Uranus: "Уран", Neptune: "Нептун" };
const KINDS = { star: "звезда", planet: "планета", constellation: "созвездие", sun: "наша звезда", moon: "спутник Земли" };
const catalog = catalogOf(data, "ru", (body) => RU[body], (kind) => KINDS[kind]);
const named = (name) => catalog.all.find((o) => o.name === name);
const MOSCOW = { latitude: 55.8, longitude: 37.6, zone: "Europe/Moscow" };
const SYDNEY = { latitude: -33.9, longitude: 151.2, zone: "Australia/Sydney" };
const TROMSO = { latitude: 69.6, longitude: 19, zone: "Europe/Oslo" };
const NIGHT = new Date("2026-12-23T18:00Z");
/** The angle between two directions, in degrees. */
const apart = (a, b) => 2 * Math.asin(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2) * 180 / Math.PI;

test("the catalog is whole", () => {
  assert.equal(catalog.count, 5044);
  assert.equal(catalog.constellations.length, 88);
  assert.equal(new Set(catalog.all.map((o) => o.id)).size, catalog.all.length);
  assert.ok(catalog.all.every((o) => o.name && o.other));
  assert.ok(data.stars.every(Number.isFinite));
});

test("stars stand where the engine sees them, from 1900 to 2100, also close to the horizon", () => {
  let low = 0;
  for (const place of [MOSCOW, SYDNEY, TROMSO]) for (const date of [new Date("1900-03-01T03:00Z"), NIGHT, new Date("2100-07-01T21:00Z")]) {
    const sky = skyAt(date, place, catalog);
    for (const star of catalog.all.filter((o) => o.kind === "star" && o.magnitude < 2.6)) {
      const seen = [...sky.stars.slice(star.star * 3, star.star * 3 + 3)];
      const right = where((A.DefineStar("Star2", star.at[0] / 15, star.at[1], 1000), "Star2"), date, place);
      if (Math.abs(right.altitude) < 3) low++;
      assert.ok(apart(seen, direction(right)) < 0.05, `${star.name} ${date.toISOString()} ${apart(seen, direction(right))}`);
      assert.ok(Math.abs(Math.hypot(...seen) - 1) < 1e-5);
    }
  }
  assert.ok(low > 3, "some stood close to the horizon");
});

test("directions and angles are the same thing", () => {
  for (const azimuth of [0, 45, 90, 180, 271]) for (const altitude of [-60, 0, 45, 89]) {
    const back = anglesOf(direction({ azimuth, altitude }));
    assert.ok(Math.abs(back.azimuth - azimuth) < 1e-6 && Math.abs(back.altitude - altitude) < 1e-6);
  }
  assert.deepEqual(direction({ azimuth: 90, altitude: 0 }).map(Math.round), [1, 0, -0]);
});

test("the light on the moon fits its phase", () => {
  for (const date of [NIGHT, new Date("2026-12-31T00:00Z"), new Date("2027-01-07T12:00Z"), new Date("2027-01-15T12:00Z")]) {
    const sky = skyAt(date, MOSCOW, catalog);
    const moon = sky.bodies.find((b) => b.object.body === "Moon").at;
    const toUs = moon.map((v) => -v);
    const lit = (1 + toUs.reduce((sum, v, i) => sum + v * sky.moonLight[i], 0)) / 2;
    assert.ok(Math.abs(lit - A.Illumination("Moon", date).phase_fraction) < 0.02, `${date.toISOString()} ${lit}`);
  }
});

test("details follow the pass that is going on, or the next one", () => {
  for (const start of ["1900-01-03T00:00Z", "1968-05-05T00:00Z", NIGHT]) for (const place of [MOSCOW, SYDNEY]) for (const object of catalog.all.filter((o) => o.kind !== "star" || o.magnitude < 2.2)) for (let h = 0; h < 24; h += 6) {
    const date = new Date(new Date(start).getTime() + h * 3_600_000);
    const d = details(object, date, place);
    if (d.never) { assert.equal(d.rise ?? d.set, null); continue; }
    assert.ok(d.rise && d.set, `${object.name} has both`);
    assert.ok(d.rise < d.top && d.top < d.set, `${object.name} ${d.rise.toISOString()} ${d.top.toISOString()} ${d.set.toISOString()}`);
    if (d.up) assert.ok(d.rise <= date && date <= d.set); else assert.ok(date <= d.rise && d.rise - date < 1.2 * 86_400_000);
    if (Math.abs(d.altitude) > 1) assert.equal(d.up, d.altitude > 0, object.name);
  }
});

test("what never sets and what never rises", () => {
  assert.equal(details(named("Полярная"), NIGHT, MOSCOW).never, "sets");
  assert.equal(details(named("Канопус"), NIGHT, MOSCOW).never, "rises");
  assert.equal(details(named("Канопус"), NIGHT, SYDNEY).never, null);
  const sun = named("Солнце");
  assert.equal(details(sun, NIGHT, TROMSO).never, "rises");
  assert.equal(details(sun, new Date("2026-06-21T12:00Z"), TROMSO).never, "sets");
  for (const latitude of [90, -90]) for (const object of [sun, named("Луна"), named("Сириус")]) assert.ok(details(object, NIGHT, { latitude, longitude: 0 }).top);
});

test("sunrise is the same as in the card", () => {
  const card = riseSet("Sun", NIGHT, MOSCOW);
  const d = details(named("Солнце"), new Date(card.rise.getTime() + 3_600_000), MOSCOW);
  assert.ok(Math.abs(d.rise - card.rise) < 2000 && Math.abs(d.set - card.set) < 2000);
  assert.ok(Math.abs(d.distance - 0.984) < 0.002);
});

test("search", () => {
  const first = (text) => search(text, catalog)[0]?.name;
  assert.deepEqual(["сир", "орион", "луна", "vega", "большая мед", "МАРС", "ursa maj", "полярная"].map(first), ["Сириус", "Орион", "Луна", "Вега", "Большая Медведица", "Марс", "Большая Медведица", "Полярная"]);
  assert.deepEqual(["полярная звезда", "созвездие Орион", "планета марс", "north star", "alpha centauri", "звезда вега", "большой ковш", "чертан"].map(first), ["Полярная", "Орион", "Марс", "Полярная", "Ригиль Кентаурус", "Вега", "Большая Медведица", "Чертан"]);
  assert.equal(search("планета", catalog).length, 7);
  assert.deepEqual(search("созвездие сириус", catalog), []);
  assert.deepEqual(search("  ", catalog), []);
  assert.deepEqual(search("абракадабра", catalog), []);
  assert.ok(search("а", catalog).length === 8);
});

test("the clock of the place and back", () => {
  for (const zone of ["Europe/Moscow", "+05:30", "-03:30", "Asia/Kathmandu", "Pacific/Kiritimati", undefined]) for (const text of ["2026-12-23T21:40", "1900-01-02T00:05", "2100-12-30T23:59"])
    assert.equal(toWall(fromWall(text, zone), zone), text, `${zone} ${text}`);
  // New York skips from 2:00 to 3:00 on 2026-03-08 and has 1:30 twice on 2026-11-01.
  assert.equal(toWall(fromWall("2026-03-08T02:30", "America/New_York"), "America/New_York"), "2026-03-08T03:30");
  assert.equal(fromWall("2026-11-01T01:30", "America/New_York").toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(fromWall("2026-03-08T12:00", "America/New_York").toISOString(), "2026-03-08T16:00:00.000Z");
  assert.equal(fromWall("", "Europe/Moscow"), null);
  assert.equal(fromWall("2026-13-40T12:00", "Europe/Moscow"), null);
  const hours = (day) => dayOf(new Date(`${day}T17:00Z`), "America/New_York").length / 3_600_000;
  assert.deepEqual(["2026-03-08", "2026-11-01", "2026-12-23"].map(hours), [23, 25, 24]);
  assert.equal(startOfDay(NIGHT, "+05:30").toISOString(), "2026-12-22T18:30:00.000Z");
});

test("a sun of one's own offset is the same sun", () => {
  const [a, b] = [MOSCOW, { ...MOSCOW, zone: "+03:00" }].map((place) => riseSet("Sun", NIGHT, place));
  assert.equal(a.rise.getTime(), b.rise.getTime());
});

test("the clock runs, stops, turns back and stays within its years", () => {
  let real = NIGHT.getTime(), calm = false, changes = 0;
  const c = clock({ now: () => real, still: () => calm, changed: () => changes++ });
  const at = () => (c.at - NIGHT) / 1000;
  assert.ok(c.live && !c.moves);
  c.faster(1); real += 2000;
  assert.deepEqual([c.pace, at(), c.moves, c.live], [60, 120, true, false]);
  c.toggle(); real += 5000;
  assert.deepEqual([at(), c.moves], [120, false]);
  c.toggle(); c.faster(-1); assert.equal(c.pace, 1);
  c.faster(-1); assert.equal(c.pace, -60);
  real += 1000; assert.equal(at(), 60);
  for (let i = 0; i < 9; i++) c.faster(-1);
  assert.equal(c.pace, -86_400);
  real += 3_600_000_000; assert.equal(c.at.getTime(), FIRST); assert.equal(c.moves, false);
  c.go(new Date("3000-01-01")); assert.equal(c.at.getTime(), LAST);
  c.now(); assert.ok(c.live);
  // At the end of its years time can turn around at once.
  c.go(new Date(LAST)); c.faster(1); assert.equal(c.moves, false); c.faster(-1); c.faster(-1); assert.equal(c.moves, true);
  // Fast time waits while nobody looks, the real time does not.
  c.go(NIGHT); c.hold(true); real += 60_000; assert.equal(at(), 0); c.hold(false); real += 1000; assert.equal(at(), -60);
  c.now(); c.hold(true); real += 60_000; assert.ok(c.live); c.hold(false);
  calm = true; c.go(NIGHT); c.faster(1);
  assert.deepEqual([at(), c.paused, c.moves], [3600, true, false]);
  assert.ok(changes > 10);
});

test("the moon keeps its phase and its tilt wherever the camera looks", async () => {
  const { facing } = await import("../../extension/lib/sky/dome.js");
  const { PerspectiveCamera } = await import("../../extension/lib/three/three.module.js");
  for (const date of [new Date("2026-12-30T03:00Z"), new Date("2027-01-04T05:00Z")]) {
    const sky = skyAt(date, MOSCOW, catalog);
    const at = sky.bodies.find((b) => b.object.body === "Moon").at;
    const { azimuth, altitude } = anglesOf(at);
    for (const side of [-45, -20, 0, 20, 45]) for (const up of [-25, 0, 25]) {
      const camera = new PerspectiveCamera(70, 1, 0.01, 10);
      camera.lookAt(...direction({ azimuth: azimuth + side, altitude: altitude + up }));
      camera.updateMatrixWorld();
      const [, , toEye] = facing(at, camera.matrixWorldInverse)(sky.moonLight);
      assert.ok(Math.abs((1 + toEye) / 2 - A.Illumination("Moon", date).phase_fraction) < 0.02, `${side} ${up} ${toEye}`);
    }
  }
});
