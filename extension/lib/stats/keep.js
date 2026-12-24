/**
 * Hands what was counted in the browser over to fnq's encrypted store, which forgets nothing. Works in the worker.
 *
 * Whole days are handed over, and the store takes the larger number. So a day may come twice, and a message that was
 * lost is made good by the next one.
 */
import { call } from "../host.js";
import * as blocked from "../blocked.js";
import { dayOf, forgetTime, goal, readBooks, readDays } from "../goal.js";
import * as screen from "./screen.js";
import { addDays } from "../calendar/days.js";

const AT_ONCE = 200; // days in one message
const LONGEST = 90_000; // seconds in the longest day, which the store checks
const EVERY = 60; // minutes

let queue = Promise.resolve();
/** Nothing may be handed over while it is being deleted. */
function inTurn(work) {
  const done = queue.then(work);
  queue = done.catch(() => {});
  return done;
}

async function counted(from, now) {
  const [times, books, wanted, stopped, screens] = await Promise.all([readDays(), readBooks(), goal(), blocked.days(), screen.screenDays()]);
  const seconds = (n) => Math.min(LONGEST, Math.round(n ?? 0));
  return [...new Set([...Object.keys(times), ...Object.keys(stopped), ...Object.keys(screens)])].filter((day) => day >= from).sort().map((day) => ({
    day, read: seconds(times[day]),
    books: Object.fromEntries(Object.entries(books[day] ?? {}).map(([id, n]) => [id, seconds(n)])),
    goal: day === now ? wanted?.minutes ?? null : null, // which goal an earlier day had is not known
    blocked: stopped[day] ?? {}, screen: seconds(screens[day]?.screen), browser: seconds(screens[day]?.browser),
  }));
}

export const handOver = () => inTurn(async () => {
  await screen.look().catch((e) => console.warn("fnq:", e.message));
  const now = dayOf();
  // Everything once after the browser has started, and then only the days that can still change.
  const { statsSent } = await chrome.storage.session.get("statsSent");
  const days = await counted(statsSent ? addDays(statsSent, -1) : "", now);
  for (let i = 0; i < days.length; i += AT_ONCE) await call({ op: "stat_keep", days: days.slice(i, i + AT_ONCE) });
  await chrome.storage.session.set({ statsSent: now });
});

/** Forgets these days here first, or the next hand-over would bring them back. */
export const clear = (from = null, until = null) => inTurn(async () => {
  await Promise.all([forgetTime(from, until), blocked.forget(from, until), screen.forgetScreen(from, until)]);
  await call({ op: "stat_clear", from, until, what: "all" });
});
export const clearBlocked = () => inTurn(async () => {
  await blocked.clear();
  await call({ op: "stat_clear", from: null, until: null, what: "blocked" });
});

const quietly = () => handOver().catch((e) => console.warn("fnq:", e.code, e.message));
export function start() {
  screen.start();
  chrome.alarms.get("stats").then((alarm) => alarm ?? chrome.alarms.create("stats", { delayInMinutes: 1, periodInMinutes: EVERY }));
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === "stats") quietly(); });
}
