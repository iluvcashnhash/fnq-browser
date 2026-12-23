/** The top of the panel: the window's name, its modes and saved sets of modes. */
import { attempt, el, icon, send, t } from "./lib/ui.js";
import { MODES } from "./lib/mode-names.js";
import * as strip from "./strip.js";
import { toggleColumns } from "./lib/pick-columns.js";

const $ = (s) => document.querySelector(s);
const { id: windowId } = await chrome.windows.getCurrent();
let look = null;
let sets = [];

const change = attempt((modes) => send({ action: "modes", windowId, change: modes }));
/** What is known about the window. A button that is pressed before the first answer waits for it, or asks again. */
async function known() {
  if (!look) await refreshBar();
  return look;
}
const press = attempt(async (key) => change({ [key]: !(await known()).modes[key] }));
const same = (a, b) => MODES.every(({ key }) => Boolean(a[key]) === Boolean(b[key]));

$("#modes").append(...MODES.map(({ key, icon: name, text, about }) =>
  el("button", { class: "mode", title: t(about), "aria-pressed": "false", data: { mode: key }, onclick: () => press(key) },
    icon(name), el("span", {}, t(text)))));
const columns = el("button", { id: "columns", class: "mode", title: t("columnsAbout"), "aria-pressed": "false",
  onclick: attempt(() => toggleColumns(windowId)) },
icon("columns"), el("span", {}, t("columns")));
$("#modes").append(columns);

let turn = 0, drawn = 0;
export async function refreshBar() {
  const mine = ++turn;
  const [next, kept] = await Promise.all([send({ action: "window", windowId }), send({ action: "sets" })]);
  if (mine < drawn) return; // a newer answer is here already
  drawn = mine;
  look = next;
  sets = kept;
  $("#switcher span").textContent = look.name || t("window");
  for (const button of $("#modes").querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", look.modes[button.dataset.mode]);
  columns.setAttribute("aria-pressed", look.columns);
  columns.title = t(look.columns ? "columnsGather" : "columnsAbout");
  $("#sets").hidden = !sets.length;
  $("#sets").replaceChildren(...sets.map((set) => el("button", { class: "set ellipsis", title: describe(set), "aria-pressed": String(same(set.modes, look.modes)), onclick: () => change(set.modes) }, set.name)));
  drawSets();
  $("#desks").hidden = look.modes.tabs;
  await strip.show(look);
}
const describe = (set) => MODES.filter(({ key }) => set.modes[key]).map(({ text }) => t(text)).join(" + ") || t("noModes");

function drawSets() {
  $("#set-list").replaceChildren(...sets.map((set) => el("li", {},
    el("span", { class: "item" }, el("span", { class: "ellipsis" }, set.name), el("small", { class: "muted ellipsis" }, describe(set))),
    el("button", { class: "square", type: "button", title: t("remove", set.name), "aria-label": t("remove", set.name),
      onclick: attempt(() => send({ action: "set_remove", id: set.id })) }, icon("trash")))));
}

$("#switcher").addEventListener("click", attempt(() => send({ action: "switcher", windowId })));
$("#setup").addEventListener("click", attempt(async () => {
  await known();
  $("#window-name").value = look.name;
  $("#set-name").value = "";
  $("#set-about").textContent = describe(look);
  $("#window-setup").showModal();
}));
const saveSet = attempt(async () => {
  const name = $("#set-name").value.trim();
  if (!name) return $("#set-name").focus();
  await send({ action: "set_save", name, modes: look.modes });
  $("#set-name").value = "";
});
$("#set-save").addEventListener("click", saveSet);
$("#set-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveSet(); } });
$("#window-setup form").addEventListener("submit", attempt(async () => {
  await send({ action: "rename", windowId, name: $("#window-name").value });
  // A name typed for a set is not lost when the other button is pressed.
  if ($("#set-name").value.trim()) await saveSet();
}));

// Full screen can also be left with the browser's own keys.
let timer;
chrome.windows.onBoundsChanged.addListener((win) => {
  if (win.id !== windowId) return;
  clearTimeout(timer);
  timer = setTimeout(() => { if (look && look.modes.full !== (win.state === "fullscreen")) refreshBar().catch(() => {}); }, 150);
});
strip.start(windowId);
