/** The logo as something that turns, and the view of the sky behind the new tab. As numbers, without a browser. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { curve, move, outline, rest, STEP } from "../../extension/lib/star.js";
import { direction, turnAt } from "../../extension/lib/sky/objects.js";
import { guess, project } from "../../extension/lib/sky/window.js";

const numbers = (text) => text.match(/-?\d+(\.\d+)?/g).map(Number);
/** The six rays of the logo. The last part of the path is its middle. */
const logo = readFileSync(new URL("../../extension/icons/ui.svg", import.meta.url), "utf8").match(/<symbol id="fnq"[^>]*>.*? d="([^"]*)"/s)[1].split("z").slice(0, 6).map(numbers);
const same = (star) => {
  const rays = outline(star).split("z").filter(Boolean).map(numbers);
  assert.equal(rays.length, 6);
  // After some steps the rays have changed places.
  for (const ray of rays) assert.ok(logo.some((own) => own.every((v, i) => Math.abs(v - ray[i]) < 0.03)), `${ray.slice(0, 4)} is a ray of the logo`);
};
const run = (star, seconds, each = () => {}) => { for (let i = 0; i < seconds * 60; i++) { each(i); if (move(star, 1 / 60) && i > 60) return true; } return false; };

test("at rest the star is the logo", () => same(rest()));

test("after any push it stops as the logo again", () => {
  for (const push of [0.3, -2.1, 2.1, 6, -13, 26]) {
    const star = { ...rest(), speed: push };
    assert.ok(run(star, 6), `it settles after ${push}`);
    same(star);
  }
});

test("one letter only nudges it, quick typing turns it", () => {
  const nudged = { ...rest(), speed: 2.1 };
  let most = 0;
  run(nudged, 6, () => { most = Math.max(most, Math.abs(nudged.turn)); });
  assert.ok(most > 0.05 && most < STEP / 2, `${most}`);
  const typed = rest();
  most = 0;
  run(typed, 2, (i) => { if (i % 6 === 0) typed.speed += 2.1; most = Math.max(most, typed.turn); });
  assert.ok(most > STEP, `${most}`);
});

test("a long pause between two pictures does not throw it off", () => {
  const star = { ...rest(), speed: 26 };
  move(star, 30);
  assert.ok(Number.isFinite(star.turn) && Math.abs(star.speed) <= 26);
  assert.ok(run(star, 6));
});

test("it flies from the logo to a star of the sky", () => {
  assert.deepEqual(curve([10, 20], [300, 40], 0), [10, 20]);
  assert.deepEqual(curve([10, 20], [300, 40], 1), [300, 40]);
  assert.ok(curve([10, 200], [300, 200], 0.5)[1] < 200, "in an arc");
});

const size = [1600, 900];
const seen = (azimuth, altitude, south = true) => project(direction({ azimuth, altitude }), south, ...size);

test("facing south, east is on the left and higher is up", () => {
  assert.ok(Math.abs(seen(180, 38)[0] - 800) < 1);
  assert.ok(seen(120, 38)[0] < 700 && seen(240, 38)[0] > 900);
  assert.ok(seen(180, 60)[1] < seen(180, 20)[1]);
  assert.equal(seen(180, -10), null);
  assert.equal(seen(0, 5), null, "what is behind is not seen");
});

test("south of the equator it faces north, and east is on the right", () => {
  assert.ok(Math.abs(seen(0, 38, false)[0] - 800) < 1);
  assert.ok(seen(60, 38, false)[0] > 900);
});

test("Sirius goes from the left to the right over London", () => {
  const at = (when) => {
    const [ra, dec] = [101.287, -16.716].map((v) => v * Math.PI / 180);
    const v = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
    const m = turnAt(new Date(when), { latitude: 51.5, longitude: -0.1 });
    return project([0, 3, 6].map((r) => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]), true, ...size);
  };
  // It stands in the south at 00:37 UTC on this night.
  assert.ok(Math.abs(at("2026-12-24T00:37Z")[0] - 800) < 12, `${at("2026-12-24T00:37Z")}`);
  assert.ok(at("2026-12-23T23:00Z")[0] < 700 && at("2026-12-24T02:15Z")[0] > 900);
});

test("without a place the clock of the Mac says about where one is", () => {
  assert.deepEqual(guess(-180), { latitude: 45, longitude: 45 });
  assert.equal(guess(300).longitude, -75);
  assert.equal(guess(-840).longitude, -150); // UTC+14 is on the other side of the date line
});
