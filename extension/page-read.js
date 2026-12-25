/**
 * Notices that a page was really read, and marks what is new in it. Runs in web pages, in a world of its own, once the
 * owner has turned it on.
 *
 * It does the same on every page that may be remembered, and fnq never answers whether it knows the page. So a site
 * cannot learn from it that somebody has been here before. Only a click in fnq's panel puts marks into the page.
 * Needs page-parts.js.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqReads?.()) return; // a page can get this file twice
globalThis.fnqReads = alive;
if (!(document.documentElement instanceof HTMLElement)) return;
const { blocks, rangeOf, secretive } = globalThis.fnqParts;

const ENOUGH = 20; // seconds with a person there
const AGAIN = 60; // seconds until it is written down once more
const AWAY = 60_000; // without any sign of the person
const SETTLE = 1_500;
const TRIES = 10;
const SHORT = 600; // characters

const plain = (list) => list.map(({ kind, text }) => ({ kind, text }));
const length = (list) => list.reduce((n, b) => n + b.text.length, 0);
const send = (message) => chrome.runtime.sendMessage({ ...message, url: location.href }).catch(() => { if (!alive()) leave(); });

/** new: nothing asked yet. asking. may: the address is fine. open: the text was sent. shut: nothing leaves this page. */
let [address, stage, since] = ["", "new", 0];
let [shown, tries, counted, told, reach, active, ticks] = [[], 0, 0, 0, 0, 0, 0];

/** Every address starts afresh, also on sites that change pages without loading them. */
function begin() {
  [address, stage, since] = [location.href, "new", Date.now()];
  [shown, tries, counted, told, reach] = [[], 0, 0, 0, 0];
  clear();
}
function shut(why) {
  stage = "shut";
  send({ memory: "left", why });
}

/** The address is judged before any text leaves the page. */
async function ask() {
  stage = "asking";
  const at = address;
  const answer = await send({ memory: "may" });
  if (at === address && stage === "asking") stage = answer?.left === null ? "may" : "shut";
}
/** While a live table is open, the owner's filters and order are in the page, and not what the site says. */
const arranged = () => Boolean(document.querySelector("fnq-table"));
function meet() {
  if (arranged()) return;
  const why = secretive();
  if (why) return shut(why);
  const list = blocks();
  if (length(list) < SHORT) return ++tries < TRIES ? undefined : shut("short");
  [shown, stage] = [list, "open"];
  send({ memory: "here", blocks: plain(list) });
}

/* ---------- reading ---------- */

function further() {
  const all = length(shown);
  let sum = 0;
  let last = 0;
  for (const block of shown) {
    const node = block.pieces.find((p) => p.parentElement?.isConnected);
    if (!node) continue;
    const { top, height } = node.parentElement.getBoundingClientRect();
    sum += block.text.length;
    if (height && top < innerHeight) last = sum;
  }
  reach = Math.max(reach, all ? Math.round(100 * last / all) : 0);
}

function write() {
  if (stage !== "open" || counted < ENOUGH || counted === told || address !== location.href || arranged()) return;
  const why = secretive();
  if (why) return shut(why);
  further();
  send({ memory: "read", title: document.title, lang: document.documentElement.lang, blocks: plain(blocks()), seconds: counted - told, reach });
  told = counted;
}

function tick() {
  if (!alive()) return leave();
  if (address !== location.href) return begin();
  if (document.visibilityState !== "visible" || Date.now() - since < SETTLE) return;
  if (stage === "new") return void ask();
  if (stage === "may") return meet();
  if (stage !== "open" || !document.hasFocus() || Date.now() - active > AWAY) return;
  counted++;
  if (++ticks % 5 === 0) further();
  if (told ? counted - told >= AGAIN : counted >= ENOUGH) write();
}

/* ---------- marks ---------- */

let host = null;
let marks = []; // { block, spans, what }
let front = 0;
let layer;

/** A page that was drawn anew has other nodes with the same words. */
function current(block, at, fresh) {
  if (block.pieces.some((p) => p.isConnected)) return block;
  return fresh().map((b, i) => [b, Math.abs(i - at)]).filter(([b]) => b.text === block.text).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
}

