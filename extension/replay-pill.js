/**
 * The visible sign that fnq records here or repeats something. It lies in a closed shadow root, so the page can neither
 * read nor press it. Its buttons pause, stop and go on. Nothing can be agreed to here.
 */
(() => {
if (globalThis.fnqPill) return;
const SHAPES = {
  pause: '<path d="M9 6v12M15 6v12"/>', resume: '<path d="M8.500 5.500v13l10-6.500z"/>', stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>', go: '<path d="m6 12.500 4 4 8-9"/>',
};
const CSS = `
* { box-sizing: border-box; }
.pill { display: flex; align-items: center; gap: 4px; max-width: min(460px, calc(100vw - 24px)); padding: 5px 6px 5px 14px; border: 1px solid #3a4270; border-radius: 18px; background: #1c2140; color: #e8eaf7;
  font: 13px/1.35 system-ui, sans-serif; box-shadow: 0 8px 30px rgb(3 4 14 / .5); pointer-events: auto; }
.dot { flex: none; width: 10px; height: 10px; margin-right: 6px; border-radius: 50%; background: #aab6ff; }
[data-mode="record"] .dot { background: #ff5f56; animation: beat 1.4s ease-in-out infinite; }
[data-mode="paused"] .dot { background: none; border: 2px solid #9ba2c6; }
[data-mode="wait"] .dot { background: #f7c744; }
[data-mode="bad"] .dot { background: #ff7a70; }
[data-mode="done"] .dot { background: #5cc98b; }
@keyframes beat { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .dot { animation: none !important; } }
p { margin: 0 6px 0 0; padding: 3px 0; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
button { flex: none; display: flex; align-items: center; gap: 5px; height: 30px; padding: 0 9px; border: 0; border-radius: 12px; background: none; color: inherit; font: inherit; font-weight: 500; white-space: nowrap; cursor: pointer; }
button:hover { background: #2b335f; }
button:focus-visible { outline: 2px solid #aab6ff; }
button.main { background: #e8eaf7; color: #0d1021; }
svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.ring { position: fixed; border: 3px solid #f7c744; border-radius: 10px; box-shadow: 0 0 0 4px rgb(247 199 68 / .25); pointer-events: none; }
`;
let host = null, box, ring, marked = null, timer;
const make = (tag, props, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const icon = (name) => document.importNode(new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`, "image/svg+xml").documentElement, true);

function build() {
  host = document.createElement("fnq-sign");
  // The page's own styles must not hide or move it.
  for (const [name, value] of Object.entries({ all: "initial", position: "fixed", inset: "auto 12px 12px auto", margin: "0", padding: "0", border: "0", background: "none", overflow: "visible", "z-index": "2147483647", display: "block", "pointer-events": "none", "color-scheme": "dark" })) host.style.setProperty(name, value, "important");
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  box = make("div", { className: "pill" });
  box.setAttribute("role", "status");
  ring = make("div", { className: "ring", hidden: true });
  root.append(ring, box);
}
function place() {
  const r = marked?.isConnected ? marked.getBoundingClientRect() : null;
  ring.style.display = r?.width ? "block" : "none";
  if (r) Object.assign(ring.style, { left: `${r.x - 6}px`, top: `${r.y - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
}

/** `buttons` are `{ act, icon, label, main? }`. `mark` draws a ring around the control that fnq holds. */
function show({ mode, text, buttons = [], mark = false }) {
  if (!(document.documentElement instanceof HTMLElement)) return;
  if (!host) build();
  if (!host.isConnected) document.documentElement.append(host);
  // Over dialogs of the page too.
  if (!host.popover) host.popover = "manual";
  if (!host.matches(":popover-open")) host.showPopover?.();
  host.style.setProperty("visibility", "visible", "important");
  box.dataset.mode = mode;
  box.replaceChildren(make("span", { className: "dot" }), make("p", {}, text), ...buttons.map((b) => {
    const button = make("button", { type: "button", className: b.main ? "main" : "", title: b.label, ariaLabel: b.label }, icon(b.icon), ...(b.main ? [b.label] : []));
    // A page can call click() on what it finds, but only a person makes a trusted click.
    button.addEventListener("click", (e) => { if (e.isTrusted) chrome.runtime.sendMessage({ replay: "pill", act: b.act }).catch(() => {}); });
    return button;
  }));
  clearInterval(timer);
  marked = mark ? globalThis.fnqSigns?.held() ?? null : null;
  place();
  if (marked) timer = setInterval(place, 200);
}
/** It must not lie on top of what is about to be pressed. */
const away = () => host?.style.setProperty("visibility", "hidden", "important");
function remove() { clearInterval(timer); host?.remove(); host = null; }
globalThis.fnqPill = { show, away, remove, up: () => Boolean(host?.isConnected), owns: (event) => Boolean(host) && event.composedPath().includes(host) };
})();
