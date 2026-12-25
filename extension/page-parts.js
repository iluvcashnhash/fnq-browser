/**
 * Reads what a person sees in a page: the text of a piece, a number in it, and the whole page as blocks.
 * Runs in web pages, in a world of its own, and is shared by watched pieces and by "what changed".
 * Form fields are never read, so nothing that was typed gets out.
 */
(() => {
const NEVER = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "VIDEO", "AUDIO", "INPUT", "TEXTAREA", "SELECT", "HEAD"]);
/** What stands around the text of a page and is not part of it. */
const AROUND = new Set(["NAV", "FOOTER", "ASIDE", "BUTTON", "DIALOG"]);
const MOST = 300_000; // characters
const ELEMENTS = 30_000;

const tagOf = (el) => el.tagName.toUpperCase();
const inside = (el) => (el.shadowRoot ?? el).childNodes;
const above = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;

/** An element without a box of its own (`display: contents`) counts by what is around it. */
function visible(el) {
  const style = getComputedStyle(el);
  if (style.display !== "contents") {
    // What is only see-through counts: many pages fade their text in once it is scrolled to.
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    // Text for screen readers only, often the same price a second time.
    return !(el.offsetWidth <= 1 && el.offsetHeight <= 1 && style.overflow !== "visible" && style.position === "absolute");
  }
  const up = above(el);
  return style.visibility === "visible" && (!up || visible(up));
}

const crossed = (el) => /^(S|DEL|STRIKE)$/.test(tagOf(el)) || getComputedStyle(el).textDecorationLine.includes("line-through");
/** An old price, for example. The line of an element runs through all inside it. */
function struck(el) {
  for (let at = el, i = 0; at && i < 5; at = above(at), i++) if (crossed(at)) return true;
  return false;
}

/** Cents are often written small and high, without a sign before them. */
const isFraction = (el) => tagOf(el) === "SUP" || /cent|fraction|decimal|kop/i.test(el.getAttribute("class") ?? "");

/** Text nodes in reading order, with signs between them where the page has a gap. */
function run(node, out, { plain = false } = {}) {
  if (node.nodeType === Node.TEXT_NODE) { out.push(node); return; }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const tag = tagOf(node);
  if (tag === "BR" || tag === "HR") { out.push(" "); return; }
  if (NEVER.has(tag) || node.isContentEditable || !visible(node)) return;
  if (plain && crossed(node)) { out.push(" "); return; }
  const gap = !/^(inline|contents)$/.test(getComputedStyle(node).display);
  if (isFraction(node)) out.push("·");
  else if (gap) out.push(" ");
  const given = tag === "SLOT" ? node.assignedNodes() : [];
  for (const child of given.length ? given : inside(node)) run(child, out, { plain });
  if (gap) out.push(" ");
}

/** Joins a run to one text with single spaces. `map` gets the place of every character. */
function join(pieces, map = null) {
  let out = "";
  let space = false;
  let cents = false;
  const put = (c, node, i) => {
    if (space && out) { out += " "; map?.push(null); }
    space = false;
    out += c;
    map?.push([node, i]);
  };
  for (const piece of pieces) {
    if (piece === " ") { space = true; continue; }
    if (piece === "·") { cents = true; continue; }
    const { data } = piece;
    if (cents && data.trim()) {
      // "1299" and a small "99" are 1299.99, not 129999.
      if (/\d$/.test(out) && /^\s*\d\d\s*$/.test(data)) { space = false; out += "."; map?.push(null); }
      cents = false;
    }
    if (!map) {
      const words = data.replace(/[\s\u200b\ufeff\u00ad]+/g, " ");
      if (words === " " || !words) { space ||= words === " "; continue; }
      if (words.startsWith(" ")) space = true;
      put(words.trim(), piece, 0);
      space = words.endsWith(" ");
      continue;
    }
    for (let i = 0; i < data.length; i++) {
      if (/[\s\u200b\ufeff\u00ad]/.test(data[i])) space = true;
      else put(data[i], piece, i);
    }
  }
  return out;
}

/** The text of an element as a person reads it. `plain` leaves out what is struck through inside it. */
function text(el, options) {
  const pieces = [];
  run(el, pieces, options);
  return join(pieces);
}

/* ---------- numbers ---------- */

