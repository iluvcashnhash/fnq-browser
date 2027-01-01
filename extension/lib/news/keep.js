/**
 * When the page with the news comes: once, after a start with something that this person has not seen. The version says
 * nothing about that, because most updates only bring a new engine. Kept are the ids that were seen, and the last ones shown.
 */
import { able } from "../mask/able.js";
import * as pdf from "../pdf.js";
import { has } from "../system.js";
import { LIST } from "./list.js";

const area = chrome.storage.local;
const TRIES = 120, PAUSE = 500; // a start with many tabs takes its time
const read = async () => {
  const { news } = await area.get("news");
  return Array.isArray(news?.seen) ? { last: [], ...news } : null;
};

/** Whether a feature is there on this computer and in this browser. */
export async function can({ needs }) {
  if (!needs) return true;
  if (needs === "masks") return able();
  if (needs === "address") return Boolean(chrome.omnibox?.onActionExecuted); // only the engine of FnQ has it
  return has(needs) && (needs !== "pdf" || !(await pdf.state()).absent);
}

const possible = async (list, can) => {
  const yes = await Promise.all(list.map((one) => one.ready && Promise.resolve(can(one)).catch(() => false)));
  return list.filter((_, i) => yes[i]);
};
export const fresh = (list, seen, may) => possible(list.filter(({ id }) => !seen.includes(id)), (one) => may(one));

/** New people meet the browser in the film, so nothing that is there already is news to them. */
export async function settle(list = LIST) {
  const before = await area.get(["news", "homeSeen", "homeStill", "answered"]);
  if (Object.keys(before).length) return;
  await area.set({ news: { seen: list.filter(({ ready }) => ready).map(({ id }) => id), last: [] } });
}

/** The browser has started. It waits for the first tab, so that this page comes after all that were open before. */
export async function arrive({ list = LIST, can: may = can } = {}) {
  await settle(list);
  const { seen } = await read() ?? { seen: [] };
  if (list.every(({ id, ready }) => !ready || seen.includes(id))) return;
  for (let i = 0; i < TRIES && !(await chrome.tabs.query({})).some((tab) => tab.status === "complete"); i++) await new Promise((r) => setTimeout(r, PAUSE));
  // Never together with the film. Nothing is noted, so the news come at the next start.
  if ((await chrome.tabs.query({})).some((tab) => (tab.pendingUrl || tab.url || "").startsWith(chrome.runtime.getURL("welcome.html")))) return;
  const news = (await fresh(list, seen, may)).map(({ id }) => id);
  if (!news.length) return;
  // Noted first: if something goes wrong with the page, it must not come back at every start.
  await area.set({ news: { seen: [...seen, ...news], last: news } });
  await chrome.tabs.create({ url: chrome.runtime.getURL("news.html") });
}

let begun;
/** Looks once for each start of the browser, however often the worker sleeps and wakes. What the session keeps goes with the browser. */
export const begin = () => void (begun ??= (async () => {
  if ((await chrome.storage.session.get("newsLooked")).newsLooked) return;
  await chrome.storage.session.set({ newsLooked: true });
  await arrive();
})().catch((e) => console.warn("fnq:", e.message)));

/** What the page shows: the last news, or all there is for somebody who never had any. */
export async function shown() {
  const last = (await read())?.last ?? [];
  const here = await possible(LIST, can);
  const mine = here.filter(({ id }) => last.includes(id));
  return mine.length ? mine : here;
}
