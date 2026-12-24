/**
 * The planetarium: the sky over a place, and a flight through the solar system, at any moment. This page joins the two
 * pictures, the clock and the words.
 */
import { attempt, el, icon, t, toast, translate } from "./lib/ui.js";
import { moonAt, wall } from "./lib/sky/astro.js";
import { dome, USUAL } from "./lib/sky/dome.js";
import { flight } from "./lib/sky/flight.js";
import { anglesOf, catalogOf, constellationOf, details, KM, place as whereIs, search, skyAt } from "./lib/sky/objects.js";
import { placeForm } from "./lib/sky/place-form.js";
import { screen } from "./lib/sky/screen.js";
import { FACTS, long, SUN_TURN, systemAt, yearOf } from "./lib/sky/system.js";
import { clock, dayOf, FLIGHT_SPEEDS, fromWall, SKY_SPEEDS, SPEEDS, toWall, withDay, yearDay } from "./lib/sky/time.js";
import { onChange, place } from "./lib/sky/weather.js";

const $ = (s) => document.querySelector(s);
const MINUTE = 60_000, DAY = 86_400_000;
const REST = 10_000; // how often the sky is drawn anew while time goes at its real pace
const language = chrome.i18n.getUILanguage();
const calm = matchMedia("(prefers-reduced-motion: reduce)");
translate();
document.title = `${t("planetarium")} · fnq`;

