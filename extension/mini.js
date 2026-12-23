/**
 * The small player of a book that is read aloud. It lies over fnq's own pages, and over web pages when the owner has
 * allowed that. There it runs in a world of its own and in a closed box, so the page cannot read which book it is.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqMini?.()) return; // a page can get this file twice
if (!(document.documentElement instanceof HTMLElement) || self !== top) return;
// What an fnq that was loaded anew has left behind here.
for (const old of document.querySelectorAll("fnq-player")) old.remove();
const own = location.protocol === "chrome-extension:";

const t = (name, ...values) => chrome.i18n.getMessage(name, values.map(String)) || name;
// The pictures of icons/ui.svg. A page would have to be let into fnq's files to show them from there.
const SHAPES = {
  pause: '<path d="M9 7v10M15 7v10" stroke-width="2.4"/>',
  resume: '<path d="M9 6.500v11l9-5.500z" fill="currentColor"/>',
  back: '<path d="M18 7v10l-7-5zM7 7v10" />',
  next: '<path d="M6 7v10l7-5zM17 7v10" />',
  chapter: '<path d="M4.500 7v10l6-5zM11.500 7v10l6-5zM20 7v10"/>',
  open: '<path d="M12 7c-2-1.500-4.500-2-8-2v13c3.500 0 6 .5 8 2 2-1.500 4.500-2 8-2V5c-3.500 0-6 .5-8 2zM12 7v13"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};
const CSS = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.box { display: grid; gap: 8px; font: 13px/1.35 system-ui, sans-serif; color: #e8eaf7; width: 232px; padding: 7px; border: 1px solid #3a4270; border-radius: 16px; background: #1c2140; box-shadow: 0 8px 28px rgb(3 4 14 / .5); cursor: grab; user-select: none; touch-action: none; animation: come .15s; }
.box.open { width: 296px; padding: 10px; }
.box.moving { cursor: grabbing; }
@keyframes come { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .box { animation: none; } }
.top { display: flex; align-items: center; gap: 9px; min-width: 0; }
.cover { flex: none; width: 28px; height: 38px; border-radius: 5px; overflow: hidden; background: hsl(var(--hue) 38% 34%); display: grid; place-items: center; color: #fff; font-weight: 600; }
.open .cover { width: 42px; height: 58px; border-radius: 7px; }
canvas { width: 100%; height: 100%; object-fit: cover; display: block; }
.words { flex: 1; min-width: 0; display: grid; gap: 1px; }
.words > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
b { font-weight: 600; }
small { font-size: 12px; color: #aeb5d6; }
.bad { color: #ffb4ad; white-space: normal !important; }
.bar { height: 3px; margin-top: 4px; border-radius: 2px; background: #333b68; }
.bar i { display: block; height: 100%; border-radius: 2px; background: #aab6ff; }
.row { display: flex; align-items: center; gap: 2px; }
.row .space { flex: 1; }
button { display: grid; place-items: center; width: 34px; height: 34px; flex: none; margin: 0; padding: 0; border: 0; border-radius: 11px; background: none; color: inherit; font: inherit; cursor: pointer; }
button:hover { background: #2b335f; }
button:disabled { opacity: .35; cursor: default; background: none; }
button:focus-visible, select:focus-visible { outline: 2px solid #aab6ff; outline-offset: 1px; }
.toggle { border-radius: 50%; background: #e8eaf7; color: #151930; }
.toggle:hover { background: #fff; }
svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
label { display: grid; flex: 1; min-width: 0; gap: 2px; color: #aeb5d6; font-size: 11px; }
select { width: 100%; height: 30px; margin: 0; padding: 0 6px; border: 1px solid #3a4270; border-radius: 9px; background: #151930; color: #e8eaf7; font: 13px system-ui, sans-serif; cursor: pointer; }
.picks { gap: 8px; }
.ask { display: grid; gap: 7px; padding-top: 8px; border-top: 1px solid #3a4270; }
.ask p { margin: 0; }
.ask button { width: auto; height: 30px; padding: 0 12px; border: 1px solid #3a4270; }
.ask .yes { background: #e8eaf7; color: #151930; border-color: #e8eaf7; }
.ask .yes:hover { background: #fff; }
.ask .row { gap: 6px; }
`;
const SLEEP = ["15", "30", "60", "chapter"];

let host = null; // is in the page only while there is something to play
let root, ui, now = null;
let corner = "br";
let pictured = null; // the title whose cover is drawn
let leaving;

/* ---------- talking to the worker ---------- */

