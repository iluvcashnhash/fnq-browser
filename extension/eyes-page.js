/**
 * Gives a page the look that suits the person's eyes: a dark background, light and heavier letters, their size, gaps and
 * line height. Runs in web pages, in a world of its own, once it has been turned on.
 *
 * It reads how the page itself wants each element to look, and gives the element marks that only say this ("white
 * background", "15 px"). The rules below make the person's look out of them, so another look needs other rules, not
 * another reading. While it reads the whole page, its own rules are off, all within one task, so nothing of that is ever
 * on screen. That makes the browser work out the whole page twice, so what comes later is read with the rules on: only
 * the marks of the changed part are taken off, and what it inherits from around it is known to be ours.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqEyes?.alive()) return; // a page can get this file twice
globalThis.fnqEyes?.leave(); // the one before fnq was loaded anew
if (!(document.documentElement instanceof HTMLElement)) return;

const MARK = "data-fnq-eyes";
const STILL = "data-fnq-eyes-still"; // stops transitions while a part is read
const AT_ONCE = 12_000; // elements that are read in one go
const FEW = 2500; // as many can be read with the rules on
const HUGE = 10_000; // a page this large is not read again as a whole before a sample shows that it has changed
const PLATE = "#e4e6ef"; // behind pictures with see-through parts that were made for a light page
const SKIP = new Set(["HEAD", "SCRIPT", "STYLE", "LINK", "META", "TITLE", "BASE", "TEMPLATE", "NOSCRIPT", "BR", "WBR", "SOURCE", "TRACK", "PARAM", "AREA", "MAP", "IFRAME", "FRAME", "OBJECT", "EMBED", "VIDEO", "CANVAS", "AUDIO", "FNQ-HELPER", "FNQ-LOGIN", "FNQ-PLAYER", "FNQ-UPLOAD"]);
const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON"]);
const LINES = new Set(["P", "LI", "DD", "BLOCKQUOTE"]);
/** Their letters are drawings, and gaps or another weight would break them. */
const ICONS = /icon|awesome|symbol|glyph|fontello|codicon|octicon|dashicon|(?:^|[\s"'])fa[brs]?(?:[\s"',-]|$)/i;
/** Letters of these scripts hold on to each other. */
const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}]/u;

/* ---------- colors ---------- */

