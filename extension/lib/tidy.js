/** Closes tabs that show the same address as another one next to them. */
const RESTORABLE = 25; // the browser remembers no more closed tabs than this

export async function tidy(windowId) {
  const tabs = (await chrome.tabs.query({ windowId, pinned: false })).filter((tab) => tab.url && !tab.pendingUrl && !tab.audible);
  // The tab in front stays, and otherwise the one used last.
  tabs.sort((a, b) => b.active - a.active || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  const seen = new Set();
  const extra = tabs.filter((tab) => {
    const key = `${tab.groupId} ${tab.url}`;
    return seen.has(key) || !seen.add(key);
  }).filter((tab) => !tab.active).slice(0, RESTORABLE);
  if (extra.length) await chrome.tabs.remove(extra.map((tab) => tab.id));
  return extra.map(({ url, groupId }) => ({ url, groupId }));
}

/** Brings closed tabs back with their history and what was typed in them. Returns the numbers of the tabs. */
export async function untidy(closed, windowId) {
  const wanted = closed.map((c) => c.url);
  const back = [];
  for (const { tab } of await chrome.sessions.getRecentlyClosed({ maxResults: RESTORABLE })) {
    const at = tab ? wanted.indexOf(tab.url) : -1;
    if (at < 0) continue;
    wanted.splice(at, 1);
    back.push((await chrome.sessions.restore(tab.sessionId)).tab.id);
  }
  for (const url of wanted) back.push((await chrome.tabs.create({ windowId, url, active: false })).id);
  return back;
}
