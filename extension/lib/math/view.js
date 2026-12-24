/**
 * Draws formulas as MathML. The part that reads LaTeX is large, so it is loaded with the first formula, and a page
 * without one loads nothing. Until then, and if there is a mistake in it, a formula is its own text.
 */
import { el } from "../ui.js";
import { parted } from "./find.js";

const SPACE = "http://www.w3.org/1998/Math/MathML";
let reader = null;
let coming;
const waiting = new Set();

/** Loads what is needed to draw. When it is there, all formulas on the page are drawn, and the page hears "math". */
export function load() {
  return coming ??= Promise.all([import("./tree.js"), new Promise((resolve) => {
    // With its look missing a formula can still be read.
    document.head.append(el("link", { rel: "stylesheet", href: new URL("math.css", import.meta.url).href, onload: resolve, onerror: resolve }));
  })]).then(([m]) => {
    reader = m;
    for (const fill of waiting) fill();
    waiting.clear();
    document.dispatchEvent(new Event("math"));
  }).catch((e) => { coming = undefined; console.warn("fnq:", e.message); });
}

function drawn(part, top = null) {
  if (typeof part === "string") return part;
  const node = document.createElementNS(SPACE, part.tag);
  for (const [name, value] of Object.entries(part.attrs)) node.setAttribute(name, value);
  if (part.classes.length) node.setAttribute("class", part.classes.join(" "));
  Object.assign(node.style, part.style);
  if (top?.block) node.setAttribute("display", "block");
  node.append(...part.kids.map((kid) => drawn(kid)));
  return node;
}
/** The formula as an element; null if it has a mistake, or cannot be drawn yet. */
export function drawing({ tex, block }) {
  const tree = reader?.treeOf(tex, block);
  return tree ? drawn(tree, { block }) : null;
}
export const ready = () => reader !== null;

/** `source` is the formula with its signs, as it stands in the text. */
export function mathView({ source, tex, block }) {
  const node = el("span", { class: "math", data: { tex: source } }, source);
  const fill = () => {
    const math = drawing({ tex, block });
    if (math) { node.replaceChildren(math); node.classList.toggle("block", block); } else node.classList.add("raw");
  };
  if (reader) fill(); else { waiting.add(fill); load(); }
  return node;
}
/** Text whose formulas are drawn, as what `append` takes. For places that know no Markdown. */
export const withMath = (text) => parted(text).map((part) => (typeof part === "string" ? part : mathView(part)));

/** The marked text of the page with the source of its formulas, or null if none is marked. */
function marked() {
  const now = getSelection();
  if (now.isCollapsed || !now.rangeCount) return null;
  const range = now.getRangeAt(0).cloneRange();
  // From the middle of a formula all of it is taken.
  const around = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(".math");
  const [first, last] = [around(range.startContainer), around(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const part = range.cloneContents();
  const found = part.querySelectorAll(".math");
  if (!found.length) return null;
  for (const node of found) node.replaceWith(node.dataset.tex);
  const box = el("div", { class: "math-copy" }, part);
  document.body.append(box);
  const text = box.innerText;
  box.remove();
  return text;
}
// What is copied from a page has the source of its formulas. Fields and the board do their own copying.
document.addEventListener("copy", (e) => {
  if (e.defaultPrevented || document.activeElement?.matches("textarea, input, [contenteditable=true]")) return;
  const text = marked();
  if (text === null) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", text);
});
// The voice cannot look into the pages of fnq, so they tell it what is marked.
globalThis.chrome?.runtime?.onMessage?.addListener((m, sender, respond) => {
  if (sender.id !== chrome.runtime.id || m.marked !== location.href || document.hidden) return;
  const text = marked();
  if (text !== null) respond(text);
});
