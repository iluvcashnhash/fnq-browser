/**
 * The star of fnq in login and code fields. Runs in web pages, in a world of its own, once the owner has turned it on.
 * It never learns what is in the vault. A click only tells fnq that the person wants to sign in here.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqLogin?.()) return; // a page can get this file twice
globalThis.fnqLogin = alive;
if (!(document.documentElement instanceof HTMLElement)) return;

const { fnqFields } = globalThis;
const CSS = `
button { display: grid; place-items: center; width: 24px; height: 24px; margin: 0; padding: 0; border: 0; border-radius: 8px; background: #1c2140; color: #e8eaf7; cursor: pointer; opacity: .9; }
button:hover { background: #2b335f; opacity: 1; }
button:focus-visible { outline: 2px solid #aab6ff; outline-offset: 1px; }
svg { width: 16px; height: 16px; }
`;
const STAR = "M12.81 11.88 13.18 10.61 13.29 9.40 13.41 8.16 13.57 6.88 13.81 5.53 14.12 4.10 14.48 2.58 14.71 0.81 13.31 1.98 12.33 3.35 11.56 4.78 10.99 6.25 10.61 7.75 10.45 9.25 10.55 10.73 11.19 12.12zM12.51 12.64 13.80 12.33 14.90 11.82 16.03 11.30 17.22 10.80 18.51 10.33 19.90 9.88 21.40 9.44 23.04 8.75 21.33 8.13 19.66 7.97 18.03 8.01 16.47 8.25 14.99 8.67 13.61 9.28 12.37 10.12 11.49 11.36zM11.70 12.76 12.61 13.72 13.61 14.42 14.62 15.14 15.65 15.92 16.70 16.80 17.78 17.78 18.92 18.86 20.34 19.94 20.02 18.15 19.32 16.61 18.47 15.23 17.48 14.00 16.38 12.92 15.16 12.03 13.82 11.38 12.30 11.24zM11.19 12.12 10.82 13.39 10.71 14.60 10.59 15.84 10.43 17.12 10.19 18.47 9.88 19.90 9.52 21.42 9.29 23.19 10.69 22.02 11.67 20.65 12.44 19.22 13.01 17.75 13.39 16.25 13.55 14.75 13.45 13.27 12.81 11.88zM11.49 11.36 10.20 11.67 9.10 12.18 7.97 12.70 6.78 13.20 5.49 13.67 4.10 14.12 2.60 14.56 0.96 15.25 2.67 15.87 4.34 16.03 5.97 15.99 7.53 15.75 9.01 15.33 10.39 14.72 11.63 13.88 12.51 12.64zM12.30 11.24 11.39 10.28 10.39 9.58 9.38 8.86 8.35 8.08 7.30 7.20 6.22 6.22 5.08 5.14 3.66 4.06 3.98 5.85 4.68 7.39 5.53 8.77 6.52 10.00 7.62 11.08 8.84 11.97 10.18 12.62 11.70 12.76z";
const SIZE = 24;

let on = false;
let host = null; // is in the page only while a field has it
let field, what; // the field with the star, and whether it takes a "login" or a "code"
let remembered = false; // fnq has just filled in a login here that has codes

async function tell(message) {
  try { return (await chrome.runtime.sendMessage(message))?.ok; } catch { if (!alive()) leave(); }
}

/* ---------- the star ---------- */

function show() {
  host = document.createElement("fnq-login");
  // The page's own rules must not change it.
  host.style.cssText = "all: initial !important; position: fixed !important; z-index: 2147483647 !important;";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", STAR);
  svg.append(path);
  const label = chrome.i18n.getMessage("loginStar");
  const button = Object.assign(document.createElement("button"), { type: "button", title: label, ariaLabel: label });
  button.append(svg);
  // A page can call click() on what it finds, but only a person makes a trusted click.
  button.addEventListener("click", (e) => { if (e.isTrusted) tell({ login: "star", what }); });
  // Pressing it must not take the focus out of the field.
  button.addEventListener("mousedown", (e) => e.preventDefault());
  root.append(button);
  // Everything outside a modal dialog is covered and cannot be clicked.
  (field.closest("dialog:modal") ?? document.fullscreenElement ?? document.documentElement).append(host);
  host.popover = "manual";
  host.showPopover();
}

