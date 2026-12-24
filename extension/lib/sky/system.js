/**
 * The solar system as numbers: where everything is, how it is turned, and how it is made to fit into a picture.
 * Knows nothing of a page. Vectors lie in the ecliptic of the year 2000: x to the spring point, y north, z completes them.
 */
import * as A from "./astronomy.js";

const RAD = Math.PI / 180;
export const PLANETS = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
export const ALL = ["Sun", ...PLANETS, "Moon"];

/** Radius at the equator in km, how flat the poles are, and hours from one sunrise to the next. */
export const FACTS = {
  Sun: { km: 695_700, flat: 0 },
  Mercury: { km: 2439.7, flat: 0, day: 4222.6 },
  Venus: { km: 6051.8, flat: 0, day: 2802 },
  Earth: { km: 6378.1, flat: 0.0034, day: 24 },
  Moon: { km: 1737.4, flat: 0, day: 708.7 },
  Mars: { km: 3396.2, flat: 0.0059, day: 24.66 },
  Jupiter: { km: 71_492, flat: 0.0649, day: 9.926 },
  Saturn: { km: 60_268, flat: 0.098, day: 10.56 },
  Uranus: { km: 25_559, flat: 0.0229, day: 17.24 },
  Neptune: { km: 24_764, flat: 0.0171, day: 16.11 },
};
/** Days in which the sun turns around at its equator. */
export const SUN_TURN = 25.4;
/** Days of one way around the sun, or for the moon around the earth. */
export const yearOf = (id) => (id === "Moon" ? 27.32 : A.PlanetOrbitalPeriod(id));
/** The rings of Saturn on their picture, from the left edge to the right one, in radii of the planet. */
export const RINGS = [1.164, 2.305];

/* ---------- where things are ---------- */

const { rot } = A.Rotation_EQJ_ECL();
/** From the equator of the year 2000 to the vectors of this file. */
export function world(x, y, z) {
  const [a, b, c] = [0, 1, 2].map((to) => rot[0][to] * x + rot[1][to] * y + rot[2][to] * z);
  return [a, c, -b];
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sum = (a, b, by = 1) => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];
export const long = (v) => Math.hypot(...v);

/** The axis of a body, and the direction in which its prime meridian looks. */
function turnOf(id, time) {
  const { ra, dec, spin } = A.RotationAxis(id, time);
  const [a, d, w] = [ra * 15 * RAD, dec * RAD, (spin % 360) * RAD];
  const north = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  const node = [-Math.sin(a), Math.cos(a), 0];
  const prime = sum(node.map((v) => v * Math.cos(w)), cross(north, node), Math.sin(w));
  return { north: world(...north), prime: world(...prime) };
}

/**
 * Every body by its id: `at` in AU from the sun, `north`, `prime`, and for what goes around something `from` the middle
 * of its orbit and the `speed` in AU a day. The moon goes around the earth.
 */
export function systemAt(date) {
  const time = A.MakeTime(date);
  const system = { Sun: { at: [0, 0, 0], ...turnOf("Sun", time) } };
  for (const id of PLANETS) {
    const s = A.HelioState(id, time);
    const at = world(s.x, s.y, s.z);
    system[id] = { at, from: at, speed: world(s.vx, s.vy, s.vz), ...turnOf(id, time) };
  }
  const m = A.GeoMoonState(time);
  const from = world(m.x, m.y, m.z);
  system.Moon = { at: sum(system.Earth.at, from), from, speed: world(m.vx, m.vy, m.vz), ...turnOf("Moon", time) };
  return system;
}

/** What a body is held by, in AU³ a day². */
const pull = (id) => (id === "Moon" ? A.MassProduct("Earth") : A.MassProduct("Sun")) + A.MassProduct(id);
/**
 * The ellipse on which a body goes at this moment, as `count` points from the middle of its orbit. It begins and ends at
 * the body, runs with it, and has most of its points there, so that it does not miss it when the camera is close.
 */
export function orbit(id, { from: r, speed: v }, count = 400) {
  const mass = pull(id);
  const far = long(r);
  const h = cross(r, v);
  const toPeri = sum(cross(v, h).map((x) => x / mass), r, -1 / far);
  const e = long(toPeri);
  const a = 1 / (2 / far - dot(v, v) / mass);
  const b = a * Math.sqrt(1 - e * e);
  const p = toPeri.map((x) => x / e);
  const q = cross(h, p).map((x) => x / long(h));
  const start = Math.atan2(dot(r, q) / b, dot(r, p) / a + e);
  const points = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    const k = i / (count - 1);
    const x = k < 0.5 ? 2 * k : 2 * k - 2;
    const E = start + Math.PI * x * Math.abs(x);
    const [c, s] = [a * (Math.cos(E) - e), b * Math.sin(E)];
    for (let j = 0; j < 3; j++) points[i * 3 + j] = c * p[j] + s * q[j];
  }
  return points;
}

/* ---------- how it fits into a picture ---------- */

export const AU = 10; // units of the picture
const MOON = 0.8; // how far the moon is from the earth when distances are compressed
const between = (small, real, fold) => Math.exp(Math.log(small) * (1 - fold) + Math.log(real) * fold);
/** `fold` goes from 0, where everything is compressed, to 1, where it is as it is. Gives units of the picture. */
export const sizeOf = (id, fold) => between(0.25 * (FACTS[id].km / FACTS.Earth.km) ** 0.45, FACTS[id].km / A.KM_PER_AU * AU, fold);
/** By how much a vector from the middle of an orbit becomes longer. `far` is its length in AU. */
export const stretch = (id, far, fold) => (id === "Moon" ? between(MOON / 0.00257, AU, fold) : !far ? 0 : (AU / Math.sqrt(far)) * (1 - fold) + AU * fold);
/** Where every body stands in the picture. */
export function layout(system, fold) {
  const places = {};
  for (const id of ALL) {
    const from = system[id].from ?? [0, 0, 0];
    const by = stretch(id, long(from), fold);
    places[id] = sum(places.Earth && id === "Moon" ? places.Earth : [0, 0, 0], from, by);
  }
  return places;
}

/* ---------- the way of the camera ---------- */

const BEND = Math.SQRT2;
/**
 * The way from one target to another one, `far` apart: out, over and in, as Jarke van Wijk and Wim Nuij worked it out.
 * `wide` is how far the camera is from what it looks at. `at(share)` gives `gone`, the share of the way, and `wide`.
 */
export function path(from, to, far) {
  if (far < 1e-9 * Math.max(from, to)) {
    const length = Math.abs(Math.log(to / from)) / BEND;
    return { length, at: (share) => ({ gone: share, wide: from * (to / from) ** share }) };
  }
  const square = BEND ** 2;
  const edge = (wide, sign) => Math.asinh(-(to ** 2 - from ** 2 + sign * square ** 2 * far ** 2) / (2 * wide * square * far));
  const [start, end] = [edge(from, 1), edge(to, -1)];
  const length = (end - start) / BEND;
  return {
    length,
    at(share) {
      if (share <= 0) return { gone: 0, wide: from };
      if (share >= 1) return { gone: 1, wide: to };
      const here = BEND * share * length + start;
      // The difference of the two tangents, written so that nothing gets lost when both are close to 1.
      const gone = from * Math.sinh(here - start) / (Math.cosh(here) * square * far);
      return { gone: Math.min(1, Math.max(0, gone)), wide: from * Math.cosh(start) / Math.cosh(here) };
    },
  };
}
