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
