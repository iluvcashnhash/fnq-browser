/**
 * The sky behind the new tab: the real stars of this minute over the chosen place. The constellation next to the pointer
 * comes out, and now and then one does so by itself. Between movements there are no frames, in a hidden tab nothing is drawn.
 */
import { onChange as onPlace, place } from "./sky/weather.js";
import { guess, project } from "./sky/window.js";
import { el } from "./ui.js";

const FAINTEST = 5.2;
const AGAIN = 4000; // so long the turning of the sky cannot be seen
const COMING = 2.6; // seconds in which the sky catches up
const NEAR = 210; // pixels from the pointer to the middle of a constellation
const [ALONE, SHOWN, ASLEEP] = [30, 7, 60]; // seconds: how often one comes out by itself, for how long, and when nobody is there any more
const RAD = Math.PI / 180;
const $ = (s) => document.querySelector(s);
const calmly = matchMedia("(prefers-reduced-motion: reduce)");
const names = chrome.i18n.getUILanguage().startsWith("ru") ? "ru" : "en";

const between = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const x = between((v - a) / (b - a)); return x * x * (3 - 2 * x); };
const out = (x) => 1 - (1 - x) ** 3;
const color = (alpha, bright = false) => `rgb(${bright ? "226 231 255" : "190 199 255"} / ${between(alpha).toFixed(3)})`;
const seconds = () => performance.now() / 1000;

const canvas = el("canvas", { id: "stars", "aria-hidden": "true" });
const c = canvas.getContext("2d");
/** The stars alone, drawn once for all frames in which only a constellation or the logo moves. */
const night = { canvas: el("canvas"), from: -9, page: "", look: null };
night.c = night.canvas.getContext("2d");
let on = false;
let data = null; // stars and constellations as directions
let turnAt, here;
let [width, height] = [0, 0];
let texts = [], aside = null, measured = -9;
let from = 0, behind = 0;
let pointer = null, person = 0;
let chosen = null, alone = null, next = 0;
let streak = null, flash = null;

/* ---------- what is needed ---------- */

/** The page comes first: the sky is fetched when the folders stand there, or after a moment without them. */
const stands = () => new Promise((done) => {
  const ready = () => { seen.disconnect(); clearTimeout(late); requestIdleCallback(done, { timeout: 200 }); };
  const look = () => { if ($("#spaces .add")) ready(); };
  const seen = new MutationObserver(look), late = setTimeout(ready, 800);
  seen.observe($("#spaces"), { childList: true, subtree: true });
  look();
});
let loading;
const load = () => (loading ??= Promise.all([import("./sky/objects.js"), fetch("lib/sky/stars.json").then((r) => r.json())]).then(([objects, raw]) => {
  turnAt = objects.turnAt;
  const way = (ra, dec) => [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];
  const stars = [];
  for (let i = 0; i < raw.stars.length; i += objects.STAR) {
    const magnitude = raw.stars[i + 2];
    if (magnitude > FAINTEST) continue;
    const light = between((5.4 - magnitude) / 6);
    stars.push({ way: way(raw.stars[i], raw.stars[i + 1]), magnitude, alpha: .27 + .73 * light ** 1.2, radius: .55 + 1.7 * light ** 1.8 });
  }
  const line = (l) => Array.from({ length: l.length / 2 }, (_, i) => way(l[2 * i], l[2 * i + 1]));
  data = { stars, constellations: raw.constellations.map((k) => ({ name: k[names], main: k.rank === 1, middle: way(...k.at), lines: k.lines.map(line), glow: 0, at: null })) };
}));
const settle = async () => { here = await place() ?? guess(new Date().getTimezoneOffset()); night.look = null; };

/** A view at a time: takes a direction of the year 2000 and gives its place on the page. */
function view(when) {
  const m = turnAt(new Date(when), here);
  const south = here.latitude >= 0;
  return (v) => project([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]], south, width, height);
}

/* ---------- the page in front ---------- */

function measure() {
  measured = seconds();
  const box = (s) => { const node = $(s); return node?.checkVisibility() ? node.getBoundingClientRect() : null; };
  texts = ["#sky", "h1", "#problem"].map(box).filter((r) => r?.width);
  const side = $("#side");
  aside = side && !side.matches(":popover-open") ? box("#side")?.left ?? null : null;
}
/** Behind a text the stars almost go out. */
function calm(x, y) {
  let near = 130;
  for (const r of texts) near = Math.min(near, Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)));
  return (.1 + .9 * smooth(6, 130, near)) * (aside !== null && x > aside ? .5 : 1);
}

