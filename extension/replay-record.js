/**
 * Tells the worker what a person does on a page, as steps. Runs only on sites that the owner lets fnq record, and is
 * silent in every tab that is not being recorded. Only events of a person count, and secrets are not sent at all.
 */
(() => {
if (globalThis.fnqRecord) return;
globalThis.fnqRecord = true;
const signs = globalThis.fnqSigns;
const NOTE = 600; // ms after the last key until the list shows what was typed

let on = null; // null until the worker has answered
let early = [];
const alive = () => Boolean(chrome.runtime?.id);
const post = (message) => { if (alive()) chrome.runtime.sendMessage(message).catch(() => {}); };
function tell(message) {
  if (on) post(message);
  else if (on === null) early.push(message);
}
function set(state) {
  on = Boolean(state?.on) && !state.paused;
  for (const message of early) if (on) post(message);
  early = [];
  if (window !== top) return;
  if (state?.pill) globalThis.fnqPill.show(state.pill);
  else globalThis.fnqPill.remove();
}
chrome.runtime.onMessage.addListener((message, sender) => { if (sender.id === chrome.runtime.id && message?.replay === "state") set(message.state); });
chrome.runtime.sendMessage({ replay: "hello" }).then(set, () => set(null));

/* ---------- typing ---------- */

let number = 0;
const keys = new WeakMap();
const page = Math.random().toString(36).slice(2);
const keyOf = (n) => { if (!keys.has(n)) keys.set(n, `${page}${++number}`); return keys.get(n); };
const typed = new Map(); // field -> its signs from before the text changed
const told = new WeakMap(); // field -> the text that the list already has
let timer;

const isText = (n) => n.isContentEditable || n.localName === "textarea" || (n.localName === "input" && !["checkbox", "radio", "file", "submit", "button", "image", "reset", "hidden"].includes(n.type));
const root = (n) => { while (n.isContentEditable && n.parentElement?.isContentEditable) n = n.parentElement; return n; };
const valueOf = (n) => (n.isContentEditable ? n.innerText : n.value);
const inLogin = (n) => Boolean(signs.formOf(n, true)?.password);
/** Only that there was a secret, and of what kind. */
const guard = (n, kind) => tell({ replay: "secret", kind, key: keyOf(n.form ?? n) });

function commit() {
  clearTimeout(timer);
  for (const [n, target] of typed) {
    const kind = signs.secret(n);
    if (kind) guard(n, kind);
    else { told.set(n, valueOf(n)); tell({ replay: "step", key: keyOf(n), step: { do: "type", target, text: valueOf(n), login: inLogin(n) } }); }
  }
  typed.clear();
}

const target = (e) => e.composedPath()[0];
/** What fnq itself shows on a page is no part of the site, and would not be there when the steps are repeated. */
const ours = (e) => Boolean(globalThis.fnqPill?.owns(e)) || e.composedPath().some((n) => n.localName?.startsWith("fnq-"));
const mine = (e) => e.isTrusted && on !== false && !ours(e);
/** At the window and first of all, so that no page can keep an event to itself. */
const hear = (type, run) => addEventListener(type, (e) => { if (mine(e)) run(e); }, { capture: true, passive: true });

hear("beforeinput", (e) => {
  const n = target(e);
  if (!(n instanceof Element)) return;
  const field = root(n);
  if (isText(field) && !typed.has(field) && !signs.secret(field)) typed.set(field, signs.describe(field));
});
hear("input", (e) => {
  const n = target(e);
  if (!(n instanceof Element)) return;
  const field = root(n);
  if (!isText(field)) return;
  const kind = signs.secret(field);
  if (kind) { typed.delete(field); return guard(field, kind); }
  if (!typed.has(field)) typed.set(field, signs.describe(field));
  clearTimeout(timer);
  timer = setTimeout(commit, NOTE);
});
hear("focusout", commit);
addEventListener("pagehide", commit, { capture: true });

/* ---------- lists and boxes ---------- */

hear("change", (e) => {
  const n = target(e);
  if (!(n instanceof Element)) return;
  if (n.localName === "select") {
    commit();
    if (n.multiple) return tell({ replay: "person", why: "own", key: keyOf(n), note: signs.nameOf(n) });
    return tell({ replay: "step", key: keyOf(n), step: { do: "choose", target: signs.describe(n), text: n.selectedOptions[0]?.text ?? "" } });
  }
  if (n.type === "checkbox" || n.type === "radio") { commit(); return tell({ replay: "step", key: keyOf(n), step: { do: "check", target: signs.describe(n), on: n.checked } }); }
  if (n.type === "file") return tell({ replay: "person", why: "file", key: keyOf(n), note: signs.nameOf(n) });
  // Dates and sliders change without any typing. After typing, a field says it once more, for example on Enter.
  if (isText(n) && !signs.secret(n) && told.get(n) !== valueOf(n)) { if (!typed.has(n)) typed.set(n, signs.describe(n)); commit(); }
});

/* ---------- clicks and Enter ---------- */

let entered = null;
hear("keydown", (e) => {
  const n = target(e);
  if (e.key !== "Enter" || e.isComposing || n?.localName !== "input" || !isText(n)) return;
  commit();
  const form = signs.formOf(n, true);
  entered = n.form;
  setTimeout(() => { entered = null; }, 500);
  tell({ replay: "step", form, step: { do: "enter", target: signs.describe(n), login: Boolean(form?.password) } });
});

function pressed(e) {
  for (const n of e.composedPath()) {
    if (!(n instanceof Element)) return null;
    // Fields and boxes tell about themselves when they change, also when their label was clicked.
    if (n.localName === "label" && n.control && n.control.localName !== "button") return null;
    if (isText(n) || ["select", "option"].includes(n.localName) || ["checkbox", "radio", "file"].includes(n.type)) return null;
    if (signs.control(n)) return n;
    if (n === document.documentElement) return null;
  }
  return null;
}
hear("click", (e) => {
  if (e.button !== 0) return;
  const n = pressed(e) ?? e.composedPath().find((x) => x instanceof Element && signs.pointed(x) && x !== document.body && !x.closest("label"));
  if (!n || n.isContentEditable) return;
  commit();
  const form = signs.formOf(n);
  const role = n.getAttribute("role");
  if (/^(checkbox|switch|radio)$/.test(role ?? "") && n.hasAttribute("aria-checked")) {
    return tell({ replay: "step", key: keyOf(n), step: { do: "check", target: signs.describe(n), on: role === "radio" || n.getAttribute("aria-checked") !== "true" } });
  }
  // Enter in a field makes the browser click the button of its form, and that button says more than the key.
  const instead = e.detail === 0 && entered && n.form === entered ? "enter" : undefined;
  tell({ replay: "step", instead, form, step: { do: "click", target: signs.describe(n), login: Boolean(form?.password) } });
});

/** What happens inside a frame of another site stays unseen, so at least it is noted. */
addEventListener("blur", () => setTimeout(() => {
  const n = document.activeElement;
  if (n?.localName !== "iframe" || on === false) return;
  const url = URL.parse(n.src, location.href);
  if (url && /^https?:$/.test(url.protocol) && url.origin !== location.origin) tell({ replay: "frame", key: keyOf(n), url: url.origin });
}, 0));
})();
