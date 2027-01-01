/** The film for new people: six scenes, each lights a ray of the star. It can be left at any moment. */
import { t, translate } from "./lib/ui.js";
import { c, load, mix, page, resize } from "./lib/film/night.js";
import { away, byHand, gauge } from "./lib/film/scenes.js";
import { moveScene } from "./lib/film/move.js";
import { able } from "./lib/mask/able.js";
import { settle } from "./lib/news/keep.js";

const $ = (s) => document.querySelector(s);
translate();
document.title = t("filmTitle");

/** What is said when a scene opens, and when it is done. */
const OPENS = ["filmThrow", "filmSky", "filmTabs", "filmThought", "filmWatched", "filmMove", "filmStar"];
const DONE = { 0: "filmThrown", 2: "filmFolders", 3: "filmKept", 4: "filmGuarded", 5: "filmMoved" };
const FREE = [1, 6]; // nothing has to be done here
const FLIGHT = .95; // seconds

const film = {
  masks: false, scene: -1, since: 0, now: performance.now() / 1000, done: false, doneAt: 0, pointer: null, held: false,
  still: matchMedia("(prefers-reduced-motion: reduce)").matches,
  finish(words) {
    if (this.done) return;
    this.done = true;
    this.doneAt = this.now;
    const name = DONE[this.scene];
    if (words || name) this.say(...(words ?? [name, `${name}Text`]));
    this.mayGo();
  },
  mayGo() { $("#go").classList.add("on"); },
  say(title, text) {
    $("#words h1").textContent = t(title);
    $("#words p").textContent = t(text);
    if (this.still) return;
    for (const [i, node] of [$("#words h1"), $("#words p")].entries()) {
      for (const a of node.getAnimations()) a.cancel();
      node.animate([{ opacity: 0, transform: "translateY(18px)", filter: "blur(8px)" }, { opacity: 1, transform: "none", filter: "none" }], { duration: 700, delay: i * 110, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "backwards" });
    }
  },
};
const scenes = [...byHand(film), moveScene(film), { draw: () => scenes[1].draw(0, 0) }];
const star = gauge(film);
let leaving = null; // { since, from }

function open(scene) {
  Object.assign(film, { scene, since: film.now, done: false, held: false });
  for (const node of document.querySelectorAll(".scene")) node.classList.toggle("on", Number(node.dataset.scene) === scene);
  $("#go").classList.toggle("on", FREE.includes(scene));
  $("#go").textContent = t(scene === 6 ? "filmOpen" : "filmNext");
  $("#skip").hidden = scene === 6;
  film.say(OPENS[scene], `${OPENS[scene]}Text`);
  scenes[scene].start?.();
}

const next = () => {
  // While the button fades, a second click must not skip a scene.
  if (!$("#go").classList.contains("on")) return;
  if (film.scene === 6) leave(); else open(film.scene + 1);
};
/** What is still moving in goes on in this tab, behind the new one, and then the tab closes. */
async function gone() {
  const moving = scenes[5].moving();
  if (!moving) return chrome.tabs.update({ url: "chrome://newtab/" });
  const { id } = await chrome.tabs.getCurrent();
  await chrome.tabs.create({ url: "chrome://newtab/" });
  await moving;
  await chrome.tabs.remove(id);
}

function leave() {
  if (leaving) return;
  scenes[5].leave();
  leaving = { since: film.now, from: null };
  document.body.classList.add("over");
  for (const node of document.querySelectorAll(".scene")) node.classList.remove("on");
  if (film.still) gone(); else setTimeout(gone, FLIGHT * 1000);
}
$("#go").addEventListener("click", next);
$("#skip").addEventListener("click", leave);
addEventListener("pagehide", () => scenes[5].leave());

/* ---------- hands ---------- */

const onThings = (e) => e.target.closest?.("button, input, #move");
addEventListener("pointermove", (e) => { film.pointer = [e.clientX, e.clientY]; }, { passive: true });
addEventListener("pointerdown", (e) => {
  if (leaving || onThings(e)) return;
  film.pointer = [e.clientX, e.clientY];
  film.held = true;
  scenes[film.scene].down?.();
});
const release = () => { if (film.held) { film.held = false; scenes[film.scene].up?.(); } };
addEventListener("pointerup", release);
addEventListener("pointercancel", release);
addEventListener("blur", release);
addEventListener("keydown", (e) => {
  if (leaving) return;
  if (e.key === "Escape") return leave();
  if ((e.key !== " " && e.key !== "Enter") || onThings(e)) return;
  e.preventDefault();
  if (e.repeat) return;
  if ($("#go").classList.contains("on")) return next();
  film.held = true;
  scenes[film.scene].key?.();
});
addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") film.held = false; });

/* ---------- frames ---------- */

function frame(ms) {
  const passed = Math.min(.05, Math.max(0, ms / 1000 - film.now));
  film.now = ms / 1000;
  c.clearRect(0, 0, page.width, page.height);
  const light = film.scene ? 1 : scenes[0].light();
  c.fillStyle = `rgb(${mix(7, 13, light)} ${mix(9, 16, light)} ${mix(21, 33, light)})`;
  c.fillRect(0, 0, page.width, page.height);
  if (leaving?.from) away(film, Math.min(1, (film.now - leaving.since) / FLIGHT), leaving.from);
  else {
    scenes[film.scene].draw(film.now - film.since, passed);
    const at = star(passed);
    if (leaving) leaving = { since: film.now, from: at };
  }
  requestAnimationFrame(frame);
}
resize();
addEventListener("resize", resize);
able().then((yes) => { film.masks = yes; });
settle().catch((e) => console.warn("fnq:", e.message));
open(0);
requestAnimationFrame(frame);
await load();
