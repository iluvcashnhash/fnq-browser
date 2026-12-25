/** How live tables look on a page: elements, pictures and style. Everything lives in a closed shadow, out of the page's reach. */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.look) return;

// Pictures of icons/ui.svg. A page would have to be let into fnq's files to show them from there.
const SHAPES = {
  up: '<path d="M12 18.5v-13M6.5 11 12 5.5l5.5 5.5"/>', down: '<path d="M12 5.500v13M6.500 13l5.500 5.500 5.500-5.500"/>', plus: '<path d="M12 5.5v13M5.5 12h13"/>', close: '<path d="m7 7 10 10M17 7 7 17"/>', check: '<path d="m6 12.5 4 4 8-9"/>',
  chevron: '<path d="m7.500 10 4.500 4.500 4.500-4.500"/>', filter: '<path d="M4.500 6.500h15l-5.800 6.800v5l-3.400-1.800v-3.200z"/>', table: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M4 10h16M10 10v9"/>', page: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M4 9.5h16M7 7.3h.01M9.5 7.3h.01"/>',
  export: '<path d="M12 14.5V4.5M8.5 8 12 4.5 15.5 8M5 14v3a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 17v-3"/>', copy: '<rect x="8.5" y="8.5" width="11" height="11.5" rx="2.8"/><path d="M15.5 5.6A2.6 2.6 0 0 0 13 4H7a3 3 0 0 0-3 3v6.5a2.600 2.600 0 0 0 1.600 2.400"/>',
  board: '<rect x="4" y="5" width="7" height="6" rx="2"/><rect x="13" y="13" width="7" height="6" rx="2"/><path d="M11 8h2.500a3 3 0 0 1 3 3v2"/>', eye: '<path d="M3.5 12S6.5 6.5 12 6.5 20.5 12 20.5 12 17.5 17.5 12 17.5 3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.5"/>', more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.8"/>',
  bookmark: '<path d="M7.500 5h9A1.500 1.500 0 0 1 18 6.500V19l-6-4-6 4V6.500A1.500 1.500 0 0 1 7.500 5z"/>', trash: '<path d="M5 7.5h14M9.5 7.5V6A1.5 1.5 0 0 1 11 4.5h2A1.5 1.5 0 0 1 14.5 6v1.5M7 7.5l.8 10.200A2 2 0 0 0 9.800 19.500h4.400a2 2 0 0 0 2-1.800L17 7.500"/>', pen: '<path d="m5 19 .8-3.800L15.500 5.500a2 2 0 0 1 3 3L8.800 18.200zM13.500 7.500l3 3"/>',
  sum: '<path d="M17 7.500V5.500H7l6 6.500-6 6.500h10v-2"/>', group: '<path d="M5 6h14M8 10h11M8 14h11M5 18h14"/>', link: '<path d="M10 14a3.700 3.700 0 0 0 5.300 0l3-3A3.750 3.750 0 0 0 13 5.700l-1 1M14 10a3.700 3.700 0 0 0-5.300 0l-3 3a3.750 3.750 0 0 0 5.300 5.300l1-1"/>', undo: '<path d="M8.500 5.500 4.500 9.500l4 4M4.500 9.500H14a5 5 0 0 1 0 10H9"/>',
  bottom: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M4 13h16"/>', side: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M13 5v14"/>', full: '<path d="M4.500 9V7A2.500 2.500 0 0 1 7 4.500h2M15 4.500h2A2.500 2.500 0 0 1 19.500 7v2M19.500 15v2a2.500 2.500 0 0 1-2.500 2.500h-2M9 19.500H7A2.500 2.500 0 0 1 4.500 17v-2"/>',
};
const icon = (name) => document.importNode(new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`, "image/svg+xml").documentElement, true);

/** Builds an element. Text always goes in as text. A click counts only when a person made it. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name === "class") node.className = value;
    else if (name === "data") Object.assign(node.dataset, value);
    else if (name === "onclick") node.addEventListener("click", (e) => { if (e.isTrusted) value(e); });
    else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (name in node && !name.startsWith("aria")) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const button = (label, run, { pic, quiet, ...props } = {}) => h("button", { type: "button", onclick: run, title: quiet ? label : undefined, "aria-label": quiet ? label : undefined, ...props }, pic ? icon(pic) : null, quiet ? null : h("span", {}, label));

const CSS = `
:host { color-scheme: dark; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.all { font: 13px/1.4 system-ui, sans-serif; color: #e8eaf7; text-align: left; }
button, input, select { font: inherit; color: inherit; margin: 0; }
button { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 9px; border: 0; border-radius: 10px; background: none; white-space: nowrap; cursor: pointer; }
button:hover, button[aria-expanded="true"] { background: #2b335f; }
button[aria-pressed="true"] { background: #343d74; }
:focus-visible { outline: 2px solid #aab6ff; outline-offset: -2px; }
button:disabled { opacity: .45; cursor: default; }
svg { flex: none; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
input, select { height: 32px; padding: 0 9px; border: 1px solid #3a4270; border-radius: 10px; background: #151930; min-width: 0; }
input::placeholder { color: #9ba2c6; opacity: 1; }
small, .soft { color: #9ba2c6; font-size: 12px; }
.cover { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
.frame { position: fixed; pointer-events: none; border: 2px solid #aab6ff; border-radius: 10px; background: rgb(110 130 255 / .1); box-shadow: 0 0 0 3px rgb(13 16 33 / .55); }
.frame i { position: absolute; border: 1px dashed rgb(170 182 255 / .75); border-radius: 5px; }
.flash { position: fixed; pointer-events: none; border: 3px solid #aab6ff; border-radius: 10px; box-shadow: 0 0 0 4px rgb(13 16 33 / .5); animation: gone 1.6s forwards; }
@keyframes gone { 60% { opacity: 1; } to { opacity: 0; } }
.hint, .dock, .menu { pointer-events: auto; border: 1px solid #3a4270; background: #1c2140; box-shadow: 0 12px 44px rgb(3 4 14 / .55); }
.hint { position: fixed; left: 50%; bottom: 18px; translate: -50% 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; width: max-content; max-width: calc(100vw - 24px); padding: 7px 8px 7px 14px; border-radius: 16px; }
.hint b { font-weight: 600; }
kbd { display: inline-block; min-width: 20px; padding: 0 5px; border: 1px solid #3a4270; border-radius: 6px; background: #151930; font: inherit; font-size: 12px; text-align: center; }
.main { background: #e8eaf7; color: #0d1021; font-weight: 600; } .main:hover { background: #fff; }
.dock { position: fixed; display: flex; flex-direction: column; overflow: hidden; border-radius: 16px; }
.dock[data-dock="none"] { left: 50%; bottom: 14px; translate: -50% 0; width: max-content; max-width: min(1100px, calc(100vw - 24px)); }
.dock[data-dock="bottom"] { left: 10px; right: 10px; bottom: 10px; height: var(--tall, 52vh); min-height: 200px; max-height: calc(100vh - 20px); }
.dock[data-dock="side"] { top: 10px; right: 10px; bottom: 10px; width: 50vw; min-width: 380px; }
.dock[data-dock="full"] { inset: 10px; }
.pull { flex: none; height: 9px; cursor: ns-resize; display: grid; place-items: center; touch-action: none; } .pull::after { content: ""; width: 44px; height: 3px; border-radius: 3px; background: #3a4270; }
.bar { flex: none; display: flex; align-items: center; gap: 4px; padding: 6px 8px; min-width: 0; }
.dock:not([data-dock="none"]) .bar { flex-wrap: wrap; border-top: 1px solid #272d4d; }
.count { padding: 0 6px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.chips { flex: 1 1 200px; display: flex; gap: 4px; min-width: 120px; overflow-x: auto; scrollbar-width: none; padding: 2px; }
.chip { flex: none; display: inline-flex; border: 1px solid #3a4270; border-radius: 10px; background: #151930; }
.chip button { min-height: 28px; } .chip button:first-child { padding-right: 4px; } .chip .tip { padding: 0 5px 0 2px; color: #9ba2c6; } .chip .tip svg { width: 14px; height: 14px; }
.chip[data-on] { border-color: #aab6ff; background: #262d57; } .chip[data-idea] { border-style: dashed; color: #aab6ff; }
.chip em { font-style: normal; color: #aab6ff; font-weight: 600; } .chip .dot { width: 7px; height: 7px; border-radius: 50%; background: #f7c744; }
.line-sep { flex: none; width: 1px; height: 20px; background: #3a4270; margin: 0 2px; }
.say { flex: none; padding: 7px 14px; border-bottom: 1px solid #272d4d; color: #c9d0ff; display: flex; align-items: center; gap: 10px; } .say[data-bad] { color: #ffa8a0; } .say span { flex: 1; min-width: 0; overflow-wrap: anywhere; } .say button { min-height: 24px; color: #aab6ff; }
.menu { position: fixed; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; width: 316px; max-height: min(520px, calc(100vh - 16px)); overflow-y: auto; overscroll-behavior: contain; padding: 6px; border-radius: 14px; scrollbar-width: thin; }
.menu > button { justify-content: flex-start; width: 100%; } .menu > button span { flex: 1; overflow: hidden; text-overflow: ellipsis; text-align: left; } .menu svg { color: #aab6ff; } .menu .danger, .menu .danger svg { color: #ffa8a0; }
.menu hr { width: calc(100% - 12px); margin: 4px 6px; border: 0; border-top: 1px solid #3a4270; }
.menu h3 { margin: 0; padding: 4px 9px; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; } .menu p { margin: 0; padding: 4px 9px; }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; padding: 2px 6px; } .solo { padding: 2px 6px; display: grid; } .pair button { justify-content: center; border: 1px solid #3a4270; }
.sums { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 6px; } .sums button { min-height: 26px; border: 1px solid #3a4270; border-radius: 8px; padding: 0 8px; }
.values { max-height: 190px; overflow-y: auto; padding: 2px 6px; } .values label { display: flex; align-items: center; gap: 8px; min-height: 26px; } .values span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .values input { width: 15px; height: 15px; accent-color: #aab6ff; }
.wide { width: 400px; } .wide form { display: grid; gap: 8px; padding: 6px; } .wide label { display: grid; gap: 4px; } .wide .bad { color: #ffa8a0; min-height: 18px; } .wide .row { display: flex; justify-content: flex-end; gap: 6px; } .options { display: flex; flex-wrap: wrap; gap: 4px; max-height: 96px; overflow-y: auto; } .options button { min-height: 26px; border: 1px solid #3a4270; border-radius: 8px; } .options .now { background: #343d74; } .proof { font-variant-numeric: tabular-nums; min-height: 18px; }
.grid { flex: 1; min-height: 0; overflow: auto; position: relative; background: #0d1021; overscroll-behavior: contain; scrollbar-color: #3a4270 transparent; font-variant-numeric: tabular-nums; }
.grid .line { display: grid; grid-template-columns: var(--cols); width: max-content; min-width: 100%; height: 34px; }
.grid .line > * { min-width: 0; height: 34px; padding: 0 10px; border-bottom: 1px solid #1d2340; line-height: 33px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.grid .head, .grid .foot { position: sticky; z-index: 2; background: #151930; } .grid .head { top: 0; } .grid .foot { bottom: 0; font-weight: 600; } .grid .foot > * { border-top: 1px solid #3a4270; }
.grid .head > div { display: flex; padding: 0 2px; } .grid .head button { min-height: 32px; font-weight: 600; min-width: 0; } .grid .head button:first-child { flex: 1; } .grid .head span { overflow: hidden; text-overflow: ellipsis; } .grid .head em { font-style: normal; color: #aab6ff; } .grid .head .tip { padding: 0 3px; color: #9ba2c6; } .grid .head .tip svg { width: 14px; height: 14px; }
.grid .body { position: relative; } .grid .body .line { position: absolute; left: 0; } .grid .body .line:hover { background: #151930; }
.grid .n { text-align: right; } .grid .head .n button:first-child { justify-content: flex-end; }
.grid a { color: #c9d0ff; text-decoration: none; } .grid a:hover { text-decoration: underline; } .grid img { width: 34px; height: 26px; margin: 0 8px 0 -4px; border-radius: 5px; object-fit: cover; vertical-align: middle; }
.grid .part { background: #181d38; font-weight: 600; } .grid .part button { padding: 0; min-height: 32px; background: none; } .grid .part [data-folded] svg { rotate: -90deg; }
.empty { padding: 30px; text-align: center; color: #9ba2c6; }
@media (prefers-reduced-motion: reduce) { .flash { animation-timing-function: steps(1); } }
`;

lib.look = { h, icon, button, CSS };
})();