function resize() {
  const sharp = Math.min(devicePixelRatio || 1, 2);
  [width, height] = [innerWidth, innerHeight];
  for (const g of [c, night.c]) {
    [g.canvas.width, g.canvas.height] = [width * sharp, height * sharp];
    g.setTransform(sharp, 0, 0, sharp, 0, 0);
  }
  night.look = null;
  measured = -9;
}

/* ---------- drawing ---------- */

function dot(g, x, y, radius) { g.beginPath(); g.arc(x, y, radius, 0, 2 * Math.PI); }

function drawStars(g, look, tails) {
  for (const star of data.stars) {
    const p = look(star.way);
    if (!p || p[0] < -9 || p[0] > width + 9 || p[1] < -9 || p[1] > height + 9) continue;
    const alpha = star.alpha * p[2] * calm(p[0], p[1]);
    if (tails && star.magnitude < 4.4) {
      g.strokeStyle = color(alpha * .4);
      g.lineWidth = star.radius * .9;
      g.beginPath();
      g.moveTo(p[0], p[1]);
      for (const tail of tails) { const q = tail(star.way); if (!q) break; g.lineTo(q[0], q[1]); }
      g.stroke();
    }
    g.fillStyle = color(alpha, true);
    dot(g, p[0], p[1], star.radius);
    g.fill();
  }
}

/** The stars of now. They are drawn anew when they have turned or when the texts before them have moved. */
function starsOfNow(now) {
  const page = [aside, ...texts.flatMap((r) => [r.left, r.top, r.right, r.bottom])].join();
  if (!night.look || now - night.from > AGAIN / 1000 - .5 || page !== night.page) {
    Object.assign(night, { from: now, page, look: view(Date.now()) });
    night.c.clearRect(0, 0, width, height);
    drawStars(night.c, night.look, null);
  }
  c.drawImage(night.canvas, 0, 0, width, height);
  return night.look;
}

function drawConstellation({ lines, name, at, glow }, look) {
  c.lineWidth = .8;
  for (const line of lines) {
    const points = line.map(look);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (!a || !b) continue;
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (long > width / 2 || long < 12) continue;
      // The line leaves its stars free.
      const [x, y] = [(b[0] - a[0]) / long * 5, (b[1] - a[1]) / long * 5];
      c.strokeStyle = color(.42 * glow * calm((a[0] + b[0]) / 2, (a[1] + b[1]) / 2));
      c.beginPath();
      c.moveTo(a[0] + x, a[1] + y);
      c.lineTo(b[0] - x, b[1] - y);
      c.stroke();
    }
  }
  if (!at) return;
  c.fillStyle = color(.75 * glow * calm(at[0], at[1]));
  c.font = "12px system-ui, sans-serif";
  c.textAlign = "center";
  c.fillText(name, at[0], at[1]);
}

/** The constellation next to the pointer. */
function nearest() {
  if (!pointer || !data) return null;
  let [best, least] = [null, NEAR];
  for (const k of data.constellations) {
    if (!k.at) continue;
    const far = Math.hypot(k.at[0] - pointer[0], k.at[1] - pointer[1]);
    if (far < least) [best, least] = [k, far];
  }
  return best;
}
/** One that comes out by itself while somebody is there but points at nothing. */
function byItself(now) {
  if (calmly.matches || now - person > ASLEEP) return alone = null;
  if (alone) { if (now > next - ALONE + SHOWN || !alone.at) alone = null; return alone; }
  if (now < next) return null;
  next = now + ALONE;
  const free = data.constellations.filter((k) => k.main && k.at && calm(k.at[0], k.at[1]) > .6);
  return alone = free[Math.floor(Math.random() * free.length)] ?? null;
}

function drawThrown(now) {
  if (streak) {
    c.lineWidth = 1.1;
    for (let i = 1; i < streak.length; i++) {
      c.strokeStyle = color(.5 * (i / streak.length) ** 2);
      c.beginPath();
      c.moveTo(...streak[i - 1]);
      c.lineTo(...streak[i]);
      c.stroke();
    }
  }
  if (!flash) return;
  const share = (now - flash.from) / 1.1;
  if (share >= 1) { flash = null; return; }
  c.fillStyle = color((1 - share) ** 2, true);
  dot(c, ...flash.at, 1.6 + 3.4 * (1 - share) ** 3);
  c.fill();
  c.strokeStyle = color(.5 * (1 - share) ** 2);
  c.lineWidth = .8;
  dot(c, ...flash.at, 4 + 26 * out(share));
  c.stroke();
}