function place() {
  if (!host) return;
  const r = field.getBoundingClientRect();
  const y = r.top + (r.height - SIZE) / 2;
  let right = r.right - 6;
  // The site may have a button of its own in there, such as "show password".
  for (let i = 0; i < 3; i++) {
    const other = field.getRootNode().elementsFromPoint(right - SIZE / 2, r.top + r.height / 2)
      .find((n) => n !== field && n !== host && !n.contains(field) && n.getBoundingClientRect().width < r.width / 2);
    if (!other) break;
    right = other.getBoundingClientRect().left - 4;
  }
  const seen = right - SIZE > r.left && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  host.style.setProperty("visibility", seen ? "visible" : "hidden", "important");
  host.style.setProperty("left", `${right - SIZE}px`, "important");
  host.style.setProperty("top", `${y}px`, "important");
}

function hide() {
  host?.remove();
  host = null;
  field = undefined;
}

/* ---------- where it belongs ---------- */

let inputs = [];
const sizes = new ResizeObserver(() => soon()); // a field that was hidden gets a size

function look(again) {
  if (!alive()) return leave();
  if (!on) return;
  if (again) {
    const now = fnqFields.inputs();
    if (now.length !== inputs.length || now.some((i, n) => i !== inputs[n])) {
      sizes.disconnect();
      // A page with hundreds of inputs is a table and not a sign-in.
      for (const i of now.slice(0, 200)) sizes.observe(i);
    }
    inputs = now;
  }
  for (const i of inputs) if (i.type === "password") secrets.add(i);
  const codes = fnqFields.code(inputs);
  const login = fnqFields.login({ all: inputs });
  const places = [
    ...(codes && (remembered || fnqFields.marked(codes[0])) ? [[codes[0], "code"]] : []),
    ...(login ? [[login.username, "login"], [login.password, "login"]] : []),
  ].filter(([i]) => i && !fnqFields.covered(i));
  const active = deepest();
  const [best, kind] = places.find(([i]) => i === active) ?? places.find(([i]) => i === field) ?? places[0] ?? [];
  const passwords = inputs.filter((i) => secrets.has(i) && i.isConnected && !fnqFields.isCode(i) && !fnqFields.isCard(i));
  const seen = passwords.some(fnqFields.seen);
  report({ password: seen, hidden: !seen && passwords.length > 0, code: Boolean(codes) });
  if (!best) return hide();
  what = kind;
  if (best !== field || !host?.isConnected) { hide(); field = best; show(); }
  place();
}
let reported = "";
/** fnq answers whether a code can follow here. Asked again only when the fields change. */
async function report(fields) {
  const now = JSON.stringify(fields);
  if (now === reported) return;
  reported = now;
  const can = Boolean((await tell({ login: "fields", ...fields }))?.code);
  if (can !== remembered) { remembered = can; soon(); }
}
function deepest() {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  return node;
}

/* ---------- noticing a sign-in ---------- */

const secrets = new WeakSet(); // every field that ever was a password field, also after "show password"
const typed = new WeakSet();
let last3 = []; // passwords as they were typed, for pages that put a new field in the place of the old one
let current;

function onInput(e) {
  const input = e.composedPath()[0];
  // An agent of the owner and the page itself make events that are not trusted.
  if (!e.isTrusted || input?.localName !== "input") return;
  if (input.type === "password") secrets.add(input);
  if (!secrets.has(input)) return;
  typed.add(input);
  if (current !== input) { current = input; last3 = [...last3.slice(-2), ""]; }
  last3[last3.length - 1] = input.value;
}
const byHand = (i) => !fnqFields.isOurs(i) && (typed.has(i) || last3.includes(i.value));

const GO = /\b(?:log ?in|log ?on|sign ?in|sign ?on|sign ?up|continue|next|submit|save|change|update|reset|set|create|register|join|confirm|ok|go|send)\b|войти|вход|продолж|далее|сохран|измен|смен|созда|зарегистр|подтвер|отправ|готово/;
const NOT_GO = /\b(?:show|hide|forgot|forgotten|lost|help|cancel|back|close)\b|показать|скрыть|забыл|помощь|отмена|назад|закрыть/;
function onClick(e) {
  if (!e.isTrusted) return;
  const control = e.composedPath().find((n) => n instanceof Element && n.matches("a[href], button, input, [role=button]"));
  if (!control || control.localName === "a" || (control.localName === "input" && !["submit", "image", "button"].includes(control.type))) return;
  const says = fnqFields.words(control.value || "", control.innerText?.slice(0, 200) ?? "", control.ariaLabel ?? "", control.title);
  if (NOT_GO.test(says)) return;
  const sends = ["submit", "image"].includes(control.type) && control.form;
  if (sends && !control.formNoValidate && held(control.form)) return;
  if (sends || GO.test(says)) gather(control.form);
}
function onKey(e) {
  if (!e.isTrusted || e.key !== "Enter" || e.isComposing) return;
  const input = e.composedPath()[0];
  if (input?.localName === "input" && !["button", "submit", "checkbox", "radio", "file"].includes(input.type)) { if (!held(input.form)) gather(input.form); }
}
/** The browser itself keeps back a form with a mistake in it. */
const held = (form) => Boolean(form && !form.noValidate && form.matches(":invalid"));

