/** Draws everything on a board that is not a written card. */
import { attempt, el, icon, t } from "../ui.js";
import { withMath } from "../math/view.js";
import { headOf, pairs, pathOf } from "./geometry.js";
import { kindOf, urlOf } from "./media.js";

const SVG = "http://www.w3.org/2000/svg";
export function svg(tag, props = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** How a text looks when nothing else was chosen. */
export const PLAIN = { font: "sans", bold: false, italic: false, underline: false, strike: false, align: "left", back: null, solid: false };
export const lettersOf = (art) => ({ ...PLAIN, ...art.look });
/** Gives an element with text the look of its letters. */
export function dress(node, art) {
  const { font, align, back, solid, ...on } = lettersOf(art);
  Object.assign(node.dataset, { font, align });
  for (const name of ["bold", "italic", "underline", "strike"]) node.classList.toggle(name, on[name]);
  return { back, solid };
}

/** The outline of ink and shapes as SVG elements. */
export function outline(art, w, h) {
  const { style } = art;
  const look = { class: `pen fill-${style.fill}${art.soft ? " soft" : ""}`, "stroke-width": style.width, ...(style.dash ? { "stroke-dasharray": `${style.width * 3} ${style.width * 2.5}` } : {}) };
  let shape;
  if (art.kind === "rect") shape = ["rect", { width: w, height: h, rx: Math.min(6, w / 4, h / 4) }];
  else if (art.kind === "ellipse") shape = ["ellipse", { cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2 }];
  else {
    const points = pairs(art.points);
    shape = ["path", { d: pathOf(points, art) }];
    // The head of a dashed arrow is not dashed.
    if (art.arrow) return [svg("path", { ...shape[1], class: "touch" }), svg("path", { ...shape[1], ...look }), svg("path", { d: headOf(points, style.width), class: "pen fill-none", "stroke-width": style.width })];
  }
  // A thin line is hard to hit, so a wide invisible one lies under it.
  return [svg(shape[0], { ...shape[1], class: "touch" }), svg(shape[0], { ...shape[1], ...look })];
}

export const size = (bytes) => {
  const step = bytes < 1000 ? 0 : bytes < 1e6 ? 1 : bytes < 1e9 ? 2 : 3;
  return new Intl.NumberFormat(chrome.i18n.getUILanguage(), { style: "unit", unit: ["byte", "kilobyte", "megabyte", "gigabyte"][step], maximumFractionDigits: 1 }).format(bytes / 1000 ** step);
};

export const saveFile = attempt(async (art) => el("a", { href: await urlOf(art), download: art.name }).click());
export const openFile = attempt(async (art) => chrome.tabs.create({ url: await urlOf(art) }));

// Files are read only once they come into view.
const seen = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    urlOf(target.art).then((url) => { target.src = url; }, () => target.replaceWith(icon("alert")));
  }
}, { rootMargin: "300px" });

/** `whole` adds the buttons to a picture as well. */
export function mediaView(card, whole = false) {
  const { art } = card;
  const kind = kindOf(art);
  const player = kind === "image" ? el("img", { alt: art.name, draggable: false }) : kind === "video" || kind === "audio" ? el(kind, { controls: true, preload: "metadata" }) : null;
  if (player) { player.art = art; seen.observe(player); }
  const button = (name, label, run) => el("button", { class: "square", type: "button", "aria-label": `${t(label)}: ${art.name}`, title: t(label), onclick: () => run(art) }, icon(name));
  if (kind === "image") return whole ? [player, button("eye", "openItem", openFile), button("export", "saveToMac", saveFile)] : [player];
  return [player, el("div", { class: "caption" }, icon({ video: "play", audio: "sound" }[kind] ?? "file"),
    el("span", {}, el("b", { class: "ellipsis" }, art.name), el("small", { class: "muted" }, size(art.bytes))),
    kind === "application" ? button("eye", "openItem", openFile) : null, button("export", "saveToMac", saveFile))].filter(Boolean);
}

/** The inside of a drawing's element. */
export function artView(card) {
  const { art } = card;
  if (art.kind === "media") return mediaView(card);
  if (art.kind === "text") {
    const words = el("div", { class: "words" }, ...withMath(card.body));
    const { back, solid } = dress(words, art);
    if (back) { words.dataset.color = back; words.classList.add("back"); words.classList.toggle("solid", solid); }
    return [words];
  }
  return [svg("svg", { "aria-hidden": "true" }, ...outline(art, card.w ?? 0, card.h ?? 0)), ...(card.body ? [el("div", { class: "words" }, ...withMath(card.body))] : [])];
}
export const artClass = ({ art }) => (art.kind === "media" ? `media ${kindOf(art)}` : art.kind === "text" ? "text-art" : "drawing");
export const artName = (card) => card.title || card.body.slice(0, 80) || t({ path: "aDrawing", rect: "aShape", ellipse: "aShape", text: "aText", media: "aFile" }[card.art.kind]);
