/**
 * One quiet line above the logo: time, date, weather and moon. A click opens a card with the rest.
 * The time is there at once. What needs astronomy comes a moment later and never holds up the field.
 */
import { attempt, el, icon, t } from "./ui.js";
import { PLAINS, RADIUS } from "./sky/moon-face.js";
import { placeForm } from "./sky/place-form.js";
import { isOn, onChange, refresh, setPlace, STALE, stored } from "./sky/weather.js";

const $ = (s) => document.querySelector(s);
const line = $("#sky");
const card = $("#sky-card");
const HOUR = 3_600_000;
const language = chrome.i18n.getUILanguage();

const format = (options) => (when, zone) => new Intl.DateTimeFormat(language, { ...options, timeZone: zone }).format(when);
const clock = format({ hour: "numeric", minute: "2-digit" });
const day = format({ weekday: "long", day: "numeric", month: "long" });
const shortDay = format({ weekday: "short", day: "numeric" });
const date = format({ day: "numeric", month: "long" });
const moment = format({ day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
const degrees = (value) => `${Math.round(value) || 0}°`.replace("-", "−");
const percent = (share) => new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 }).format(share);
const word = ({ kind }) => t(`weather_${kind}`);
/** For screen readers, where others see a picture. */
const unseen = (text) => el("span", { class: "unseen" }, text);
const weatherIcon = ({ kind, night }) => icon(kind === "clear" ? (night ? "moon" : "sun") : kind === "partly" && night ? "partlynight" : kind);

let loading;
/** Astronomy is large, so it is loaded once and only when the page has nothing better to do. */
const astronomy = () => (loading ??= new Promise((done) => requestIdleCallback(done, { timeout: 1500 }))
  .then(() => Promise.all([import("./sky/astro.js"), import("./sky/moon-names.js")]))
  .then(([astro, names]) => ({ ...astro, ...names })));

/** The moon as it shines now. South of the equator it stands on its head. */
function moonPicture({ angle }, south = false) {
  const shape = (name, props, ...inside) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
    node.append(...inside);
    return node;
  };
  const edge = Math.cos((angle * Math.PI) / 180);
  // The left half and the edge of the shadow, which bulges to the right before the first quarter and to the left after it.
  const shadow = shape("path", { d: `M0 -10.6A10.6 10.6 0 0 0 0 10.6A${(Math.abs(edge) * 10.6).toFixed(3)} 10.6 0 0 ${edge > 0 ? 0 : 1} 0 -10.6` });
  if (angle > 180) shadow.setAttribute("transform", "scale(-1 1)");
  return shape("svg", { viewBox: "-12 -12 24 24", "aria-hidden": "true", class: "moon-disk" },
    shape("g", south ? { transform: "rotate(180)" } : {}, shape("circle", { r: RADIUS }), ...PLAINS.map(([cx, cy, rx, ry]) => shape("ellipse", { cx, cy, rx, ry })), shadow));
}

/* ---------- the line ---------- */

let drawing = 0;
let timer;
/** A time of today, or a time with its date. */
const stamp = (when, now) => (date(when) === date(now) ? clock(when) : moment(when));
const isOld = (known, time) => Date.now() - known.at > time || known.at > Date.now();

async function draw() {
  clearTimeout(timer);
  const mine = ++drawing;
  const on = await isOn();
  if (mine !== drawing) return;
  line.hidden = !on;
  if (!on) { if (card.matches(":popover-open")) card.hidePopover(); return; }
  if (document.hidden) return; // drawn again as soon as somebody looks
  const now = new Date();
  timer = setTimeout(draw, 60_000 - (now % 60_000) + 20);
  line.querySelector(".clock").textContent = clock(now);
  line.querySelector(".date").textContent = day(now);

  // Shows what is known at once. News comes through `onChange`.
  const { here, weather: known, failed } = await stored();
  if (mine !== drawing) return;
  refresh().catch((e) => console.warn("fnq:", e.message));
  const shown = known && !isOld(known, STALE);
  line.querySelector(".weather").replaceChildren(...(shown ? [weatherIcon(known.now), el("span", {}, degrees(known.now.temperature)), el("span", { class: "word" }, word(known.now)),
    isOld(known, HOUR) ? el("small", {}, t("skyAsOf", stamp(known.at, now))) : ""] : []));

  const sky = await astronomy();
  if (mine !== drawing) return;
  const moon = sky.moonAt(now);
  const full = sky.fullMoonNear(now);
  const name = full ? t(`moon_${sky.moonName(full)}`) : t(`phase_${moon.phase}`);
  line.querySelector(".moon").replaceChildren(moonPicture(moon, here?.latitude < 0), el("span", {}, full > now ? t("moonAtTime", name, clock(full)) : name));
  if (card.matches(":popover-open")) fill(sky, now, { known, here, failed, moon });
}

/* ---------- the card ---------- */

const row = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
/** Where a clock at the place shows something else than the Mac. */
const away = (now, here) => Boolean(here?.zone) && moment(now, here.zone) !== moment(now);