/** Enter also makes the browser click the button of the form. */
let lastSaid = "", saidAt = 0;
function once(message) {
  const now = JSON.stringify(message);
  if (now === lastSaid && performance.now() - saidAt < 1000) return;
  [lastSaid, saidAt] = [now, performance.now()];
  tell(message);
}

/** Reads the fields before the page can empty them. */
function gather(form) {
  const all = fnqFields.inputs().filter((i) => (!form || i.form === form) && fnqFields.usable(i));
  const passwords = all.filter((i) => (i.type === "password" || secrets.has(i)) && i.value && !fnqFields.isCode(i) && !fnqFields.isCard(i));
  if (!passwords.length) {
    const { username, password } = fnqFields.login({ all }) ?? {};
    if (username?.value.trim() && !password) once({ login: "name", username: username.value.trim() });
    return;
  }
  const marked = passwords.filter((i) => i.autocomplete.toLowerCase().includes("new-password"));
  // Of the rest, two are the old and the new one, or the new one twice. Three are the old one, and the new one twice.
  const [chosen, again] = marked.length ? marked : passwords.length > 1 ? passwords.slice(1) : passwords;
  if (again && again.value !== chosen.value) return;
  if (!byHand(chosen)) return;
  const username = fnqFields.nameBefore(passwords[0], all)?.value.trim() ?? "";
  once({ login: "sent", username, password: chosen.value, fresh: Boolean(marked.length || passwords.length > 1) });
}

/** At most a few looks a second, however busy the page is. */
let timer, all = false, last = 0;
function soon(again = false) {
  all ||= again;
  timer ??= setTimeout(() => {
    timer = undefined;
    const full = all;
    all = false;
    const began = performance.now();
    look(full);
    last = performance.now();
    pause = Math.min(2000, Math.max(100, (last - began) * 40));
  }, Math.max(0, last + pause - performance.now()));
}
let pause = 100;

const holds = (n) => n.localName === "input" || n.shadowRoot || (n.firstElementChild && (n.querySelector("input") || (n.localName !== "p" && n.getElementsByTagName("*").length < 500 && [...n.getElementsByTagName("*")].some((x) => x.shadowRoot))));
const watch = new MutationObserver((list) => {
  if (all && timer) return; // it will look at everything anyway
  for (const m of list) {
    if (m.type === "attributes") { if (m.target.localName === "input") return soon(true); continue; }
    for (const n of m.addedNodes) if (n.nodeType === 1 && n !== host && holds(n)) return soon(true);
    if (m.removedNodes.length && ((field && !field.isConnected) || inputs.some((i) => !i.isConnected))) return soon(true);
  }
});
const events = [["focusin", () => soon(true)], ["scroll", place], ["load", () => soon(true)], ["input", onInput], ["click", onClick], ["keydown", onKey]];

function begin() {
  watch.observe(document, { subtree: true, childList: true, attributeFilter: ["type", "autocomplete", "disabled", "readonly"] });
  for (const [name, fn] of events) addEventListener(name, fn, { capture: true, passive: true });
  addEventListener("resize", place);
  soon(true);
}
function end() {
  watch.disconnect();
  sizes.disconnect();
  inputs = [];
  reported = "";
  last3 = [];
  lastSaid = "";
  for (const [name, fn] of events) removeEventListener(name, fn, { capture: true });
  removeEventListener("resize", place);
  hide();
}
/** fnq was loaded anew and has put a new star into this page. */
function leave() { on = false; end(); }

function turn(now) {
  if (now === on) return;
  on = now;
  if (on) begin(); else end();
}
chrome.storage.local.get("login").then(({ login }) => turn(Boolean(login?.on)));
chrome.storage.local.onChanged.addListener(({ login }) => { if (login) turn(Boolean(login.newValue?.on)); });
})();
