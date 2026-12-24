/** Time in the planetarium: what a clock at the place shows, and a clock that can run faster, backwards or not at all. */
import { startOfDay, wall } from "./astro.js";

const pad = (n, size = 2) => String(n).padStart(size, "0");
export const FIRST = Date.UTC(1900, 0, 1, 12);
export const LAST = Date.UTC(2100, 11, 31, 12);
export const within = (when) => Math.min(LAST, Math.max(FIRST, when));

/** What a clock at the place shows, in the form that a field for date and time takes: `2026-12-23T21:40`. */
export function toWall(date, zone) {
  const d = new Date(wall(date, zone));
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** The moment at which a clock at the place shows this. An hour that a changed clock skips becomes the next one. */
export function fromWall(text, zone) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(text)) return null;
  const shown = Date.parse(`${text.slice(0, 16)}Z`);
  if (Number.isNaN(shown)) return null;
  const ahead = (when) => wall(new Date(when), zone) - Math.floor(when / 1000) * 1000;
  // Before and after a change the clock is ahead by different times. One of the two gives the hour that was asked for.
  const [before, after] = [ahead(shown - 86_400_000), ahead(shown + 86_400_000)];
  const fits = [before, after].map((by) => shown - by).find((when) => wall(new Date(when), zone) === shown);
  return new Date(fits ?? shown - before);
}

/** The day of the place, as its start and its length. It may have 23 or 25 hours. */
export function dayOf(date, zone) {
  const start = startOfDay(date, zone).getTime();
  return { start, length: startOfDay(new Date(start + 36 * 3_600_000), zone).getTime() - start };
}

/** The day of the year at the place, from 0, and how many days the year has. */
export function yearDay(date, zone) {
  const [year, month, day] = toWall(date, zone).slice(0, 10).split("-").map(Number);
  const of = (m, d) => Date.UTC(year, m, d) / 86_400_000;
  return { day: of(month - 1, day) - of(0, 1), days: of(12, 1) - of(0, 1) };
}
/** Another day of the same year, at the same hour. */
export function withDay(date, day, zone) {
  const shown = toWall(date, zone);
  return fromWall(new Date(Date.UTC(Number(shown.slice(0, 4)), 0, 1 + day)).toISOString().slice(0, 10) + shown.slice(10), zone);
}

/** Seconds of the sky in one second: the real pace, a minute, ten minutes, an hour, a day, ten days, a month. */
export const SPEEDS = [1, 60, 600, 3600, 86_400, 864_000, 2_629_800];
/** Those that are of use where the sky turns, and where the planets go. */
export const SKY_SPEEDS = SPEEDS.slice(0, 5);
export const FLIGHT_SPEEDS = [1, ...SPEEDS.slice(3)];

/** `changed` runs whenever somebody sets the clock. `still` keeps time from running by itself. */
export function clock({ still = () => false, changed = () => {}, now = () => Date.now() } = {}) {
  let from = now(); // the moment in the sky ...
  let since = from; // ... at this moment here
  let pace = 1;
  let paused = false;
  let held = false; // nobody is looking
  const running = () => !paused && !held && !(still() && pace !== 1);
  const at = () => within(running() ? from + (now() - since) * pace : from);
  const set = (when, next = pace, stop = paused) => { [from, since, pace, paused] = [within(when), now(), next, stop]; changed(); };
  return {
    get at() { return new Date(at()); },
    get pace() { return pace; },
    get paused() { return paused; },
    /** Whether the sky shows what is over the place right now. */
    get live() { return !paused && pace === 1 && Math.abs(at() - now()) < 1500; },
    /** Whether the sky changes from one frame to the next. */
    get moves() { return running() && pace !== 1 && (pace > 0 ? at() < LAST : at() > FIRST); },
    go(date) { set(date.getTime()); },
    now() { set(now(), 1, false); },
    /** Fast time waits until somebody looks again. The real time goes on. */
    hold(yes) { if (pace === 1) yes = false; if (yes !== held) { [from, since] = [at(), now()]; held = yes; } },
    toggle() { set(at(), pace, !paused); },
    /** One step faster forward or, with −1, backwards. Where time does not run by itself, it goes on by `leap`. */
    faster(way, speeds = SKY_SPEEDS, leap = 3_600_000) {
      const step = Math.sign(pace) * speeds.indexOf(Math.abs(pace)); // 0 is the real pace, which only goes forward
      const next = Math.max(1 - speeds.length, Math.min(speeds.length - 1, step + way));
      if (still()) return set(at() + way * leap, 1, true);
      set(at(), next < 0 ? -speeds[-next] : speeds[next], false);
    },
    /** Takes a pace that is among these ones. */
    fit(speeds) {
      const fast = Math.abs(pace);
      if (!speeds.includes(fast)) set(at(), Math.sign(pace) * (speeds.find((s) => s > fast) ?? speeds.at(-1)));
    },
  };
}