function weatherPart(sky, now, { known, here, failed }) {
  const { zone } = here;
  // Next to a border the service may count the days by the clock of the neighbors.
  const days = known?.days.filter((d) => d.when >= sky.startOfDay(now, known.zone ?? zone)) ?? [];
  if (!days.length) return [el("p", { class: "muted" }, t(known || failed ? "skyNoWeather" : "skyAsking"))];
  const old = isOld(known, STALE);
  const hours = old ? [] : known.hours.filter((h) => h.when > now - HOUR);
  const rain = (share) => el("small", {}, ...(share >= 10 ? [unseen(`${t("skyRain")} `), percent(share / 100)] : []));
  const today = sky.startOfDay(now, known.zone ?? zone).getTime();
  return [
    old ? "" : el("div", { class: "sky-now" }, weatherIcon(known.now), el("b", {}, degrees(known.now.temperature)), el("div", {}, el("span", {}, word(known.now)),
      el("small", {}, t("skyDetails", degrees(known.now.feels), percent(known.now.clouds / 100), Math.round(known.now.wind))))),
    hours.length ? el("ol", { class: "hours", tabIndex: 0, "aria-label": t("skyHours") }, ...hours.map((h) =>
      el("li", { title: word(h) }, el("small", {}, clock(h.when, zone)), weatherIcon(h), unseen(word(h)), el("span", {}, degrees(h.temperature)), rain(h.rain)))) : "",
    el("ol", { class: "days", "aria-label": t("skyDays") }, ...days.map((d) =>
      el("li", { title: word(d) }, el("span", {}, d.when === today ? t("today") : shortDay(d.when, known.zone ?? zone)), weatherIcon(d), unseen(word(d)), rain(d.rain), el("span", { class: "muted" }, degrees(d.low)), el("span", {}, degrees(d.high))))),
  ];
}

function moonPart(sky, now, here, moon, mac) {
  const full = sky.fullMoonNear(now) ?? sky.nextMoon(now, "full");
  const name = sky.moonName(full);
  return [
    el("div", { class: "sky-now" }, moonPicture(moon, here?.latitude < 0), el("div", {}, el("span", {}, t(`phase_${moon.phase}`)), el("small", {}, t("moonLit", percent(moon.lit))))),
    el("dl", {}, row(t("phase_new"), date(sky.nextMoon(now, "new"))), row(t("phase_full"), mac(moment(full)))),
    el("p", { class: "name" }, el("b", {}, t(`moon_${name}`)), " ", el("span", { class: "muted" }, `${t(`moonAbout_${name}`)} ${t("moonFolk")}`)),
  ];
}

function placePart(sky, now, here) {
  const { zone } = here;
  const times = (body) => {
    const { rise, set, always } = sky.riseSet(body, now, here);
    if (always) return t(`${body === "Sun" ? "sun" : "moon"}_${always}`);
    const at = (when) => (when ? clock(when, zone) : "—");
    return t("riseAndSet", at(rise), at(set));
  };
  const planets = sky.planetsTonight(now, here);
  return [
    el("dl", {}, row(t("sun"), times("Sun")), row(t("moon"), times("Moon"))),
    el("h3", {}, t("planetsTonight")),
    planets?.length ? el("dl", { class: "planets" }, ...planets.map((p) => row(t(`planet_${p.body}`),
      t("planetWhen", clock(p.from, zone), clock(p.to, zone), t(`direction_${Math.round(p.azimuth / 45) % 8}`)))))
      : el("p", { class: "muted" }, t(planets ? "noPlanets" : "noNight")),
  ];
}

/** Draws a part anew only when it would look different, so that nobody loses their place in it. */
const drawn = new Map();
function put(id, key, make) {
  const looks = JSON.stringify(key);
  if (drawn.get(id) === looks) return;
  drawn.set(id, looks);
  const box = $(id);
  const list = box.querySelector(".hours");
  const [left, focused] = [list?.scrollLeft ?? 0, list !== null && list === document.activeElement];
  box.replaceChildren(...make());
  const next = box.querySelector(".hours");
  if (next) next.scrollLeft = left;
  if (focused) (next ?? $("#sky-title")).focus();
}

function fill(sky, now, state) {
  const { known, here, failed, moon } = state;
  const other = away(now, here);
  const mac = (text) => (other ? t("macTime", text) : text);
  const hour = Math.floor(now / HOUR);
  $("#sky-title").textContent = here ? here.name : t("skyTitle");
  $("#sky-zone").textContent = other ? t("skyCityTime", clock(now, here.zone)) : "";
  put("#sky-weather", [here, known?.at, failed, hour], () => (here ? weatherPart(sky, now, state) : []));
  put("#sky-moon", [here, moon.phase, percent(moon.lit), hour, other], () => moonPart(sky, now, here, moon, mac));
  put("#sky-there", [here, hour], () => (here ? placePart(sky, now, here) : []));
  $("#sky-change").hidden = $("#sky-forget").hidden = !here;
  chooser.show(here);
  if (!here) asking(true);
  $("#sky-source").hidden = !known;
  if (known) $("#sky-at").textContent = t("skyAsOf", mac(stamp(known.at, now)));
}

/* ---------- the city ---------- */

const form = $("#sky-place");
const chooser = placeForm(form, { done() { asking(false); $("#sky-title").focus(); } });
function asking(yes) {
  form.hidden = !yes;
  $("#sky-change").setAttribute("aria-expanded", yes);
}
$("#sky-change").addEventListener("click", () => { asking(form.hidden); if (!form.hidden) chooser.focus(); });
$("#sky-forget").addEventListener("click", attempt(async () => { await setPlace(null); chooser.clear(); asking(true); chooser.focus(); }));

card.addEventListener("toggle", (e) => {
  line.setAttribute("aria-expanded", e.newState === "open");
  if (e.newState === "open") draw(); else { chooser.clear(); asking(false); }
});

onChange(() => draw());
document.addEventListener("visibilitychange", () => draw());
draw();
