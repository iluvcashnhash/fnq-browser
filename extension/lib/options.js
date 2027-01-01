/**
 * What of fnq works on other sites: the look for one's own eyes, the sign next to selected text, floating videos, the player of a book and clean
 * uploads, the counting of what is blocked, the line with weather and moon, and the sky behind the new tab. All of it is turned on and off in one dialog. The new tab offers them
 * one at a time, and an offer that got its answer never comes back.
 */
import { attempt, el, host, icon, send, t, toast } from "./ui.js";
import { has } from "./system.js";
import * as backup from "./backup-view.js";
import * as blocked from "./blocked.js";
import * as eyes from "./eyes.js";
import * as helper from "./helper.js";
import * as login from "./login.js";
import { memoryPart } from "./memory-view.js";
import * as mini from "./mini.js";
import * as opening from "./opening.js";
import * as pdf from "./pdf.js";
import * as sky from "./sky/weather.js";
import * as table from "./table.js";
import * as upload from "./upload.js";
import * as video from "./video.js";

const $ = (s) => document.querySelector(s);
const dialog = $("#options");
const area = chrome.storage.local;
const EYES = "eyes.html";

const hiddenSites = (key) => ({ hidden, never = hidden }) => {
  if (!never.length) return [];
  return [el("p", {}, t(`${key}Hidden`, never.length)), el("div", { class: "row sites" }, ...never.map((site) =>
    el("button", { type: "button", class: "button", title: t(`${key}ShowAgain`, site), "aria-label": t(`${key}ShowAgain`, site), onclick: attempt(() => send({ action: `${key}_show`, site })) }, icon("undo"), site)))];
};

/** The sites whose tables fnq remembers. They are asked for only once the dialog is drawn, so that nothing waits for them. */
function tableSites() {
  const row = el("div", { class: "row sites" }), words = el("p", { hidden: true }, t("tableSites"));
  host("table_sites").then(({ sites }) => {
    words.hidden = !sites.length;
    row.replaceChildren(...sites.map(({ site }) => el("button", { type: "button", class: "button", title: t("tableForgetSite", site), "aria-label": t("tableForgetSite", site), onclick: attempt(() => send({ action: "table_forget", site })) }, icon("trash"), site)));
  }).catch((e) => console.warn("fnq:", e.code, e.message));
  return [words, row];
}

/** In the order in which they are offered. `state` tells what is `on`, and `more` what else to show then, or `always`. */
const NEEDS = { mini: "voice", upload: "upload", pdf: "pdf" };
const PARTS = [
  { key: "login", access: login.PAGES, state: () => send({ action: "login" }), more: hiddenSites("login") },
  // The Mac is asked only while somebody looks at the switch.
  { key: "pdf", state: () => send({ action: "pdf", sure: dialog.open }), more: () => [] },
  { key: "helper", access: helper.PAGES, state: () => send({ action: "helper" }), more: hiddenSites("helper") },
  { key: "video", access: helper.PAGES, state: () => send({ action: "video" }), more: videoStep },
  { key: "mini", access: helper.PAGES, state: () => send({ action: "mini" }), more: () => [] },
  { key: "upload", access: helper.PAGES, state: () => send({ action: "upload" }), more: hiddenSites("upload") },
  { key: "eyes", access: helper.PAGES, state: () => send({ action: "eyes" }), turn: turnEyes, more: eyesLooks },
  { key: "blocked", access: blocked.ACCESS, state: async () => blocked.sums(1), more: () => [] },
  memoryPart,
  { key: "table", access: helper.PAGES, state: () => send({ action: "table" }), more: tableSites, always: true },
  // These are on from the start and need no access, so they are never offered.
  { key: "sky", state: async () => ({ on: await sky.isOn() }), turn: sky.turn, more: () => [] },
  { key: "stars", state: async () => ({ on: await opening.isOn() }), turn: opening.turn, more: () => [] },
].filter(({ key }) => has(NEEDS[key]));
/** Whoever turns it on for the first time finds the look first. */
async function turnEyes(on) {
  await send({ action: "eyes_turn", on });
  if (on && !Object.keys((await send({ action: "eyes" })).looks).length) await chrome.tabs.create({ url: chrome.runtime.getURL(EYES) });
}
function eyesLooks(state) {
  const { looks, use } = state;
  const both = looks.with && looks.without;
  return [el("div", { class: "row" },
    ...(both ? ["with", "without"].map((name) => el("button", { type: "button", class: "button", "aria-pressed": String(use === name), onclick: attempt(() => send({ action: "eyes_use", use: name })) }, t(`eyes_${name}`))) : []),
    el("button", { type: "button", class: "button", onclick: attempt(() => chrome.tabs.create({ url: chrome.runtime.getURL(EYES) })) }, icon("eye"), t(looks[use] ? "eyesAgain" : "eyesFind"))),
  ...hiddenSites("eyes")(state)];
}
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
    const { on, absent } = states[i];
    const section = dialog.querySelector(`[data-part=${part.key}]`);
    section.hidden = Boolean(absent);
    section.replaceChildren(
      el("header", {}, el("h3", {}, t(`${part.key}Title`)),
        el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(Boolean(on)), "aria-label": t(`${part.key}Title`), onclick: on ? attempt(() => turn(part, false)) : turnOn(part) })),
      el("p", { class: "muted" }, about(part, on)), ...(on || part.always ? part.more(states[i]) : part.off?.(states[i]) ?? []));
    // Whatever is on has been answered. Turned off later, it is not offered again.
    if (on && !answered[part.key]) { answered[part.key] = true; area.set({ answered }); }
  }
  const next = PARTS.find((part, i) => !part.quiet && !states[i].on && !states[i].absent && !states[i].asked && !answered[part.key]);
  $("#ask").hidden = !next;
  if (next) $("#ask").replaceChildren(el("h2", {}, t(`${next.key}Title`)), el("p", { class: "muted" }, about(next, false)),
    el("div", { class: "row" }, el("button", { class: "button yes", onclick: turnOn(next) }, t(`${next.key}On`)),
      el("button", { class: "button no", onclick: attempt(async () => { await answer(next); await draw(); }) }, t("miniAskNo"))));
}

dialog.append(el("header", {}, el("h2", {}, t("options")), el("button", { class: "square", "aria-label": t("close"), title: t("close"), onclick: () => dialog.close() }, icon("close"))),
  ...PARTS.map(({ key }) => el("section", { data: { part: key } })), backup.section(dialog),
  el("section", {}, el("header", {}, el("h3", {}, t("filmTitle")), el("button", { type: "button", class: "button", onclick: attempt(() => chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") })) }, t("filmWatch"))), el("p", { class: "muted" }, t("filmWatchText"))),
  el("section", { data: { part: "news" } }, el("header", {}, el("h3", {}, t("newsTitle")), el("button", { type: "button", class: "button", onclick: attempt(() => chrome.tabs.create({ url: chrome.runtime.getURL("news.html") })) }, t("newsOpen"))), el("p", { class: "muted" }, t("newsAbout"))));
$("#options-open").addEventListener("click", () => dialog.showModal());
for (const { onChange } of [login, pdf, memoryPart, helper, eyes, video, mini, upload, blocked, table, sky, opening]) onChange(draw);
area.onChanged.addListener((change) => { if (change.answered) draw(); });
// Not awaited: the new tab runs only after this file, and must not stay empty while the worker is busy.
draw().catch((e) => console.warn("fnq:", e.code, e.message));
