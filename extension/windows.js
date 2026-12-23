/** The window switcher. It opens in a small window and closes once a choice is made. */
import { attempt, el, icon, onEvent, send, t, translate } from "./lib/ui.js";
import { MODES } from "./lib/mode-names.js";

const $ = (s) => document.querySelector(s);
const from = Number(new URLSearchParams(location.search).get("from"));

const choose = attempt(async (win) => {
  // Only a click or a key press may open a panel, so this comes before any waiting.
  if (win.modes.tabs) chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
  await send({ action: "focus", windowId: win.id });
  window.close();
});

function row(win) {
  const on = MODES.filter(({ key }) => win.modes[key]);
  const count = t("tabCount", win.tabs);
  const about = [win.name && win.title, count, win.id === from && t("thisWindow")].filter(Boolean).join(" · ");
  return el("button", { data: { id: win.id }, onclick: () => choose(win) },
    el("b", { class: "ellipsis" }, win.name || win.title || t("window")), el("small", { class: "ellipsis" }, about),
    el("span", { class: "modes", title: on.map(({ text }) => t(text)).join(", ") }, ...on.map((mode) => icon(mode.icon))));
}

function step(by) {
  const all = [...$("#windows").children];
  all[(all.indexOf(document.activeElement) + by + all.length) % all.length]?.focus();
}
addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.close();
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (by) { e.preventDefault(); step(by); }
});
// The shortcut pressed again goes one window further.
onEvent((event) => { if (event === "next-window") step(1); });

$("#set-keys").addEventListener("click", attempt(async () => {
  await chrome.tabs.create({ windowId: from || undefined, url: "chrome://extensions/shortcuts" });
  if (from) await send({ action: "focus", windowId: from });
  window.close();
}));

translate();
document.title = t("windows");
const all = await send({ action: "windows" });
$("#windows").replaceChildren(...all.filter((w) => w.id !== from).map(row), ...all.filter((w) => w.id === from).map(row));
$("#windows button")?.focus();
const { shortcut } = (await chrome.commands.getAll()).find((c) => c.name === "windows") ?? {};
$("#keys").textContent = shortcut ? t("shortcutIs", shortcut) : t("noShortcut");
$("#set-keys").hidden = Boolean(shortcut);