const pen = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
const colors = new Map();
/** A color of a computed style as OKLCH with its opacity, and its name for a mark. */
function color(text) {
  let known = colors.get(text);
  if (known) return known;
  let rgba = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(text)?.slice(1).map((v) => (v === undefined ? 1 : Number(v)));
  if (!rgba) {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "#000";
    pen.fillStyle = text;
    pen.fillRect(0, 0, 1, 1);
    rgba = [...pen.getImageData(0, 0, 1, 1).data];
    rgba[3] /= 255;
  }
  // Neighbours share a mark, or a page of many colors would need as many rules.
  const [r8, g8, b8] = rgba.map((v) => Math.min(255, Math.round(v / 5) * 5));
  const a = Math.round(rgba[3] * 20) / 20;
  const [r, g, b] = [r8, g8, b8].map((v) => (v /= 255, v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  known = { L: .2104542553 * l + .793617785 * m - .0040720468 * s, C: Math.hypot(A, B), H: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360, a, name: [r8, g8, b8, a * 20].map((v) => v.toString(16).padStart(2, "0")).join("") };
  if (colors.size > 5000) colors.clear();
  colors.set(text, known);
  return known;
}
const byName = (name) => { const [r, g, b, a] = name.match(/../g).map((v) => parseInt(v, 16)); return color(`rgba(${r}, ${g}, ${b}, ${a / 20})`); };
const oklch = (L, C, H, a = 1) => `oklch(${L.toFixed(3)} ${C.toFixed(3)} ${H.toFixed(0)} / ${a})`;
const JPEG = /\.jpe?g\b/i; // has no see-through parts
const COLORED = .055; // less than this is a grey

/* ---------- from marks to rules ---------- */

let look = null; // { paper, ink, weight, size, gap, lead }
/** A background of the page in the person's colors: how far it was from the page as a whole stays visible, but gently. */
function shade(c, base) {
  const paper = color(look.paper);
  const lift = .13 * (1 - Math.exp(-9 * Math.max(0, Math.abs(c.L - Number(base) / 9) - .01)));
  if (c.C < COLORED) return oklch(paper.L + lift, paper.C + lift * .06, paper.H, c.a);
  return oklch(paper.L + Math.max(.08, lift), Math.min(c.C, .1), c.H, c.a);
}
/** Gradients have no short name, so a mark carries their number. */
const gradients = [];
const numbers = new Map();
const COLORS = /(?:rgba?|color|oklch|oklab|lab|lch)\([^()]+\)/g;
/** What each kind of mark makes of its values. */
const RULES = {
  /** A background. `base` is the lightness of the page as a whole, 0 to 9. */
  b(name, base) {
    const c = byName(name);
    if (c.a < .2) return `background-color: ${oklch(.95, 0, 0, c.L < .5 === Number(base) > 4 ? c.a : c.a / 2)}`;
    // A see-through black is the shade behind a window.
    if (c.a < .9 && c.L < .3) return "";
    return `background-color: ${shade(c, base)}`;
  },
  h: (number, base) => `background-image: ${gradients[number].replace(COLORS, (c) => shade(color(c), base))}`,
  /** Letters: `base` is the lightness behind them, so what was faint stays a little quieter. */
  c(name, base) {
    const c = byName(name), ink = color(look.ink);
    if (c.a === 0) return "";
    const faint = Math.abs(c.L - Number(base) / 9) * c.a < .5;
    if (c.C < COLORED) return `color: ${oklch(ink.L - (faint ? .09 : 0), ink.C, ink.H)}; text-shadow: none`;
    return `color: ${oklch(ink.L - .1, Math.min(c.C, .12), c.H)}; text-shadow: none`;
  },
  w: (weight) => `font-weight: ${Math.max(look.weight, Number(weight))}`,
  g: () => (look.gap ? `letter-spacing: ${look.gap}em` : ""),
  /** Letters in half pixels, and the line height, which must not become too narrow for them. */
  s(half, line) {
    const px = Number(half) / 2;
    const size = Math.max(12.5, px + Math.min(px * (look.size - 1), 24 * (look.size - 1)));
    return `font-size: ${size}px${line !== "n" && Number(line) < size * 1.2 ? "; line-height: 1.25" : ""}`;
  },
  l: () => `line-height: ${look.lead}`,
  r: () => `border-color: ${line()}`,
  /** Letters that are cut out of a picture. */
  x: () => "background-image: none; -webkit-text-fill-color: currentColor",
  i: () => "background-image: none",
  /** The page as a whole. */
  z: () => `background-color: ${look.paper}`,
  /** A veil between a picture and the letters on it. */
  o: () => `box-shadow: inset 0 0 0 100vmax color-mix(in srgb, ${look.paper} 72%, transparent)`,
  p: () => `background-color: ${PLATE}`,
  f: () => `fill: ${look.ink}`,
  k: () => `stroke: ${look.ink}`,
};
const line = () => { const p = color(look.paper); return oklch(p.L + .24, p.C + .015, p.H); };

const main = new CSSStyleSheet();
const still = new CSSStyleSheet();
// Without this the browser would report colors on their way from ours to those of the page.
still.replaceSync("@layer fnq-eyes { *, ::before, ::after { transition: none !important; } }");
still.disabled = true;
/** What is important in a layer wins over what is important outside of any. */
let rules = null;
const used = new Set();
/** A mark that begins with 1 or 2 is about what a rule of the page puts before or after the content of the element. */
const PSEUDO = { 1: "::before", 2: "::after" };
function ruleOf(mark) {
  const pseudo = PSEUDO[mark[0]] ?? "";
  const [kind, ...values] = (pseudo ? mark.slice(1) : mark).split("-");
  const body = RULES[kind](...values);
  return body && `[${MARK}~="${mark}"]${pseudo} { ${body.replace(/;|$/g, " !important$&")} }`;
}
const seeThrough = frames.length && window !== top;

function rebuild() {
  const { paper, ink, weight, gap } = look;
  main.replaceSync(`@layer fnq-eyes {
    :root { color-scheme: dark !important; ${seeThrough ? "" : `background-color: ${paper} !important;`} }
    :root:not([${MARK}]) body, :root:not([${MARK}]) body :not(img, picture, video, canvas, iframe, svg, svg *) { background-color: transparent !important; color: ${ink} !important; border-color: ${line()} !important; }
    [${STILL}], [${STILL}]::before, [${STILL}]::after { transition: none !important; }
    [${MARK}]::placeholder { color: ${oklch(color(ink).L - .16, .02, 275)} !important; opacity: 1 !important; }
    [${MARK}]::selection { background-color: #4a5cb8 !important; color: #fff !important; }
    [${MARK}~="e"], [${MARK}~="e"] :not(img, picture, video, svg, svg *) { color: ${ink} !important; background-color: transparent !important; }
    [${MARK}~="e"] { font-weight: ${weight} !important; letter-spacing: ${gap}em !important; }
  }`);
  rules = main.cssRules[0];
  for (const mark of used) add(mark);
}
function add(mark) { const text = ruleOf(mark); if (text) rules.insertRule(text, rules.cssRules.length); }
const use = (mark) => { if (!used.has(mark)) { used.add(mark); add(mark); } return mark; };

/* ---------- reading the page ---------- */

const clear = (c) => c.a < .02;
const ninth = (L) => Math.round(Math.max(0, Math.min(1, L)) * 9);
/** Lightness behind an element, from the page's own colors. Known for one reading only. */
let behind, page;
/** The part that is read while our rules are on, or null when they are off. */
let part = null;
/** What the page itself wanted behind an element that has our look on. */
function markedBack(el) {
  const name = /(?:^| )b-([0-9a-f]{8})/.exec(el.getAttribute(MARK) ?? "")?.[1];
  return name ? byName(name) : null;
}
function behindOf(el) {
  const up = [];
  let found;
  for (let e = el; e; e = parentOf(e)) {
    if (behind.has(e)) { found = behind.get(e); break; }
    up.push(e);
  }
  found ??= page;
  for (const e of up.reverse()) {
    const c = part && !part.has(e) ? markedBack(e) : color(getComputedStyle(e).backgroundColor);
    if (c && !clear(c)) found = c.L * c.a + found * (1 - c.a);
    behind.set(e, found);
  }
  return found;
}
/** What a part gets from around it: the values are ours already. */
let given;
function givenTo(el) {
  let e = el;
  while (e && part.has(e)) e = parentOf(e);
  if (!e) return null;
  if (!given.has(e)) given.set(e, { ink: getComputedStyle(e).color, fontSize: fromRule(e, "s", "fontSize"), fontWeight: fromRule(e, "w", "fontWeight") });
  return given.get(e);
}
/** The value that comes to an element from one of our rules around it: undefined without one, null if the page changed it on the way. */
function fromRule(el, kind, name) {
  const mark = new RegExp(`(?:^| )${kind}-`);
  for (let e = el; e; e = parentOf(e)) {
    if (!mark.test(e.getAttribute(MARK) ?? "")) continue;
    const value = getComputedStyle(e)[name];
    return getComputedStyle(el)[name] === value ? value : null;
  }
}
const parentOf = (e) => e.assignedSlot ?? e.parentElement ?? e.getRootNode().host;
/** Is thrown when only a reading without our rules can tell. */
const UNSURE = Symbol("unsure");
/** The lightness of the whole page. */
function pageLightness() {
  for (const e of [document.body, document.documentElement]) {
    const style = e && getComputedStyle(e);
    const c = style && color(style.backgroundColor);
    if (c && c.a > .5) return c.L;
  }
  return getComputedStyle(document.documentElement).colorScheme === "dark" ? .18 : 1;
}

const letters = (el) => { for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === Node.TEXT_NODE && /\S/.test(n.data)) return true; return false; };
const amount = (el) => { let sum = 0; for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) sum += n.data.trim().length; return sum; };