let last = 0;
/** Draws the sky once and tells whether more is about to move. */
function draw() {
  const now = seconds();
  const passed = Math.min(.1, now - last);
  last = now;
  if (now - measured > .5) measure();
  c.clearRect(0, 0, width, height);
  const left = behind * (1 - out(between((now - from) / COMING)));
  const time = Date.now() - left;
  let look;
  if (left > 1000) drawStars(c, look = view(time), left > 90_000 ? [1, 2, 3, 4, 5, 6].map((i) => view(time - left * .27 * i / 6)) : null);
  else look = starsOfNow(now);

  for (const k of data.constellations) {
    const p = look(k.middle);
    k.at = p && p[0] > 90 && p[0] < (aside ?? width) - 40 && p[1] > 40 && p[1] < height - 40 ? p : null;
  }
  let moving = left > 1000;
  chosen = moving ? null : nearest() ?? byItself(now);
  for (const k of data.constellations) {
    const goal = k === chosen ? 1 : 0;
    if (Math.abs(k.glow - goal) < .004 || calmly.matches) k.glow = goal;
    else { k.glow += (goal - k.glow) * (1 - Math.exp(-passed * 3.2)); moving = true; }
    if (k.glow) drawConstellation(k, look);
  }
  drawThrown(now);
  return moving || streak !== null || flash !== null;
}

let frame = 0, timer = 0;
function wake() {
  if (!on || !data || !here || document.hidden || frame) return;
  clearTimeout(timer);
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (!on || document.hidden) return;
    if (draw()) wake(); else timer = setTimeout(wake, AGAIN);
  });
}

/* ---------- for the page ---------- */

/** Shows the sky as it was `late` milliseconds ago and lets it catch up. */
export async function openSky(late) {
  on = true;
  if (!canvas.isConnected) { document.body.append(canvas); resize(); }
  document.body.classList.add("starry");
  await stands();
  await Promise.all([load(), settle()]);
  if (!on) return;
  behind = calmly.matches ? 0 : late;
  from = last = seconds();
  person = from;
  next = from + COMING + 5;
  wake();
  canvas.classList.add("there");
}
export function closeSky() {
  on = false;
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  frame = 0;
  streak = flash = null;
  canvas.classList.remove("there");
  canvas.remove();
  document.body.classList.remove("starry");
}
export const sky = {
  /** The brightest star with nothing in front of it, beside the middle of the page or above it, or `null`. */
  target() {
    if (!on || !data || !here || !width) return null;
    const look = view(Date.now());
    const free = new Set([document.documentElement, document.body, $("main"), $("#spaces")]);
    const middle = $("main").getBoundingClientRect(), top = Math.min(...texts.map((r) => r.top)) - 10;
    let best = null, brightest = 9;
    for (const { way, magnitude } of data.stars) {
      if (magnitude >= brightest) continue;
      const p = look(way);
      if (!p || p[2] < .5 || p[0] < 70 || p[0] > (aside ?? width) - 20 || p[1] < 20 || p[1] > height * .7 || calm(p[0], p[1]) < .85 || p[1] > top && p[0] > middle.left - 24 && p[0] < middle.right + 24 || !free.has(document.elementFromPoint(p[0], p[1]))) continue;
      [best, brightest] = [[p[0], p[1]], magnitude];
    }
    return best;
  },
  /** The trail of the thrown logo: points of the page, or `null` when it has arrived. */
  streak(points) { streak = points; wake(); },
  flash(at) { flash = { at, from: seconds() }; wake(); },
};

addEventListener("pointermove", (e) => {
  pointer = [e.clientX, e.clientY];
  person = seconds();
  if (on && (nearest() ?? alone) !== chosen) wake();
}, { passive: true });
document.documentElement.addEventListener("pointerleave", () => { pointer = null; if (chosen) wake(); });
addEventListener("keydown", () => { person = seconds(); }, { passive: true });
addEventListener("resize", () => { if (on) { resize(); wake(); } });
addEventListener("scroll", () => { measured = -9; wake(); }, { passive: true });
onPlace(async (changes) => { if (changes.skyPlace && on) { await settle(); wake(); } });
