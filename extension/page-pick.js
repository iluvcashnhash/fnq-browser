/**
 * Lets the owner point at a piece of a page. Put into the page only after a click in fnq, and gone when it is done.
 * It covers the page meanwhile, so that no click reaches the site. Needs page-parts.js and page-piece.js.
 */
(() => {
globalThis.fnqPick?.(); // an earlier one that was left open
if (!(document.documentElement instanceof HTMLElement)) return;
const { text, above, visible } = globalThis.fnqParts;
const { describe, entryOf } = globalThis.fnqPiece;
const t = (name, ...values) => chrome.i18n.getMessage(name, values);
const CSS = `
:host { all: initial; position: fixed; inset: 0; width: 100%; height: 100%; margin: 0; padding: 0; border: 0; background: none; cursor: crosshair; }
* { box-sizing: border-box; }
.frame { position: fixed; border: 2px solid #aab6ff; border-radius: 6px; background: rgb(170 182 255 / .16); box-shadow: 0 0 0 1px rgb(13 16 33 / .6); pointer-events: none; }
.frame.set { background: rgb(170 182 255 / .24); }
.cover { position: fixed; inset: 0; }
.bar { position: fixed; left: 50%; bottom: 20px; translate: -50% 0; display: grid; gap: 8px; width: max-content; max-width: min(560px, calc(100vw - 24px)); padding: 12px; border: 1px solid #3a4270; border-radius: 18px; background: #1c2140; color: #e8eaf7; font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 16px 48px rgb(3 4 14 / .55); cursor: default; }
.bar.up { bottom: auto; top: 20px; }
p { margin: 0; padding: 0 4px; }
.what { font-weight: 600; max-height: 4.4em; overflow: hidden; overflow-wrap: anywhere; }
.soft { color: #9ba2c6; }
.bad { color: #ffa8a0; }
.row { display: flex; flex-wrap: wrap; gap: 6px; }
button { min-height: 34px; padding: 5px 13px; border: 1px solid #3a4270; border-radius: 12px; background: none; color: inherit; font: inherit; font-weight: 500; cursor: pointer; }
button:hover { background: #2b335f; }
button:focus-visible { outline: 2px solid #aab6ff; outline-offset: 2px; }
button:disabled { opacity: .4; pointer-events: none; }
.main { background: #e8eaf7; border-color: transparent; color: #0d1021; }
.main:hover { background: #fff; }
.last { margin-left: auto; }
[hidden] { display: none !important; }
`;

let [chosen, over, trail, done] = [null, null, [], false];
const make = (tag, props, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
/** A page can call click() on what it finds, but only a person makes a trusted click. */
const button = (name, run, more = {}) => make("button", { type: "button", ...more, onclick: (e) => { if (e.isTrusted) run(); } }, t(name));

const host = document.createElement("fnq-pick");
const root = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(CSS);
root.adoptedStyleSheets = [sheet];
const frame = make("div", { className: "frame", hidden: true });
const what = make("p", { className: "what", hidden: true });
const hint = make("p", { className: "soft" }, t("pickHint"));
hint.setAttribute("role", "status");
const wider = button("pickWider", () => step(1));
const narrower = button("pickNarrower", () => step(-1));
const list = button("pickList", () => choose(listAround(chosen)));
const take = button("pickTake", confirm, { className: "main" });
const row = make("div", { className: "row" }, take, wider, narrower, list, button("cancel", leave, { className: "last" }));
const bar = make("div", { className: "bar" }, what, hint, row);
const cover = make("div", { className: "cover" });
cover.addEventListener("pointermove", (e) => { if (!chosen) { over = under(e.clientX, e.clientY); draw(); } });
cover.addEventListener("click", (e) => { if (e.isTrusted) choose(under(e.clientX, e.clientY)); });
root.append(cover, frame, bar);

/* ---------- what lies under the pointer ---------- */

/** The innermost visible element there. One that takes no clicks, such as a size that is sold out, is found as well. */
function under(x, y) {
  let el = document.elementsFromPoint(x, y).find((e) => e !== host);
  for (let on = true; el && on;) {
    on = false;
    for (const child of [...(el.shadowRoot ?? el).children].reverse()) {
      const r = child.getBoundingClientRect();
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && visible(child) && text(child)) { el = child; on = true; break; }
    }
  }
  return el && el !== document.body && el !== document.documentElement ? el : null;
}

function listAround(el) {
  for (let at = el, i = 0; at && at !== document.body && i < 8; at = above(at), i++) if (entryOf(at)) return at;
  return null;
}

function draw() {
  const el = chosen ?? over;
  frame.hidden = !el?.isConnected;
  if (frame.hidden) return;
  const r = el.getBoundingClientRect();
  Object.assign(frame.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
  frame.classList.toggle("set", Boolean(chosen));
  bar.classList.toggle("up", Boolean(chosen) && r.bottom > innerHeight - 170 && r.top > 170);
}

function say(name, bad = false) {
  hint.textContent = t(name);
  hint.className = bad ? "bad" : "soft";
}

function choose(el, keep = false) {
  if (!el) return;
  if (!keep) trail = [];
  chosen = el;
  const line = text(el);
  what.textContent = line.length > 160 ? `${line.slice(0, 160)}…` : line;
  what.hidden = false;
  const around = listAround(el);
  list.hidden = !around || around === el;
  narrower.disabled = !trail.length;
  wider.disabled = !up(el);
  for (const b of [take, wider, narrower]) b.hidden = false;
  say(entryOf(el) ? "pickIsList" : "pickSure");
  draw();
}

/** The next larger element that looks different. */
function up(el) {
  const line = text(el);
  for (let at = above(el); at && at !== document.body && at !== document.documentElement; at = above(at)) if (text(at) !== line) return at;
  return null;
}
function step(by) {
  if (!chosen) return;
  if (by < 0) { const last = trail.pop(); if (last) choose(last, true); return; }
  const next = up(chosen);
  if (next) { trail.push(chosen); choose(next, true); }
}

async function confirm() {
  if (!chosen) return;
  const ways = describe(chosen);
  if (!Object.keys(ways).length) return say(text(chosen) ? "pickUnclear" : "pickEmpty", true);
  take.disabled = true;
  const ok = await chrome.runtime.sendMessage({ watch: "picked", ways, title: document.title, url: location.href }).catch(() => null);
  if (ok?.ok) return leave();
  take.disabled = false;
  say("pickFailed", true);
}

/* ---------- events ---------- */

const onKey = (e) => {
  // A button of the bar that has the focus takes Enter itself.
  const act = { Escape: leave, ArrowUp: () => step(1), ArrowDown: () => step(-1), Enter: root.activeElement ? null : confirm }[e.key];
  if (!act || !e.isTrusted) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  act();
};
/** Nothing of what happens here goes on to the site. */
const stop = (e) => e.stopPropagation();
const quiet = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu"];

function leave() {
  if (done) return;
  done = true;
  removeEventListener("keydown", onKey, { capture: true });
  removeEventListener("scroll", draw, { capture: true });
  removeEventListener("resize", draw);
  host.remove();
  if (globalThis.fnqPick === leave) delete globalThis.fnqPick;
}

for (const b of [take, wider, narrower, list]) b.hidden = true;
addEventListener("keydown", onKey, { capture: true });
addEventListener("scroll", draw, { capture: true, passive: true });
for (const name of quiet) host.addEventListener(name, stop);
addEventListener("resize", draw);
document.documentElement.append(host);
host.popover = "manual";
host.showPopover();
globalThis.fnqPick = leave;
})();