function drawing(el, style, marks) {
  if (el instanceof SVGSVGElement) {
    const [width, height] = sizeOf(el);
    // A drawing with words has colors that belong together, so it gets the background it was made for.
    if (height > 64 && width > 64 && behindOf(el.parentElement ?? el) > .6 && el.querySelector("text, foreignObject")) return void marks.push("p");
  }
  const svg = el.ownerSVGElement ?? el;
  if (sizeOf(svg)[1] > 64) return;
  for (const [name, mark] of [["fill", "f"], ["stroke", "k"]]) {
    if (!/^(rgb|color|okl|lab|lch)/.test(style[name])) continue;
    const c = color(style[name]);
    if (c.a > .3 && c.L < .62 && c.C < COLORED && behindOf(svg.parentElement ?? svg) > .5) marks.push(mark);
  }
}
/** Sizes are taken before our rules go off: otherwise the browser would have to lay the page out once more. */
let sizes;
const sizeOf = (el) => sizes.get(el) ?? [0, 0];
function measure(el) {
  if (el instanceof HTMLElement) sizes.set(el, [el.offsetWidth, el.offsetHeight]);
  else if (el instanceof SVGSVGElement) { const { width, height } = el.getBoundingClientRect(); sizes.set(el, [width, height]); }
}

/** Marks for the background of an element, or of what stands before or after its content. */
function backMarks(style, base, marks, thin = false) {
  const own = color(style.backgroundColor);
  const picture = style.backgroundImage;
  if (style.maskImage.includes("url(") && !clear(own)) return void marks.push(`m-${own.name}-${ninth(base)}`);
  if (picture.includes("gradient(") && !picture.includes("url(")) {
    if (!numbers.has(picture) && gradients.length < 300) numbers.set(picture, gradients.push(picture) - 1);
    marks.push(numbers.has(picture) ? `h-${numbers.get(picture)}-${ninth(page)}` : "i");
  }
  // A thin box in a strong color is a stroke of a drawing, such as the three lines of a menu.
  if (thin && own.a > .5 && Math.abs(own.L - base) > .5) marks.push(`m-${own.name}-${ninth(base)}`);
  else if (!clear(own)) marks.push(`b-${own.name}-${ninth(page)}`);
}

