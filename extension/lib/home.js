/** The column at the side of the new tab: tasks, stickers and what was blocked. */
import { attempt, el, explain, host, icon, onEvent, send, t, toast } from "./ui.js";
import * as blocked from "./blocked.js";
import { kindOf, upload, urlOf } from "./canvas/media.js";
import { confirmThat } from "./dialog.js";
import { inline } from "./markdown.js";
import { openMenu } from "./menu.js";
import { cardsOf } from "./note.js";
import { papers } from "./paper.js";
import { choosePicture, shrink } from "./shrink.js";
import { HOME, HOME_TASKS, editTasks, homeNames, placeOf, taskLine, tasksOf, ticked } from "./tasks.js";

const $ = (s) => document.querySelector(s);
const side = $("#side");
side.ariaLabel = t("tasksAndStickers");
const ask = ({ op, ...fields }) => host(op, fields);
const names = homeNames(t);

let cards = [];
let turn = 0;

async function load() {
  const mine = ++turn;
  const found = await cardsOf(ask, HOME);
  // Drawing now would take away the field that somebody types in. It happens once they are done.
  if (mine !== turn) return;
  cards = found;
  if (!stickers.busy()) draw();
}
const refresh = () => load().then(() => { $("#side-problem").hidden = true; }, (e) => {
  // Without the host nothing works, and the middle of the page says that already.
  if (/^host_/.test(e.code)) return;
  $("#side-problem").textContent = explain(e);
  $("#side-problem").hidden = false;
});

function draw() {
  drawTasks();
  $("#stickers .list").replaceChildren(...cards.filter((c) => c.id !== HOME_TASKS && (!c.art || kindOf(c.art) === "image")).reverse().map(sticker));
}

/* ---------- tasks ---------- */

const change = async (fn) => { await editTasks(ask, names, fn); await refresh(); };

function drawTasks() {
  const tasks = tasksOf(cards.find((c) => c.id === HOME_TASKS)?.body ?? "");
  const open = tasks.filter((x) => !x.done);
  const list = $("#tasks ul");
  const held = list.contains(document.activeElement) ? [document.activeElement.closest("li").dataset.text, document.activeElement.className] : null;
  list.replaceChildren(...open.map(row), ...tasks.filter((x) => x.done).map(row));
  if (held) [...list.children].find((li) => li.dataset.text === held[0])?.getElementsByClassName(held[1])[0]?.focus();
  $("#tasks-clear").hidden = open.length === tasks.length;
  $("#side-open small").textContent = open.length || "";
}

function row(task) {
  const text = el("button", { class: "text", title: t("editTask"), onclick: () => {
    const field = el("input", { value: task.text, maxLength: 1000, autocomplete: "off", "aria-label": t("editTask") });
    text.replaceWith(field);
    stickers.edit(field, field, (value) => (value.trim() === task.text ? null : value.trim()
      ? send({ action: "task_put", task, line: task.line.slice(0, task.line.length - task.text.length) + value.trim() })
      : drop([task])));
  } }, ...inlineText(task.text));
  return el("li", { class: task.done ? "done" : "", data: { text: task.text } },
    el("input", { type: "checkbox", class: "box", checked: task.done, "aria-label": task.text, onchange: attempt((e) => change((lines) => { lines[placeOf(lines, task)] = ticked(task.line, e.target.checked); }).catch((x) => { drawTasks(); throw x; })) }),
    text, el("button", { class: "square remove", title: t("removeTask"), "aria-label": t("removeTask"), onclick: attempt(async () => { await drop([task]); await refresh(); }) }, icon("close")));
}
/** Links inside a button cannot be clicked, so a task shows them as text. */
const inlineText = (text) => inline(text).map((part) => (part.tagName === "A" ? el("u", {}, part.textContent) : part));

async function drop(tasks) {
  let gone;
  await editTasks(ask, names, (lines) => {
    gone = [];
    for (const task of tasks) {
      const at = lines[task.at] === task.line ? task.at : lines.indexOf(task.line);
      if (at >= 0) gone.push([at, task.line]);
    }
    gone = [...new Map(gone)].sort((a, b) => a[0] - b[0]);
    for (const [at] of gone.toReversed()) lines.splice(at, 1);
  });
  toast(tasks.length > 1 ? t("tasksRemoved", tasks.length) : t("taskRemoved"), { label: t("undo"), run: attempt(() => change((lines) => {
    for (const [at, line] of gone) lines.splice(Math.min(at, lines.length), 0, line);
  })) });
}

