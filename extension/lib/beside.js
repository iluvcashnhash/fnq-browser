/** Two tabs side by side, in the browser's own split view. It puts two together, not more. */
import { bookAt, isWeb, mediaAt, placeOfTab } from "./web.js";

/** The tabs of a window, each with the address that it has or is going to. */
export const tabsOf = async (windowId) => (await chrome.tabs.query({ windowId })).map((tab) => ({ ...tab, url: placeOfTab(tab) }));

/** Pages that something can stand next to. */
export const isPage = (tab) => isWeb(tab?.url) || Boolean(tab?.url?.startsWith("file:") || bookAt(tab?.url) || mediaAt(tab?.url)?.id);

/**
 * Shows an address next to a page. `open` is the tab that has it already, if any.
 * `gives(tab)` tells if the other half may be changed to this address.
 * Returns false when both halves are taken.
 */
export async function openBeside({ page, url, open, tabs, gives }) {
  const { SPLIT_VIEW_ID_NONE: NONE } = chrome.tabs;
  if (page.splitViewId !== NONE) {
    const partner = tabs.find((tab) => tab.splitViewId === page.splitViewId && tab.id !== page.id);
    if (!partner || (partner.id !== open?.id && !gives(partner))) return false;
    await chrome.tabs.update(partner.id, { active: true, ...(partner.id === open?.id ? {} : { url }) });
    return true;
  }
  if (!open) return Boolean(await chrome.tabs.create({ windowId: page.windowId, index: page.index + 1, url, splitWithTabId: page.id }));
  // Both have to stand together in every way before the browser joins them.
  if (open.splitViewId !== NONE) await chrome.tabs.unsplit(open.splitViewId);
  if (open.pinned !== page.pinned) await chrome.tabs.update(open.id, { pinned: page.pinned });
  if (page.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) await chrome.tabs.group({ tabIds: open.id, groupId: page.groupId });
  else if (open.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) await chrome.tabs.ungroup(open.id);
  const [{ index: at }, { index: from }] = await Promise.all([chrome.tabs.get(page.id), chrome.tabs.get(open.id)]);
  if (from !== at + 1) await chrome.tabs.move(open.id, { index: from < at ? at : at + 1 });
  await chrome.tabs.createSplit([page.id, open.id]);
  return Boolean(await chrome.tabs.update(open.id, { active: true }));
}
