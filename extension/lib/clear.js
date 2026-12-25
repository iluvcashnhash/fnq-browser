/**
 * Clean reading: only the text of a page, in a tab next to it. The text waits in the browser's memory and never reaches
 * the disk. It goes away with its tab.
 */
const memory = chrome.storage.session;
const keyOf = (tabId) => `clear:${tabId}`;

/** `extract` runs inside the page. */
export async function showText(tab, extract) {
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extract });
  } catch (e) { throw Object.assign(new Error(e.message), { code: "page_unreadable" }); }
  // The first three lines are the title, a gap and the address.
  const [title, , url, , ...lines] = (result?.text ?? "").split("\n");
  const text = lines.join("\n").trim();
  if (!text) throw Object.assign(new Error("empty page"), { code: "page_empty" });
  const made = await chrome.tabs.create({ windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id, active: false, url: "about:blank" });
  await memory.set({ [keyOf(made.id)]: { from: tab.id, title: title.replace(/^# /, ""), url, text } });
  await chrome.tabs.update(made.id, { url: chrome.runtime.getURL("clear.html"), active: true });
}

export const textOf = async (tabId) => (await memory.get(keyOf(tabId)))[keyOf(tabId)] ?? null;

/** Back to where the text came from. */
export async function closeText(tab) {
  const kept = await textOf(tab.id);
  if (kept) await chrome.tabs.update(kept.from, { active: true }).catch(() => {}); // that tab may be closed
  await chrome.tabs.remove(tab.id);
}
export const forgetText = (tabId) => memory.remove(keyOf(tabId));