$("#tasks form").addEventListener("submit", attempt(async (e) => {
  e.preventDefault();
  const field = e.target.elements.text;
  const text = field.value;
  if (!text.trim()) return;
  field.value = "";
  try {
    await send({ action: "task_put", task: null, line: taskLine(text) });
    await refresh();
  } catch (x) { field.value ||= text; throw x; }
}));
$("#tasks-clear").addEventListener("click", attempt(async () => {
  await drop(tasksOf(cards.find((c) => c.id === HOME_TASKS)?.body ?? "").filter((x) => x.done));
  await refresh();
}));

/* ---------- stickers ---------- */

const make = (fields) => send({ action: "sticker_add", fields });
const stickers = papers({ make, refresh, words: { edit: "editSticker", remove: "removeSticker", removed: "stickerRemoved", twice: "stickerTwice" } });

function sticker(card) {
  if (!card.art) return stickers.paper(card);
  const img = el("img", { alt: card.title });
  urlOf(card.art).then((url) => { img.src = url; }, () => {});
  return el("article", { class: "sticker image" }, img, el("button", { class: "square remove", title: t("removeSticker"), "aria-label": t("removeSticker"),
    onclick: attempt(async () => { await stickers.discard(card); await refresh(); }) }, icon("close")));
}

$("#sticker-add").addEventListener("click", async () => {
  await stickers.finish();
  const box = el("article");
  $("#stickers .list").prepend(box);
  stickers.write(box, null);
});
$("#sticker-picture").addEventListener("click", attempt(async () => {
  const file = await choosePicture();
  if (!file) return;
  const { title, w, h, art } = await upload(await shrink(file, 640), () => {});
  await make({ title, body: "", w, h, art });
  await refresh();
}));
$("#home-board").addEventListener("click", attempt(async () => { await host("home", names); location.assign(chrome.runtime.getURL(`board.html?folder=${HOME}`)); }));

/* ---------- what was blocked ---------- */

const PERIODS = [["today", 1], ["days7", 7], ["allTime", 0]];
let { blockedPeriod: period = 1 } = await chrome.storage.local.get("blockedPeriod");
const number = new Intl.NumberFormat(chrome.i18n.getUILanguage());

async function drawBlocked() {
  const box = $("#blocked .inside");
  const { on, since, counts } = await blocked.sums(period);
  // Until it counts there is nothing to show. The offer to begin comes from options.js.
  $("#blocked").hidden = !on && !since;
  if (!on && !since) return;
  const most = Math.max(1, ...Object.values(counts));
  box.replaceChildren(
    el("div", { class: "periods", role: "group", "aria-label": t("period") }, ...PERIODS.map(([name, days]) => el("button", {
      "aria-pressed": days === period, onclick: () => { period = days; chrome.storage.local.set({ blockedPeriod: days }); drawBlocked(); },
    }, t(name)))),
    el("dl", {}, ...blocked.KINDS.map((kind) => {
      const bar = el("i", { "aria-hidden": "true" });
      bar.style.width = `${(counts[kind] / most) * 100}%`;
      return el("div", { title: t(`blockedHow_${kind}`) }, el("dt", {}, t(`blocked_${kind}`)), el("dd", {}, number.format(counts[kind])), bar);
    })),
    el("p", { class: "muted small" }, on ? t("blockedSince", new Date(`${since}T12:00`).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "long", year: "numeric" })) : t("blockedPaused")),
    ...(on ? [] : [el("button", { class: "button", onclick: turnOn }, t("blockedOn"))]));
}
const turnOn = attempt(async () => {
  // Asked first of all, because the browser allows it only straight from a click.
  if (await chrome.permissions.request(blocked.ACCESS)) await send({ action: "blocked_turn", on: true });
});
$("#blocked-more").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  const { on } = await blocked.sums(1);
  openMenu(button, [
    ...(on ? [{ label: t("blockedStop"), icon: "close", run: attempt(() => send({ action: "blocked_turn", on: false })) }] : []),
    { label: t("blockedClear"), icon: "trash", danger: true, run: () => confirmThat({ title: t("blockedClear"), text: t("blockedClearNote"), ok: t("clear"), run: () => send({ action: "blocked_clear" }) }) },
  ]);
});

/* ---------- */

blocked.onChange(drawBlocked);
onEvent((event) => { if (event === "data") refresh(); });
// In a wide window the column is simply there, and an open pop-up would lie on top of it.
matchMedia("(min-width: 1160px)").addEventListener("change", () => { if (side.matches(":popover-open")) side.hidePopover(); });
refresh();
drawBlocked();
