import { attempt, el, explain, onEvent, t, toast, translate } from "./lib/ui.js";
import { addDays, addMonths, dayOf, firstWeekday, inMonth, lastDay, noon, sortDay, today, weekday, weeks } from "./lib/calendar/days.js";
import { openForm } from "./lib/calendar/form.js";
import * as source from "./lib/calendar/source.js";
import { followNewTab } from "./lib/panel-page.js";

const $ = (s) => document.querySelector(s);
const language = chrome.i18n.getUILanguage();
const first = firstWeekday(language);
const words = (options) => { const f = new Intl.DateTimeFormat(language, options); return (day) => f.format(noon(day)); };
const fullDay = words({ weekday: "long", day: "numeric", month: "long" });
const shortDay = words({ day: "numeric", month: "short" });
const clock = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" });
/** Without the "г." that Russian puts after a year. */
const monthName = (month) => { const date = noon(`${month}-01`); return `${new Intl.DateTimeFormat(language, { month: "long" }).format(date)} ${date.getFullYear()}`; };
const DOTS = 3;

let now = today();
const asked = new URLSearchParams(location.search).get("day");
let day = /^\d{4}-\d\d-\d\d$/.test(asked ?? "") && !Number.isNaN(Date.parse(asked)) ? asked : now;
let month = day.slice(0, 7);
let own = [];
let mac = { items: [], more: false, calendars: [], preferred: null };
let settings = await source.settings();
let problems = {}; // of either source, by its name

/* ---------- loading ---------- */

const range = () => { const all = weeks(month, first); return [all[0], all.at(-1)]; };

async function loadOwn() {
  try { own = await source.ownEvents(); delete problems.own; } catch (e) { problems.own = e; }
  draw();
}

let asking = 0;
async function loadMac() {
  const mine = ++asking;
  settings = await source.settings();
  if (!settings.mac) { mac = { items: [], more: false, calendars: [], preferred: null }; delete problems.mac; return draw(); }
  try {
    const { calendars, preferred } = await source.macCalendars();
    if (mine !== asking) return; // disconnected meanwhile, and another question would start the app again
    const found = await source.macItems(...range(), settings.hidden, calendars);
    if (mine !== asking) return; // the month has changed meanwhile
    mac = { ...found, calendars, preferred };
    delete problems.mac;
    if ($("#calendars").open) drawCalendars();
  } catch (e) {
    if (mine !== asking) return;
    mac.items = [];
    problems.mac = e;
  }
  draw();
}
const load = () => Promise.all([loadOwn(), loadMac()]);

/* ---------- drawing ---------- */

const items = () => [...source.ownItems(own, ...range()), ...mac.items];
const on = (list, date) => sortDay(list.filter((e) => dayOf(e.start) <= date && lastDay(e) >= date));
function tint(node, { color }) { if (color) node.style.setProperty("--tint", color); return node; }

function draw() {
  const all = items();
  $("#month-name").textContent = monthName(month);
  drawMonth(all);
  drawDay(on(all, day));
  $("#too-many").hidden = !mac.more;
  $("#connect").hidden = settings.mac || Boolean(problems.own);
  $("#calendars-open").hidden = !settings.mac;
  drawProblem();
}

function drawMonth(all) {
  const list = weeks(month, first);
  const held = $("#days").contains(document.activeElement);
  const heads = el("div", { role: "row" }, ...list.slice(0, 7).map((d) => el("span", { role: "columnheader", "aria-label": words({ weekday: "long" })(d) }, words({ weekday: "short" })(d))));
  const cell = (d) => {
    const events = on(all, d);
    return el("button", {
      role: "gridcell", class: d.startsWith(month) ? "" : "outside", tabIndex: d === day ? 0 : -1, data: { day: d }, "aria-selected": String(d === day),
      ...(d === now ? { "aria-current": "date" } : {}), "aria-label": events.length ? `${fullDay(d)}, ${t("eventsCount", events.length)}` : fullDay(d),
      onclick: () => show(d), ondblclick: attempt(add),
    }, el("b", {}, String(Number(d.slice(8)))), el("span", { class: "dots" }, ...events.slice(0, DOTS).map((e) => tint(el("i"), e))));
  };
  const rows = Array.from({ length: list.length / 7 }, (_, i) => el("div", { role: "row" }, ...list.slice(i * 7, i * 7 + 7).map(cell)));
  $("#days").replaceChildren(heads, ...rows);
  if (held) focusDay();
}
const focusDay = () => $(`#days [data-day="${day}"]`)?.focus();

const at = (time) => clock.format(new Date(time));
function when(e) {
  const [from, to] = [dayOf(e.start), lastDay(e)];
  if (e.all_day) return from === to ? t("allDay") : `${shortDay(from)} – ${shortDay(to)}`;
  if (e.start === e.end) return at(e.start);
  if (from === to) return `${at(e.start)} – ${at(e.end)}`;
  return `${shortDay(from)}, ${at(e.start)} – ${shortDay(dayOf(e.end))}, ${at(e.end)}`;
}
function drawDay(events) {
  $("#day-name").textContent = fullDay(day);
  $("#events").replaceChildren(...events.map((e) => el("li", {}, tint(el("button", { "aria-haspopup": "dialog", onclick: attempt(() => edit(e)) },
    el("b", {}, e.title || t("eventUntitled")), el("small", {}, [when(e), e.own ? null : e.from].filter(Boolean).join(" · ")),
    e.place ? el("small", { class: "ellipsis" }, e.place) : null), e))));
  $("#free").hidden = events.length > 0 || Boolean(problems.own);
}