async function ask(order, what) {
  if (!alive()) return leave();
  try {
    const answer = await chrome.runtime.sendMessage({ mini: order, what });
    if (answer?.error) return void say(chrome.i18n.getMessage(`error_${answer.error.code}`) || t("helperFailed"));
    if (!["cover", "open"].includes(order)) show(answer?.ok ?? null);
    return answer?.ok;
  } catch { if (!alive()) leave(); }
}
let asking = false, again = false;
async function refresh() {
  if (document.hidden) return;
  if (asking) { again = true; return; }
  asking = true;
  do { again = false; await ask("state"); } while (again);
  asking = false;
}

/* ---------- drawing ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const icon = (name) => document.importNode(new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`, "image/svg+xml").documentElement, true);
/** A page can call click() on what it finds, but only a person makes a trusted click. */
const button = (name, label, run) => {
  const b = el("button", { type: "button", title: t(label), ariaLabel: t(label), onclick: (e) => { if (e.isTrusted) run(b); } }, icon(name));
  b.dataset.do = name;
  return b;
};
const select = (label, name, options) => {
  const s = el("select", { ariaLabel: t(label), onchange: (e) => { if (e.isTrusted) { ask(name, s.value === "off" ? null : name === "sleep" && s.value !== "chapter" ? Number(s.value) : s.value); s.blur(); } } }, ...options.map(([value, text]) => el("option", { value }, text)));
  s.dataset.do = name;
  return s;
};

function build({ speeds }) {
  const toggle = button("pause", "readPause", (b) => ask(b.dataset.do));
  toggle.classList.add("toggle");
  const locale = chrome.i18n.getUILanguage();
  ui = {
    toggle, box: el("div", { className: "box", role: "region", ariaLabel: t("miniPlayer") }),
    cover: el("div", { className: "cover", ariaHidden: "true" }),
    title: el("b"), chapter: el("small"), done: el("i"),
    small: el("div", { className: "row" }), big: el("div", { className: "row" }),
    back: button("back", "readBack", () => ask("back")), next: button("next", "readNext", () => ask("next")), part: button("chapter", "nextChapter", () => ask("chapter")),
    open: button("open", "miniOpen", () => ask("open")), close: button("close", "miniClose", () => ask("close")),
    speed: select("readSpeed", "speed", speeds.map((s) => [String(s), `${s.toLocaleString(locale)}×`])),
    sleep: select("sleepTimer", "sleep", [["off", t("sleepOff")], ...SLEEP.map((s) => [s, s === "chapter" ? t("sleepChapter") : t("minutes", s)])]),
    question: el("div", { className: "ask", hidden: true }, el("p", {}, t("miniAsk"))),
  };
  const line = el("div", { className: "bar", ariaHidden: "true" }, ui.done);
  const words = el("div", { className: "words" }, ui.title, ui.chapter, line);
  ui.picks = el("div", { className: "row picks" }, el("label", {}, t("readSpeed"), ui.speed), el("label", {}, t("sleepTimer"), ui.sleep));
  if (own) {
    const yes = button("open", "miniAskYes", async () => {
      // Asked first of all, because the browser allows it only straight from a click.
      const may = await chrome.permissions.request({ origins: ["http://*/*", "https://*/*"] }).catch(() => false);
      await chrome.runtime.sendMessage({ action: "mini_turn", on: may });
      refresh();
    });
    const no = button("close", "miniAskNo", async () => { await chrome.runtime.sendMessage({ action: "mini_turn", on: false }); refresh(); });
    yes.classList.add("yes");
    yes.dataset.do = "yes";
    no.dataset.do = "no";
    yes.replaceChildren(t("miniAskYes"));
    no.replaceChildren(t("miniAskNo"));
    ui.question.append(el("div", { className: "row" }, yes, no));
  }
  ui.box.append(el("div", { className: "top" }, ui.cover, words, ui.small), ui.big, ui.picks, ui.question);
  spread(false);

  ui.box.addEventListener("pointerenter", () => { clearTimeout(leaving); spread(true); });
  ui.box.addEventListener("pointerleave", () => { clearTimeout(leaving); leaving = setTimeout(fold, 350); });
  ui.box.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) spread(true); });
  ui.box.addEventListener("focusout", () => { clearTimeout(leaving); leaving = setTimeout(fold, 350); });
  ui.box.addEventListener("pointerdown", drag);
}
/** A list that is open belongs to the player, although the pointer has left it. */
const fold = () => { if (host && !ui.box.matches(":hover") && !root.activeElement?.matches(":focus-visible, select")) spread(false); };

