/**
 * Everything that stands in the sky: where it is, when it rises, how it is called. Knows nothing of a page.
 * Directions are unit vectors as seen from the place: x is east, y is up, z is south.
 */
import * as A from "./astronomy.js";
import { where } from "./astro.js";

const RAD = Math.PI / 180;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const BODIES = ["Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
export const STAR = 4; // numbers per star in the catalog: right ascension, declination, magnitude, color
export const KM = A.KM_PER_AU;

const observer = ({ latitude, longitude }) => new A.Observer(latitude, longitude, 0);

/** What people call them as well, by the English name. */
const CALLED = {
  Polaris: "north star pole star звезда", "Rigil Kentaurus": "alpha centauri альфа центавра", "Ursa Major": "big dipper plough большой ковш", "Ursa Minor": "little dipper малый ковш",
  Venus: "morning star evening star утренняя звезда вечерняя звезда", Mars: "red planet красная планета", Crux: "southern cross",
};
/** `names` is "ru" or "en". `bodyName(body)` gives the name of the sun, the moon or a planet, and `kindName(kind)` that of a kind. */
export function catalogOf(data, names, bodyName, kindName = () => "") {
  const [own, other] = names === "ru" ? ["ru", "en"] : ["en", "ru"];
  const bodies = BODIES.map((body) => ({ id: body, kind: body === "Sun" ? "sun" : body === "Moon" ? "moon" : "planet", name: bodyName(body), other: body, body }));
  const stars = Object.entries(data.names).map(([i, [en, ru]]) => ({ id: `star${i}`, kind: "star", name: own === "ru" ? ru : en, other: own === "ru" ? en : ru, star: Number(i), at: data.stars.slice(i * STAR, i * STAR + 2), magnitude: data.stars[i * STAR + 2] }));
  const constellations = data.constellations.map((c) => ({ id: c.id, kind: "constellation", name: c[own], other: c[other], at: c.at, rank: c.rank }));
  const from = (ra, dec) => [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];
  const flat = (pairs) => Float64Array.from(pairs.flatMap(([ra, dec]) => from(ra, dec)));
  const count = data.stars.length / STAR;
  // Each line is a list of points. Drawn are its parts, two points each.
  const parts = data.constellations.flatMap((c) => c.lines.flatMap((line) => Array.from({ length: line.length / 2 - 1 }, (_, i) => [[line[2 * i], line[2 * i + 1]], [line[2 * i + 2], line[2 * i + 3]]].map((p) => ({ id: c.id, p }))).flat()));
  return {
    all: [...bodies, ...stars, ...constellations].map((o) => Object.assign(o, { words: `${kindName(o.kind)} ${CALLED[o.name] ?? CALLED[o.other] ?? ""}` })), bodies, constellations, count,
    magnitudes: Float32Array.from({ length: count }, (_, i) => data.stars[i * STAR + 2]),
    colors: Float32Array.from({ length: count }, (_, i) => data.stars[i * STAR + 3]),
    lineOf: parts.map((x) => x.id),
    vectors: {
      stars: flat(Array.from({ length: count }, (_, i) => data.stars.slice(i * STAR, i * STAR + 2))),
      lines: flat(parts.map((x) => x.p)),
      centers: flat(constellations.map((c) => c.at)),
    },
  };
}

/* ---------- where things are ---------- */

/** The air lifts what is close to the horizon, in degrees. */
const lift = (altitude) => A.Refraction("normal", altitude);
export function direction({ azimuth, altitude }) {
  const flat = Math.cos(altitude * RAD);
  return [flat * Math.sin(azimuth * RAD), Math.sin(altitude * RAD), -flat * Math.cos(azimuth * RAD)];
}
export function anglesOf([x, y, z]) {
  return { azimuth: (Math.atan2(x, -z) / RAD + 360) % 360, altitude: Math.asin(Math.max(-1, Math.min(1, y))) / RAD };
}

/** From the directions of the year 2000 to those over the place now, as nine numbers, row by row. */
export function turnAt(date, place) {
  const { rot } = A.Rotation_EQJ_HOR(A.MakeTime(date), observer(place)); // to north, west, up; it is stored by columns
  const row = (axis, sign) => [0, 1, 2].map((from) => sign * rot[from][axis]);
  return [...row(1, -1), ...row(2, 1), ...row(0, -1)];
}
function turned(vectors, m, to = new Float32Array(vectors.length)) {
  for (let i = 0; i < vectors.length; i += 3) {
    const [a, b, c] = [vectors[i], vectors[i + 1], vectors[i + 2]];
    let x = m[0] * a + m[1] * b + m[2] * c, y = m[3] * a + m[4] * b + m[5] * c, z = m[6] * a + m[7] * b + m[8] * c;
    const altitude = Math.asin(Math.max(-1, Math.min(1, y))) / RAD;
    const up = lift(altitude);
    const flat = Math.hypot(x, z);
    if (up && flat) {
      const next = (altitude + up) * RAD;
      y = Math.sin(next);
      x *= Math.cos(next) / flat;
      z *= Math.cos(next) / flat;
    }
    to[i] = x; to[i + 1] = y; to[i + 2] = z;
  }
  return to;
}

/** Everything for one picture of the sky. */
export function skyAt(date, place, catalog) {
  const turn = turnAt(date, place);
  const { stars, lines, centers } = catalog.vectors;
  const time = A.MakeTime(date);
  const bodies = catalog.bodies.map((object) => {
    const { mag } = A.Illumination(object.body, time);
    return { object, at: direction(where(object.body, time, place)), magnitude: mag };
  });
  // The moon is lit from where the sun really is, seen from the moon.
  const [moon, sun] = ["Moon", "Sun"].map((body) => A.GeoVector(body, time, false));
  const toSun = [sun.x - moon.x, sun.y - moon.y, sun.z - moon.z];
  const far = Math.hypot(...toSun);
  const spin = (v) => [0, 3, 6].map((row) => turn[row] * v[0] + turn[row + 1] * v[1] + turn[row + 2] * v[2]);
  return {
    turn, bodies,
    stars: turned(stars, turn), lines: turned(lines, turn), centers: turned(centers, turn),
    moonLight: spin(toSun.map((v) => v / far)),
    moonNorth: spin([0, -0.39778, 0.91748]), // the moon's axis stands almost upright on the path of the sun
    moonSize: size("Moon", time), sunSize: size("Sun", time),
  };
}
const RADIUS = { Sun: 695_700, Moon: 1737.4 }; // km
/** The angle from the middle to the edge, in radians. */
const size = (body, time) => Math.asin(RADIUS[body] / (A.GeoVector(body, time, false).Length() * KM));

/** The engine keeps a few stars of its own under these names. */
function bodyOf(object) {
  if (object.body) return object.body;
  A.DefineStar("Star1", object.at[0] / 15, object.at[1], 1000);
  return "Star1";
}
export const place = (object, date, here) => where(bodyOf(object), date, here);

/** The constellation in whose borders a star stands. */
export const constellationOf = (star, catalog) => {
  const { symbol } = A.Constellation(star.at[0] / 15, star.at[1]);
  return catalog.constellations.find((c) => c.id === symbol);
};

/**
 * What there is to say about an object: the pass over the place that is going on, or else the next one.
 * `never` tells why there are no times: it never "rises" or never "sets" within a day.
 */
export function details(object, date, here) {
  const body = bodyOf(object);
  const from = observer(here);
  const time = A.MakeTime(date);
  const now = where(body, time, here);
  const edge = (way, start, days) => A.SearchRiseSet(body, from, way, start, days)?.date ?? null;
  // The moon is late by up to an hour and more each day.
  const [nextRise, nextSet] = [1, -1].map((way) => edge(way, time, 1.2));
  const up = nextRise && nextSet ? nextSet < nextRise : nextSet ? true : nextRise ? false : now.altitude > 0;
  const highest = (start, way = 1) => A.SearchHourAngle(body, from, 0, start, way).time.date;
  let rise = null, set = null, top;
  if (nextRise || nextSet) {
    rise = up ? edge(1, time, -1.2) : nextRise;
    // A minute later, or the engine may take the rise itself for the set.
    set = up ? nextSet : edge(-1, new Date(rise.getTime() + 60_000), 1.2);
    top = rise ? highest(rise) : highest(set, -1);
  } else top = highest(time);
  const more = {};
  if (object.body) {
    const { mag } = A.Illumination(object.body, time);
    more.magnitude = mag;
    more.distance = A.GeoVector(object.body, time, true).Length();
  } else if (object.kind === "star") more.magnitude = object.magnitude;
  return { ...now, ...more, up, rise, set, top, never: nextRise || nextSet ? null : up ? "sets" : "rises" };
}

/* ---------- names ---------- */

const plain = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
/**
 * Beginnings of names come before their middles, then the kinds in the order of the catalog, then the brighter ones.
 * Words such as "star" may stand next to a name.
 */
export function search(text, catalog, most = 8) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (name, more) => {
    const n = plain(name);
    const own = words.filter((w) => n.includes(w));
    if (own.length < words.length && !words.every((w) => own.includes(w) || more.includes(w))) return 0;
    if (!own.length) return 0.5;
    return n === own.join(" ") ? 4 : n.startsWith(own[0]) ? 3 : n.split(" ").some((part) => part.startsWith(own[0])) ? 2 : 1;
  };
  return catalog.all.map((object, i) => ({ object, i, score: Math.max(...[object.name, object.other].map((name, k) => score(name, plain(object.words)) * 2 - k * 0.9)) }))
    .filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, most).map((r) => r.object);
}
