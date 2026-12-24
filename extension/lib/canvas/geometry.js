/** Points and curves. Nothing here touches the page. */

const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** How far a point is from the line between two others. */
function off(p, a, b) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const long = dx * dx + dy * dy;
  const at = long ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long)) : 0;
  return Math.hypot(p.x - a.x - at * dx, p.y - a.y - at * dy);
}

/** Drops points that change the line by less than `limit` (Ramer, Douglas and Peucker). */
export function simplify(points, limit) {
  const keep = new Set([0, points.length - 1]);
  const todo = [[0, points.length - 1]];
  while (todo.length) {
    const [from, to] = todo.pop();
    let [worst, at] = [limit, -1];
    for (let i = from + 1; i < to; i++) {
      const d = off(points[i], points[from], points[to]);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at > 0) { keep.add(at); todo.push([from, at], [at, to]); }
  }
  return points.filter((_, i) => keep.has(i));
}

export function boxOf(points) {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) [x1, y1, x2, y2] = [Math.min(x1, p.x), Math.min(y1, p.y), Math.max(x2, p.x), Math.max(y2, p.y)];
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** A box on the board and the points inside it, as cards keep them. */
export function settle(points) {
  const box = boxOf(points);
  return { box, points: points.flatMap((p) => [p.x - box.x, p.y - box.y]) };
}
export const pairs = (flat) => Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[2 * i], y: flat[2 * i + 1] }));

const n = (v) => Math.round(v * 10) / 10;
export function pathOf(points, { smooth, closed }) {
  let d = `M${n(points[0].x)} ${n(points[0].y)}`;
  if (smooth) {
    for (let i = 1; i < points.length - 1; i++) d += `Q${n(points[i].x)} ${n(points[i].y)} ${n((points[i].x + points[i + 1].x) / 2)} ${n((points[i].y + points[i + 1].y) / 2)}`;
    d += `L${n(points.at(-1).x)} ${n(points.at(-1).y)}`;
  } else for (const p of points.slice(1)) d += `L${n(p.x)} ${n(p.y)}`;
  return closed ? `${d}Z` : d;
}

/** Two short strokes at the end of an arrow. */
export function headOf(points, width) {
  const [a, b] = points.slice(-2);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const long = 8 + width * 3;
  const side = (turn) => `${n(b.x - long * Math.cos(angle + turn))} ${n(b.y - long * Math.sin(angle + turn))}`;
  return `M${side(0.5)}L${n(b.x)} ${n(b.y)}L${side(-0.5)}`;
}

/** Corners of a named shape that fills a box. */
export function cornersOf(name, { x, y, w, h }) {
  const at = (list) => list.map(([a, b]) => ({ x: x + a * w, y: y + b * h }));
  const round = (count, inner) => {
    const all = Array.from({ length: inner ? count * 2 : count }, (_, i, r = inner && i % 2 ? inner : 1) => {
      const turn = (i * Math.PI * 2) / (inner ? count * 2 : count) - Math.PI / 2;
      return { x: r * Math.cos(turn), y: r * Math.sin(turn) };
    });
    const box = boxOf(all); // stretched, so that the shape touches every side
    return all.map((p) => [(p.x - box.x) / box.w, (p.y - box.y) / box.h]);
  };
  return at({ triangle: () => [[0.5, 0], [1, 1], [0, 1]], diamond: () => [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], hexagon: () => round(6), star: () => round(5, 0.45) }[name]());
}

/** Guesses which shape a person meant by a stroke: `{ kind, points }`, or null for just a stroke. */
export function guess(points) {
  const box = boxOf(points);
  const size = Math.hypot(box.w, box.h);
  if (points.length < 3 || size < 30) return null;
  const [first, last] = [points[0], points.at(-1)];
  if (far(first, last) > size * 0.25) {
    return Math.max(...points.map((p) => off(p, first, last))) < far(first, last) * 0.08 ? { kind: "line", points: [first, last] } : null;
  }
  if (Math.min(box.w, box.h) < size * 0.1) return null;
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const mean = (value) => points.reduce((sum, p) => sum + value(p), 0) / points.length;
  if (mean((p) => Math.abs(Math.hypot((p.x - middle.x) / (box.w / 2), (p.y - middle.y) / (box.h / 2)) - 1)) < 0.09) return { kind: "ellipse", box };
  const edge = (p) => Math.min(p.x - box.x, box.x + box.w - p.x, p.y - box.y, box.y + box.h - p.y);
  if (mean(edge) < Math.min(box.w, box.h) * 0.06) return { kind: "rect", box };
  // The stroke starts somewhere on a side, so it is turned to start at its farthest corner.
  const from = points.reduce((best, p, i) => (far(p, middle) > far(points[best], middle) ? i : best), 0);
  const corners = simplify([...points.slice(from), ...points.slice(0, from + 1)], size * 0.09).slice(0, -1);
  return corners.length >= 3 && corners.length <= 6 ? { kind: "polygon", points: corners } : null;
}