function spread(on) {
  on ||= Boolean(now?.ask);
  ui.box.classList.toggle("open", on);
  ui.big.hidden = ui.picks.hidden = !on;
  // The same button, so that a click just when the player opens does not get lost.
  if (on && ui.toggle.parentElement !== ui.big) ui.big.replaceChildren(ui.back, ui.toggle, ui.next, ui.part, el("span", { className: "space" }), ui.open, ui.close);
  if (!on && ui.toggle.parentElement !== ui.small) ui.small.replaceChildren(ui.toggle);
}

function show(state) {
  now = state;
  if (!state || document.fullscreenElement) return hide();
  if (!host) appear(state);
  const paused = state.status === "paused" || state.status === "idle";
  ui.title.textContent = ui.title.title = state.title;
  const error = state.error && (chrome.i18n.getMessage(`error_${state.error}`) || t("helperFailed"));
  ui.chapter.textContent = error || (state.status === "preparing" ? t("readPreparing") : state.chapter || t("percent", Math.floor(state.done * 100)));
  ui.chapter.classList.toggle("bad", Boolean(error));
  ui.done.style.width = `${state.done * 100}%`;
  const what = paused ? "resume" : "pause";
  if (ui.toggle.dataset.do !== what) {
    ui.toggle.dataset.do = what;
    ui.toggle.title = ui.toggle.ariaLabel = t(paused ? "readResume" : "readPause");
    ui.toggle.replaceChildren(icon(what));
  }
  ui.part.disabled = !state.next;
  if (root.activeElement !== ui.speed) ui.speed.value = String(state.speed);
  if (root.activeElement !== ui.sleep) {
    ui.sleep.options[0].text = state.sleep ? t("sleepNot") : t("sleepOff");
    const left = state.sleep?.until ? Math.max(1, Math.ceil((state.sleep.until - Date.now()) / 60_000)) : null;
    ui.sleep.querySelector("[data-left]")?.remove();
    if (left) { const o = el("option", { value: "left" }, t("sleepLeft", left)); o.dataset.left = ""; ui.sleep.prepend(o); }
    ui.sleep.value = left ? "left" : state.sleep ? "chapter" : "off";
  }
  ui.open.hidden = own && new URL(location.href).searchParams.get("id") === state.id;
  ui.question.hidden = !state.ask;
  if (state.ask) spread(true); else fold();
  drawCover(state);
}

