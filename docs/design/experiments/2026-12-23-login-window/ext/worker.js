globalThis.got = [];
globalThis.clicked = [];
const place = (tabId, on) => chrome.action.setPopup({ tabId, popup: on ? "popup.html" : "" });
globalThis.shown = async () => (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length;
/** The error's text, or "" when the popup opened. */
globalThis.show = async (tabId, windowId) => {
  await place(tabId, true);
  try { await chrome.action.openPopup({ windowId }); return ""; } catch (e) { return e.message; }
};
globalThis.place = place;
chrome.action.onClicked.addListener(() => clicked.push("button"));
chrome.runtime.onMessage.addListener((m, sender) => {
  got.push({ ...m, origin: sender.origin, frame: sender.frameId, documentId: Boolean(sender.documentId) });
  if (m.star) show(sender.tab.id, sender.tab.windowId).then((error) => clicked.push({ star: error }));
});