const format = (options) => (when, zone) => new Intl.DateTimeFormat(language, { ...options, timeZone: zone }).format(when);
const hour = format({ hour: "numeric", minute: "2-digit" });
const date = format({ day: "numeric", month: "long" });
const moment = format({ day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
const number = (value, digits = 0) => new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value).replace("-", "−");
const degrees = (value) => `${number(Math.round(value) || 0)}°`;
const side = (azimuth) => t(`direction_${Math.round(azimuth / 45) % 8}`);

const names = language.startsWith("ru") ? "ru" : "en";
const catalog = catalogOf(await (await fetch("lib/sky/stars.json")).json(), names, (body) => t({ Sun: "sun", Moon: "moon" }[body] ?? `planet_${body}`), (kind) => t(`kind_${kind}`));
const earth = { id: "Earth", kind: "planet", name: t("planet_Earth"), other: "Earth", body: "Earth", words: t("kind_planet") };
/** What can be found, by the view. The flight has no stars to go to. */
const FOUND = { sky: catalog, flight: { all: [catalog.bodies[0], earth, ...catalog.bodies.slice(1)] } };
const viewOf = () => (location.hash === "#flight" ? "flight" : "sky");
let view = viewOf();
const flying = () => view === "flight";
const time = clock({ still: () => calm.matches, changed: () => { told = 0; tick(); } });
let here = null;
let picture = null; // what is on the screen: the dome, once there is a place, or the flight
let system = null; // where the planets are, in the flight
let chosen = null;
let told = 0; // when the words were last brought up to date

/* ---------- drawing ---------- */

let waiting = 0, frame = 0;
/** Draws the sky of this moment, and again when it will have changed. */
function tick() {
  clearTimeout(waiting);
  cancelAnimationFrame(frame);
  if (!picture || document.hidden) return;
  const at = time.at;
  if (flying()) picture.set(system = systemAt(at), time.paused ? 1 : time.pace);
  else if (here) picture.set(skyAt(at, here, catalog));
  else return;
  tell(at);
  if (time.moves) frame = requestAnimationFrame(tick);
  else if (!time.paused) waiting = setTimeout(tick, REST);
}
document.addEventListener("visibilitychange", () => { time.hold(document.hidden); tick(); });
calm.addEventListener("change", tick);

/** Changes a text only when it says something else. Screen readers and selections stay calm. */
function put(node, text) { if (node.textContent !== text) node.textContent = text; }
function tell(at) {
  // While time runs, nobody can read more than a few changes a second.
  if (time.moves && performance.now() - told < 120) return;
  told = performance.now();
  const zone = here?.zone;
  const slider = $("#day");
  const { start, length } = flying() ? {} : dayOf(at, zone);
  const year = flying() && yearDay(at, zone);
  slider.max = year ? year.days - 1 : length / MINUTE - 1;
  if (!slider.matches(":active")) slider.value = year ? year.day : Math.floor((at - start) / MINUTE);
  slider.setAttribute("aria-valuetext", year ? date(at, zone) : hour(at, zone));
  const field = $("#when");
  if (document.activeElement !== field) field.value = toWall(at, zone);
  put($("#zone"), offset(at, zone));
  const back = Math.sign(time.pace) < 0;
  const step = SPEEDS.indexOf(Math.abs(time.pace));
  put($("#pace"), time.paused ? t("timePaused") : step ? `${back ? "−" : ""}${t(`pace_${step}`)}` : t("pace_0"));
  const pause = $("#pause");
  if (pause.dataset.paused !== String(time.paused)) {
    pause.dataset.paused = time.paused;
    pause.replaceChildren(icon(time.paused ? "resume" : "pause"));
    pause.title = pause.ariaLabel = t(time.paused ? "timeRun" : "timeStop");
  }
  $("#now").setAttribute("aria-pressed", time.live);
  if (chosen) describe(at);
}
/** How far the clock of the place is from UTC. */
function offset(at, zone) {
  const minutes = Math.round((wall(at, zone) - Math.floor(at / 1000) * 1000) / MINUTE);
  const rest = Math.abs(minutes) % 60;
  return `UTC${minutes < 0 ? "−" : "+"}${Math.floor(Math.abs(minutes) / 60)}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

/* ---------- what is chosen ---------- */

const row = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
function distance(au) {
  const km = au * KM;
  return km < 1e7 ? t("km", number(Math.round(km / 100) * 100)) : t("millionKm", number(km / 1e6, km < 1e8 ? 1 : 0));
}
function kindOf(object, at) {
  if (object.kind === "star") return t("starIn", constellationOf(object, catalog).name);
  if (object.kind !== "moon") return t(`kind_${object.kind}`) + (object.kind === "constellation" && object.other !== object.name && names === "ru" ? `, ${object.other}` : "");
  const moon = moonAt(at);
  return `${t(`phase_${moon.phase}`)}, ${t("moonLit", new Intl.NumberFormat(language, { style: "percent" }).format(moon.lit))}`;
}
let facts = "";
/** Whether these words are new. Nothing is touched when they are not. */
function isNew(words) { const looks = JSON.stringify(words); if (looks === facts) return false; facts = looks; return true; }
function describe(at) {
  if (flying()) return describeBody();
  const { zone } = here;
  const d = details(chosen, at, here);
  const stamp = (when) => (!when ? "—" : date(when, zone) === date(at, zone) ? hour(when, zone) : moment(when, zone));
  const far = chosen.kind === "star" || chosen.kind === "constellation";
  const words = [
    chosen.id, kindOf(chosen, at), degrees(d.altitude), side(d.azimuth), d.up,
    d.never ? t(`${d.never}Never${far ? "" : "Today"}`) : d.up ? "" : t("belowUntil", date(d.rise, zone) === date(at, zone) ? t("atHour", hour(d.rise, zone)) : moment(d.rise, zone)),
    ...[d.rise, d.top, d.set].map(stamp), d.magnitude === undefined ? "" : number(d.magnitude, 1), d.distance ? distance(d.distance) : "",
  ];
  if (!isNew(words)) return;
  const [, kind, altitude, direction, , below, rise, top, set, bright, away] = words;
  put($("#about-name"), chosen.name);
  put($("#about-kind"), kind);
  const jump = $("#about-where button");
  const focused = jump !== null && jump === document.activeElement;
  $("#about-where").replaceChildren(...(below ? [el("p", {}, below)] : []), ...(!d.up && d.rise ? [el("button", { class: "button", onclick: toRise }, t("toRise"))] : []));
  if (focused) ($("#about-where button") ?? $("#about-name")).focus();
  $("#about-facts").replaceChildren(row(t("domeHeight"), altitude), row(t("domeSide"), direction),
    ...(d.never ? [] : [row(t("domeRise"), rise)]), ...(d.never === "rises" ? [] : [row(t("domeTop"), top)]), ...(d.never ? [] : [row(t("domeSet"), set)]),
    ...(bright ? [row(t("magnitude"), d.magnitude > 5.5 ? t("magnitudeFaint", bright) : bright)] : []), ...(away ? [row(t("domeDistance"), away)] : []));
}
/** How long something takes, from hours. */
function lasting(hours) {
  const unit = (value, name, digits = 0, unitDisplay = "long") => new Intl.NumberFormat(language, { style: "unit", unit: name, unitDisplay, maximumFractionDigits: digits }).format(value);
  if (hours < 48) {
    const minutes = Math.round(hours * 60);
    return [unit(Math.floor(minutes / 60), "hour", 0, "short"), ...(minutes % 60 ? [unit(minutes % 60, "minute", 0, "short")] : [])].join(" ");
  }
  const days = hours / 24;
  return days < 1000 ? unit(days, "day", days < 50 ? 1 : 0) : unit(days / 365.25, "year", 1);
}
function describeBody() {
  const { id } = chosen;
  const { km, day } = FACTS[id];
  const [sun, home] = ["Sun", "Earth"].map((from) => long(system[id].at.map((v, i) => v - system[from].at[i])));
  const rows = [
    [t("flightDiameter"), t("km", number(2 * km))], ...(sun ? [[t("flightFromSun"), distance(sun)]] : []), ...(home ? [[t("domeDistance"), distance(home)]] : []),
    ...(day ? [[t("flightDay"), lasting(day)]] : []), [t(id === "Sun" ? "flightTurn" : id === "Moon" ? "flightMonth" : "flightYear"), lasting((id === "Sun" ? SUN_TURN : yearOf(id)) * 24)],
  ];
  if (!isNew([id, ...rows])) return;
  put($("#about-name"), chosen.name);
  put($("#about-kind"), t(`kind_${chosen.kind}`));
  $("#about-where").replaceChildren();
  $("#about-facts").replaceChildren(...rows.map(([name, value]) => row(name, value)));
}
function toRise() {
  const object = chosen;
  const { rise } = details(object, time.at, here);
  if (!rise) return;
  time.go(new Date(rise.getTime() + MINUTE)); // a minute later its edge is out for certain
  picture.look(whereIs(object, time.at, here));
}
function choose(object, turn = false) {
  chosen = object;
  facts = "";
  picture?.select(object);
  $("#about").hidden = !object;
  if (!object) return put($("#say"), "");
  describe(time.at);
  const go = $("#about-go");
  go.hidden = !object.body || object === earth;
  put(go, t(flying() ? "flightBack" : "flightGo"));
  if (flying()) {
    put($("#say"), `${object.name}. ${$("#about-kind").textContent}. ${[...$("#about-facts").querySelectorAll("div")].slice(1, 3).map((r) => [...r.children].map((c) => c.textContent).join(" ")).join(". ")}`);
    if (turn) picture.fly(object);
    return;
  }
  const { altitude, azimuth } = whereIs(object, time.at, here);
  const below = $("#about-where p")?.textContent;
  put($("#say"), `${object.name}. ${$("#about-kind").textContent}. ${below ? `${below}. ` : ""}${t("domeHeight")} ${degrees(altitude)}, ${side(azimuth)}`);
  if (turn) picture.look({ altitude, azimuth }, Math.min(picture.view.fov, object.kind === "constellation" ? USUAL : 45));
}
$("#about-go").addEventListener("click", () => {
  visit(flying() ? "sky" : "flight");
  if (chosen) $("#about-name").focus();
});
$("#about-close").addEventListener("click", () => { choose(null); $("#sky").focus(); });

/* ---------- search ---------- */

const field = $("#find input");
let hits = [], pointed = 0;
function suggest() {
  hits = search(field.value, FOUND[view]);
  pointed = 0;
  const open = Boolean(field.value.trim());
  $("#found").hidden = !open;
  field.setAttribute("aria-expanded", open);
  $("#found").replaceChildren(...(hits.length ? hits.map((o, i) => el("button", { type: "button", class: "menu-row", id: `hit-${i}`, role: "option", tabIndex: -1, onclick: () => take(o) },
    el("span", { class: "ellipsis" }, o.name), el("small", {}, o.kind === "star" ? constellationOf(o, catalog).name : t(`kind_${o.kind}`)))) : open ? [el("p", { class: "muted" }, t("domeNothing"))] : []));
  point();
}
function point() {
  for (const [i, node] of [...$("#found").querySelectorAll("[role=option]")].entries()) node.setAttribute("aria-selected", i === pointed);
  if (hits.length) field.setAttribute("aria-activedescendant", `hit-${pointed}`); else field.removeAttribute("aria-activedescendant");
}
function closeSearch() { field.value = ""; suggest(); }
function take(object) {
  closeSearch();
  choose(object, true);
  $("#about-name").focus();
}
field.addEventListener("input", suggest);
field.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) {
    e.preventDefault();
    pointed = (pointed + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    point();
  }
  if (e.key === "Escape") { e.preventDefault(); closeSearch(); $("#sky").focus(); }
});
$("#find").addEventListener("submit", (e) => { e.preventDefault(); if (hits.length) take(hits[pointed]); });
$("#find").addEventListener("focusout", (e) => { if (!$("#find").contains(e.relatedTarget)) { $("#found").hidden = true; field.setAttribute("aria-expanded", false); } });
field.addEventListener("focus", () => { if (field.value.trim()) suggest(); });

/* ---------- time ---------- */

const speeds = () => (flying() ? FLIGHT_SPEEDS : SKY_SPEEDS);
const faster = (way) => time.faster(way, speeds(), flying() ? DAY : 60 * MINUTE);
$("#slower").addEventListener("click", () => faster(-1));
$("#faster").addEventListener("click", () => faster(1));
$("#pause").addEventListener("click", () => time.toggle());
$("#now").addEventListener("click", () => time.now());
// After a click with the pointer the space bar stops time, and does not press the same button again.
for (const part of ["#time", "#system", "#views"]) $(part).addEventListener("click", (e) => { if (e.detail) e.target.closest("button")?.blur(); });
$("#day").addEventListener("input", (e) => {
  const value = Number(e.target.value);
  time.go(flying() ? withDay(time.at, value, here?.zone) : new Date(dayOf(time.at, here.zone).start + value * MINUTE));
});
const when = $("#when");
const typed = () => (when.value && when.checkValidity() ? fromWall(when.value, here?.zone) : null);
// While a year is being typed there is a date in the year 2 for a moment.
when.addEventListener("change", () => { const to = typed(); if (to) time.go(to); });
when.addEventListener("blur", () => { if (!typed()) toast(t("timeRange")); tick(); });
when.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#sky").focus(); });

/* ---------- pointer and keys ---------- */

const canvas = $("#sky");
const touching = new Map();
let far = 0; // how far the pointer has gone since it came down
const spread = () => { const [a, b] = touching.values(); return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  if (!touching.size) far = 0;
  canvas.setPointerCapture(e.pointerId);
  touching.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
});
canvas.addEventListener("pointermove", (e) => {
  const last = touching.get(e.pointerId);
  if (!last) { canvas.style.cursor = picture?.at(e.offsetX, e.offsetY) ? "pointer" : ""; return; }
  const before = touching.size === 2 ? spread() : 0;
  const [x, y] = [e.offsetX - last.x, e.offsetY - last.y];
  far += Math.hypot(x, y);
  Object.assign(last, { x: e.offsetX, y: e.offsetY });
  if (far < 4) return;
  if (before) picture.zoom(spread() / before); else picture.turn(x, y);
});
canvas.addEventListener("pointerup", (e) => {
  if (touching.delete(e.pointerId) && !touching.size && far < 4) choose(picture.at(e.offsetX, e.offsetY), flying());
});
canvas.addEventListener("pointercancel", (e) => touching.delete(e.pointerId));
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const lines = e.deltaMode === 1 ? 16 : 1;
  picture.zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY * lines)) * (e.ctrlKey ? 0.01 : 0.002)));
}, { passive: false });

const TURNS = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
document.addEventListener("keydown", (e) => {
  if (!picture || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (document.querySelector("dialog:modal, :popover-open") || e.target.closest?.("input:not([type=range]), select, textarea")) return;
  if (e.target.type === "range" && TURNS[e.key]) return;
  if (e.key === "Escape" && chosen) { choose(null); canvas.focus(); }
  else if (e.key === "/") field.focus();
  else if (e.key === "+" || e.key === "=") picture.zoom(1.25);
  else if (e.key === "-" || e.key === "−") picture.zoom(0.8);
  else if (TURNS[e.key]) picture.turn(...TURNS[e.key]);
  else if (e.key === " " && !e.target.closest?.("button, a, summary")) time.toggle();
  else return;
  e.preventDefault();
});

/* ---------- the page ---------- */

// In a narrow window the details stand between the head and the time, which take one row or several.
const PARTS = ["body > header", "#system", "#time"];
const rows = new ResizeObserver(() => {
  const [head, system, below] = PARTS.map((part) => $(part).offsetHeight);
  for (const [name, high] of [["--bar", head], ["--head", head + system], ["--time", below]]) document.body.style.setProperty(name, `${high}px`);
});
for (const part of PARTS) rows.observe($(part));

$("#home").addEventListener("click", () => location.assign("newtab.html"));
$("#sources-open").addEventListener("click", () => $("#sources").showModal());

const LOOKS = ["lines", "names", "stars", "orbits"];
const shown = Object.fromEntries(LOOKS.map((name) => [name, true]));
Object.assign(shown, (await chrome.storage.local.get("skyView")).skyView);
for (const name of LOOKS) {
  const box = $(`#look [name=${name}]`);
  box.checked = shown[name];
  box.addEventListener("change", attempt(async () => {
    shown[name] = box.checked;
    picture?.show(shown);
    await chrome.storage.local.set({ skyView: { ...shown } });
  }));
}

const forms = [placeForm($("#place form"), { done: () => $("#place").hidePopover() }), placeForm($("#empty form"), { done: () => field.focus() })];
$("#place").addEventListener("toggle", (e) => { if (e.newState === "open") forms[0].focus(); else forms[0].clear(); });

function broken(yes) { $("#broken").hidden = !yes; if (!yes) picture?.rest(false); }
let glass = null, sky = null, trip = null; // the screen, and what has been drawn on it so far
function begin() {
  try { glass = screen({ canvas, labels: $("#labels"), lost: broken }); } catch (e) {
    console.warn("fnq:", e.message);
    return broken(true);
  }
  const fit = () => { glass.resize(); picture?.resize(); };
  new ResizeObserver(fit).observe(canvas);
  fit();
}
const common = { catalog, calm: () => calm.matches, milkyWay: "lib/sky/milky-way.png" };
function skyPicture() {
  if (sky) return sky;
  sky = dome({ ...common, screen: glass, compass: Array.from({ length: 8 }, (_, i) => t(`compass_${i}`)) });
  // It begins where there is something to see: at the moon, or else where everything stands highest.
  const moon = whereIs(catalog.bodies[1], time.at, here);
  sky.look(moon.altitude > 5 ? { azimuth: moon.azimuth, altitude: Math.min(45, Math.max(24, moon.altitude)) } : { azimuth: here.latitude < 0 ? 0 : 180, altitude: 28 });
  return sky;
}
const flightPicture = () => (trip ??= flight({ ...common, screen: glass, bodies: FOUND.flight.all, pictures: "lib/sky/planets/" }));

/** Shows the picture of this view, with what belongs to it, or asks for a place. */
function arrange() {
  const able = flying() || Boolean(here);
  $("#stage").hidden = !able;
  if (able && !glass && $("#broken").hidden) begin();
  const next = !able || !glass ? null : flying() ? flightPicture() : skyPicture();
  if (next !== picture) {
    picture?.select(null);
    picture?.rest(true);
    picture = next;
    picture?.show(shown);
    picture?.rest(false);
  }
  if (!picture) $("#stage").hidden = true;
  $("#empty").hidden = able || !$("#broken").hidden;
  for (const button of $("#views").children) button.setAttribute("aria-pressed", button.value === view);
  for (const part of ["#find", "#look-open", "#time"]) $(part).hidden = !picture;
  $("#place-open").hidden = !picture || flying();
  $("#system").hidden = !picture || !flying();
  for (const part of $("#look").querySelectorAll("[data-view]")) part.hidden = part.dataset.view !== view;
  canvas.ariaLabel = t(flying() ? "flightLabel" : "domeLabel");
  put($("#keys"), t(flying() ? "flightKeys" : "domeKeys"));
  $("#day").ariaLabel = t(flying() ? "timeOfYear" : "timeOfDay");
  field.placeholder = field.ariaLabel = t(flying() ? "flightFind" : "domeFind");
  if (!picture) { choose(null); if (!$("#empty").hidden) forms[1].focus(); return; }
  if (here) put($("#place-open span"), here.name);
  facts = "";
  tick();
}

let kept = null; // what was chosen in the other view and is not in this one: a star, or the earth
let wanted = null; // what the sky will show as soon as there is a place
/** Goes over to the other view. The moment stays, and what is chosen too, if it is there. */
function visit(next) {
  if (next === view) return;
  const was = chosen ?? wanted ?? kept;
  choose(null);
  closeSearch();
  for (const box of [$("#place"), $("#look")]) box.hidePopover();
  view = next;
  if (viewOf() !== view) history.replaceState(null, "", flying() ? "#flight" : location.pathname);
  arrange();
  time.fit(speeds());
  const there = was && FOUND[view].all.includes(was) ? was : null;
  kept = there ? null : was;
  wanted = picture ? null : there;
  if (!picture || !there) return;
  if (flying()) picture.stand("Earth");
  choose(there, true);
}
$("#views").addEventListener("click", (e) => { const button = e.target.closest("button"); if (button) visit(button.value); });
addEventListener("hashchange", () => visit(viewOf()));

$("#whole").addEventListener("click", () => { choose(null); picture.whole(); });
function scale(real) {
  $("#real").setAttribute("aria-pressed", real);
  put($("#scale"), t(real ? "scaleTrue" : "scaleSmall"));
}
$("#real").addEventListener("click", () => {
  const real = $("#real").getAttribute("aria-pressed") !== "true";
  scale(real);
  picture.scale(real);
});
scale(false);

async function settle() {
  here = await place();
  for (const f of forms) f.show(here);
  arrange();
  if (picture && wanted && !flying()) { const object = wanted; wanted = null; choose(object, true); }
}
onChange(attempt(async (changes) => { if ("skyPlace" in changes) await settle(); }));
await settle();

/** For tests. */
export { picture, time, anglesOf };
