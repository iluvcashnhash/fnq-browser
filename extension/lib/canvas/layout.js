/**
 * Puts mind maps in order. Nothing here touches the page: boxes go in, new places come out.
 * The first card of a map stays where it is. What a map grows over moves out of the way, everything else stays.
 */
const LINE = 90; // room for a line between a card and its branches
const NEXT = 28; // between neighbours
const APART = 48; // around a map

const sum = (list) => list.reduce((a, b) => a + b, 0);
const middle = (c) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 });
const hits = (a, b, room = 0) => a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;
const shared = (a, b) => (hits(a, b) ? (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) : 0);
function around(list) {
  const [x, y] = [Math.min(...list.map((c) => c.x)), Math.min(...list.map((c) => c.y))];
  return { x, y, w: Math.max(...list.map((c) => c.x + c.w)) - x, h: Math.max(...list.map((c) => c.y + c.h)) - y };
}

/** Neighbours keep the order that they are seen in: down a column, or along a row. */
function inOrder(list) {
  const down = list.toSorted((a, b) => a.y - b.y || a.x - b.x);
  if (down.every((c, i) => !i || c.y >= down[i - 1].y + down[i - 1].h - 1)) return down;
  const spread = (key) => Math.max(...list.map((c) => middle(c)[key])) - Math.min(...list.map((c) => middle(c)[key]));
  return spread("x") > spread("y") ? list.toSorted((a, b) => middle(a).x - middle(b).x) : down;
}

/** Places of a whole map. `way` is "right", "down", or "both" for branches on both sides. */
function layMap(root, kidsOf, way) {
  // Branches go along one axis and stand next to each other on the other one.
  const [along, long, across, wide] = way === "down" ? ["y", "h", "x", "w"] : ["x", "w", "y", "h"];
  const out = new Map([[root.id, { ...root }]]);
  const known = new Map();
  const total = (kids) => sum(kids.map(need)) + NEXT * Math.max(0, kids.length - 1);
  /** Room for a card with its branches. Words sit on the middle of a line, where lines are twice as close. */
  function need(c) {
    if (!known.has(c.id)) known.set(c.id, Math.max(c[wide], 2 * (c.label?.[wide] ?? 0), total(kidsOf(c))));
    return known.get(c.id);
  }
  const put = (from, kids, turn) => {
    const at = out.get(from.id);
    const room = Math.max(LINE, ...kids.map((k) => (k.label ? k.label[long] + 36 : 0)));
    let next = at[across] + at[wide] / 2 - total(kids) / 2;
    for (const kid of kids) {
      const place = { ...kid, [across]: next + (need(kid) - kid[wide]) / 2, [along]: turn > 0 ? at[along] + at[long] + room : at[along] - room - kid[long] };
      out.set(kid.id, place);
      next += need(kid) + NEXT;
      put(kid, inOrder(kidsOf(kid)), turn);
    }
  };
  const kids = kidsOf(root);
  if (way !== "both") put(root, inOrder(kids), 1);
  else {
    let [left, right] = [[], []];
    for (const k of kids) (middle(k).x < middle(root).x ? left : right).push(k);
    [left, right] = [inOrder(left), inOrder(right)];
    if (!left.length || !right.length) {
      // All on one side: they are shared out so that both sides are about as high.
      const all = left.length ? left : right;
      const uneven = (k) => Math.abs(total(all.slice(0, k)) - total(all.slice(k)));
      let cut = all.length;
      for (let k = all.length - 1; k > 0; k--) if (uneven(k) < uneven(cut)) cut = k;
      [right, left] = [all.slice(0, cut), all.slice(cut)];
    }
    put(root, right, 1);
    put(root, left, -1);
  }
  return [...out.values()];
}

/** Cards without lines stand in columns, in the order that they are read in. */
function layGrid(list) {
  const { x, y } = around(list);
  const heights = Array(Math.ceil(Math.sqrt(list.length))).fill(y);
  const wide = Math.max(...list.map((c) => c.w)) + NEXT;
  return list.toSorted((a, b) => (Math.abs(a.y - b.y) > 60 ? a.y - b.y : a.x - b.x)).map((c) => {
    const column = heights.indexOf(Math.min(...heights));
    const place = { ...c, x: x + column * wide, y: heights[column] };
    heights[column] += c.h + NEXT;
    return place;
  });
}