function marksOf(el) {
  const style = getComputedStyle(el);
  const marks = [];
  if (el instanceof SVGElement) { drawing(el, style, marks); return marks; }
  if (el.tagName === "IMG") {
    if (!JPEG.test(el.currentSrc) && Math.max(...sizeOf(el)) > 40 && behindOf(el.parentElement ?? el) > .6 && clear(color(style.backgroundColor))) marks.push("p");
    return marks;
  }
  const own = color(style.backgroundColor);
  const text = color(style.color);
  const field = FIELDS.has(el.tagName);
  const words = letters(el);
  const picture = style.backgroundImage;
  const cut = style.webkitBackgroundClip === "text";

  if (el === document.body || el === document.documentElement) { if (!clear(own)) marks.push("z"); if (picture !== "none") marks.push("i"); }
  else if (cut) marks.push("x");
  else {
    const [width, height] = sizeOf(el);
    backMarks(style, behindOf(el.parentElement ?? el), marks, !words && Math.min(width, height) > 0 && Math.min(width, height) <= 4);
    if (picture.includes("url(") && width >= 200 && height >= 60 && /\S/.test(el.textContent)) marks.push("o");
  }
  for (const [number, name] of Object.entries(PSEUDO)) {
    const more = getComputedStyle(el, name);
    if (more.content === "none" || more.content === "normal") continue;
    const found = [];
    backMarks(more, behindOf(el), found);
    if (more.color !== style.color) found.push(`c-${color(more.color).name}-${ninth(behindOf(el))}`);
    for (const mark of found) marks.push(number + mark);
  }
  if (style.webkitTextFillColor !== style.color && !cut) marks.push("x");
  // Lines get a quiet color of ours. A side without color is a trick for drawing corners, and a colored one means something.
  const sides = ["Top", "Right", "Bottom", "Left"].filter((s) => style[`border${s}Width`] !== "0px").map((s) => color(style[`border${s}Color`]));
  if (sides.length && sides.every((c) => c.a > .03 && c.C < COLORED)) marks.push("r");

  const parent = el.assignedSlot ?? el.parentElement;
  const around = part && givenTo(el);
  if (style.color !== around?.ink && (words || field || !parent || !clear(own) || style.color !== getComputedStyle(parent).color)) marks.push(`c-${text.name}-${ninth(behindOf(el))}`);
  if ((words || field) && !ICONS.test(style.fontFamily) && !/\b(material-icons|material-symbols)/.test(el.className)) {
    const size = parseFloat(style.fontSize);
    if (style.fontWeight !== around?.fontWeight) marks.push(`w-${Math.round(Number(style.fontWeight) / 100) * 100}`);
    if (!JOINED.test(el.textContent.slice(0, 80)) && parseFloat(style.letterSpacing) > .5 !== true) marks.push("g");
    // Inside of letters that we made larger, a size may be its own or a share of ours.
    const ours = around?.fontSize === style.fontSize;
    if (around && around.fontSize !== undefined && !ours) throw UNSURE;
    // Smaller ones are hidden on purpose.
    if (size >= 6 && !ours) marks.push(`s-${Math.round(size * 2)}-${style.lineHeight === "normal" ? "n" : Math.round(parseFloat(style.lineHeight))}`);
    if (words && (LINES.has(el.tagName) || amount(el) > 160) && amount(el) > 80) marks.push("l");
  }
  return marks;
}
// An icon that is a hole in a colored box: the box has the color of letters.
RULES.m = (name, base) => RULES.c(name, base).replace(/^color/, "background-color").replace("; text-shadow: none", "");

