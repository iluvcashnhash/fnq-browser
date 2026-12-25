/** How books look: one setting for all of them, kept on this Mac. */
import { attempt, el, t } from "../ui.js";
import { ZOOMS } from "./pages.js";

const FIRST = { theme: "night", face: "serif", size: 19, weight: 400, lead: 1.62, measure: 34, paged: true, two: true, even: false, zoom: 1, dim: false };
const FACES = { serif: "ui-serif, Georgia, serif", sans: "system-ui, sans-serif", clear: "Verdana, sans-serif" };
const SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 27, 30, 34, 40];

let look;
export async function loadLook() { return look = { ...FIRST, ...(await chrome.storage.local.get("bookLook")).bookLook }; }
/** What the views need to know. */
export const viewLook = () => ({ ...look, face: FACES[look.face] ?? FACES.serif });

async function change(part) {
  look = { ...look, ...part };
  await chrome.storage.local.set({ bookLook: look });
}

/** The next size in the list, or the same one at its end. */
const step = (list, now, by) => list[Math.max(0, Math.min(list.length - 1, list.findIndex((v) => v >= now) + by))];

/** `apply` shows the book anew. Returns `bigger(by)` for the keys. */
export function setUpLooks(box, pages, apply) {
  const set = attempt(async (part) => { await change(part); draw(); await apply(); });
  const choice = (name, options) => el("div", { class: "line" }, el("span", {}, t(`look_${name}`)), el("div", { class: "choice", role: "group", "aria-label": t(`look_${name}`) },
    ...options.map(([value, label]) => el("button", { "aria-pressed": look[name] === value, onclick: () => set({ [name]: value }) }, label))));
  const steps = (name, list, shown, now = look[name]) => el("div", { class: "line" }, el("span", {}, t(`look_${name}`)), el("div", { class: "choice", role: "group", "aria-label": t(`look_${name}`) },
    el("button", { "aria-label": t("less"), title: t("less"), onclick: () => set({ [name]: step(list, now, -1) }) }, "−"), el("output", {}, shown(now)),
    el("button", { "aria-label": t("greater"), title: t("greater"), onclick: () => set({ [name]: step(list, now, 1) }) }, "+")));
  const yes = [[true, t("on")], [false, t("off")]];
  const zoom = () => (typeof look.zoom === "number" ? look.zoom : 1);

  function draw() {
    document.body.dataset.theme = look.theme;
    const had = box.contains(document.activeElement) ? [...box.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    box.replaceChildren(...(pages ? [
      choice("theme", [["night", t("theme_night")], ["light", t("theme_light")]]),
      steps("zoom", ZOOMS, () => (look.zoom === "page" ? "–" : `${Math.round(zoom() * 100)} %`), zoom()),
      choice("zoom", [[1, t("zoom_width")], ["page", t("zoom_page")]]),
      choice("dim", yes),
    ] : [
      choice("theme", [["night", t("theme_night")], ["black", t("theme_black")], ["sepia", t("theme_sepia")], ["light", t("theme_light")]]),
      choice("face", [["serif", t("face_serif")], ["sans", t("face_sans")], ["clear", t("face_clear")]]),
      steps("size", SIZES, (v) => String(v)),
      steps("weight", [400, 500, 600, 700, 800], String),
      steps("lead", [1.3, 1.45, 1.62, 1.8, 2], (v) => v.toLocaleString()),
      choice("measure", [[44, t("margin_small")], [34, t("margin_middle")], [26, t("margin_large")]]),
      choice("paged", [[true, t("byPages")], [false, t("byScroll")]]),
      choice("two", yes),
      choice("even", yes),
    ]));
    if (had >= 0) box.querySelectorAll("button")[had]?.focus();
  }
  draw();
  return {
    bigger: (by) => (pages ? set({ zoom: step(ZOOMS, zoom(), by) }) : set({ size: step(SIZES, look.size, by) })),
    normal: () => set(pages ? { zoom: 1 } : { size: FIRST.size }),
  };
}
