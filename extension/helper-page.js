/**
 * The sign of fnq next to selected text. Runs in web pages, in a world of its own, once the owner has turned it on.
 * It reads the selection only to know where it is, and sends its text only after a click on an action.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqHelper?.()) return; // a page can get this file twice
globalThis.fnqHelper = alive;
if (!(document.documentElement instanceof HTMLElement)) return;

const t = (name, ...values) => chrome.i18n.getMessage(name, values);
// The pictures of icons/ui.svg. A page would have to be let into fnq's files to show them from there.
const SHAPES = {
  fnq: '<path fill="currentColor" stroke="none" d="M12.81 11.88 13.18 10.61 13.29 9.40 13.41 8.16 13.57 6.88 13.81 5.53 14.12 4.10 14.48 2.58 14.71 0.81 13.31 1.98 12.33 3.35 11.56 4.78 10.99 6.25 10.61 7.75 10.45 9.25 10.55 10.73 11.19 12.12zM12.51 12.64 13.80 12.33 14.90 11.82 16.03 11.30 17.22 10.80 18.51 10.33 19.90 9.88 21.40 9.44 23.04 8.75 21.33 8.13 19.66 7.97 18.03 8.01 16.47 8.25 14.99 8.67 13.61 9.28 12.37 10.12 11.49 11.36zM11.70 12.76 12.61 13.72 13.61 14.42 14.62 15.14 15.65 15.92 16.70 16.80 17.78 17.78 18.92 18.86 20.34 19.94 20.02 18.15 19.32 16.61 18.47 15.23 17.48 14.00 16.38 12.92 15.16 12.03 13.82 11.38 12.30 11.24zM11.19 12.12 10.82 13.39 10.71 14.60 10.59 15.84 10.43 17.12 10.19 18.47 9.88 19.90 9.52 21.42 9.29 23.19 10.69 22.02 11.67 20.65 12.44 19.22 13.01 17.75 13.39 16.25 13.55 14.75 13.45 13.27 12.81 11.88zM11.49 11.36 10.20 11.67 9.10 12.18 7.97 12.70 6.78 13.20 5.49 13.67 4.10 14.12 2.60 14.56 0.96 15.25 2.67 15.87 4.34 16.03 5.97 15.99 7.53 15.75 9.01 15.33 10.39 14.72 11.63 13.88 12.51 12.64zM12.30 11.24 11.39 10.28 10.39 9.58 9.38 8.86 8.35 8.08 7.30 7.20 6.22 6.22 5.08 5.14 3.66 4.06 3.98 5.85 4.68 7.39 5.53 8.77 6.52 10.00 7.62 11.08 8.84 11.97 10.18 12.62 11.70 12.76zM10.3 12a1.7 1.7 0 1 0 3.400 0a1.7 1.7 0 1 0-3.400 0z"/>',
  sound: '<path d="M9 17V6.500l9-1.500v10.500"/><circle cx="7" cy="17" r="2"/><circle cx="16" cy="15.500" r="2"/>',
  board: '<rect x="4" y="5" width="7" height="6" rx="2"/><rect x="13" y="13" width="7" height="6" rx="2"/><path d="M11 8h2.500a3 3 0 0 1 3 3v2M7.500 11v2.500a3 3 0 0 0 3 3H13"/>',
  check: '<path d="m6 12.5 4 4 8-9"/>',
  translate: '<path d="M4 6.5h9M8.500 4.500v2M11 6.500c-.700 3.600-3 6.300-6.500 8M6 9.500c1.200 2.200 3 3.900 5.500 5M12.500 19.500l4-9.500 4 9.500M13.900 16.500h5.200"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11.5" rx="2.8"/><path d="M15.5 5.6A2.6 2.6 0 0 0 13 4H7a3 3 0 0 0-3 3v6.5a2.6 2.6 0 0 0 1.6 2.4M12 12.8h4M12 16h2.5"/>',
  down: '<path d="M12 5.500v13M6.500 13l5.500 5.500 5.500-5.500"/>',
  pin: '<path d="M9 4.500h6M10 4.500v5.500l-3 3.500h10L14 10V4.500M12 13.500v6"/>',
  more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.8"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4 4"/>',
  eye: '<path d="M3.5 12S6.5 6.5 12 6.5 20.5 12 20.5 12 17.5 17.5 12 17.5 3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.5"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};
const CSS = `
* { box-sizing: border-box; }
.box { display: grid; font: 13px/1.4 system-ui, sans-serif; color: #e8eaf7; width: max-content; max-width: calc(100vw - 16px); padding: 3px; border: 1px solid #3a4270; border-radius: 14px; background: #1c2140; box-shadow: 0 6px 24px rgb(3 4 14 / .45); animation: come .12s; }
@keyframes come { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .box { animation: none; } }
.bar { display: flex; flex-wrap: wrap; }
[hidden] { display: none !important; }
button { display: flex; align-items: center; gap: 6px; height: 30px; margin: 0; padding: 0 9px; border: 0; border-radius: 10px; background: none; color: inherit; font: inherit; white-space: nowrap; cursor: pointer; }
button:hover, button[aria-expanded="true"] { background: #2b335f; }
button:focus-visible { outline: 2px solid #aab6ff; outline-offset: -2px; }
.sign, .more { padding: 0 6px; }
svg { flex: none; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.act svg { color: #aab6ff; }
.list { display: grid; margin-top: 3px; padding-top: 3px; border-top: 1px solid #3a4270; }
.boards { max-height: 170px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #3a4270 transparent; }
.boards button { min-width: 0; gap: 9px; }
.dot { flex: none; width: 9px; height: 9px; border-radius: 3px; background: #8d8aa5; }
.name, .boards small { overflow: hidden; text-overflow: ellipsis; }
.name { flex: 0 1 auto; max-width: 260px; }
.boards small { flex: 0 1 auto; max-width: 160px; margin-left: auto; color: #a4a9c8; font-size: 12px; }
p svg { color: #aab6ff; }
p { display: flex; align-items: center; gap: 7px; min-height: 30px; margin: 0; padding: 4px 10px; max-width: 320px; }
.result { display: grid; gap: 4px; width: 0; min-width: 100%; margin-top: 3px; padding: 6px 7px 3px; border-top: 1px solid #3a4270; }
.result small { color: #a4a9c8; font-size: 12px; }
.words { max-height: 240px; overflow-y: auto; overscroll-behavior: contain; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.45; scrollbar-width: thin; scrollbar-color: #3a4270 transparent; }
.result .bar { margin-left: -7px; }
p[data-bad] svg { color: #ffa8a0; }
`;

// The colors of ui.css.
const COLORS = { pink: "#ff7fb0", purple: "#ab8bff", blue: "#6ea2ff", cyan: "#4fc8d8", green: "#5cc98b", yellow: "#f7c744", orange: "#ff9d57", red: "#ff7a70" };

let state = { on: false, hidden: [] };
let host = null; // is in the page only while there is something to show
let box, range, timer;

const frames = location.ancestorOrigins;
const site = frames.length ? URL.parse(frames[frames.length - 1])?.hostname : location.hostname;
const wanted = () => state.on && !state.hidden.includes(site);

/* ---------- the selection ---------- */