async function drawCover({ title, cover }) {
  if (pictured === title) return;
  pictured = title;
  ui.cover.style.setProperty("--hue", [...title].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 7));
  ui.cover.replaceChildren(title.trim()[0]?.toUpperCase() ?? "");
  if (!cover) return;
  const picture = await ask("cover");
  if (!picture || pictured !== title || !host) return;
  // Pages may forbid foreign pictures, but not a drawing.
  const bytes = Uint8Array.from(atob(picture.data), (c) => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: picture.mime })).catch(() => null);
  if (!image || pictured !== title || !host) return;
  const canvas = el("canvas", { width: 84, height: 116 });
  const scale = Math.max(84 / image.width, 116 / image.height);
  canvas.getContext("2d").drawImage(image, (84 - image.width * scale) / 2, (116 - image.height * scale) / 2, image.width * scale, image.height * scale);
  ui.cover.replaceChildren(canvas);
}

function say(text) { if (host) { ui.chapter.textContent = text; ui.chapter.classList.add("bad"); } }

function appear(state) {
  host = document.createElement("fnq-player");
  root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  build(state);
  root.append(ui.box);
  document.documentElement.append(host);
  host.popover = "manual";
  settle();
  host.showPopover();
}
function hide() {
  clearTimeout(leaving);
  host?.remove();
  host = null;
  pictured = null;
}

/* ---------- its corner ---------- */

const EDGE = 16;
/** The page's own rules must not change it. In a book the corner is above the line with the place. */
function settle(move = "") {
  if (!host) return;
  const [y, x] = corner;
  const low = own && location.pathname === "/book.html" ? 52 : EDGE;
  host.style.cssText = `all: initial !important; position: fixed !important; z-index: 2147483647 !important; margin: 0 !important; border: 0 !important; padding: 0 !important; background: none !important; overflow: visible !important; inset: auto !important; ${y === "t" ? `top: ${own ? 64 : EDGE}px` : `bottom: ${low}px`} !important; ${x === "l" ? "left" : "right"}: ${EDGE}px !important; ${move && `transform: ${move} !important;`}`;
}

function drag(e) {
  if (e.button !== 0 || !e.isTrusted || e.target.closest("button, select")) return;
  const { box } = ui;
  const start = box.getBoundingClientRect();
  let moved = false;
  const move = (m) => {
    const [dx, dy] = [m.clientX - e.clientX, m.clientY - e.clientY];
    moved ||= Math.hypot(dx, dy) > 4;
    if (moved) { box.classList.add("moving"); settle(`translate(${dx}px, ${dy}px)`); }
  };
  const drop = (m) => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", drop);
    box.removeEventListener("pointercancel", drop);
    box.classList.remove("moving");
    if (moved && m.type === "pointerup") {
      const [x, y] = [start.x + start.width / 2 + m.clientX - e.clientX, start.y + start.height / 2 + m.clientY - e.clientY];
      corner = (y < innerHeight / 2 ? "t" : "b") + (x < innerWidth / 2 ? "l" : "r");
      if (alive()) chrome.storage.local.set({ miniCorner: corner });
    }
    settle();
  };
  box.setPointerCapture(e.pointerId);
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", drop);
  box.addEventListener("pointercancel", drop);
}

/* ---------- when ---------- */

const load = (value) => { if (["tl", "tr", "bl", "br"].includes(value)) { corner = value; settle(); } };
const heard = (message) => { if (message?.event === "reading") refresh(); };
const full = () => { if (document.fullscreenElement) hide(); else refresh(); };
const stored = ({ miniCorner, mini }) => { if (miniCorner) load(miniCorner.newValue); if (mini) refresh(); };
chrome.runtime.onMessage.addListener(heard);
chrome.storage.local.onChanged.addListener(stored);
document.addEventListener("visibilitychange", refresh);
document.addEventListener("fullscreenchange", full);

/** fnq was loaded anew and has put a new player into this page. */
function leave() {
  hide();
  document.removeEventListener("visibilitychange", refresh);
  document.removeEventListener("fullscreenchange", full);
}
globalThis.fnqMini = () => { if (alive()) refresh(); return alive(); };
chrome.storage.local.get("miniCorner").then(({ miniCorner }) => { load(miniCorner); refresh(); });
})();