/* ---------- what to read, and when ---------- */

const whole = new Set(); // with everything inside
const alone = new Set();
const homes = new Set(); // the document and shadow roots that have the rules
let timer, due = 0, active = false;
let last = 0; // what the last reading of a part has cost
let wholeAt = 0; // the whole page is not read again before

const observer = new MutationObserver((records) => {
  for (const { type, target, attributeName, addedNodes } of records) {
    if (type === "childList") {
      // New rules of the page can change everything.
      if ([...addedNodes].some((n) => /^(STYLE|LINK)$/.test(n.nodeName))) whole.add(document.documentElement);
      if (target instanceof Element && [...addedNodes].some((n) => n.nodeType === Node.TEXT_NODE && /\S/.test(n.data))) alone.add(target);
      for (const n of addedNodes) if (n instanceof Element) whole.add(n);
    } else if (attributeName === "style") {
      // Whatever only moves is of no interest.
      const said = target.style?.cssText.match(/(?:color|background|font|border|line-height|fill|stroke|display)[^;]*/g)?.join() ?? "";
      if ((styles.get(target) ?? "") !== said) { styles.set(target, said); whole.add(target); }
    } else whole.add(target);
  }
  if (whole.size || alone.size) soon();
});
const styles = new WeakMap();
const WATCHED = { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "src", "color", "bgcolor", "disabled", "aria-selected", "aria-expanded", "hidden", "open", "theme", "data-theme", "data-color-mode"] };

/** The page may throw our rules out together with its own. */
function settle(home) {
  const sheets = home.adoptedStyleSheets;
  if (!sheets.includes(main)) home.adoptedStyleSheets = [...sheets, main, still];
  if (homes.has(home)) return;
  homes.add(home);
  observer.observe(home, WATCHED);
}

/**
 * A page that changes all the time must not keep the computer busy: reading takes a tenth of the time at most. The whole
 * page and its parts are counted apart, or a small thing would have to wait as long as the whole.
 */