function selected() {
  const now = getSelection();
  if (!now?.rangeCount || now.isCollapsed || now.toString().trim().length < 2) return null;
  const field = document.activeElement;
  if (/^(input|textarea)$/i.test(field?.tagName ?? "") && field.contains(now.anchorNode?.childNodes[now.anchorOffset] ?? null)) return null;
  const { anchorNode: node } = now;
  if ((node instanceof Element ? node : node.parentElement)?.isContentEditable) return null;
  return now.getRangeAt(0);
}

/** The end of the selection, or of the part of it that is on screen. */
const end = () => [...range.getClientRects()].filter((r) => r.width > 1 && r.bottom > 0 && r.top < innerHeight).at(-1);

function place() {
  if (!host) return;
  const rect = end();
  host.style.setProperty("visibility", rect ? "visible" : "hidden", "important");
  if (!rect) return;
  const { offsetWidth: w, offsetHeight: h } = box;
  const x = Math.max(8, Math.min(rect.right + 6, innerWidth - w - 8));
  const below = rect.bottom + 6;
  const y = below + h > innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below;
  host.style.setProperty("left", `${x}px`, "important");
  host.style.setProperty("top", `${y}px`, "important");
}

/* ---------- the sign and its menu ---------- */

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const icon = (name) => {
  const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`, "image/svg+xml").documentElement;
  return document.importNode(svg, true);
};
/** A page can call click() on what it finds, but only a person makes a trusted click. */
const button = (props, run, ...children) => el("button", { type: "button", ...props, onclick: (e) => { if (e.isTrusted) run(e.currentTarget); } }, ...children);
const act = (name, picture, label) => button({ className: "act" }, () => run(name), icon(picture), t(label));

function draw() {
  const { length } = getSelection().toString().trim();
  const list = el("div", { className: "list", hidden: true },
    // A long text is no search.
    ...(length <= 200 ? [act("find", "search", "helperFind")] : []), act("hide", "eye", "helperHide"), act("off", "close", "helperOff"));
  const boards = el("div", { className: "list boards", hidden: true, role: "group", ariaLabel: t("helperWhichBoard") });
  const board = button({ className: "act", ariaExpanded: "false" }, () => (boards.hidden ? ask() : fold(board, boards)), icon("board"), t("toBoard"));
  const fold = (b, l) => { l.hidden = true; b.ariaExpanded = "false"; place(); };
  const result = el("div", { className: "result", hidden: true, role: "group", ariaLabel: t("helperTranslation") });
  const translate = button({ className: "act", ariaExpanded: "false" }, () => (result.hidden ? put("translate") : fold(translate, result)), icon("translate"), t("helperTranslate"));
  const language = (code) => { try { return new Intl.DisplayNames([chrome.i18n.getUILanguage()], { type: "language" }).of(code); } catch { return code; } };
  /** Shows the translation under the actions, or what stands in its way. The original stays selected in the page. */
  async function put(name) {
    const text = getSelection().toString();
    const words = el("div", { className: "words", role: "status" }, t(name === "translate" ? "helperTranslating" : "helperLanguagesAsked"));
    const fill = (...parts) => { result.replaceChildren(...parts); place(); };
    fold(more, list);
    fold(board, boards);
    result.hidden = false;
    translate.ariaExpanded = "true";
    fill(words);
    try {
      const answer = await chrome.runtime.sendMessage({ helper: name, text });
      if (!result.isConnected) return; // the selection has changed meanwhile
      if (!answer?.ok) { words.textContent = (answer?.error && t(`error_${answer.error.code}`)) || t("helperFailed"); return place(); }
      const { state: how, from, to, text: translated } = answer.ok;
      if (how === "unsupported") { words.textContent = t("helperNoLanguage", language(from), language(to)); return place(); }
      if (how === "missing") {
        words.textContent = t("helperLanguagesMissing", language(from), language(to));
        return fill(words, el("div", { className: "bar" }, button({ className: "act" }, () => put("languages"), icon("down"), t("helperLanguagesGet"))));
      }
      words.textContent = translated;
      words.lang = to;
      const copied = button({ className: "act" }, async () => {
        const done = await chrome.runtime.sendMessage({ helper: "copy", text: translated }).catch(() => null);
        copied.replaceChildren(icon(done?.ok ? "check" : "close"), t(done?.ok ? "copiedText" : "helperFailed"));
      }, icon("copy"), t("copyText"));
      fill(el("small", {}, `${language(from)} → ${language(to)}`), words, el("div", { className: "bar" }, copied,
        ...(state.voice ? [button({ className: "act" }, () => run("speak", undefined, translated), icon("sound"), t("helperRead"))] : [])));
    } catch { if (alive()) { words.textContent = t("helperFailed"); place(); } else leave(); }
  }
  /** With a single board there is nothing to choose. */
  async function ask() {
    try {
      const answer = await chrome.runtime.sendMessage({ helper: "boards" });
      if (!answer?.ok) return say((answer?.error && t(`error_${answer.error.code}`)) || t("helperFailed"), false);
      const all = answer.ok.boards;
      if (all.length === 1) return run("board", all[0].id);
      if (!boards.isConnected) return; // the selection has changed meanwhile
      boards.replaceChildren(...all.map(({ id, name, color, place: where }) => {
        const dot = el("span", { className: "dot" });
        if (COLORS[color]) dot.style.background = COLORS[color];
        return button({ title: where ? `${where} / ${name}` : name }, () => run("board", id), dot, el("span", { className: "name" }, name), ...(where ? [el("small", {}, where)] : []));
      }));
      fold(more, list);
      fold(translate, result);
      boards.hidden = false;
      board.ariaExpanded = "true";
      place();
    } catch { if (alive()) say(t("helperFailed"), false); else leave(); }
  }
  const more = button({ className: "more", ariaLabel: t("more"), title: t("more"), ariaExpanded: "false" }, (b) => {
    fold(board, boards);
    fold(translate, result);
    list.hidden = !list.hidden;
    b.ariaExpanded = String(!list.hidden);
    place();
  }, icon("more"));
  const actions = el("div", { className: "bar", hidden: true },
    ...(state.voice ? [act("read", "sound", "helperRead")] : []), ...(length <= 40_000 && state.translate !== false ? [translate] : []), board,
    ...(length <= 1000 ? [act("task", "check", "helperTask")] : []), ...(length <= 5000 ? [act("sticker", "pin", "helperSticker")] : []), more);
  const sign = button({ className: "sign", ariaLabel: "fnq", title: "fnq", ariaExpanded: "false" }, (b) => {
    actions.hidden = !actions.hidden;
    if (actions.hidden) { fold(more, list); fold(board, boards); fold(translate, result); }
    b.ariaExpanded = String(!actions.hidden);
    place();
  }, icon("fnq"));
  return [el("div", { className: "bar" }, sign, actions), list, boards, result];
}

function show() {
  if (!alive()) return leave();
  const found = wanted() ? selected() : null;
  if (!found) return hide();
  hide();
  range = found;
  host = document.createElement("fnq-helper");
  // The page's own rules must not change it.
  host.style.cssText = "all: initial !important; position: fixed !important; z-index: 2147483647 !important;";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  box = el("div", { className: "box" }, ...draw());
  // Pressing a button must not take the selection away.
  box.addEventListener("mousedown", (e) => e.preventDefault());
  root.append(box);
  // Everything outside a modal dialog is covered and cannot be clicked.
  const { startContainer: node } = range;
  ((node instanceof Element ? node : node.parentElement)?.closest("dialog:modal") ?? document.fullscreenElement ?? document.documentElement).append(host);
  host.popover = "manual";
  host.showPopover();
  place();
}

function hide() {
  clearTimeout(timer);
  host?.remove();
  host = null;
}

function say(text, good) {
  if (!host) return;
  const line = el("p", { role: "status" }, icon(good ? "check" : "close"), text);
  if (!good) line.dataset.bad = "";
  box.replaceChildren(line);
  place();
  clearTimeout(timer);
  timer = setTimeout(hide, good ? 1800 : 5000);
}

async function run(name, to, text = getSelection().toString()) {
  if (["find", "hide", "off"].includes(name)) hide();
  try {
    const answer = await chrome.runtime.sendMessage({ helper: name, text, to });
    if (!answer?.ok) return say((answer?.error && t(`error_${answer.error.code}`)) || t("helperFailed"), false);
    const { board } = answer.ok;
    say({ read: t("helperReading"), speak: t("helperReading"), board: board ? t("noteSavedOn", board) : t("noteSaved"), task: t("helperTaskSaved"), sticker: t("helperStickerSaved") }[name], true);
  } catch { if (alive()) say(t("helperFailed"), false); else leave(); }
}

/* ---------- when ---------- */

const later = () => setTimeout(show); // the selection is only final after the event
const events = [
  ["pointerup", (e) => { if (e.target !== host) later(); }],
  ["keyup", (e) => { if (e.shiftKey || e.key === "Shift" || ((e.metaKey || e.ctrlKey || e.key === "Meta" || e.key === "Control") && !host)) later(); }],
  ["pointerdown", (e) => { if (e.target !== host) hide(); }],
  ["keydown", (e) => { if (e.key === "Escape") hide(); }],
  ["selectionchange", () => { if (host && getSelection()?.isCollapsed) hide(); }],
  ["scroll", place],
];
for (const [name, fn] of events) document.addEventListener(name, fn, { capture: true, passive: true });
addEventListener("resize", place);

/** fnq was loaded anew and has put a new sign into this page. */
function leave() {
  hide();
  for (const [name, fn] of events) document.removeEventListener(name, fn, { capture: true });
  removeEventListener("resize", place);
}

const load = (helper) => { state = { ...state, ...helper }; if (!wanted()) hide(); };
chrome.storage.local.get("helper").then(({ helper }) => load(helper));
chrome.storage.local.onChanged.addListener(({ helper }) => { if (helper) load(helper.newValue); });
})();