/** Where the hooks of a card are, and which way a line leaves there. */
export const SIDES = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] };
const OPPOSITE = { right: "left", left: "right", bottom: "top", top: "bottom" };

/** The side of box `a` that looks at box `b`. Up and down only count when one lies over the other. */
export function facing(a, b) {
  const beside = b.x >= a.x + a.w || a.x >= b.x + b.w;
  if (!beside && b.y >= a.y + a.h) return "bottom";
  if (!beside && a.y >= b.y + b.h) return "top";
  return b.x >= a.x ? "right" : "left";
}
const hook = ({ x, y, w, h }, side) => ({ x: x + (w * (1 + SIDES[side][0])) / 2, y: y + (h * (1 + SIDES[side][1])) / 2 });

/** The side of `box` where the line to each of its branches leaves. Several in one row under or over it hang there together. */
export function sidesOf(box, branches) {
  if (branches.length > 1) {
    const [highest, lowest] = [Math.min(...branches.map((b) => b.y)), Math.max(...branches.map((b) => b.y + b.h))];
    const row = Math.max(...branches.map((b) => b.y)) < Math.min(...branches.map((b) => b.y + b.h));
    if (row && highest >= box.y + box.h) return branches.map(() => "bottom");
    if (row && lowest <= box.y) return branches.map(() => "top");
  }
  return branches.map((b) => facing(box, b));
}

/** A soft line between two hooks. `at` finds a point on it, from 0 to 1. */
function curve(a, b, side, other, bend) {
  const [from, to, [dx, dy], [ex, ey]] = [hook(a, side), hook(b, other), SIDES[side], SIDES[other]];
  const [p, q] = [{ x: from.x + dx * bend, y: from.y + dy * bend }, { x: to.x + ex * bend, y: to.y + ey * bend }];
  const at = (s, r = 1 - s) => Object.fromEntries(["x", "y"].map((k) => [k, r * r * r * from[k] + 3 * r * r * s * p[k] + 3 * r * s * s * q[k] + s * s * s * to[k]]));
  return { d: `M${from.x} ${from.y}C${p.x} ${p.y} ${q.x} ${q.y} ${to.x} ${to.y}`, at };
}
/** A line from one side of box `a` to the opposite side of box `b`. */
export function lineBetween(a, b, side = facing(a, b)) {
  const [from, to] = [hook(a, side), hook(b, OPPOSITE[side])];
  return curve(a, b, side, OPPOSITE[side], Math.max(40, Math.abs(SIDES[side][0] ? to.x - from.x : to.y - from.y) / 2));
}

export const trace = ({ at }, count = 24) => Array.from({ length: count + 1 }, (_, i) => at(i / count));
const within = (p, b, w = 0, h = w) => p.x > b.x - w && p.x < b.x + b.w + w && p.y > b.y - h && p.y < b.y + b.h + h;
const BENDS = [60, 120, 200, 320];
/** The same line, but around the boxes in between when it would run behind them. `boxes` may contain both ends. */
export function lineAround(a, b, boxes) {
  const direct = lineBetween(a, b);
  const { x, y, w, h } = boxOf([a, b].flatMap((c) => [c, { x: c.x + c.w, y: c.y + c.h }]));
  const reach = BENDS.at(-1);
  // Something as large as a frame around one end cannot be avoided.
  const near = boxes.filter((c) => c !== a && c !== b && c.x < x + w + reach && c.x + c.w > x - reach && c.y < y + h + reach && c.y + c.h > y - reach
    && ![a, b].some((end) => within({ x: end.x + end.w / 2, y: end.y + end.h / 2 }, c)));
  const hidden = (points) => points.filter((p) => near.some((c) => within(p, c, 6)) || within(p, a, -1) || within(p, b, -1)).length;
  if (!hidden(trace(direct))) return direct;
  const cost = (line) => { const points = trace(line); return hidden(points) * 400 + points.slice(1).reduce((sum, p, i) => sum + far(p, points[i]), 0); };
  const ways = Object.keys(SIDES).flatMap((side) => Object.keys(SIDES).flatMap((other) => BENDS.map((bend) => curve(a, b, side, other, bend))));
  return [direct, ...ways].map((line) => [cost(line), line]).reduce((best, next) => (next[0] < best[0] ? next : best))[1];
}

/** Where words of this size fit best on a line: near its middle, over no box and, if possible, over no other line. */
export function spotFor(line, { w, h }, boxes, points) {
  const cost = (s) => {
    const p = line.at(s);
    return boxes.filter((b) => within(p, b, w / 2, h / 2)).length * 100 + points.filter((o) => Math.abs(o.x - p.x) < w / 2 && Math.abs(o.y - p.y) < h / 2).length + Math.abs(s - 0.5) * 4;
  };
  const best = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82].map((s) => [cost(s), s]).reduce((a, b) => (b[0] < a[0] ? b : a));
  return line.at(best[1]);
}
