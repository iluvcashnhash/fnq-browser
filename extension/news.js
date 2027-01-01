/** What is new in this update: each main feature with a scene to play with and a way to the real thing. */
import { attempt, el, send, t, translate } from "./lib/ui.js";
import { c, load, page, resize, sky } from "./lib/film/night.js";
import { outline, rest } from "./lib/star.js";
import { keys } from "./lib/system.js";
import { shown } from "./lib/news/keep.js";
import * as scenes from "./lib/news/scenes.js";

const $ = (s) => document.querySelector(s);
const MOST = 5; // main features with a scene, the others go to the list
translate();
document.title = t("newsTitle");

/* ---------- the night behind it ---------- */

function night() {
  c.clearRect(0, 0, page.width, page.height);
  sky(performance.now() / 1000, { dim: .8 });
}
addEventListener("resize", () => { resize(); night(); });
resize();
load().then(() => { night(); setInterval(night, 30_000); }).catch((e) => console.warn("fnq:", e.message));

/* ---------- the features ---------- */

/** What a button does that does not lead to a page. It tells whether that is done, and then the button says so. */
const ACTS = {
  pdf: { done: async () => (await send({ action: "pdf" })).on, run: () => send({ action: "pdf_turn", on: true }), says: "pdfIsOn" },
};
async function button({ id, leads, act }) {
  const words = t(`news_${id}_try`);
  if (leads) return el("button", { class: "try", onclick: attempt(() => chrome.tabs.create({ url: chrome.runtime.getURL(leads) })) }, words);
  if (!act) return null;
  const { done, run, says } = ACTS[act];
  const place = el("div", { class: "act" });
  const draw = async () => place.replaceChildren(await done() ? el("p", { class: "done", role: "status", tabIndex: -1 }, t(says))
    : el("button", { class: "try", onclick: attempt(async () => { await run(); await draw(); place.firstChild.focus(); }) }, words));
  await draw();
  return place;
}

const news = await shown();
const main = news.filter(({ kind }) => kind === "main"), first = main.slice(0, MOST);
const star = $("#star");
star.firstElementChild.setAttribute("d", outline(rest()));
const features = [];
let turn = 0, open = null;

/** The star stands at the feature that is open. */
function follow() { if (open) star.style.transform = `translateY(${open.name.offsetTop + open.name.offsetHeight / 2 - 12}px) rotate(${turn}deg)`; }
function show(feature) {
  if (open !== feature) turn += 120;
  open = feature;
  for (const one of features) {
    one.node.classList.toggle("open", one === feature);
    one.name.setAttribute("aria-expanded", String(one === feature));
    one.scene.classList.toggle("on", one === feature);
  }
  follow();
}
for (const one of first) {
  const { id } = one;
  const scene = el("div", { class: `scene ${one.scene}`, id: `scene-${id}` });
  scenes[one.scene](scene);
  const feature = { scene, name: el("button", { onclick: () => show(feature) }, t(`news_${id}`)) };
  feature.name.setAttribute("aria-controls", `more-${id} scene-${id}`);
  feature.node = el("article", { data: { id } }, el("h2", {}, feature.name), el("div", { class: "more", id: `more-${id}` },
    el("div", {}, el("p", {}, t(`news_${id}_text`)), el("p", { class: "where" }, keys(t(`news_${id}_where`))), await button(one))));
  features.push(feature);
}
$("#features").append(...features.map(({ node }) => node));
$("#stage").append(...features.map(({ scene }) => scene));
for (const [kind, all] of [["changed", news.filter((one) => one.kind === "changed")], ["small", [...main.slice(MOST), ...news.filter((one) => one.kind === "small")]]]) {
  $(`#${kind} ul`).append(...all.map(({ id }) => el("li", {}, el("b", {}, t(`news_${id}`)), ` ${t(`news_${id}_text`)}`)));
  $(`#${kind}`).hidden = !all.length;
}
$("#features").hidden = $("#stage").hidden = !features.length;
document.body.classList.toggle("plain", !features.length);
document.body.classList.toggle("many", features.length > 3);
if (features.length) show(features[0]);
new ResizeObserver(follow).observe($("#features"));

$("#close").addEventListener("click", attempt(async () => {
  const own = await chrome.tabs.getCurrent();
  // Without any other tab the window would close with this one.
  if ((await chrome.tabs.query({ windowId: own.windowId })).length < 2) return chrome.tabs.update({ url: "chrome://newtab/" });
  await chrome.tabs.remove(own.id);
}));
document.body.classList.add("ready");
