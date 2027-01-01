/**
 * The worker's part of the exchange with phones. fnq-host listens, and the settings on the new tab show it
 * (phone-view.js). Here the open pages hear what has changed, and the person hears of a question that nobody sees.
 */
import { onNotice } from "./host.js";

const NOTE = "phone";

/** Pages on which the settings are open. */
const watching = new Set();

export function start({ call, announce, changed }) {
  const quietly = (work) => work.catch((e) => console.warn("fnq:", e.code, e.message));
  const t = chrome.i18n.getMessage;
  onNotice((event, { ask, changed: has }) => {
    if (event !== "phone") return;
    announce("phone");
    if (has) quietly(changed());
    if (ask && !watching.size) {
      quietly(chrome.notifications.create(NOTE, {
        type: "basic", iconUrl: chrome.runtime.getURL("icons/fnq-128.png"), title: t("phoneAskTitle"), message: t("phoneAskNote", ask.name), priority: 2, requireInteraction: true,
      }));
    } else if (!ask) quietly(call({ op: "phone_state" }).then(({ question }) => { if (!question) return chrome.notifications.clear(NOTE); }));
  });
  // A page holds this open while it shows the settings. Once the last one has gone, nobody sees the code or the question.
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "phone" || !port.sender?.url?.startsWith(chrome.runtime.getURL("newtab.html"))) return;
    watching.add(port);
    port.onDisconnect.addListener(() => {
      watching.delete(port);
      if (!watching.size) quietly(call({ op: "phone_leave" }));
    });
  });
  chrome.notifications.onClicked.addListener((id) => {
    if (id !== NOTE) return;
    chrome.notifications.clear(id);
    chrome.tabs.create({ url: chrome.runtime.getURL("newtab.html#phone") });
  });
}
