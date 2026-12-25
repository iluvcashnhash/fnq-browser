/**
 * The worker's part of the player: which page plays now, and the way for the orders of the small player to that page.
 * The page says what it plays; nothing about it is written to the disk.
 */
const KEY = "mediaNow";
const area = chrome.storage.session;
let changed = () => {};

const read = async () => (await area.get(KEY))[KEY] ?? null;

/** `state` is null once the page plays nothing any more. */
export async function tell(state, tab) {
  const now = await read();
  // What has made room for another film says so too, and that is no news about the one that plays.
  if (now && now.tab !== tab && (!state || state.status !== "playing" && now.status === "playing")) return;
  await area.set({ [KEY]: state && { ...state, tab } });
  changed();
}

const shape = ({ id, title, chapter, done, next, sleep, cover, tab, status, speed, speeds }) => ({ book: { id, title, chapter, done, next, sleep, cover, tab, media: true }, status, settings: { speed }, speeds });

/** Puts films and songs in front of the book for the small player, unless the book is what sounds. */
export const over = (reading) => async (ask) => {
  const now = await reading({ order: "state" });
  const media = await read();
  if (!media || ["playing", "preparing"].includes(now.status)) return ask.order === "state" ? now : reading(ask);
  if (ask.order === "state") return shape(media);
  const state = await chrome.runtime.sendMessage({ mediaOrder: ask, tab: media.tab }).catch(() => null);
  if (ask.order === "close" || !state) { await tell(null, media.tab); return reading({ order: "state" }); }
  await area.set({ [KEY]: { ...state, tab: media.tab } });
  return shape({ ...state, tab: media.tab });
};
/** Pauses the film in a tab, or the book. Meant is what sounded before, whatever has begun since. */
export const room = (reading) => (tab) => (Number.isInteger(tab) ? chrome.runtime.sendMessage({ mediaOrder: { order: "pause" }, tab }).catch(() => {}) : reading({ order: "pause" }));
export const tabOf = async (id) => { const now = await read(); return now?.id === id ? now.tab : null; };

export function start(given) {
  ({ changed } = given);
  chrome.tabs.onRemoved.addListener((tab) => { tell(null, tab); });
}
