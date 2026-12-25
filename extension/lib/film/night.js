/** What the film draws with: the real sky of this minute and the star of fnq. Knows nothing of the scenes. */
import { LONG, RAY, STEP } from "../star.js";
import { STAR, turnAt } from "../sky/objects.js";
import { place } from "../sky/weather.js";
import { guess, project } from "../sky/window.js";

const FAINTEST = 5.4;
const RAD = Math.PI / 180;
const AGAIN = 20; // seconds after which the sky has visibly turned
const language = chrome.i18n.getUILanguage().startsWith("ru") ? "ru" : "en";

export const TURN = 2 * Math.PI;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a, b, share) => a + (b - a) * share;
export const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
export const out = (v, power = 3) => 1 - (1 - clamp(v)) ** power;
export const ink = (alpha, color = "226 231 255") => `rgb(${color} / ${clamp(alpha).toFixed(3)})`;
export const LILAC = "170 182 255";

export const c = document.querySelector("#night").getContext("2d");
/** The size of the page, in its own pixels. */
export const page = { width: 0, height: 0 };

let stars = [], figures = [], here = guess(new Date().getTimezoneOffset());
let look = () => null, turned = -Infinity;
/** The sky alone, for all frames in which nothing is done to it. */
const still = document.createElement("canvas").getContext("2d");
let fresh = false;

export function resize() {
  const sharp = Math.min(devicePixelRatio || 1, 2);
  [page.width, page.height] = [innerWidth, innerHeight];
  for (const g of [c, still]) {
    [g.canvas.width, g.canvas.height] = [page.width * sharp, page.height * sharp];
    g.setTransform(sharp, 0, 0, sharp, 0, 0);
  }
  fresh = false;
}

export async function load() {
  const [raw, chosen] = await Promise.all([fetch("lib/sky/stars.json").then((r) => r.json()), place()]);
  here = chosen ?? here;
  const way = (ra, dec) => [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];
  for (let i = 0; i < raw.stars.length; i += STAR) {
    const magnitude = raw.stars[i + 2];
    if (magnitude > FAINTEST) continue;
    const light = clamp((5.4 - magnitude) / 6);
    stars.push({ way: way(raw.stars[i], raw.stars[i + 1]), magnitude, alpha: .25 + .75 * light ** 1.2, radius: .55 + 1.7 * light ** 1.8 });
  }
  const line = (l) => Array.from({ length: l.length / 2 }, (_, i) => way(l[2 * i], l[2 * i + 1]));
  figures = raw.constellations.map((k) => ({ name: k[language], middle: way(...k.at), lines: k.lines.map(line), glow: 0 }));
  turned = -Infinity;
}

function turn(now) {
  if (now - turned < AGAIN) return;
  turned = now;
  fresh = false;
  const m = turnAt(new Date(), here), south = here.latitude >= 0;
  look = (v) => project([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]], south, page.width, page.height);
}

function dots(g, { lit = () => 1, zoom = 1, streak = 0, x: ox = 0, y: oy = 0 }) {
  for (const { way, magnitude, alpha, radius } of stars) {
    const p = look(way);
    if (!p) continue;
    const x = ox + (p[0] - ox) * zoom, y = oy + (p[1] - oy) * zoom;
    if (x < -9 || x > page.width + 9 || y < -9 || y > page.height + 9) continue;
    const light = alpha * p[2] * lit(p[0], p[1]);
    if (light < .01) continue;
    if (streak > .004 && magnitude < 5) {
      g.strokeStyle = ink(light * .7);
      g.lineWidth = radius * 1.1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(ox + (x - ox) * (1 - streak), oy + (y - oy) * (1 - streak)); g.stroke();
    }
    g.fillStyle = ink(light);
    g.beginPath(); g.arc(x, y, radius * Math.min(zoom, 1.6), 0, TURN); g.fill();
  }
}

/** `lit` tells how bright a point is, and `zoom` flies towards `x` and `y`. */
export function sky(now, { dim = 1, ...how } = {}) {
  turn(now);
  c.globalAlpha = dim;
  if (Object.keys(how).length) dots(c, how);
  else {
    if (!fresh) { still.clearRect(0, 0, page.width, page.height); dots(still, {}); fresh = true; }
    c.drawImage(still.canvas, 0, 0, page.width, page.height);
  }
  c.globalAlpha = 1;
}

/** The constellation next to the pointer comes out and says its name. */
export function names(now, passed, pointer) {
  turn(now);
  const at = figures.map((k) => look(k.middle));
  let best = -1, near = 230;
  if (pointer) for (const [i, p] of at.entries()) {
    const far = p ? Math.hypot(p[0] - pointer[0], p[1] - pointer[1]) : near;
    if (far < near) [best, near] = [i, far];
  }
  for (const [i, k] of figures.entries()) {
    k.glow += ((i === best ? 1 : 0) - k.glow) * (1 - Math.exp(-passed * (i === best ? 5 : 1.1)));
    if (k.glow < .01) continue;
    c.lineWidth = 1;
    c.strokeStyle = ink(.62 * k.glow, LILAC);
    for (const points of k.lines) for (let j = 1; j < points.length; j++) {
      const a = look(points[j - 1]), b = look(points[j]);
      if (!a || !b || Math.hypot(b[0] - a[0], b[1] - a[1]) > page.width * .5) continue;
      c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
    }
    if (at[i]) words(k.name, at[i][0], at[i][1], ink(.9 * k.glow), "15px system-ui", "center");
  }
}

export function words(text, x, y, color, font, align = "left") {
  c.fillStyle = color; c.font = font; c.textAlign = align;
  c.fillText(text, x, y);
}
export function box(x, y, width, height, radius, fill, stroke, line = 1) {
  c.beginPath(); c.roundRect(x, y, width, height, radius);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.stroke(); }
}
export function ring(x, y, radius, alpha, line = 1.5, from = 0, to = TURN) {
  c.strokeStyle = ink(alpha); c.lineWidth = line;
  c.beginPath(); c.arc(x, y, Math.max(0, radius), from, to); c.stroke();
}
export function dot(x, y, radius, fill) { c.fillStyle = fill; c.beginPath(); c.arc(x, y, Math.max(0, radius), 0, TURN); c.fill(); }

/** The star, or as much of each of its six rays as `share` tells. */
export function star(x, y, radius, angle, share = 1) {
  const unit = radius / LONG;
  for (let i = 0; i < 6; i++) {
    const part = typeof share === "number" ? share : share[i];
    if (part <= .01) continue;
    const at = i * STEP + angle - (1 - part) * .9;
    c.beginPath();
    for (const [far, way] of RAY) c.lineTo(x + Math.cos(way + at) * far * unit * part, y + Math.sin(way + at) * far * unit * part);
    c.closePath(); c.fill();
  }
}
export function shining(x, y, radius, angle) {
  const light = c.createRadialGradient(x, y, 0, x, y, radius * 3.4);
  light.addColorStop(0, ink(.2)); light.addColorStop(1, ink(0));
  c.fillStyle = light;
  c.fillRect(x - radius * 4, y - radius * 4, radius * 8, radius * 8);
  c.fillStyle = "#fff";
  star(x, y, radius, angle);
}
export { STEP };
