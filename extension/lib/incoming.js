/**
 * Links that other programs open. One of a site with a rule goes into its folder; one without gets a small sign
 * that offers a folder. The folders are listed in a window of fnq's own, so the page never learns their names.
 */
import { call } from "./host.js";
import * as folders from "./folders.js";
import * as lock from "./lock.js";
import { message } from "./system.js";

let request, small;

async function arrived({ tabId, frameId, url, transitionType, transitionQualifiers }) {
  // The browser calls a page that was opened from outside a start page.
  if (frameId !== 0 || transitionType !== "start_page" || transitionQualifiers.includes("forward_back") || !/^https?:/.test(url)) return;
  const tab = await chrome.tabs.get(tabId);
  if (tab.incognito || (await chrome.windows.get(tab.windowId)).type !== "normal") return;
  const rule = await call({ op: "route_for", url });
  if (!rule) return offer(tabId);
  if (rule.shut && !await lock.open(rule.folder)) return;
  await folders.reveal(rule.folder, tabId, tab.windowId);
}

async function offer(tabId) {
  if (!(await call({ op: "folder_list" })).length) return;
  // Without access to the site there is no sign.
  await chrome.scripting.executeScript({ target: { tabId }, func: sign, args: [message("incomingPut"), message("close")] }).catch(() => {});
}

/** Runs in the page. Its parts are closed to the page, and it listens only to the person. */
function sign(label, close) {
  document.getElementById("fnq-route")?.remove();
  const place = document.createElement("div");
  place.id = "fnq-route";
  place.style.cssText = "all:initial;position:fixed;z-index:2147483647;top:12px;right:12px;display:block";
  const root = place.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = "div{display:flex;gap:2px;padding:4px;border-radius:12px;background:#1c1d26;box-shadow:0 6px 24px rgb(0 0 0/.35);font:500 13px system-ui}button{border:0;border-radius:9px;padding:7px 12px;background:none;color:#f2f2f7;font:inherit;cursor:pointer}button:hover,button:focus-visible{background:#33354a}";
  const bar = document.createElement("div");
  const button = (text, name, run) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.setAttribute("aria-label", name);
    b.addEventListener("click", (e) => { if (e.isTrusted) { place.remove(); run?.(); } });
    return b;
  };
  bar.append(button(label, label, () => chrome.runtime.sendMessage({ incoming: "choose" })), button("×", close));
  root.append(style, bar);
  document.documentElement.append(place);
  // It does not stay in the way.
  let timer = setTimeout(() => place.remove(), 20_000);
  place.addEventListener("pointerenter", () => clearTimeout(timer));
  place.addEventListener("pointerleave", () => { timer = setTimeout(() => place.remove(), 5000); });
}

/** The person has chosen a folder in the window. `site` is set if it is to be remembered. */
const pick = ({ tab, folder, site }) => lock.through(folder, async () => {
  const { windowId } = await chrome.tabs.get(tab);
  if (site) await request({ op: "route_set", site, folder });
  await folders.reveal(folder, tab, windowId);
  await chrome.windows.update(windowId, { focused: true });
  return true;
});

export const actions = { route_pick: pick };

export function start(background) {
  ({ request, small } = background);
  chrome.webNavigation.onCommitted.addListener((details) => arrived(details).catch((e) => console.warn("fnq:", e.code, e.message)));
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (m?.incoming !== "choose" || sender.id !== chrome.runtime.id || !sender.tab) return;
    small(`route.html?tab=${sender.tab.id}`, sender.tab.windowId, { width: 380, height: 440 }).catch((e) => console.warn("fnq:", e.message));
  });
}