const MONEY = { "₽": "₽", руб: "₽", рублей: "₽", рубля: "₽", р: "₽", rub: "₽", $: "$", usd: "$", us$: "$", "€": "€", eur: "€", евро: "€", "£": "£", gbp: "£", "¥": "¥", jpy: "¥", cny: "¥", "₸": "₸", тг: "₸", kzt: "₸", "₴": "₴", грн: "₴", uah: "₴", "₹": "₹", inr: "₹", "₩": "₩", "₺": "₺", try: "₺", "₾": "₾", "֏": "֏", "฿": "฿", "₪": "₪", zł: "zł", pln: "zł", kč: "Kč", czk: "Kč", chf: "CHF", kr: "kr", "%": "%", "°": "°", "°c": "°", "°f": "°F" };
const NUMBER = /(?<![\d\p{L}])[-−]?(?:\d{1,3}(?:[ '’.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?)(?!\d)/gu;

function value(word) {
  let s = word.replace(/[ '’]/g, "").replace("−", "-");
  const [dot, comma] = [s.lastIndexOf("."), s.lastIndexOf(",")];
  if (dot >= 0 && comma >= 0) s = s.replaceAll(dot > comma ? "," : ".", "").replace(",", ".");
  else if (dot >= 0 || comma >= 0) {
    const sign = dot >= 0 ? "." : ",";
    const parts = s.split(sign);
    // "1.299" is a thousand in most prices, "0.299" is not.
    const thousands = parts.length > 2 || (parts[1].length === 3 && !/^-?0$/.test(parts[0]));
    s = thousands ? parts.join("") : parts.join(".");
  }
  return Number(s);
}

/** The number that a short text is about, or null if that is not clear. */
function numberIn(line) {
  line = line.replace(/\s+/g, " ");
  const all = [...line.matchAll(NUMBER)].map((m) => {
    const [before, after] = [line.slice(0, m.index), line.slice(m.index + m[0].length)];
    const signs = [/^\s?(%|°[CF]?(?!\p{L})|[^\s\d\p{L}.,;:()[\]/|+*-]|\p{L}+)/u.exec(after)?.[1], /([^\s\d\p{L}.,;:()[\]/|+*-]|\p{L}+\$?)\s?$/u.exec(before)?.[1]];
    return { number: value(m[0]), unit: signs.map((s) => MONEY[s?.toLowerCase()]).find(Boolean) ?? "", start: m.index, end: m.index + m[0].length };
  });
  // Of "from 11 900 to 15 000 ₽" the first counts.
  for (let i = all.length - 2; i >= 0; i--) {
    if (/^\s?(?:₽|\$|€|£)?\s?(?:[-–—]|до|to|bis)\s?(?:\$|€|£)?$/.test(line.slice(all[i].end, all[i + 1].start))) { all[i].unit ||= all[i + 1].unit; all.splice(i + 1, 1); }
  }
  const money = all.filter((n) => n.unit);
  const from = money.length ? money : all;
  if (!from.length || from.some((n) => n.number !== from[0].number || n.unit !== from[0].unit) || !Number.isFinite(from[0].number)) return null;
  return { number: from[0].number, unit: from[0].unit };
}

/* ---------- the page as blocks ---------- */

function mainPart() {
  const parts = [...document.querySelectorAll("article, main, [role=main]")].filter(visible).map((el) => [el, el.innerText.length]).sort((a, b) => b[1] - a[1]);
  const whole = document.body?.innerText.length ?? 0;
  // A short <article> next to a long page is usually a teaser, not the content.
  return parts[0]?.[1] > whole * 0.3 ? parts[0][0] : document.body;
}

const kindOf = (el, kind) => {
  const tag = tagOf(el);
  return /^H[1-6]$/.test(tag) ? "heading" : { LI: "item", DT: "item", DD: "item", BLOCKQUOTE: "quote", PRE: "code", TR: "row" }[tag] ?? kind;
};

/** Every block is `{ kind, text, pieces }`. The pieces stay in the page and tell where the text stands. */
function blocks() {
  const out = [];
  let [left, count] = [MOST, 0];
  function add(kind, pieces) {
    if (!pieces.length || left <= 0) return;
    const words = join(pieces);
    if (!words) return;
    left -= words.length;
    if (left >= 0) out.push({ kind, text: words, pieces });
  }
  function walk(el, kind) {
    let line = [];
    const flush = () => { add(kind, line); line = []; };
    const given = tagOf(el) === "SLOT" ? el.assignedNodes() : [];
    for (const child of given.length ? given : inside(el)) {
      if (child.nodeType !== Node.ELEMENT_NODE) { if (child.nodeType === Node.TEXT_NODE) line.push(child); continue; }
      if (++count > ELEMENTS) break;
      const tag = tagOf(child);
      if (NEVER.has(tag) || AROUND.has(tag) || child.isContentEditable || child.getAttribute("aria-hidden") === "true" || !visible(child)) continue;
      const { display } = getComputedStyle(child);
      if (tag === "TR") { flush(); const row = []; for (const cell of child.children) { run(cell, row); row.push(" "); } add("row", row); }
      else if (tag === "PRE") { flush(); const code = []; run(child, code); add("code", code); }
      else if (tag === "BR") line.push(" ");
      else if (/^inline/.test(display) && !child.querySelector("p, div, ul, ol, table, section, h1, h2, h3, h4, h5, h6")) run(child, line);
      else { flush(); walk(child, kindOf(child, kind)); }
    }
    flush();
  }
  const root = mainPart();
  if (root) walk(root, "text");
  return out;
}

/** The part of a block from one place in its text to another, as a range of the page. */
function rangeOf({ pieces }, from, to) {
  const map = [];
  join(pieces, map);
  const places = map.slice(from, to).filter(Boolean).filter(([node]) => node.isConnected);
  if (!places.length) return null;
  const range = document.createRange();
  range.setStart(...places[0]);
  const [node, at] = places.at(-1);
  range.setEnd(node, at + 1);
  return range;
}

/** Why the page itself says that it is private, if it does. */
function secretive() {
  const shown = (query) => [...document.querySelectorAll(query)].some((el) => el.checkVisibility({ visibilityProperty: true }) && el.offsetWidth > 1);
  if (shown("input[type=password]")) return "password";
  if (shown("input[autocomplete^=cc-], input[autocomplete=one-time-code], input[name*=cardnumber i], input[name*=cvv i], input[name*=cvc i]")) return "card";
  if ([...document.querySelectorAll("meta[name=robots i], meta[name=googlebot i]")].some((m) => /\b(noindex|none)\b/i.test(m.content))) return "noindex";
  const large = [...document.querySelectorAll("textarea, [contenteditable]:not([contenteditable=false])")].some((el) => {
    const { width, height } = el.getBoundingClientRect();
    return width * height > innerWidth * innerHeight * (el.contains(document.activeElement) ? .12 : .35);
  });
  return large ? "editor" : null;
}

globalThis.fnqParts = { text, numberIn, blocks, rangeOf, secretive, visible, struck, above, inside, tagOf };
})();
