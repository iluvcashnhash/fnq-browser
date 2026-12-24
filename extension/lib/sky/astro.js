/**
 * The moon, the sun and the planets, as numbers. Everything is worked out on this Mac by Astronomy Engine.
 * A `place` is `{ latitude, longitude, zone }`. Without a `zone` a day is a day of the Mac's own clock.
 */
import * as A from "./astronomy.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAIN = 6.1; // degrees that the moon goes in 12 hours: so long is it called full or new
const PHASES = ["new", "waxingCrescent", "firstQuarter", "waxingGibbous", "full", "waningGibbous", "lastQuarter", "waningCrescent"];
const BY_EYE = ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"];
const DARK = -6; // the sun's height at which planets come out
const LOW = 8; // below that, houses and haze hide a planet
const FAINT = 2; // Mercury fades away long before it gets lost in the light of the sun
const STEP = 10 * 60_000;

const after = (date, ms) => new Date(date.getTime() + ms);
const observer = ({ latitude, longitude }) => new A.Observer(latitude, longitude, 0);

/** `angle` runs from 0 (new) over 180 (full) to 360, and `lit` is the share of the disk that shines. */
export function moonAt(date) {
  const angle = A.MoonPhase(date);
  const quarter = Math.round(angle / 90);
  const main = Math.abs(angle - quarter * 90) <= MAIN;
  return { angle, lit: A.Illumination("Moon", date).phase_fraction, phase: PHASES[main ? (quarter % 4) * 2 : Math.floor(angle / 90) * 2 + 1] };
}

/** `kind` is "new" or "full". */
export const nextMoon = (date, kind) => A.SearchMoonPhase(kind === "full" ? 180 : 0, date, 40).date;

/** The full moon that comes within a day or was less than 12 hours ago. */
export function fullMoonNear(date) {
  const full = nextMoon(after(date, -12 * HOUR), "full");
  return full - date <= DAY ? full : null;
}

export const equinox = (year) => A.Seasons(year).sep_equinox.date;

/* ---------- days ---------- */

const clocks = new Map();
/** What a clock at the place shows, as if it were UTC. */
export function wall(date, zone) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }));
  const { year, month, day, hour, minute, second } = Object.fromEntries(clocks.get(zone).formatToParts(date).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(year, month - 1, day, hour, minute, second);
}
export const monthOf = (date, zone) => new Date(wall(date, zone)).getUTCMonth();
export const yearOf = (date, zone) => new Date(wall(date, zone)).getUTCFullYear();

export function startOfDay(date, zone) {
  const ahead = (when) => wall(when, zone) - Math.floor(when / 1000) * 1000;
  const midnight = Math.floor(wall(date, zone) / DAY) * DAY;
  // The clock may have been changed since midnight.
  let start = midnight - ahead(midnight - ahead(date.getTime()));
  // Where the clock is set forward at midnight, the day begins later.
  while (wall(start, zone) < midnight) start += HOUR / 2;
  return new Date(start);
}

/* ---------- seen from a place ---------- */

/** Where something stands, in degrees. North is 0 and east is 90. The air lifts what is close to the horizon. */
export function where(body, date, place, air = "normal") {
  const from = observer(place);
  const { ra, dec } = A.Equator(body, date, from, true, true);
  const { azimuth, altitude } = A.Horizon(date, from, ra, dec, air);
  return { azimuth, altitude };
}

/** Rise and set on the day of the place. `always` tells why both are missing: "up" or "down" all day long. */
export function riseSet(body, date, place) {
  const start = startOfDay(date, place.zone);
  const days = (startOfDay(after(start, 36 * HOUR), place.zone) - start) / DAY;
  const [rise, set] = [1, -1].map((way) => A.SearchRiseSet(body, observer(place), way, start, days)?.date ?? null);
  return { rise, set, always: rise || set ? null : where(body, after(start, days * DAY / 2), place).altitude > 0 ? "up" : "down" };
}

/** The planets that can be seen without a telescope in this night or the coming one. `null` when it does not get dark. */
export function planetsTonight(date, place) {
  const noon = A.SearchHourAngle("Sun", observer(place), 0, date, -1).time.date;
  const dark = (from) => Array.from({ length: DAY / STEP }, (_, i) => after(from, i * STEP)).filter((when) => where("Sun", when, place).altitude < DARK);
  let night = dark(noon);
  if (!night.length || night.at(-1) < date) night = dark(after(noon, DAY));
  if (!night.length) return null;
  return BY_EYE.flatMap((body) => {
    if (A.Illumination(body, night[night.length >> 1]).mag > FAINT) return [];
    let best = [], run = [];
    for (const when of night) {
      const at = where(body, when, place);
      if (at.altitude < LOW) { run = []; continue; }
      run.push({ when, ...at });
      if (run.length > best.length) best = run;
    }
    if (!best.length) return [];
    const top = best.reduce((a, b) => (b.altitude > a.altitude ? b : a));
    return [{ body, from: best[0].when, to: best.at(-1).when, best: top.when, azimuth: top.azimuth }];
  });
}