function drawProblem() {
  const e = problems.own ?? problems.mac;
  $("#problem").hidden = !e;
  if (!e) return $("#problem").replaceChildren();
  const denied = e.code === "calendar_denied";
  $("#problem").replaceChildren(el("p", {}, explain(e)), el("div", { class: "row" },
    denied ? el("button", { class: "button", onclick: attempt(() => source.openSettings("privacy")) }, t("calendarAllow")) : null,
    el("button", { class: "button", onclick: attempt(settings.mac || !denied ? load : connect) }, t("tryAgain")),
    denied && settings.mac ? el("button", { class: "button", onclick: attempt(source.disconnect) }, t("calendarDisconnect")) : null));
}

/* ---------- moving about ---------- */

function show(next, focus = false) {
  const other = next.slice(0, 7) !== month;
  day = next;
  month = next.slice(0, 7);
  draw();
  if (focus) focusDay();
  if (other) loadMac();
}
const turn = (by) => show(inMonth(day, addMonths(month, by)));
$("#before").addEventListener("click", () => turn(-1));
$("#after").addEventListener("click", () => turn(1));
$("#now").addEventListener("click", () => show(now));
$("#days").addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const place = (weekday(day) - first + 7) % 7;
  const to = {
    ArrowLeft: () => addDays(day, -1), ArrowRight: () => addDays(day, 1), ArrowUp: () => addDays(day, -7), ArrowDown: () => addDays(day, 7),
    Home: () => addDays(day, -place), End: () => addDays(day, 6 - place),
    PageUp: () => inMonth(day, addMonths(month, -1)), PageDown: () => inMonth(day, addMonths(month, 1)),
  }[e.key]?.();
  if (!to) return;
  e.preventDefault();
  show(to, true);
});

/* ---------- events ---------- */

const saved = (to) => { if (to) show(to); };

async function add() {
  if (settings.mac && !mac.calendars.length && !problems.mac) await loadMac(); // or there would be no calendar to choose
  const hour = Math.min(23, new Date().getHours() + 1);
  const start = `${day}T${day === now ? String(hour).padStart(2, "0") : "09"}:00`;
  const end = hour === 23 && day === now ? `${day}T23:59` : `${day}T${String(Number(start.slice(11, 13)) + 1).padStart(2, "0")}:00`;
  const calendars = mac.calendars.filter((c) => c.writable && !settings.hidden.includes(c.id));
  openForm({ item: { title: "", all_day: false, start, end, place: "", note: "", repeat: null, remind: null }, calendars, chosen: settings.last, done: saved });
}
async function edit(item) { openForm({ item: await source.details(item), done: saved }); }
$("#new").addEventListener("click", attempt(add));

/* ---------- the calendars of the Mac ---------- */

async function connect() {
  const button = $("#connect-mac");
  button.disabled = true;
  button.textContent = t("calendarAsking");
  try {
    if (!await source.connect()) throw Object.assign(new Error("denied"), { code: "calendar_denied" });
    delete problems.mac;
    const { preferred } = await source.macCalendars();
    await source.setSettings({ mac: true, last: preferred });
    await loadMac();
    openCalendars();
  } catch (e) {
    problems.mac = e;
    draw();
  } finally {
    button.disabled = false;
    button.textContent = t("calendarConnect");
  }
}
$("#connect-mac").addEventListener("click", connect);

function drawCalendars() {
  const accounts = Map.groupBy(mac.calendars, (c) => c.account);
  const held = document.activeElement?.closest("#calendar-list") && document.activeElement.value;
  $("#calendar-list").replaceChildren(...[...accounts].flatMap(([account, list]) => [el("h3", {}, account), ...list.map((c) =>
    tint(el("label", { class: "check" }, el("input", { type: "checkbox", value: c.id, checked: !settings.hidden.includes(c.id), onchange: attempt((e) => tick(c.id, e.target.checked)) }), el("span", { class: "ellipsis" }, c.title)), c))]));
  if (held) [...$("#calendar-list").querySelectorAll("input")].find((i) => i.value === held)?.focus();
}
async function tick(id, shown) {
  const { hidden } = await source.settings();
  await source.setSettings({ hidden: shown ? hidden.filter((h) => h !== id) : [...hidden, id] });
}
function openCalendars() {
  drawCalendars();
  if (!$("#calendars").open) $("#calendars").showModal();
}
$("#calendars-open").addEventListener("click", openCalendars);
$("#calendars-close").addEventListener("click", () => $("#calendars").close());
$("#accounts").addEventListener("click", attempt(() => source.openSettings("accounts")));
$("#disconnect").addEventListener("click", attempt(async () => {
  await source.disconnect();
  $("#calendars").close();
  toast(t("calendarDisconnected"));
}));

/* ---------- news ---------- */

source.onSettings(loadMac);
onEvent((event) => { if (event === "calendar") load(); });
/** A page may stay open for days. */
function wake() {
  if (document.hidden) return;
  const before = now;
  now = today();
  if (now !== before) { if (day === before) show(now); else draw(); }
  if (problems.mac?.code === "calendar_denied" && settings.mac) loadMac(); // the owner may come from the system settings
}
document.addEventListener("visibilitychange", wake);
addEventListener("focus", wake);
setInterval(wake, 60_000);

$("#back").addEventListener("click", () => location.assign("panel.html"));
translate();
followNewTab();
load();
