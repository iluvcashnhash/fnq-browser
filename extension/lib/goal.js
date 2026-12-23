/** How long a person has read today, and the time that they want to read every day. Both stay on this Mac. */
const KEEP = 60; // days
const LONGEST = 24 * 60;
export const FIRST_GOAL = 30;

/** A day begins at midnight where the person is. */
export const dayOf = (when = new Date()) => `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
export const lastDays = (count, now = new Date()) => Array.from({ length: count }, (_, i) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - count + 1 + i)));

/** `{ minutes }` when a goal is wanted, otherwise null. */
export const goal = async () => (await chrome.storage.local.get("readGoal")).readGoal ?? null;
export async function setGoal(minutes) {
  if (minutes === null) return chrome.storage.local.remove("readGoal");
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > LONGEST) throw Object.assign(new Error("not a time"), { code: "invalid" });
  await chrome.storage.local.set({ readGoal: { minutes } });
}

/** Seconds of every day that is still kept: `{ "2026-01-31": 600 }`. */
export const readDays = async () => (await chrome.storage.local.get("readTime")).readTime?.days ?? {};

/** Adds the time from `since` to `now`. Two books that are open side by side count once. */
export const addTime = (since, now = Date.now()) => navigator.locks.request("fnq-read-time", async () => {
  const { days = {}, until = 0 } = (await chrome.storage.local.get("readTime")).readTime ?? {};
  // A clock that was set back must not stop the count.
  const from = until > now ? since : Math.max(since, until);
  if (from >= now) return;
  const day = dayOf(new Date(now));
  days[day] = (days[day] ?? 0) + (now - from) / 1000;
  const kept = Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, KEEP));
  await chrome.storage.local.set({ readTime: { days: kept, until: now } });
});

const EVERY = 10_000;
const QUIET = 3 * 60_000; // so long can one page take
const GAP = 90_000; // a longer pause between two ticks means that the Mac slept

/** Counts while the page is in view and used. Listening is counted where the sound is. */
export function countTime() {
  let last = Date.now();
  let used = last;
  const touch = () => { used = Date.now(); };
  for (const event of ["pointermove", "pointerdown", "keydown", "wheel", "scroll"]) document.addEventListener(event, touch, { capture: true, passive: true });
  const tick = () => {
    const now = Date.now();
    const since = last;
    last = now;
    if (now - since > GAP || now <= since) return;
    if (counted && now - used < QUIET) addTime(since, now).catch((e) => console.warn("fnq:", e.message));
  };
  let counted = !document.hidden;
  setInterval(tick, EVERY);
  document.addEventListener("visibilitychange", () => { tick(); counted = !document.hidden; touch(); });
  addEventListener("pagehide", tick);
}
