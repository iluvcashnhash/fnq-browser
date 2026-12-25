/**
 * Pointing at a block of a page and choosing what becomes of it. Runs only while the owner does this. Everything lies in a
 * closed shadow root over a shield that takes all clicks, so the page neither gets them nor can press a button here.
 */
(() => {
if (globalThis.fnqPoint?.()) return;
const [R, P] = [globalThis.fnqReshape, globalThis.fnqPrint];
let over = false;
let finished = false; // only the word that a rule is kept still stands there
globalThis.fnqPoint = () => { if (finished) leave(false); return !over; };

const t = (name, ...values) => chrome.i18n.getMessage(name, values.map(String));
// The pictures of icons/ui.svg. A page would have to be let into fnq's files to show them from there.
const SHAPES = {
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  left: '<path d="m14 7-5 5 5 5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.500 12h13"/>',
  eye: '<path d="M3.5 12S6.5 6.5 12 6.5 20.5 12 20.5 12 17.5 17.5 12 17.5 3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.5"/>',
  mute: '<path d="M4.500 10v4h3l4.500 4V6l-4.500 4zM16 10l4 4M20 10l-4 4"/>',
  trash: '<path d="M5 7.5h14M9.5 7.5V6A1.5 1.5 0 0 1 11 4.5h2A1.5 1.5 0 0 1 14.5 6v1.5M7 7.5l.8 10.2A2 2 0 0 0 9.8 19.5h4.4a2 2 0 0 0 2-1.8L17 7.5"/>',
  grid: '<path d="M7 7h.01M12 7h.01M17 7h.01M7 12h.01M12 12h.01M17 12h.01M7 17h.01M12 17h.01M17 17h.01" stroke-width="2.600"/>',
  text: '<path d="M5.500 7.500V5.500h13v2M12 5.500v13M9.500 18.500h5"/>',
  full: '<path d="M9 4.500H6.500a2 2 0 0 0-2 2V9M15 4.500h2.500a2 2 0 0 1 2 2V9M9 19.500H6.500a2 2 0 0 1-2-2V15M15 19.500h2.500a2 2 0 0 0 2-2V15"/>',
  pin: '<path d="M9 4.500h6M10 4.500v5.500l-3 3.500h10L14 10V4.500M12 13.500v6"/>',
  alert: '<path d="M12 5 4.5 18.5h15zM12 10.5v3.5M12 16.3v.01"/>',
  check: '<path d="m6 12.5 4 4 8-9"/>',
};
const CSS = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.shield { position: fixed; inset: 0; cursor: crosshair; }
.shield.still { cursor: default; }
.frame { position: fixed; pointer-events: none; border: 2px solid #aab6ff; border-radius: 6px; background: rgb(110 130 255 / .16); box-shadow: 0 0 0 1px rgb(13 16 33 / .55); }
.frame b { position: absolute; left: -2px; bottom: 100%; max-width: 320px; overflow: hidden; text-overflow: ellipsis; margin-bottom: 4px; padding: 2px 8px; border-radius: 7px; background: #1c2140; color: #e8eaf7; font: 500 12px/1.4 system-ui, sans-serif; white-space: nowrap; }
.frame.low b { bottom: auto; top: 4px; left: 4px; margin: 0; }
.card { position: fixed; width: 304px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow-y: auto; padding: 8px; border: 1px solid #3a4270; border-radius: 18px; background: #1c2140; color: #e8eaf7; font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 16px 48px rgb(3 4 14 / .55); cursor: default; }
.hint { left: 50%; bottom: 20px; translate: -50% 0; width: max-content; display: flex; align-items: center; gap: 12px; padding: 6px 6px 6px 16px; }
.hint span { min-width: 0; }
kbd { display: inline-block; min-width: 20px; padding: 0 5px; border: 1px solid #3a4270; border-radius: 6px; background: #151930; font: inherit; font-size: 12px; text-align: center; }
header { display: flex; align-items: center; gap: 2px; padding: 0 0 4px 8px; }
h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 14px/1.4 system-ui, sans-serif; }
button { display: flex; align-items: center; gap: 10px; min-height: 36px; margin: 0; padding: 6px 10px; border: 0; border-radius: 10px; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
button:hover { background: #2b335f; }
button:focus-visible { outline: 2px solid #aab6ff; outline-offset: -2px; }
button:disabled { opacity: .4; cursor: default; }
svg { flex: none; width: 19px; height: 19px; fill: none; stroke: #aab6ff; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.square { width: 34px; min-height: 34px; padding: 0; justify-content: center; }
.square svg { stroke: #a4a9c8; }
.act { width: 100%; }
.act span { flex: 1; }
.act small { color: #a4a9c8; font-size: 13px; font-variant-numeric: tabular-nums; }
.pair { display: flex; align-items: center; padding-inline-start: 10px; gap: 2px; min-height: 36px; }
.pair svg { margin-inline-end: 10px; }
.pair span { flex: 1; }
.pair .square svg { margin: 0; }
output { min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; }
hr { margin: 6px 8px; border: 0; border-top: 1px solid #3a4270; }
p { margin: 0; padding: 4px 10px; }
.soft { color: #a4a9c8; font-size: 13px; }
.warn { display: flex; gap: 8px; margin: 6px 2px; padding: 8px 10px; border-radius: 12px; background: #3a2a2e; color: #ffd0cb; font-size: 13px; }
.warn svg { stroke: #ffa8a0; }
fieldset { margin: 6px 0; padding: 0; border: 0; }
label { display: flex; align-items: center; gap: 10px; min-height: 32px; padding: 4px 10px; border-radius: 10px; cursor: pointer; }
label:hover { background: #2b335f; }
label span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
input { flex: none; margin: 0 2px; accent-color: #aab6ff; }
.end { display: flex; gap: 8px; padding: 4px 2px 2px; }
.end button { flex: 1; justify-content: center; text-align: center; border: 1px solid #3a4270; font-weight: 500; }
.end .main { border-color: transparent; background: #e8eaf7; color: #0d1021; }
.end .main:hover { background: #fff; }
`;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}
const icon = (name) => document.importNode(new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`, "image/svg+xml").documentElement, true);
/** What each button does. Clicks are caught before the page can hear them, so they never come to the button itself. */
const runs = new WeakMap();
const button = (props, run, ...children) => { const node = el("button", { type: "button", ...props }, ...children); runs.set(node, run); return node; };
const square = (picture, label, run, more = {}) => button({ className: "square", title: label, ariaLabel: label, ...more }, run, icon(picture));

const host = document.createElement("fnq-reshape");
host.style.cssText = "all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; z-index: 2147483647 !important;";
const root = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(CSS);
root.adoptedStyleSheets = [sheet];
const shield = el("div", { className: "shield" });
const frames = el("div");
const place = el("div");
root.append(shield, frames, place);

/* ---------- finding what the pointer means ---------- */

let kind = "/"; // of this page
let again = null; // a rule that gets a new block
let chain = []; // from the smallest block under the pointer to the widest
let at = 0;
let wide = false; // the owner has made it wider or narrower
let locked = null; // the block that was clicked
let shown = []; // what is framed
let pointer = null;

const box = (e) => e.getBoundingClientRect();
const size = (e) => { const { width, height } = box(e); return width * height; };
const parentOf = (e) => e.parentElement ?? (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
function under(x, y) {
  let found = document.elementsFromPoint(x, y).find((e) => !e.localName.startsWith("fnq-"));
  for (let inner = found && P.shadow(found); inner; inner = P.shadow(found)) {
    // It also names what lies outside of this tree, such as the shield.
    const next = inner.elementsFromPoint(x, y).find((e) => e.getRootNode() === inner);
    if (!next) break;
    found = next;
  }
  return found;
}
/** Blocks around an element. Of those with the same outline only the outermost, or an empty box would stay behind. */
function blocks(leaf) {
  const out = [];
  for (let e = leaf; e && e !== document.body && e !== document.documentElement; e = parentOf(e)) {
    if (e instanceof SVGElement && !(e instanceof SVGSVGElement)) continue;
    const { left, top, width, height } = box(e);
    if (width < 12 || height < 10 || getComputedStyle(e).display === "contents") continue;
    const last = out.at(-1);
    const same = last && [left - last.left, top - last.top, width - last.width, height - last.height].every((d) => Math.abs(d) < 3);
    if (same && e.getRootNode() === last.e.getRootNode()) out.pop();
    out.push({ e, left, top, width, height });
  }
  return out.map(({ e }) => e);
}
function aim() {
  if (locked || !pointer) return;
  const leaf = under(pointer.x, pointer.y);
  if (!leaf || (wide && chain[at]?.contains(leaf))) return;
  wide = false;
  chain = blocks(leaf);
  at = Math.max(0, chain.findIndex((e) => { const { width, height } = box(e); return width * height >= 4000 && getComputedStyle(e).display !== "inline"; }));
  // A line of a list is rarely meant, but the block with a heading of its own around it.
  const titled = chain.findIndex((e, i) => i >= at && e.querySelector(P.HEADINGS));
  if (titled > at && size(chain[titled]) < innerWidth * innerHeight * .3) at = titled;
  frame(chain[at] ? [chain[at]] : []);
}
function widen(by) {
  if (!chain.length) return;
  at = Math.max(0, Math.min(chain.length - 1, at + by));
  wide = true;
  frame([chain[at]]);
  if (locked) choose(chain[at]);
}

const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
/** How a person would call the block. */
const called = (e, print) => short(print?.title?.text || P.clean(e.getAttribute("aria-label") || e.querySelector(P.HEADINGS)?.textContent.slice(0, 200) || e.innerText?.slice(0, 200) || e.getAttribute("alt") || "") || t("reshapeBlock"), 60);

function frame(list) {
  shown = list.slice(0, 80);
  frames.replaceChildren(...shown.map((e, i) => el("div", { className: "frame" }, i === 0 && !locked ? el("b", {}, called(e)) : null)));
}
/** The page may scroll and move. */
function follow() {
  if (over) return;
  for (const [i, e] of shown.entries()) {
    const { left, top, width, height } = box(e);
    const node = frames.children[i];
    if (!node) continue;
    Object.assign(node.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    node.hidden = !width || !height;
    node.classList.toggle("low", top < 26);
  }
  requestAnimationFrame(follow);
}

/* ---------- what a rule would take away ---------- */

const visible = (e) => { const { width, height } = box(e); return width > 0 && height > 0 && e.checkVisibility({ visibilityProperty: true }); };
const says = (e) => `${e.textContent.slice(0, 80)} ${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("href") ?? ""} ${e.id}`;
/** What a site may offer at a single place only. */
const NEEDED = {
  reshapeOnlyMenu: () => [...document.querySelectorAll("nav,[role=navigation],[role=menubar],[aria-haspopup=menu],button[aria-label*=menu i],button[aria-label*=меню i]")],
  reshapeOnlyLogin: () => [...document.querySelectorAll("input[type=password]"), ...[...document.querySelectorAll("a[href],button,[role=button]")].filter((e) => /\b(log[ -]?in|sign[ -]?in|signin|login)\b|войти|(?<!\p{L})вход(?!\p{L})|личный кабинет/iu.test(says(e)))],
  reshapeOnlyCookies: () => [...document.querySelectorAll("button,[role=button],input[type=submit]")].filter((e) => { for (let a = e, i = 0; a && a !== document.body && i < 6; i++, a = a.parentElement) if (a.textContent.length < 3000 && /cookie|куки|gdpr/i.test(a.textContent)) return true; return false; }),
};
function dangers(list) {
  const out = [];
  const text = (e) => e.innerText?.length ?? 0;
  const sum = (f) => list.reduce((n, e) => n + f(e), 0);
  const page = document.documentElement;
  if (sum(size) > page.scrollWidth * page.scrollHeight * .5 || sum(text) > Math.max(200, text(document.body)) * .6) out.push("reshapeMost");
  const inside = (e) => list.some((block) => block.contains(e));
  for (const [key, find] of Object.entries(NEEDED)) {
    const all = find().filter(visible);
    if (all.length && all.every(inside)) out.push(key);
  }
  return out;
}

/* ---------- the card ---------- */

let anchor = null;
function card(className, ...children) {
  const node = el("div", { className: `card ${className}`, role: "dialog", ariaLabel: t("reshape") }, ...children);
  place.replaceChildren(node);
  if (className) return node;
  const { offsetWidth: w, offsetHeight: h } = node;
  // Next to the block if there is room, or else at the pointer.
  const { left, right, top } = anchor.rect;
  const x = right + w + 20 < innerWidth ? right + 10 : left - w - 20 > 0 ? left - w - 10 : anchor.x + 14;
  node.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
  node.style.top = `${Math.max(8, Math.min(Math.max(top, anchor.y - 60), innerHeight - h - 8))}px`;
  return node;
}
function hint() {
  const keys = t("reshapeHint", "\u0001", "\u0002", "\u0003").split(/([\u0001-\u0003])/).map((part) => ({ "\u0001": el("kbd", {}, "↑"), "\u0002": el("kbd", {}, "↓"), "\u0003": el("kbd", {}, "Esc") })[part] ?? part);
  card("hint", el("span", {}, ...keys), square("close", t("close"), () => leave()));
}
function free() {
  R.preview(null);
  locked = null;
  wide = false;
  shield.classList.remove("still");
  hint();
  frame([]);
  aim();
}

const print = { one: null, many: null };
/** How many blocks a print hits, without changing anything that can be seen. */
function hits(signs) { const list = R.preview({ reach: { kind: "site" }, change: { kind: "dim" }, print: signs, without: again?.id }); R.preview(null); return list; }

function choose(e) {
  R.preview(null);
  locked = e;
  shield.classList.add("still");
  [print.one, print.many] = [P.take(e), P.takeMany(e)];
  frame([e]);
  if (again) return offer(again.change, again.print.many);
  const like = hits(print.many);
  const act = (picture, label, run, count) => button({ className: "act" }, run, icon(picture), el("span", {}, t(label)), count ? el("small", {}, String(count)) : null);
  card("", el("header", {}, el("h2", {}, called(e, print.one)),
    square("minus", t("reshapeNarrower"), () => widen(-1), { disabled: at === 0 }), square("plus", t("reshapeWider"), () => widen(1), { disabled: at === chain.length - 1 }), square("close", t("close"), free)),
  act("mute", "reshapeHide", () => offer({ kind: "hide" }, false)),
  like.length > 1 && like.includes(e) ? act("grid", "reshapeHideLike", () => offer({ kind: "hide" }, true), like.length) : null,
  el("hr"),
  el("div", { className: "pair" }, icon("text"), el("span", {}, t("reshapeText")), square("minus", t("reshapeSmaller"), () => offer({ kind: "size", percent: 90 }, false)), square("plus", t("reshapeLarger"), () => offer({ kind: "size", percent: 110 }, false))),
  act("full", "reshapeWide", () => offer({ kind: "wide" }, false)),
  act("pin", "reshapePin", () => offer({ kind: "pin" }, false)),
  act("eye", "reshapeDim", () => offer({ kind: "dim" }, false))).querySelector(".act").focus({ preventScroll: true });
}

/** Parts of an address that only tell where a visitor comes from. */
const TRACE = /^(utm_.*|fbclid|gclid|yclid|ymclid|ref|ref_src|from|si|feature|pp|t|igsh)$/i;
const page = () => ({ kind: "page", path: location.pathname, query: Object.fromEntries([...new URLSearchParams(location.search)].filter(([key]) => !TRACE.test(key)).slice(0, 12)) });
const verb = { hide: "reshapeHide", size: "reshapeText", wide: "reshapeWide", pin: "reshapePin", dim: "reshapeDim" };

let current = null;
/** Shows a change on the page, and asks whether it shall stay. */
function offer(change, many, reach = again?.reach ?? { kind: "site" }) {
  const e = locked;
  const signs = many ? print.many : print.one;
  const list = hits(signs);
  const bad = change.kind === "hide" ? dangers(list) : [];
  const before = change.kind === "wide" ? box(e).width : 0;
  R.preview({ reach, change, print: signs, without: again?.id });
  const useless = change.kind === "wide" && box(e).width < before * 1.03;
  frame(change.kind === "hide" ? [] : list);
  current = { change, many, reach, print: signs, name: many && signs.link ? signs.link.start : called(e, signs), hit: list.length > 0 };
  const reaches = [[{ kind: "site" }, t("reshapeSite", location.hostname.replace(/^www\./, ""))],
    ...(kind.includes("*") ? [[{ kind: "like", path: kind }, t("reshapeKind", kind.replaceAll("*", "…"))]] : []), [page(), t("reshapePage")]];
  const resize = (by) => offer({ kind: "size", percent: change.percent + by }, many, current.reach);
  card("", el("header", {}, square("left", t("back"), back), el("h2", {}, t(many ? "reshapeHideLike" : verb[change.kind]))),
    change.kind === "size" ? el("div", { className: "pair" }, icon("text"), el("span", {}, t("reshapeText")), square("minus", t("reshapeSmaller"), () => resize(-10), { disabled: change.percent <= 50 }), el("output", {}, `${change.percent}%`), square("plus", t("reshapeLarger"), () => resize(10), { disabled: change.percent >= 200 })) : null,
    el("p", { role: "status", className: "count" }, list.length ? t("reshapeHits", list.length) : t("reshapeNoHits")),
    useless ? el("p", { className: "soft" }, t("reshapeNoRoom")) : null,
    signs.n ? el("p", { className: "soft" }, t("reshapeByPlace")) : null,
    ...bad.map((key) => el("div", { className: "warn", role: "alert" }, icon("alert"), t(key))),
    el("fieldset", { ariaLabel: t("reshapeWhere") }, ...reaches.map(([value, label]) => el("label", { title: label }, el("input", { type: "radio", name: "reach", checked: value.kind === reach.kind, onchange: () => { current.reach = value; } }), el("span", {}, label)))),
    el("div", { className: "end" }, button({}, back, t("cancel")), button({ className: bad.length ? "" : "main", disabled: !list.length }, keep, t(bad.length ? "reshapeKeepAnyway" : "reshapeKeep"))))
    .querySelector(bad.length ? ".end button" : ".end button:last-child").focus({ preventScroll: true });
}
function back() {
  current = null;
  if (again) free(); else choose(locked);
}

let busy = false;
async function ask(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer || answer.error) throw Object.assign(new Error("refused"), { code: answer?.error?.code });
  return answer;
}
async function keep() {
  if (busy || !current?.hit) return;
  busy = true;
  const { change, reach, name, print: signs } = current;
  try {
    await ask({ reshape: "keep", rule: { change, reach, name: P.clean(name).slice(0, 80), at: kind, print: signs } });
    done(again ? null : t("undo"));
  } catch (e) {
    card("hint", el("span", { role: "alert" }, t(`error_${e.code}`) || t("reshapeFailed")), square("close", t("close"), () => leave()));
    R.preview(null);
    current = null;
    locked = null;
  } finally { busy = false; }
}
/** The page can be used again at once. The way back stays for a while. */
function done(undo) {
  finished = true;
  current = null;
  locked = null;
  chain = [];
  frame([]);
  shield.remove();
  host.style.setProperty("pointer-events", "none", "important");
  const box = card("hint", icon("check"), el("span", { role: "status" }, t("reshapeKept")),
    undo ? button({}, async () => { try { await ask({ reshape: "undo" }); } finally { leave(); } }, undo) : null,
    button({}, more, t("reshapeMore")), square("close", t("close"), () => leave()));
  box.style.pointerEvents = "auto";
  timer = setTimeout(() => leave(), 8000);
}
let timer;
function more() {
  clearTimeout(timer);
  finished = false;
  again = null;
  host.style.removeProperty("pointer-events");
  root.prepend(shield);
  free();
}

/* ---------- keys and the pointer ---------- */

let wheel = 0;
const own = {
  pointermove: (e, inner) => { pointer = { x: e.clientX, y: e.clientY }; if (!place.contains(inner)) requestAnimationFrame(aim); },
  click(e, inner) {
    if (place.contains(inner)) { const node = inner.closest("button"); if (node && !node.disabled) runs.get(node)?.(); return; }
    if (!shield.isConnected) return;
    if (locked) return current ? undefined : free();
    pointer = { x: e.clientX, y: e.clientY };
    aim();
    if (!chain[at]) return;
    anchor = { x: e.clientX, y: e.clientY, rect: box(chain[at]) };
    choose(chain[at]);
  },
  wheel(e, inner) {
    if (place.contains(inner)) return;
    if (!e.altKey) { scroll(e); return; }
    e.preventDefault();
    wheel += e.deltaY;
    if (Math.abs(wheel) < 30) return;
    if (!current) widen(wheel < 0 ? 1 : -1);
    wheel = 0;
  },
  contextmenu: (e) => e.preventDefault(),
};
/**
 * Caught at the window, before the page hears of it: a menu that is open would close at a click next to it. From here one
 * cannot see into the closed tree, so the element is looked up. A click from the keyboard has no place.
 */
function onPointer(e) {
  if (e.target !== host || over) return;
  e.stopImmediatePropagation();
  if (!e.isTrusted) return;
  own[e.type]?.(e, e.type === "click" && e.detail === 0 ? root.activeElement : root.elementFromPoint(e.clientX, e.clientY));
}
const EVENTS = ["pointermove", "click", "wheel", "contextmenu", "pointerdown", "pointerup", "mousedown", "mouseup", "mousemove", "dblclick", "auxclick", "touchstart", "touchend", "pointerover", "pointerout", "mouseover", "mouseout"];
for (const name of EVENTS) addEventListener(name, onPointer, { capture: true, passive: false });
/** Many sites scroll a box and not the page. The shield lies over it, so it is moved from here. */
function scroll(e) {
  if (document.documentElement.scrollHeight > innerHeight + 1 && getComputedStyle(document.documentElement).overflowY !== "hidden") return;
  for (let a = under(e.clientX, e.clientY); a; a = parentOf(a)) if (a.scrollHeight > a.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(a).overflowY)) return a.scrollBy(e.deltaX, e.deltaY);
}
function onKey(e) {
  if (!e.isTrusted || over) return;
  const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
  const mine = e.key === "Escape" || (step && !current && shield.isConnected && root.activeElement?.type !== "radio");
  if (!mine && !(shield.isConnected && ["Enter", " ", "Tab"].includes(e.key))) return;
  e.stopImmediatePropagation();
  if (!mine) return;
  e.preventDefault();
  if (e.type !== "keydown") return;
  if (step) return widen(step);
  if (current) back(); else if (locked) free(); else leave();
}
addEventListener("keydown", onKey, true);
addEventListener("keyup", onKey, true);

function onMessage(message, sender, respond) {
  if (sender.id !== chrome.runtime.id || !message?.reshapePoint) return;
  respond(true);
  if (message.reshapePoint === "stop") leave();
}
chrome.runtime.onMessage.addListener(onMessage);

/** Not told to fnq when a new start follows at once. */
function leave(tell = true) {
  if (over) return;
  over = true;
  clearTimeout(timer);
  if (locked || current) R.preview(null);
  host.remove();
  for (const name of EVENTS) removeEventListener(name, onPointer, { capture: true });
  removeEventListener("keydown", onKey, true);
  removeEventListener("keyup", onKey, true);
  if (!chrome.runtime?.id) return;
  chrome.runtime.onMessage.removeListener(onMessage);
  if (tell) chrome.runtime.sendMessage({ reshape: "left" }).catch(() => {});
}

ask({ reshape: "point" }).then((answer) => {
  ({ again, kind } = answer);
  R.style(answer.css);
  // Everything outside a modal dialog is covered and cannot be clicked.
  ([...document.querySelectorAll("dialog:modal")].at(-1) ?? document.documentElement).append(host);
  host.popover = "manual";
  host.showPopover();
  hint();
  follow();
}, () => leave());
})();
