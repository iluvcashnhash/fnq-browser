/**
 * Time at the computer, and the part of it that was spent in the browser. Works in the worker.
 *
 * The browser only tells whether somebody uses the computer and whether one of its windows is in front. Which other
 * program or which site that is stays unknown here. Time counts from one look to the next, by what the first one saw.
 */
import { dayOf } from "../goal.js";

const QUIET = 180; // seconds without a key or the pointer, as long as one page can take
const GAP = 150_000; // looks come every minute, so after a longer pause the computer has slept
const KEEP = 400; // days, here. The store keeps all of them.

let queue = Promise.resolve();
function inTurn(work) {
  const done = queue.then(work);
  queue = done.catch(() => {});
  return done;
}

export const screenDays = async () => (await chrome.storage.local.get("screenTime")).screenTime ?? {};

/** Whoever watches a film does not touch anything. */
export function whatIs(state, win) {
  const front = Boolean(win?.focused);
  const plays = front && (win.tabs ?? []).some((tab) => tab.active && tab.audible && !tab.mutedInfo?.muted);
  const screen = state === "active" || (state === "idle" && plays);
  return { screen, browser: screen && front };
}

/** The seconds that `last` adds to each day. Midnight can lie in between. */
export function added(last, now) {
  if (!last?.screen || now <= last.at || now - last.at > GAP) return [];
  const night = new Date(now).setHours(0, 0, 0, 0);
  const parts = last.at < night ? [[last.at, night], [night, now]] : [[last.at, now]];
  return parts.filter(([a, b]) => b > a).map(([a, b]) => ({ day: dayOf(new Date(a)), screen: (b - a) / 1000, browser: last.browser ? (b - a) / 1000 : 0 }));
}

export const look = () => inTurn(async () => {
  const [state, win, { screenSeen }] = await Promise.all([
    chrome.idle.queryState(QUIET), chrome.windows.getLastFocused({ populate: true }).catch(() => null), chrome.storage.session.get("screenSeen"),
  ]);
  const at = Date.now();
  const more = added(screenSeen, at);
  if (more.length) {
    const days = await screenDays();
    for (const { day, screen, browser } of more) {
      const sums = (days[day] ??= { screen: 0, browser: 0 });
      sums.screen += screen;
      sums.browser += browser;
    }
    for (const old of Object.keys(days).sort().slice(0, -KEEP)) delete days[old];
    await chrome.storage.local.set({ screenTime: days });
  }
  await chrome.storage.session.set({ screenSeen: { at, ...whatIs(state, win) } });
});

/** Both days belong to it, and null stands for no limit. */
export const forgetScreen = (from, until) => inTurn(async () => {
  const days = Object.entries(await screenDays()).filter(([day]) => (from && day < from) || (until && day > until));
  await chrome.storage.local.set({ screenTime: Object.fromEntries(days) });
});

export function start() {
  const quietly = () => look().catch((e) => console.warn("fnq:", e.message));
  chrome.idle.setDetectionInterval(QUIET);
  chrome.idle.onStateChanged.addListener(quietly);
  chrome.windows.onFocusChanged.addListener(quietly);
  chrome.alarms.get("screen").then((alarm) => alarm ?? chrome.alarms.create("screen", { periodInMinutes: 1 }));
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === "screen") quietly(); });
  quietly();
}
