/**
 * Puts away tabs that nobody has looked at for a while. The list is kept by
 * the host, encrypted. This is off until a person chooses a number of days.
 */
import { call } from "./host.js";

const DAY = 86_400_000;
const EVERY = 30; // minutes

export const days = async () => (await chrome.storage.local.get("archiveDays")).archiveDays ?? 0;

export async function setDays(value) {
  await chrome.storage.local.set({ archiveDays: value });
  await schedule();
}

export async function schedule() {
  if (await days()) {
    if (!(await chrome.alarms.get("archive"))) await chrome.alarms.create("archive", { delayInMinutes: 1, periodInMinutes: EVERY });
  } else await chrome.alarms.clear("archive");
}

/** Tabs that may be put away: not in front, pinned, playing or still loading. */
async function idle(before) {
  const tabs = await chrome.tabs.query({ active: false, pinned: false, audible: false });
  return tabs.filter((tab) => /^https?:/.test(tab.url ?? "") && !tab.pendingUrl && tab.lastAccessed && tab.lastAccessed < before);
}

export async function putAway(before) {
  const tabs = await idle(before);
  let count = 0;
  for (let i = 0; i < tabs.length; i += 50) {
    const some = tabs.slice(i, i + 50);
    // A tab closes only after the host says that it is written down.
    const kept = await call({ op: "archive_add", tabs: some.map((tab) => ({ title: tab.title ?? "", url: tab.url })) });
    for (const [n, tab] of some.entries()) {
      const now = kept[n] && await chrome.tabs.get(tab.id).catch(() => null);
      if (!now || now.active || now.url !== tab.url) continue;
      await chrome.tabs.remove(tab.id);
      count++;
    }
  }
  return count;
}

/** Returns how many tabs were put away. */
export async function sweep() {
  const limit = await days();
  return limit ? putAway(Date.now() - limit * DAY) : 0;
}
