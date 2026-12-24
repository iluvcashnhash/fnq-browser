/**
 * Reads LaTeX with Temml and hands on what it made as a plain tree: `{ tag, attrs, classes, style, kids }`, or a string
 * for text. Only what is named here gets through, so a formula can bring no link, picture, address or script.
 */
import temml from "./temml.js";

const TAGS = new Set("math mrow mi mn mo mtext ms mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd mstyle mpadded mphantom menclose".split(" "));
const WORD = /^[a-z]+$/, SIZE = /^-?\d*\.?\d+(?:em|ex|pt|px|%)?$/;
const ATTRS = {
  stretchy: WORD, symmetric: WORD, fence: WORD, separator: WORD, largeop: WORD, movablelimits: WORD, form: WORD, accent: WORD, accentunder: WORD, displaystyle: WORD, mathvariant: /^normal$/, notation: /^[a-z ]+$/,
  scriptlevel: /^[+-]?\d$/, lspace: SIZE, rspace: SIZE, minsize: SIZE, maxsize: SIZE, width: SIZE, height: SIZE, depth: SIZE, voffset: SIZE, linethickness: SIZE, mathsize: SIZE,
  columnspan: /^\d{1,2}$/, rowspan: /^\d{1,2}$/, mathbackground: /^(?:#[\da-f]{3,8}|[a-z]+)$/i, mathcolor: /^(?:#[\da-f]{3,8}|[a-z]+)$/i,
};
const SIZES = /^(?:-?\d*\.?\d+(?:em|ex|pt|px|%)?\s*){1,4}$/, LINE = /^[\d.]+(?:em|px|pt) (?:solid|dashed|double)(?: #?\w+)?$/;
const STYLES = {
  mathDepth: /^\d$/, color: /^(?:#[\da-f]{3,8}|[a-z]+)$/i, width: SIZES, height: SIZES, padding: SIZES, paddingLeft: SIZES, paddingRight: SIZES, paddingTop: SIZES, paddingBottom: SIZES, marginLeft: SIZES, marginRight: SIZES,
  border: LINE, borderTop: LINE, borderBottom: LINE, borderLeft: LINE, borderRight: LINE,
};
const CLASS = /^(?:tml|chr)-[\w-]+$|^(?:upstrike|downstrike|sout|longdiv-top|longdiv-arc|phasor-bottom|phasor-angle|circle-pad|textcircle|actuarial|mathscr|mathcal)$/;
const LONGEST = 4000, DEEPEST = 120, MOST = 6000;

const passed = (from, allowed) => Object.fromEntries(Object.entries(from ?? {}).filter(([name, value]) => Object.hasOwn(allowed, name) && allowed[name].test(String(value))).map(([name, value]) => [name, String(value)]));

function clean(node, room, depth) {
  if (--room.left < 0 || depth > DEEPEST) throw new Error("too large");
  if (typeof node.text === "string" && node.type === undefined) return [node.text];
  const kids = (node.children ?? []).flatMap((kid) => clean(kid, room, depth + 1));
  if (node.type === undefined && !node.attributes && !node.href && !node.src) return kids; // a mere bunch
  if (!TAGS.has(node.type)) throw new Error("not allowed");
  return [{ tag: node.type, attrs: passed(node.attributes, ATTRS), classes: (node.classes ?? []).filter((c) => CLASS.test(c)), style: passed(node.style, STYLES), kids: node.type === "mrow" || node.type === "math" ? joined(kids) : kids }];
}
/** Letters that are no Latin or Greek ones come one by one: "ср" as two texts. */
function joined(kids) {
  const out = [];
  const bare = (kid) => kid?.tag === "mtext" && !kid.classes.length && !Object.keys(kid.style).length && kid.kids.every((k) => typeof k === "string");
  for (const kid of kids) {
    if (bare(kid) && bare(out.at(-1))) out.push({ ...kid, kids: [out.pop().kids.join("") + kid.kids.join("")] });
    else out.push(kid);
  }
  return out;
}

const known = new Map();
/** The tree of a formula, or null if it has a mistake or wants something that is not allowed. */
export function treeOf(tex, block = false) {
  const key = `${block ? 2 : 1}${tex}`;
  if (known.has(key)) return known.get(key);
  let tree = null;
  if (tex.length <= LONGEST) {
    try {
      const made = temml.__renderToMathMLTree(tex, { displayMode: block, wrap: block ? "none" : "tex", throwOnError: true, trust: false, maxExpand: 300, maxSize: [20, 20] });
      const [math, ...more] = clean(made, { left: MOST }, 0);
      if (math?.tag === "math" && !more.length && math.kids.length) tree = math;
    } catch { /* its text stays as it is */ }
  }
  if (known.size >= 600) known.delete(known.keys().next().value);
  known.set(key, tree);
  return tree;
}
