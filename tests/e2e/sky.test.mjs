/** Moon, sun, planets and the names of full moons. The numbers to compare with are from JPL Horizons and almanacs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fullMoonNear, moonAt, nextMoon, planetsTonight, riseSet, startOfDay, where } from "../../extension/lib/sky/astro.js";
import { moonName } from "../../extension/lib/sky/moon-names.js";

const LONDON = { latitude: 51.5, longitude: -0.1, zone: "Europe/London" };
const TROMSO = { latitude: 69.6, longitude: 19, zone: "Europe/Oslo" };
const FULL = "2026-12-24T01:28Z";
const near = (date, text, minutes = 2) => assert.ok(Math.abs(date - new Date(text)) <= minutes * 60_000, `${date?.toISOString()} instead of ${text}`);
const later = (text, hours) => new Date(new Date(text).getTime() + hours * 3_600_000);

test("the phases of the moon", () => {
  near(nextMoon(new Date("2026-12-10T00:00Z"), "full"), FULL);
  const full = moonAt(new Date(FULL));
  assert.ok(full.lit > 0.99 && Math.abs(full.angle - 180) < 0.1 && full.phase === "full", JSON.stringify(full));
  assert.equal(moonAt(later(FULL, -36)).phase, "waxingGibbous");
  assert.equal(moonAt(later(FULL, 36)).phase, "waningGibbous");
  const dark = nextMoon(new Date(FULL), "new");
  assert.deepEqual([-60, 0, 60].map((h) => moonAt(later(dark, h)).phase), ["waningCrescent", "new", "waxingCrescent"]);
  const names = new Set(Array.from({ length: 60 }, (_, i) => moonAt(later(dark, i * 12)).phase));
  assert.equal(names.size, 8);
});

test("a full moon counts from a day before to 12 hours after", () => {
  for (const [hours, there] of [[-25, false], [-23, true], [0, true], [11, true], [13, false]]) assert.equal(fullMoonNear(later(FULL, hours)) !== null, there, `${hours} h`);
  near(fullMoonNear(later(FULL, 11)), FULL);
});

test("a day begins at midnight of the place", () => {
  near(startOfDay(new Date("2026-12-23T16:00Z"), "Asia/Tokyo"), "2026-12-23T15:00Z", 0);
  near(startOfDay(new Date("2026-03-29T12:00Z"), "Europe/London"), "2026-03-29T00:00Z", 0);
  near(startOfDay(new Date("2026-10-25T12:00Z"), "Europe/London"), "2026-10-24T23:00Z", 0);
  near(startOfDay(new Date("2026-04-24T12:00Z"), "Africa/Cairo"), "2026-04-23T22:00Z", 0); // there is no midnight on this day
  const own = startOfDay(new Date("2026-12-23T12:00Z"));
  assert.deepEqual([own.getHours(), own.getMinutes()], [0, 0]);
});

test("sunrise and sunset belong to the day of the place", () => {
  const june = riseSet("Sun", new Date("2026-06-21T12:00Z"), LONDON);
  near(june.rise, "2026-06-21T03:43Z");
  near(june.set, "2026-06-21T20:21Z");
  // It is already the 24th in Tokyo.
  const tokyo = riseSet("Sun", new Date("2026-12-23T16:00Z"), { latitude: 35.7, longitude: 139.7, zone: "Asia/Tokyo" });
  assert.equal(tokyo.rise.toISOString().slice(0, 13), "2026-12-23T21");
  const change = riseSet("Sun", new Date("2026-03-29T12:00Z"), LONDON);
  assert.ok(change.rise < change.set && change.always === null);
});

test("where the sun or the moon does not rise or set, this is said", () => {
  assert.deepEqual(riseSet("Sun", new Date("2026-12-23T12:00Z"), TROMSO), { rise: null, set: null, always: "down" });
  assert.deepEqual(riseSet("Sun", new Date("2026-06-21T12:00Z"), TROMSO), { rise: null, set: null, always: "up" });
  assert.equal(riseSet("Moon", new Date("2026-12-23T12:00Z"), TROMSO).always, "up");
});

test("places in the sky agree with JPL Horizons from 1900 to 2100", () => {
  const BODIES = ["Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn"];
  for (const [when, rows] of Object.entries({
    "1900-06-15T22:00Z": [[332.010155, -10.626192], [117.716167, -0.41349], [315.921564, -1.91975], [304.738062, 1.450407], [4.234813, -20.578079], [171.900991, 18.073507], [144.064398, 8.590747]],
    "2026-12-23T22:00Z": [[309.332497, -53.726683], [128.527643, 57.675542], [316.031216, -57.13722], [27.674087, -49.207183], [76.068136, 3.168814], [83.850972, 12.305944], [240.868895, 22.26093]],
    "2100-06-15T22:00Z": [[331.883841, -10.581238], [238.56611, 18.975261], [338.479609, -17.27215], [9.720225, -23.865961], [296.46905, 5.546077], [226.306076, 24.300427], [219.11174, 25.834033]],
  })) for (const [i, [azimuth, altitude]] of rows.entries()) {
    const at = where(BODIES[i], new Date(when), LONDON, null);
    assert.ok(Math.abs(at.azimuth - azimuth) < 0.1 && Math.abs(at.altitude - altitude) < 0.1, `${BODIES[i]} ${when}: ${JSON.stringify(at)}`);
  }
});

test("planets of the night", () => {
  const evening = planetsTonight(new Date("2026-12-23T12:00Z"), LONDON);
  const names = evening.map((p) => p.body);
  assert.ok(names.includes("Jupiter") && names.includes("Saturn") && !names.includes("Mercury"), names.join());
  for (const p of evening) assert.ok(p.from <= p.best && p.best <= p.to && where(p.body, p.best, LONDON).altitude > 8);
  // In the middle of the night it is still the same night, and by day the coming one.
  assert.deepEqual(planetsTonight(new Date("2026-12-24T03:00Z"), LONDON).map((p) => p.body), names);
  assert.ok(planetsTonight(new Date("2026-12-24T10:00Z"), LONDON)[0].from > new Date("2026-12-24T15:00Z"));
  assert.equal(planetsTonight(new Date("2026-06-21T12:00Z"), TROMSO), null);
});

test("every full moon has its name", () => {
  const names = (year, zone = "UTC") => {
    const found = [];
    for (let at = nextMoon(new Date(Date.UTC(year, 0, 1)), "full"); at.getUTCFullYear() === year; at = nextMoon(later(at, 24), "full")) found.push(`${at.getUTCMonth() + 1}-${at.getUTCDate()} ${moonName(at, zone)}`);
    return found;
  };
  assert.deepEqual(names(2026), ["1-3 wolf", "2-1 snow", "3-3 worm", "4-2 pink", "5-1 flower", "5-31 blue", "6-29 strawberry", "7-29 buck", "8-28 sturgeon", "9-26 harvest", "10-26 hunter", "11-24 beaver", "12-24 cold"]);
  assert.deepEqual(names(2028).slice(-5), ["9-3 corn", "10-3 harvest", "11-2 hunter", "12-2 cold", "12-31 blue"]);
  // The last one comes in the evening of London, when Kiritimati already has the first of January.
  const last = nextMoon(new Date("2028-12-20T00:00Z"), "full");
  assert.deepEqual([moonName(last, "Europe/London"), moonName(last, "Pacific/Kiritimati")], ["blue", "wolf"]);
});