/** Drawings that touch each other are one picture. */
function clusters(list) {
  const out = [];
  const left = new Set(list);
  for (const first of left) {
    left.delete(first);
    const group = [first];
    for (const one of group) for (const other of left) if (hits(one, other)) { left.delete(other); group.push(other); }
    out.push(group);
  }
  return out;
}

/**
 * `items` are `{ id, parent, x, y, w, h, label, kind }`. `label` is the size of the words on the line to the parent,
 * `kind` is "card", "file" or "drawing". `only` are the ids that this is about; without it, the whole board is.
 * Answers the new places of everything that has to move.
 */
export function tidy(items, way, only = null) {
  const all = new Map(items.map((c) => [c.id, c]));
  const children = Map.groupBy(items, (c) => (all.has(c.parent) ? c.parent : null));
  const kidsOf = (c) => children.get(c.id) ?? [];
  const whole = (root) => { const out = [root]; for (const c of out) out.push(...kidsOf(c)); return out; };
  const roots = children.get(null) ?? [];
  const maps = roots.filter((r) => kidsOf(r).length).map((root) => ({ root, before: whole(root) }));
  const single = roots.filter((r) => !kidsOf(r).length);

  const meant = maps.filter((m) => !only || m.before.some((c) => only.has(c.id)));
  let blocks = meant.toSorted((a, b) => a.root.y - b.root.y).map((m) => ({ ...m, map: true, laid: true, after: layMap(m.root, kidsOf, way) }));
  let loose = single;
  if (!blocks.length) {
    const grid = single.filter((c) => (only ? only.has(c.id) : c.kind !== "drawing"));
    if (grid.length < 2) return new Map();
    blocks = [{ map: true, laid: true, before: grid, after: layGrid(grid) }];
    loose = single.filter((c) => !grid.includes(c));
  }

  // A drawing on a card belongs to that card and goes where it goes.
  const riders = [];
  const others = loose.filter((c) => c.kind !== "drawing").map((c) => [c]);
  const hosts = items.filter((c) => c.kind !== "drawing" || all.has(c.parent) || kidsOf(c).length);
  for (const group of clusters(loose.filter((c) => c.kind === "drawing"))) {
    let [host, most] = [null, 0];
    for (const h of hosts) { const much = sum(group.map((c) => shared(c, h))); if (much > most) [host, most] = [h, much]; }
    if (host) riders.push({ host, group }); else others.push(group);
  }
  const rigid = [...maps.filter((m) => !meant.includes(m)).map((m) => ({ map: true, before: m.before, after: m.before })), ...others.map((g) => ({ before: g, after: g }))];
  blocks.push(...rigid.toSorted((a, b) => around(a.before).y - around(b.before).y));

  // Each block looks for the nearest free place above or below. Nothing is put between the branches of two maps.
  const placed = [];
  const put = new Map();
  for (const block of blocks) {
    block.boxes = block.map ? [around(block.after)] : block.after;
    const wall = (by, among, room = APART - 1) => {
      for (const p of among) for (const b of p.map && !block.map ? p.after : p.boxes) for (const a of block.boxes) if (hits({ ...a, y: a.y + by }, b, room)) return { a, b };
      return null;
    };
    // What nobody touched may stand close together as it did before. Only cards never stay on each other.
    let by = 0;
    const card = (p) => p.before.length === 1 && p.before[0].kind === "card";
    if (wall(0, placed.filter((p) => p.laid)) || (!only && card(block) && wall(0, placed.filter(card), 0))) {
      const go = (turn) => { let to = 0; for (let w; (w = wall(to, placed)); ) to = turn > 0 ? w.b.y + w.b.h + APART - w.a.y : w.b.y - APART - w.a.h - w.a.y; return to; };
      const [up, down] = [go(-1), go(1)];
      by = -up < down ? up : down;
      block.laid = true;
    }
    const shift = (c) => ({ ...c, y: c.y + by });
    [block.after, block.boxes] = [block.after.map(shift), block.boxes.map(shift)];
    for (const c of block.after) put.set(c.id, c);
    placed.push(block);
  }
  for (const { host, group } of riders) {
    const to = put.get(host.id) ?? host;
    for (const c of group) put.set(c.id, { ...c, x: c.x + to.x - host.x, y: c.y + to.y - host.y });
  }

  const moved = new Map();
  for (const [id, { x, y }] of put) {
    const was = all.get(id);
    if (Math.abs(x - was.x) > 1 || Math.abs(y - was.y) > 1) moved.set(id, { x: Math.round(x), y: Math.round(y) });
  }
  return moved;
}