function rects({ block, spans, what }) {
  if (what === "removed") {
    const box = rangeOf(block, 0, block.text.length)?.getBoundingClientRect();
    return box ? [{ left: box.left - 6, top: box.top - 5, width: Math.min(box.width, 90), height: 3, gone: true }] : [];
  }
  return spans.flatMap(([from, to]) => [...(rangeOf(block, from, to)?.getClientRects() ?? [])]).filter((r) => r.width > 1);
}

/** Only shapes, and no words: a page can search the text even of closed elements. */
function draw() {
  if (!host) return;
  if (!host.isConnected) document.documentElement.append(host);
  const zero = host.getBoundingClientRect();
  layer.replaceChildren(...marks.flatMap((mark, i) => rects(mark).slice(0, 200).map((r) => {
    const box = document.createElement("i");
    box.className = `${r.gone ? "gone" : ""}${i === front ? " front" : ""}`;
    Object.assign(box.style, { left: `${r.left - zero.left}px`, top: `${r.top - zero.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    return box;
  })));
}

let waiting = false;
const redraw = () => { if (host && !waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; draw(); }); } };

function mark(list, go) {
  let fresh;
  marks = list.map(({ at, spans, what }) => ({ block: shown[at] && current(shown[at], at, () => (fresh ??= blocks())), spans, what }));
  const target = marks[go]?.block;
  marks = marks.map((m) => (m.block ? m : { ...m, block: { text: "", pieces: [] } }));
  front = go;
  if (!host) {
    host = document.createElement("fnq-marks");
    host.style.cssText = "all: initial !important; position: absolute !important; left: 0 !important; top: 0 !important; width: 0 !important; height: 0 !important; pointer-events: none !important; z-index: 2147483646 !important;";
    const root = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("i { position: absolute; border-radius: 3px; background: rgb(247 199 68 / .26); box-shadow: inset 0 -2px rgb(247 170 40 / .85); } .gone { background: #ff7a70; box-shadow: none; } .front { background: rgb(247 199 68 / .46); outline: 2px solid rgb(247 170 40 / .9); } .gone.front { background: #ff7a70; outline-color: #ff7a70; }");
    root.adoptedStyleSheets = [sheet];
    layer = document.createElement("div");
    root.append(layer);
  }
  if (target) target.pieces.find((p) => p.parentElement?.isConnected)?.parentElement.scrollIntoView({ block: "center" });
  draw();
  return Boolean(target);
}
function clear() {
  host?.remove();
  [host, marks] = [null, []];
}

/* ---------- when ---------- */

const here = (e) => { if (e.isTrusted) active = Date.now(); };
const signs = ["wheel", "touchmove", "keydown", "pointerdown", "pointermove"];
const hidden = () => { if (document.visibilityState === "hidden" && counted - told >= 5) write(); };
const order = (message, sender, answer) => {
  if (sender.id !== chrome.runtime.id || !message?.marks) return;
  if (message.marks === "hide") clear();
  else if (message.url === location.href) answer({ found: mark(message.list, message.go) });
};
for (const name of signs) addEventListener(name, here, { capture: true, passive: true });
addEventListener("scroll", redraw, { capture: true, passive: true });
addEventListener("resize", redraw);
document.addEventListener("visibilitychange", hidden);
chrome.runtime.onMessage.addListener(order);
const [clock, painter] = [setInterval(tick, 1_000), setInterval(redraw, 1_000)];

/** fnq was loaded anew and has put a new script into this page, or was turned off. */
function leave() {
  clear();
  clearInterval(clock);
  clearInterval(painter);
  for (const name of signs) removeEventListener(name, here, { capture: true });
  removeEventListener("scroll", redraw, { capture: true });
  removeEventListener("resize", redraw);
  document.removeEventListener("visibilitychange", hidden);
  if (alive()) chrome.runtime.onMessage.removeListener(order);
  delete globalThis.fnqReads;
}
chrome.storage.local.onChanged.addListener(({ memory }) => { if (memory && !memory.newValue?.on) leave(); });
begin();
})();