const pause = (cost) => performance.now() + Math.min(2000, Math.max(50, cost * 10));
function soon(unfinished = false) {
  if (document.hidden) return;
  const now = performance.now();
  const all = whole.has(document.documentElement);
  const parts = whole.size + alone.size > (all ? 1 : 0);
  const at = unfinished ? now + 20 : Math.min(all ? Math.max(wholeAt, now + 50) : Infinity, parts ? pause(last) : Infinity);
  if (timer && due <= at) return;
  clearTimeout(timer);
  due = at;
  timer = setTimeout(read, at - now);
}

function gather() {
  const found = new Set();
  const editing = (el) => el.isContentEditable;
  function walk(el) {
    if (found.size >= AT_ONCE) return void whole.add(el);
    if (SKIP.has(el.tagName?.toUpperCase())) return;
    const own = el.isConnected;
    if (!own) return;
    if (editing(el)) {
      // Marks inside would go along with what is being written.
      let root = el;
      while (root.parentElement?.isContentEditable) root = root.parentElement;
      edited.add(root);
      return;
    }
    found.add(el);
    const inside = el.shadowRoot ?? (el.tagName.includes("-") ? chrome.dom?.openOrClosedShadowRoot(el) : null);
    if (inside) { settle(inside); for (const e of inside.children) walk(e); }
    for (const e of el.children) walk(e);
  }
  const edited = new Set();
  const [all, one] = [[...whole], [...alone]];
  whole.clear();
  alone.clear();
  for (const el of all) if (!found.has(el)) walk(el);
  for (const el of one) if (el.isConnected && !SKIP.has(el.tagName?.toUpperCase()) && !(el instanceof HTMLElement && editing(el))) found.add(el);
  return { found, edited };
}

let total = 0; // elements of the page when it was read as a whole
/** Whether the page looks different since it was read: every eighth element tells. */
const sample = () => [...document.body.querySelectorAll("*")].filter((el, i) => i % 8 === 0 && !SKIP.has(el.tagName.toUpperCase()) && el.hasAttribute(MARK) && !(el instanceof HTMLElement && el.isContentEditable));

function read() {
  timer = undefined;
  if (!active || !document.body) return;
  if (!alive()) return leave();
  const began = performance.now();
  for (const home of homes) { if (home.isConnected) settle(home); else homes.delete(home); }
  if (whole.delete(document.body)) whole.add(document.documentElement);
  const later = began < wholeAt && whole.size + alone.size > 1 && whole.delete(document.documentElement);
  if (whole.has(document.documentElement) && total > HUGE && document.readyState === "complete") {
    const some = sample();
    if (thorough(some).every(([el, marks]) => el.getAttribute(MARK) === textOf(marks))) whole.delete(document.documentElement);
  }
  const again = whole.has(document.documentElement);
  if (again) total = 0;
  const { found, edited } = gather();
  const large = again || unread;
  if (large) total += found.size;
  unread = large && whole.size > 0;
  if (later) whole.add(document.documentElement);
  for (const [el, marks] of (!large && found.size <= FEW && page !== undefined && quick(found)) || thorough(found)) put(el, marks);
  for (const el of found) if (el.hasAttribute(STILL)) stilled.push(el);
  for (const el of edited) put(el, ["e"]);
  if (stilled.length) {
    // The browser has to take note of our look before transitions are allowed again.
    void getComputedStyle(stilled[0]).color;
    for (const el of stilled) el.removeAttribute(STILL);
    stilled = [];
  }
  if (!document.documentElement.hasAttribute(MARK)) put(document.documentElement, []);
  if (large) wholeAt = pause(performance.now() - began); else last = performance.now() - began;
  if (whole.size || alone.size) soon(unread);
}
let unread = false; // a reading of the whole page has not come to its end
let stilled = [];

/** Reads a few elements while our rules stay on, or gives null when that cannot tell. */
function quick(found) {
  measureAll(found);
  for (const el of found) if (el.hasAttribute(MARK)) { el.setAttribute(STILL, ""); el.removeAttribute(MARK); }
  behind = new WeakMap();
  given = new WeakMap();
  part = found;
  try { return [...found].map((el) => [el, marksOf(el)]); } catch (e) { if (e !== UNSURE) throw e; return null; } finally { part = null; }
}

