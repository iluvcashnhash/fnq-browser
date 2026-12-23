/**
 * Opens a chat of the person's own next to the page. These are ordinary sites with ordinary tabs:
 * fnq tells them nothing about the page.
 */
import { isPage, openBeside, tabsOf } from "./beside.js";
import { placeOfTab } from "./web.js";

export const CHATS = {
  chatgpt: { name: "ChatGPT", url: "https://chatgpt.com/" },
  codex: { name: "Codex", url: "https://chatgpt.com/codex" },
  gemini: { name: "Gemini", url: "https://gemini.google.com/app" },
};
/** Pages of fnq that a chat is useful next to. */
const OWN = ["board.html", "space.html"];
const isCodex = (path) => /^\/codex(\/|$)/.test(path);

/** Which chat an address belongs to, or null. */
export function chatOf(address) {
  if (!URL.canParse(address)) return null;
  const { host, pathname } = new URL(address);
  if (host === "gemini.google.com") return "gemini";
  if (host === "chatgpt.com") return isCodex(pathname) ? "codex" : "chatgpt";
  return null;
}

/** The chat that was opened last, or null. */
export async function lastChat() {
  const { chat } = await chrome.storage.local.get("chat");
  return Object.hasOwn(CHATS, chat ?? "") ? chat : null;
}

export async function openChat(windowId, chat) {
  chat ??= (await lastChat()) ?? "chatgpt";
  if (!Object.hasOwn(CHATS, chat)) throw Object.assign(new Error("no such chat"), { code: "invalid" });
  await chrome.storage.local.set({ chat });
  const { url } = CHATS[chat];
  const tabs = await tabsOf(windowId);
  const page = tabs.find((tab) => tab.active);
  if (chatOf(page?.url) === chat) return;
  // A small window from before still has the talk in it.
  const small = (await chrome.tabs.query({ windowType: "popup" })).find((tab) => chatOf(placeOfTab(tab)) === chat);
  if (small) return void await chrome.windows.update(small.windowId, { focused: true });
  const open = tabs.find((tab) => chatOf(tab.url) === chat);
  if (isPage(page) || OWN.some((name) => page?.url.startsWith(chrome.runtime.getURL(name)))) {
    // A talk in another chat is not thrown away for this one.
    if (await openBeside({ page, url, open, tabs, gives: () => false }).catch((e) => console.warn("fnq:", e.message))) return;
    return openSmall(url, open, windowId);
  }
  if (open) await chrome.tabs.update(open.id, { active: true });
  else await chrome.tabs.create({ windowId, url });
}

/** Both halves of the window are taken, so the chat gets a narrow window at the right. An open tab moves there with its talk. */
async function openSmall(url, open, windowId) {
  const { left, top, width, height } = await chrome.windows.get(windowId);
  const size = { width: Math.round(Math.min(460, width * 0.5)), height: Math.round(height * 0.86) };
  const place = { left: Math.round(left + width - size.width - 16), top: Math.round(top + (height - size.height) / 2) };
  const what = { type: "popup", ...(open ? { tabId: open.id } : { url }) };
  // The browser refuses places that are mostly off the screen, and then picks its own.
  await chrome.windows.create({ ...what, ...size, ...place }).catch(() => chrome.windows.create(what));
}
