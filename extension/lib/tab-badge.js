/**
 * What fnq's button says about one tab. Several parts of fnq may want to say something there, and one must not wipe the
 * words of another: the first of these that has any is shown.
 */
const ORDER = ["replay", "login", "memory"];
const said = new Map();

/** `text` may be empty: then this part has nothing more to say. The tab may be gone already. */
export async function say(tabId, who, text, color) {
  const all = said.get(tabId) ?? {};
  if (text) all[who] = { text, color }; else delete all[who];
  if (Object.keys(all).length) said.set(tabId, all); else said.delete(tabId);
  const first = all[ORDER.find((name) => all[name])];
  if (first) await chrome.action.setBadgeBackgroundColor({ tabId, color: first.color }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: first?.text ?? null }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => said.delete(tabId));
// The browser wipes the words when the tab moves on. The number of changes belonged to the old page.
chrome.tabs.onUpdated.addListener((tabId, { status }) => { if (status === "loading") delete said.get(tabId)?.memory; });