function measureAll(found) {
  sizes = new WeakMap();
  for (const el of found) measure(el);
}

/** Reads elements while our rules are off everywhere. */
function thorough(found) {
  measureAll(found);
  still.disabled = false;
  main.disabled = true;
  try {
    behind = new WeakMap();
    page = pageLightness();
    return [...found].map((el) => [el, marksOf(el)]);
  } finally {
    main.disabled = false;
    void getComputedStyle(document.documentElement).color;
    still.disabled = true;
  }
}
const textOf = (marks) => marks.map((m) => (m === "e" ? m : use(m))).join(" ");
function put(el, marks) {
  const text = textOf(marks);
  if (el.getAttribute(MARK) === text) return;
  if (!text && el !== document.documentElement) el.removeAttribute(MARK); else el.setAttribute(MARK, text);
}

/* ---------- on and off ---------- */

const frameTops = location.ancestorOrigins;
const site = frameTops.length ? URL.parse(frameTops[frameTops.length - 1])?.hostname : location.hostname;
const loaded = (e) => { if (/^(LINK|STYLE)$/.test(e.target.nodeName)) { whole.add(document.documentElement); soon(); } else if (e.target.nodeName === "IMG" && !e.target.hasAttribute(MARK) && e.target.offsetWidth > 40 && !JPEG.test(e.target.currentSrc)) { alone.add(e.target); soon(); } };
const begun = () => { whole.add(document.documentElement); if (active) { clearTimeout(timer); wholeAt = 0; read(); } };
const seen = () => { if (!document.hidden && (whole.size || alone.size)) soon(); };

function begin() {
  if (active) return;
  active = true;
  settle(document);
  document.addEventListener("load", loaded, true);
  document.addEventListener("visibilitychange", seen);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begun, { once: true });
  whole.add(document.documentElement);
  // A tab in the background is read once as well, so that it is ready when somebody comes to it.
  timer = setTimeout(read, document.readyState === "loading" ? 150 : 0);
}

function end() {
  if (!active) return;
  active = false;
  clearTimeout(timer);
  timer = undefined;
  observer.disconnect();
  document.removeEventListener("load", loaded, true);
  document.removeEventListener("visibilitychange", seen);
  document.removeEventListener("DOMContentLoaded", begun);
  for (const home of homes) {
    home.adoptedStyleSheets = home.adoptedStyleSheets.filter((s) => s !== main && s !== still);
    for (const el of home.querySelectorAll(`[${MARK}], [${STILL}]`)) { el.removeAttribute(MARK); el.removeAttribute(STILL); }
  }
  homes.clear();
  whole.clear();
  alone.clear();
}

let state = {};
function apply(eyes) {
  const before = JSON.stringify(look);
  state = eyes ?? {};
  look = state.now ?? null;
  if (!state.on || !look || state.hidden?.includes(site)) return end();
  if (before !== JSON.stringify(look) || !rules) rebuild();
  begin();
}

/** These are pressed so seldom by pages that nothing is lost. */
function press(e) {
  if (!e.isTrusted || !e.ctrlKey || !e.shiftKey || e.metaKey || e.altKey || !state.on) return;
  const what = { KeyE: "site", KeyR: "clear" }[e.code];
  if (!what) return;
  if (!alive()) return leave();
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!e.repeat) chrome.runtime.sendMessage({ eyes: what }).catch(() => {});
}
addEventListener("keydown", press, true);

const changed = ({ eyes }) => { if (eyes) apply(eyes.newValue); };
/** fnq was loaded anew and has put a new one into this page. */
function leave() {
  end();
  removeEventListener("keydown", press, true);
}
globalThis.fnqEyes = { alive, leave };
chrome.storage.local.get("eyes").then(({ eyes }) => apply(eyes));
chrome.storage.local.onChanged.addListener(changed);
})();
