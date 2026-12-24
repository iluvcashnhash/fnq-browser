/** What the sky and the flight share: one canvas for the picture, a second one over it for names, and what can be clicked. */
import * as THREE from "../three/three.module.js";

export const COLORS = { Sun: "#ffe9b0", Moon: "#f3edda", Mercury: "#d8cbb8", Venus: "#fff6dc", Earth: "#8ec5ff", Mars: "#ff9a6e", Jupiter: "#ffe2b8", Saturn: "#f2d89a", Uranus: "#a5e8ea", Neptune: "#8fb0ff" };
export const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** `lost(yes)` runs when the graphics go and come back. Throws where there is no WebGL. */
export function screen({ canvas, labels, lost = () => {} }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  const pen = labels.getContext("2d");
  const lengths = new Map();
  let wide = 1, high = 1, letter = 13, taken = [], spots = [];
  canvas.addEventListener("webglcontextlost", () => lost(true));
  canvas.addEventListener("webglcontextrestored", () => lost(false));

  return {
    renderer, pen,
    get wide() { return wide; },
    get high() { return high; },
    get letter() { return letter; },
    resize() {
      [wide, high] = [canvas.clientWidth, canvas.clientHeight];
      const ratio = Math.min(2, devicePixelRatio);
      renderer.setPixelRatio(ratio);
      renderer.setSize(wide, high, false);
      labels.width = wide * ratio;
      labels.height = high * ratio;
      letter = parseFloat(getComputedStyle(labels).fontSize);
    },
    /** Takes the old names away. */
    clear() {
      pen.setTransform(labels.width / wide, 0, 0, labels.height / high, 0, 0);
      pen.clearRect(0, 0, wide, high);
      pen.textBaseline = "middle";
      pen.lineJoin = "round";
      taken = [];
      spots = [];
    },
    /** A name on the right of its object, on the left when `beside` is less than 0, or over its middle when it is 0. */
    name(text, at, { beside = 0, color, size = 1, weight = 400, low, always = false, spaced = 0 }) {
      const px = Math.round(letter * size);
      pen.font = `${weight} ${px}px system-ui, sans-serif`;
      pen.letterSpacing = `${spaced}px`;
      const key = pen.font + spaced + text;
      if (!lengths.has(key)) lengths.set(key, pen.measureText(text).width);
      const w = lengths.get(key);
      const box = { x: beside > 0 ? at.x + beside : beside < 0 ? at.x + beside - w : at.x - w / 2, y: at.y - px * 0.65, w, h: px * 1.3 };
      const gap = letter / 2;
      if (!always && taken.some((b) => box.x < b.x + b.w + gap && b.x < box.x + box.w + gap && box.y < b.y + b.h && b.y < box.y + box.h)) return null;
      taken.push(box);
      pen.globalAlpha = low ? 0.5 : 1;
      pen.strokeStyle = "rgb(7 9 22 / .55)";
      pen.lineWidth = 3;
      pen.strokeText(text, box.x, at.y);
      pen.fillStyle = color;
      pen.fillText(text, box.x, at.y);
      pen.globalAlpha = 1;
      return box;
    },
    /** Bodies may stand close together. Then a name goes to the other side, below or above. */
    nameNear(text, p, gap, how, always) {
      return this.name(text, p, { ...how, beside: gap }) ?? this.name(text, p, { ...how, beside: -gap })
        ?? this.name(text, { x: p.x, y: p.y + gap + letter * 0.6 }, how) ?? this.name(text, { x: p.x, y: p.y - gap - letter * 0.6 }, how)
        ?? (always ? this.name(text, p, { ...how, beside: gap, always }) : null);
    },
    /** Something that can be clicked: an object, its place, how far it `reach`es, or the `box` of its name. */
    spot(it) { spots.push(it); },
    ring(id) {
      const s = spots.find((x) => x.object.id === id);
      if (!s) return;
      pen.beginPath();
      pen.arc(s.x, s.y, s.reach + 8, 0, 7);
      pen.lineWidth = 1.5;
      pen.strokeStyle = "#aab6ff";
      pen.stroke();
    },
    /** What stands at a place in the picture, or nothing. */
    at(x, y) {
      let best = null, least = 1;
      for (const s of spots) {
        const inside = s.box && x >= s.box.x && x <= s.box.x + s.box.w && y >= s.box.y && y <= s.box.y + s.box.h;
        const far = s.box ? (inside ? 0.9 : 2) : Math.hypot(x - s.x, y - s.y) / (Math.max(s.reach, 4) + 12) - (s.object.body ? 0.2 : 0);
        if (far < least) [best, least] = [s.object, far];
      }
      return best;
    },
    find(id) { const s = spots.find((x) => x.object.id === id); return s ? { x: s.x, y: s.y, reach: s.reach } : null; },
  };
}
