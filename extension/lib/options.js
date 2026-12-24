/**
 * What of fnq works on other sites: the sign next to selected text, floating videos, the player of a book and clean
 * uploads, the counting of what is blocked, the line with weather and moon, and the sky behind the new tab. All of it is turned on and off in one dialog. The new tab offers them
 * one at a time, and an offer that got its answer never comes back.
 */
import { attempt, el, icon, send, t, toast } from "./ui.js";
import * as backup from "./backup-view.js";
import * as blocked from "./blocked.js";
import * as helper from "./helper.js";
import * as mini from "./mini.js";
import * as opening from "./opening.js";
import * as sky from "./sky/weather.js";
import * as upload from "./upload.js";
import * as video from "./video.js";

const $ = (s) => document.querySelector(s);
const dialog = $("#options");
const area = chrome.storage.local;

const hiddenSites = (key) => ({ hidden }) => {
  if (!hidden.length) return [];
  return [el("p", {}, t(`${key}Hidden`, hidden.length)), el("div", { class: "row sites" }, ...hidden.map((site) =>
    el("button", { type: "button", class: "button", title: t(`${key}ShowAgain`, site), "aria-label": t(`${key}ShowAgain`, site), onclick: attempt(() => send({ action: `${key}_show`, site })) }, icon("undo"), site)))];
};

/** In the order in which they are offered. `state` tells what is `on`, and `more` what else to show then. */
const PARTS = [
  { key: "helper", access: helper.PAGES, state: () => send({ action: "helper" }), more: hiddenSites("helper") },
  { key: "video", access: helper.PAGES, state: () => send({ action: "video" }), more: videoStep },
  { key: "mini", access: helper.PAGES, state: () => send({ action: "mini" }), more: () => [] },
  { key: "upload", access: helper.PAGES, state: () => send({ action: "upload" }), more: hiddenSites("upload") },
  { key: "blocked", access: blocked.ACCESS, state: async () => blocked.sums(1), more: () => [] },
  // These are on from the start and need no access, so they are never offered.
  { key: "sky", state: async () => ({ on: await sky.isOn() }), turn: sky.turn, more: () => [] },
  { key: "stars", state: async () => ({ on: await opening.isOn() }), turn: opening.turn, more: () => [] },
];
const turn = (part, on) => part.turn?.(on) ?? send({ action: `${part.key}_turn`, on });

/** `asked` belongs to the player, which asks the same question over a book. */
const answers = async () => (await area.get("answered")).answered ?? {};
async function answer(part) {
  await area.set({ answered: { ...await answers(), [part.key]: true } });
  if (part.key === "mini" && !(await part.state()).on) await turn(part, false);
}
const turnOn = (part) => attempt(async () => {
  // Asked first of all, because the browser allows it only straight from a click.
  if (part.access && !await chrome.permissions.request(part.access)) return;
  await turn(part, true);
  await answer(part);
  if (part.key === "upload") toast(t("uploadReload"));
  // One step is left that only a person can do.
  if (part.key === "video" && !(await part.state()).floated && !dialog.open) dialog.showModal();
});

function videoStep({ floated }) {
  if (floated) return [];
  const [before, after] = t("videoAdd", video.ALLOW).split(video.ALLOW);
  return [el("p", {}, t("videoStep")),
    el("ol", { class: "muted" }, el("li", {}, t("videoFind")), el("li", {}, before, el("code", {}, video.ALLOW), after)),
    el("button", { type: "button", class: "button", onclick: attempt(async () => {
      await navigator.clipboard.writeText(video.ALLOW).catch(() => {});
      dialog.close();
      await chrome.tabs.create({ url: video.SETTINGS });
    }) }, t("videoSettings"))];
}

const TEXTS = { blocked: ["blockedOff", "blockedIsOn"] };
const about = ({ key }, on) => t((TEXTS[key] ?? [`${key}About`, `${key}IsOn`])[on ? 1 : 0]);

let drawing = 0;
async function draw() {
  const mine = ++drawing;
  const [states, answered] = [await Promise.all(PARTS.map((part) => part.state())), await answers()];
  if (mine !== drawing) return;
  for (const [i, part] of PARTS.entries()) {
    const { on } = states[i];
    dialog.querySelector(`[data-part=${part.key}]`).replaceChildren(
      el("header", {}, el("h3", {}, t(`${part.key}Title`)),
        el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(Boolean(on)), "aria-label": t(`${part.key}Title`), onclick: on ? attempt(() => turn(part, false)) : turnOn(part) })),
      el("p", { class: "muted" }, about(part, on)), ...(on ? part.more(states[i]) : []));
    // Whatever is on has been answered. Turned off later, it is not offered again.
    if (on && !answered[part.key]) { answered[part.key] = true; area.set({ answered }); }
  }
  const next = PARTS.find((part, i) => !states[i].on && !states[i].asked && !answered[part.key]);
  $("#ask").hidden = !next;
  if (next) $("#ask").replaceChildren(el("h2", {}, t(`${next.key}Title`)), el("p", { class: "muted" }, about(next, false)),
    el("div", { class: "row" }, el("button", { class: "button yes", onclick: turnOn(next) }, t(`${next.key}On`)),
      el("button", { class: "button no", onclick: attempt(async () => { await answer(next); await draw(); }) }, t("miniAskNo"))));
}

dialog.append(el("header", {}, el("h2", {}, t("options")), el("button", { class: "square", "aria-label": t("close"), title: t("close"), onclick: () => dialog.close() }, icon("close"))),
  ...PARTS.map(({ key }) => el("section", { data: { part: key } })), backup.section(dialog));
$("#options-open").addEventListener("click", () => dialog.showModal());
for (const { onChange } of [helper, video, mini, upload, blocked, sky, opening]) onChange(draw);
area.onChanged.addListener((change) => { if (change.answered) draw(); });
// Not awaited: the new tab runs only after this file, and must not stay empty while the worker is busy.
draw().catch((e) => console.warn("fnq:", e.code, e.message));
