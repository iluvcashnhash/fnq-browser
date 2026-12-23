/** Finds letters of a book on the screen, and the other way round. Both views use it. */

const TEXT = NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT;
const starts = new WeakMap(); // element -> its first letter in the part
const parts = new WeakMap(); // element of a part -> { number, leaves }

export const isLeaf = (node) => starts.has(node);
export const startOf = (node) => starts.get(node);
export function setLeaf(node, letter) { starts.set(node, letter); }
/** `leaves` are the elements with text, in the order of the text. */
export function setPart(node, number, leaves) { parts.set(node, { number, leaves }); }
export const leavesOf = (node) => parts.get(node)?.leaves ?? [];
export const numberOf = (node) => parts.get(node)?.number;

export function climb(node, is) {
  for (let n = node; n; n = n.parentNode) if (is(n)) return n;
  return null;
}

/** How many letters a leaf has. */
export function lengthOf(leaf) {
  let sum = 0;
  const walk = document.createTreeWalker(leaf, TEXT);
  while (walk.nextNode()) sum += walk.currentNode.nodeType === 3 ? walk.currentNode.data.length : walk.currentNode.tagName === "BR" ? 1 : 0;
  return sum;
}

/** The last leaf of the part that begins at this letter or before it. */
export function leafAt(part, letter) {
  const leaves = leavesOf(part);
  let [low, high] = [0, leaves.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts.get(leaves[middle]) <= letter) low = middle; else high = middle - 1;
  }
  return leaves[low] ?? null;
}

/** `[node, offset]` for a letter of the part. */
export function pointAt(part, letter) {
  const leaf = leafAt(part, letter);
  if (!leaf) return null;
  let left = Math.max(0, letter - starts.get(leaf));
  let last = [leaf, 0];
  const walk = document.createTreeWalker(leaf, TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    if (node.nodeType === 3) {
      if (left <= node.data.length) return [node, left];
      left -= node.data.length;
      last = [node, node.data.length];
    } else if (node.tagName === "BR") {
      if (left === 0) return [node.parentNode, [...node.parentNode.childNodes].indexOf(node)];
      left--;
      last = [node.parentNode, [...node.parentNode.childNodes].indexOf(node) + 1];
    }
  }
  return last;
}

export function rangeOf(part, from, to) {
  const [a, b] = [pointAt(part, from), pointAt(part, to)];
  if (!a || !b) return null;
  const range = document.createRange();
  range.setStart(...a);
  range.setEnd(...b);
  return range;
}

/** The place `[part, letter]` of a point in the page. `end` tells which side counts between two leaves. */
export function placeOf(node, offset, end = false) {
  const leaf = climb(node, isLeaf);
  const part = climb(node, (n) => parts.has(n));
  if (!part) return null;
  if (leaf) {
    const range = document.createRange();
    range.setStart(leaf, 0);
    range.setEnd(node, offset);
    return [numberOf(part), starts.get(leaf) + range.toString().length + range.cloneContents().querySelectorAll("br").length];
  }
  const leaves = leavesOf(part);
  const point = document.createRange();
  point.setStart(node, offset);
  // The first leaf behind the point, or the end of the one before it.
  const next = leaves.findIndex((l) => point.comparePoint(l, 0) >= 0);
  if (!end && next >= 0) return [numberOf(part), starts.get(leaves[next])];
  const before = leaves.at(next < 0 ? -1 : next - 1);
  return before && next !== 0 ? [numberOf(part), starts.get(before) + lengthOf(before)] : [numberOf(part), 0];
}

/** The selected letters as `{ from, to, text, range }`, or null. */
export function selected(root) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  const [from, to] = [placeOf(range.startContainer, range.startOffset), placeOf(range.endContainer, range.endOffset, true)];
  return text && from && to && (to[0] > from[0] || to[1] > from[1]) ? { from, to, text, range } : null;
}

/** The place under the pointer, or null. */
export function placeUnder(x, y) {
  const point = document.caretPositionFromPoint(x, y);
  return point ? placeOf(point.offsetNode, point.offset) : null;
}

/** The first letter from here on that has a place on the screen. */
export function boxOf(part, letter) {
  for (let i = 0; i < 40; i++) {
    const box = rangeOf(part, letter + i, letter + i + 1)?.getClientRects()[0];
    if (box && (box.width || box.height)) return box;
  }
  return leafAt(part, letter)?.getClientRects()[0] ?? null;
}

/** The smallest number for which `is` holds, when it holds for all larger ones too. */
export function first(count, is) {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (is(middle)) high = middle; else low = middle + 1;
  }
  return low;
}

/* ---------- colors under the text ---------- */

/** Paints pieces of text without touching the page. `pieces` is a list of `{ name, from, to }`. */
export function paint(nodes, pieces) {
  const ranges = new Map();
  for (const { name, from, to } of pieces) {
    if (!ranges.has(name)) ranges.set(name, []);
    for (const node of nodes) {
      const part = numberOf(node);
      if (part < from[0] || part > to[0]) continue;
      const range = rangeOf(node, part === from[0] ? from[1] : 0, part === to[0] ? to[1] : Infinity);
      if (range) ranges.get(name).push(range);
    }
  }
  return ranges;
}
