/** Dots around the one thing that is picked. They change its size or move its corners. */
import { el } from "../ui.js";
import { pairs, settle } from "./geometry.js";
import { kindOf } from "./media.js";

const CORNERS = ["nw", "ne", "sw", "se"];
const LEAST = 10;
const [SMALLEST, LARGEST] = [6, 1000]; // letters

/** The exact size, because rounded numbers make a slow drag tremble. */
function measured(node) {
  const { width, height } = getComputedStyle(node);
  return { w: parseFloat(width), h: parseFloat(height) };
}

/** `stage` offers `chosen()`, `nodeOf(id)`, `preview(card, change)`, `arrange(changes)`, `toPlane`, `tools`. */
export function setupHandles(stage) {
  const box = el("div", { id: "handles", hidden: true });
  document.querySelector("#plane").append(box);

  const isAngular = ({ art }) => art?.kind === "path" && !art.smooth && art.points.length <= 48;
  const isPicture = ({ art }) => art?.kind === "media" && ["image", "video"].includes(kindOf(art));

  function draw() {
    const [card, more] = stage.chosen();
    box.hidden = !card || Boolean(more);
    if (box.hidden) return;
    const node = stage.nodeOf(card.id);
    const [w, h] = [node.offsetWidth, node.offsetHeight];
    const dots = [];
    const dot = (name, x, y) => { const d = el("i", { class: `dot-${name.replace(/\d+/, "")}`, data: { handle: name } }); d.style.left = `${x}px`; d.style.top = `${y}px`; dots.push(d); };
    if (isAngular(card)) pairs(card.art.points).forEach((p, i) => dot(`p${i}`, p.x, p.y));
    if (!card.art || (card.art.kind === "media" && !isPicture(card))) dot("e", w, h / 2);
    if (card.art?.kind === "text") { dot("e", w + 6, h / 2); dot("w", -6, h / 2); }
    if (card.art && (card.art.kind !== "media" || isPicture(card)) && w > 0 && h > 0 && !(isAngular(card) && card.art.points.length === 4)) {
      for (const c of CORNERS) dot(c, (c.includes("e") ? w : 0) + (c.includes("e") ? 6 : -6), (c.includes("s") ? h : 0) + (c.includes("s") ? 6 : -6));
    }
    Object.assign(box.style, { left: `${card.x}px`, top: `${card.y}px` });
    box.replaceChildren(...dots);
  }

  /** The change that a drag of one dot means for the card. */
  function resized(card, node, name, m, start) {
    const [dx, dy] = [m.x - start.x, m.y - start.y];
    const { art } = card;
    if (art?.kind === "text" && (name === "e" || name === "w")) {
      const w = Math.max(art.size, node.w + (name === "e" ? dx : -dx));
      return { w, x: name === "e" ? card.x : card.x + node.w - w };
    }
    if (name === "e") return { w: Math.round(Math.min(900, Math.max(140, node.w + dx))) };
    if (name.startsWith("p")) {
      const points = pairs(art.points).map((p) => ({ x: card.x + p.x, y: card.y + p.y }));
      points[Number(name.slice(1))] = stage.tools.snap(m);
      const { box: to, points: flat } = settle(points);
      return { ...to, art: { ...art, points: flat } };
    }
    const [east, south] = [name.includes("e"), name.includes("s")];
    let [w, h] = [Math.max(LEAST, node.w + (east ? dx : -dx)), Math.max(LEAST, node.h + (south ? dy : -dy))];
    if (isPicture(card) || art.kind === "text" || m.shift) {
      // Measured along the line between the corners, so that the thing follows the pointer in every direction.
      let by = 1 + ((east ? dx : -dx) * node.w + (south ? dy : -dy) * node.h) / (node.w ** 2 + node.h ** 2);
      by = art.kind === "text" ? Math.min(LARGEST / art.size, Math.max(SMALLEST / art.size, by)) : Math.max(by, Math.min(1, LEAST / Math.min(node.w, node.h)));
      [w, h] = [node.w * by, node.h * by];
    }
    const place = { x: east ? card.x : card.x + node.w - w, y: south ? card.y : card.y + node.h - h };
    if (art.kind === "text") return { ...place, w: card.w == null ? null : w, art: { ...art, size: (art.size * w) / node.w } };
    if (isPicture(card)) return { ...place, w, h: (card.h * w) / node.w };
    if (art.kind === "path") return { ...place, w, h, art: { ...art, points: pairs(art.points).flatMap((p) => [(p.x * w) / (card.w || 1), (p.y * h) / (card.h || 1)]) } };
    return { ...place, w, h };
  }

  return {
    draw,
    press(e) {
      const name = e.target.dataset?.handle;
      if (!name) return null;
      const [card] = stage.chosen();
      const before = { x: card.x, y: card.y, w: card.w ?? null, h: card.h ?? null, art: card.art };
      const view = stage.nodeOf(card.id);
      const node = card.art?.kind === "text" ? measured(view) : { w: view.offsetWidth, h: view.offsetHeight };
      const start = stage.toPlane(e.clientX, e.clientY);
      let change = null;
      /** Letters are not exactly as wide as calculated. The opposite corner has to stay all the same. */
      const hold = (now, corner) => {
        const is = measured(stage.nodeOf(now.id));
        if (corner.includes("w")) change.x = before.x + node.w - is.w;
        if (corner.includes("n")) change.y = before.y + node.h - is.h;
        stage.preview(now, change);
      };
      return {
        move(dx, dy, m) {
          stage.preview(card, before);
          change = resized(card, node, name, { ...stage.toPlane(m.clientX, m.clientY), shift: m.shiftKey }, start);
          stage.preview(card, change);
          if (card.art?.kind === "text" && change.art) hold(card, name);
          if (change.w != null && change.h != null) stage.tools.tell(m, `${Math.round(change.w)} × ${Math.round(change.h)}`);
        },
        end(up) {
          stage.tools.tell(up, "");
          stage.preview(card, before);
          if (up.type !== "pointercancel" && change) stage.arrange([[card, change]]);
        },
      };
    },
  };
}
