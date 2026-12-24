/**
 * The logo of the new tab turns with the sky, takes a nudge from every letter, and flies to a star when somebody goes on.
 * Nothing waits for it: the next page opens at once. Frames are drawn only while it moves.
 */
import { bend, curve, LONG, move, outline, push, rest, STEP, TIP } from "./star.js";
import { sky } from "./home-sky.js";

const $ = (s) => document.querySelector(s);
const svg = $(".mark");
const field = $("#go textarea");
const calmly = matchMedia("(prefers-reduced-motion: reduce)");
const between = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const shape = (name, props) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  return node;
};
const rays = shape("path", { fill: "currentColor", stroke: "none" });
const tails = shape("g", { class: "tails" });
/** What flies. The logo itself keeps its place, so nothing on the page makes way for it. */
const flier = shape("g", {});
const PARTS = 5; // of a tail, each fainter than the one before
const TURNS = 4; // steps that it turns together with the sky
tails.append(...Array.from({ length: PARTS }, (_, i) => shape("path", { "stroke-opacity": (1 - i / PARTS) ** 2 })));

let on = false;
let star = rest();
let act = null; // { name, from, ... }: what it does by itself
let frame = 0, last = 0;
const seconds = () => performance.now() / 1000;

/** The tips leave the same trails as stars do in a photo of the night. */
function drawTails() {
  const long = act?.name === "throw" ? 0 : between(Math.abs(star.speed) * .085, 0, .95);
  tails.setAttribute("opacity", long < .05 ? 0 : (.85 * Math.min(1, long * 2.2)).toFixed(2));
  if (long < .05) return;
  const way = Math.sign(star.speed);
  const at = (angle) => `${(12 + Math.cos(angle) * LONG).toFixed(2)} ${(12 + Math.sin(angle) * LONG).toFixed(2)}`;
  for (const [j, part] of [...tails.children].entries()) {
    let path = "";
    for (const [i, share] of star.here.entries()) {
      if (share < .9) continue;
      const tip = TIP + i * STEP + star.turn - star.lag;
      path += `M${at(tip - way * long * j / PARTS)}A${LONG} ${LONG} 0 0 ${way > 0 ? 0 : 1} ${at(tip - way * long * (j + 1) / PARTS)}`;
    }
    part.setAttribute("d", path);
  }
}
function draw() { rays.setAttribute("d", outline(star)); drawTails(); }

function land() { flier.removeAttribute("transform"); flier.removeAttribute("opacity"); }

/** Each returns true when it is over. */
const ACTS = {
  /** Turns as the sky does and comes to rest with it. */
  sky(t, dt) {
    const share = between(t / 2.2), turn = -TURNS * STEP * (1 - share) ** 3;
    star.speed = dt ? (turn - star.turn) / dt : 0;
    star.turn = turn;
    bend(star, dt);
    if (share === 1) star.speed = 0;
    return share === 1;
  },
  /** The rays come one after another, and each gives a push. */
  six(t, dt) {
    let left = 6;
    for (let i = 0; i < 6; i++) {
      const share = between((t - .08 - i * .105) / .42), there = 1 - (1 - share) ** 4;
      if (star.here[i] < .97 && there >= .97) push(star, 1.5);
      star.here[i] = there;
      if (share === 1) left--;
    }
    move(star, dt);
    return !left;
  },
  /** Draws back for a moment, flies off and becomes a star. */
  throw(t) {
    const back = between(t / .13), share = between((t - .13) / .62), far = 1 - (1 - share) ** 2.6;
    star.turn = act.turn - .42 * Math.sin(back * Math.PI / 2) + far * STEP * 13;
    star.lag = .55 * (1 - share) * back;
    const [x, y] = curve(act.start, act.to, far);
    const big = (1 - far) ** 1.15 * .97 + .03;
    // From pixels of the page to the logo's box of 24 by 24, and smaller around its middle.
    flier.setAttribute("transform", `translate(${(x - act.start[0]) * act.unit + 12 * (1 - big)} ${(y - act.start[1]) * act.unit + 12 * (1 - big)}) scale(${big})`);
    flier.setAttribute("opacity", share > .93 ? 0 : 1);
    if (share < 1) { sky.streak(Array.from({ length: 23 }, (_, i) => curve(act.start, act.to, Math.max(0, far - .34 * (1 - i / 22))))); return false; }
    sky.streak(null);
    sky.flash(act.to);
    begin("gone");
    return false;
  },
  /** The page is still here, so the star comes together again. */
  gone(t) { if (t > .9) begin("six"); return false; },
};

function begin(name, more = {}) {
  act = { name, from: seconds(), ...more };
  if (name !== "throw" && name !== "gone") {
    land();
    star = rest();
    if (name === "six") star.here.fill(0);
    if (name === "sky") star.turn = -TURNS * STEP;
    svg.dataset.opening = name;
  }
  draw();
  wake();
}
function wake() {
  if (frame || !on) return;
  last = seconds();
  frame = requestAnimationFrame(step);
}
function step() {
  frame = 0;
  const now = seconds(), dt = Math.min(.1, now - last);
  last = now;
  let still = false;
  if (act) { if (ACTS[act.name](now - act.from, dt)) act = null; } else still = move(star, dt);
  draw();
  if (!still && !frame) frame = requestAnimationFrame(step); // a new act may have asked for one already
}
const nudge = (by) => { if (!on || calmly.matches || act?.name === "throw" || act?.name === "gone") return; push(star, by); wake(); };

/* ---------- for the page ---------- */

export function openStar(first) {
  on = true;
  svg.setAttribute("viewBox", "0 0 24 24");
  flier.replaceChildren(tails, rays, shape("circle", { cx: 12, cy: 12, r: 1.7, fill: "currentColor", stroke: "none" }));
  svg.replaceChildren(flier);
  if (calmly.matches) closeStar(true); else begin(first ? "six" : "sky");
}
/** It stands still as the logo. */
export function closeStar(living = false) {
  on = living;
  cancelAnimationFrame(frame);
  frame = 0;
  act = null;
  star = rest();
  land();
  if (rays.isConnected) draw(); else svg.classList.add("still");
}
/** Somebody goes on to another page. */
export function fling() {
  if (!on || calmly.matches || act?.name === "throw" || act?.name === "gone") return;
  const to = sky.target();
  if (!to) return;
  const box = svg.getBoundingClientRect();
  star.here.fill(1);
  begin("throw", { to, unit: 24 / box.width, start: [box.left + box.width / 2, box.top + box.height / 2], turn: star.turn });
}

let typed = field.value.length;
field.addEventListener("input", () => { nudge(field.value.length < typed ? -2.1 : 2.1); typed = field.value.length; });
let before = null;
addEventListener("pointermove", (e) => {
  const [x, y, was] = [e.clientX, e.clientY, before];
  before = [x, y];
  if (!on || !was) return;
  const box = svg.getBoundingClientRect();
  const [rx, ry] = [x - box.left - box.width / 2, y - box.top - box.height / 2], far = Math.hypot(rx, ry);
  // Whoever moves around its middle turns it that way.
  if (far > 3 && far < 46) nudge(between((rx * (y - was[1]) - ry * (x - was[0])) / far * .16, -2.4, 2.4));
}, { passive: true });
