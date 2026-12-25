/**
 * Tells a control on a page by its signs, and finds it again. Runs in web pages, in a world of its own, only while fnq
 * records there or repeats something. Used by replay-record.js and by the worker.
 * What a control is and which fields are secret is the same as in lib/page-tools.js. A test compares the two.
 */
(() => {
if (globalThis.fnqSigns) return;
const LONG = 300;
const squeeze = (s) => (s ?? "").replace(/[\s\u200b]+/g, " ").trim().slice(0, 160);

function* all(root) {
  for (const node of root.querySelectorAll("*")) {
    yield node;
    if (node.shadowRoot) yield* all(node.shadowRoot);
  }
}
const ROLES = /^(button|link|checkbox|radio|tab|menuitem\w*|option|switch|combobox|textbox|searchbox|slider|spinbutton|treeitem)$/;
const control = (n) => (n.localName === "a" && n.hasAttribute("href")) || ["button", "input", "select", "textarea", "summary"].includes(n.localName)
  || ROLES.test(n.getAttribute("role") ?? "") || n.hasAttribute("onclick") || (n.isContentEditable && !n.parentElement?.isContentEditable);
const shown = (n) => n.type !== "hidden" && n.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && n.getClientRects().length > 0;
const WORDS = /pass(?!ive|enger|age)|pwd|\bpw\b|secret|token|api.?key|cvv|cvc|\bcsc\b|card.?num|\botp\b|\bpin\b|\b(?:2fa|mfa|totp)|(?:security|verif\w*|auth\w*|one.?time|sms|login|access|backup|recovery|confirm\w*).?code|парол|пин.?код|номер карты|код (?:безопасности|подтверждения|из |с )/i;
const CARD = /card|cvv|cvc|csc|cc-|карт/i;
/** Fields of fill.js and page-tools.js: what was a password once stays one. */
const hidden = (globalThis.fnqHidden ??= new WeakSet());
new MutationObserver((list) => { for (const m of list) if (m.oldValue?.toLowerCase() === "password") hidden.add(m.target); })
  .observe(document, { subtree: true, attributeFilter: ["type"], attributeOldValue: true });

function label(n) {
  const by = (n.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => id && n.getRootNode().getElementById?.(id)?.textContent).filter(Boolean).join(" ");
  return squeeze(by || n.getAttribute("aria-label") || (n.labels?.length ? [...n.labels].map((l) => l.innerText).join(" ") : "")
    || (["submit", "button", "reset"].includes(n.type) && n.localName === "input" ? n.value : "") || (n.localName === "input" || n.localName === "select" || n.localName === "textarea" ? "" : n.innerText)
    || n.title || n.placeholder || n.querySelector?.("img[alt], svg title")?.alt || n.querySelector?.("svg title")?.textContent || n.name || n.id);
}
const kind = (n) => n.getAttribute("role") || ({ a: "link", select: "list", summary: "button", textarea: "field" })[n.localName]
  || (n.localName === "input" ? (["submit", "button", "reset", "image"].includes(n.type) ? "button" : ["checkbox", "radio", "file"].includes(n.type) ? n.type : "field") : n.isContentEditable ? "field" : "button");

const secretName = (n) => /password|one-time-code|^cc-|\scc-/.test(n.autocomplete ?? "") || /^code$/i.test(n.name) || /^code$/i.test(n.id)
  || WORDS.test(`${n.name} ${n.id} ${n.placeholder ?? ""} ${n.getAttribute("aria-label") ?? ""} ${label(n)}`);
/** The words around a field, for one that does not say itself what it is. */
function around(n) {
  let p = n.form ?? n.parentElement;
  while (p && p !== document.body && squeeze(p.innerText).length < 15) p = p.parentElement;
  return squeeze(p?.innerText);
}
/** A field for a few digits, next to words about a code. */
function isCode(n) {
  if (n.localName !== "input" || !["text", "tel", "number"].includes(n.type)) return false;
  if (n.maxLength === 1 && (n.form ?? n.parentElement?.parentElement ?? document).querySelectorAll("input[maxlength='1']").length >= 4) return true;
  const digits = /^\d{1,8}$/.test(n.value) || /tel|number/.test(n.type) || /numeric|decimal/.test(n.inputMode) || (n.maxLength >= 3 && n.maxLength <= 8);
  return digits && /(?<!промо|\p{L})код|\bcode\b|\bsms\b|смс/iu.test(around(n).replace(/\b(?:zip|postal|promo|area|country|post)\W?code|почтов\S* (?:код|индекс)|код (?:города|страны|товара)/giu, ""));
}
/** `null`, or what kind of secret a field takes: "password", "card" or "code". */
function secret(n) {
  if (!["input", "textarea"].includes(n.localName) && !n.isContentEditable) return null;
  if (["submit", "button", "reset", "image", "checkbox", "radio", "file"].includes(n.type)) return null;
  if (n.type === "password" || hidden.has(n)) { hidden.add(n); return CARD.test(`${n.autocomplete} ${n.name} ${n.id} ${label(n)}`) ? "card" : "password"; }
  if (secretName(n)) return CARD.test(`${n.autocomplete} ${n.name} ${n.id} ${n.placeholder} ${label(n)}`) ? "card" : /pass|парол|pwd/i.test(`${n.name} ${n.id} ${label(n)}`) ? "password" : "code";
  return isCode(n) ? "code" : null;
}

/* ---------- the signs ---------- */

/** The name without the options of a list and without what somebody has written. */
function nameOf(n) {
  if (n.isContentEditable) return squeeze(n.getAttribute("aria-label") || n.title || n.dataset.placeholder || n.getAttribute("placeholder"));
  if (n.labels?.length && !n.getAttribute("aria-labelledby") && !n.getAttribute("aria-label")) {
    const words = (node) => (node.nodeType === 3 ? node.data : ["select", "textarea", "input", "script", "style"].includes(node.localName) ? " " : [...node.childNodes].map(words).join(""));
    const text = squeeze([...n.labels].map(words).join(" "));
    if (text) return text;
  }
  return label(n);
}
/** A name that a program makes up anew with every page is no sign. */
const stable = (text) => Boolean(text) && text.length <= 80 && !/\d{3,}|[:«»]|(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{8,}|[a-f0-9]{8,}/i.test(text);
const hrefOf = (n) => { const u = n.localName === "a" ? URL.parse(n.href) : null; return u && /^https?:$/.test(u.protocol) ? (u.origin === location.origin ? "" : u.origin) + u.pathname : null; };
function signsOf(n) {
  const all = {
    id: n.id, name: n.getAttribute("name"), testid: ["data-testid", "data-test-id", "data-test", "data-qa", "data-cy"].map((a) => n.getAttribute(a)).find(Boolean),
    autocomplete: n.getAttribute("autocomplete"), title: n.title,
  };
  const out = Object.fromEntries(Object.entries(all).filter(([key, value]) => (key === "title" ? value && value.length <= 80 : stable(value))));
  const href = hrefOf(n);
  if (href) out.href = href.slice(0, LONG);
  if (!control(n)) out.loose = "1";
  return out;
}

const HEADINGS = "h1, h2, h3, h4, h5, h6, legend, caption, [role=heading]";
const ROW = "tr, li, [role=row], [role=listitem], article";
/** What stands in the row of a control, or the heading above it. */
function nearOf(n) {
  const row = n.closest(ROW);
  if (row && row.parentElement?.children.length > 1) {
    const own = squeeze(n.innerText);
    const text = row.innerText.split(/[\n\t]+/).map(squeeze).find((part) => part && part !== own && /[\p{L}\d]/u.test(part));
    if (text) return text.slice(0, 80);
  }
  for (let p = n.parentElement; p; p = p.parentElement ?? p.getRootNode().host) {
    const above = [...p.querySelectorAll(HEADINGS)].filter((h) => !h.contains(n) && shown(h) && (h.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
    if (above) return squeeze(above.innerText).slice(0, 80);
    if (p === document.body) break;
  }
  return "";
}
function pathOf(n) {
  const parts = [];
  for (let p = n; p && p !== document.documentElement; p = p.parentElement ?? p.getRootNode().host) {
    const same = p.parentNode ? [...p.parentNode.children].filter((c) => c.localName === p.localName) : [p];
    parts.unshift(`${p.localName}${same.length > 1 ? same.indexOf(p) + 1 : ""}`);
  }
  return parts.join(">").slice(-LONG);
}

const PRESSED = /^(button|link|tab|menuitem\w*|option|treeitem)$/;
const alike = (a, b) => a === b || (PRESSED.test(a) && PRESSED.test(b));
/** A name as it is compared: without case, end marks and a counter such as "(3)". */
const norm = (s) => squeeze(s).normalize("NFKC").toLowerCase().replace(/\s*[([]\d+[)\]]$/, "").replace(/[\s.…:*]+$/, "");
/** Things that a page listens to without saying that they can be pressed. */
const pointed = (n) => getComputedStyle(n).cursor === "pointer" && (!n.parentElement || getComputedStyle(n.parentElement).cursor !== "pointer");
function pool(wanted, loose) {
  const out = [];
  for (const n of all(document)) if ((control(n) || (loose && pointed(n))) && alike(kind(n), wanted) && shown(n)) out.push(n);
  return out;
}

function describe(n) {
  const [name, signs] = [nameOf(n), signsOf(n)];
  const same = pool(kind(n), signs.loose).filter((x) => norm(nameOf(x)) === norm(name));
  const at = Math.max(0, same.indexOf(n));
  return { kind: kind(n), name, signs, near: nearOf(n), at, of: Math.max(same.length, 1), frame: null, path: pathOf(n) };
}

const KEYS = ["testid", "id", "name", "href", "title"];
const has = (n, signs, keys) => { const own = signsOf(n); return keys.some((key) => signs[key] && own[key] === signs[key]); };

/** The one control that fits, or why there is none: "not_found", "ambiguous" or "renamed". */
function find(target) {
  const { signs } = target;
  const here = pool(target.kind, signs.loose);
  const name = norm(target.name);
  let left = name ? here.filter((n) => norm(nameOf(n)) === name) : [];
  if (!name) {
    const known = here.filter((n) => !norm(nameOf(n)) && has(n, signs, KEYS));
    if (known.length === 1) return { node: known[0] };
    const placed = here.filter((n) => !norm(nameOf(n)) && pathOf(n) === target.path);
    // Nothing but its place speaks for it, so the owner has to look.
    return placed.length === 1 ? { node: placed[0], nameless: true } : { missing: "not_found" };
  }
  if (!left.length) {
    if (target.kind === "field" || target.kind === "list") {
      const known = here.filter((n) => has(n, signs, ["testid", "name", "id"]));
      return known.length === 1 ? { node: known[0] } : { missing: "not_found" };
    }
    const other = here.filter((n) => has(n, signs, ["testid", "id", "name"]));
    return other.length === 1 ? { missing: "renamed", now: nameOf(other[0]) } : { missing: "not_found" };
  }
  if (signs.pick === "first") return { node: left[0] };
  if (left.length === 1 && target.of === 1) return { node: left[0] };
  // There were several, so what stands next to it belongs to its name. Without it, any other would be a guess.
  if (target.of > 1 && norm(target.near)) {
    left = left.filter((n) => norm(nearOf(n)).includes(norm(target.near)) || norm(n.closest(ROW)?.innerText).includes(norm(target.near)));
    if (!left.length) return { missing: "not_near" };
  }
  const narrow = (test) => { const fit = left.filter(test); if (fit.length) left = fit; };
  if (left.length > 1) narrow((n) => squeeze(nameOf(n)) === squeeze(target.name));
  if (left.length > 1 && target.of === 1) narrow((n) => norm(nearOf(n)) === norm(target.near));
  if (left.length > 1) narrow((n) => kind(n) === target.kind);
  for (const key of KEYS) if (left.length > 1 && signs[key]) narrow((n) => signsOf(n)[key] === signs[key]);
  if (left.length === 1) return { node: left[0] };
  const same = here.filter((n) => norm(nameOf(n)) === name);
  if (same.length === target.of && left.includes(same[target.at])) return { node: same[target.at] };
  return { missing: "ambiguous", count: left.length };
}

/* ---------- forms and what only a person can do ---------- */

const fields = (root) => [...all(root)].filter((n) => n.localName === "input" && shown(n) && !n.disabled);
/** About the form that a control sends off, or null if it sends none. */
function formOf(n, enter = false) {
  const form = n.form ?? null;
  const sends = enter || (n.localName === "button" ? n.type === "submit" : ["submit", "image"].includes(n.type));
  if (!form || !sends) return null;
  const method = (n.getAttribute("formmethod") || form.getAttribute("method") || "").toLowerCase();
  const inside = fields(form);
  const search = method !== "post" && (form.getAttribute("role") === "search" || Boolean(form.closest("[role=search], search")) || inside.some((i) => i.type === "search"));
  const button = enter ? [...form.elements].find((e) => e.type === "submit" && !e.disabled) : null;
  return {
    method, search, password: inside.some((i) => secret(i) === "password"), button: button ? nameOf(button) : "",
    empty: inside.filter((i) => !i.value).map(secret).find(Boolean) ?? null,
  };
}

const big = (n) => { const r = n.getBoundingClientRect(); return r.width >= 60 && r.height >= 30; };
/** A puzzle that wants to see a person. One that is solved or works unseen does not count. */
function captcha() {
  if ([...document.querySelectorAll("[name$='captcha-response'], [name$='turnstile-response'], [name='smart-token']")].some((n) => n.value)) return false;
  return [...document.querySelectorAll("iframe[src*='captcha' i], iframe[src*='challenges.cloudflare' i], iframe[title*='captcha' i], .g-recaptcha, .h-captcha, .cf-turnstile, .smart-captcha, [id*='captcha' i], [class*='captcha' i]")]
    .some((n) => !n.closest(".grecaptcha-badge") && !/size=invisible/.test(n.src ?? "") && n.dataset.size !== "invisible" && shown(n) && big(n));
}

let last = performance.now();
new MutationObserver(() => { last = performance.now(); }).observe(document, { subtree: true, childList: true, characterData: true });
/** What the page is like right now. */
function state() {
  const asked = fields(document).filter((n) => !n.value && !n.readOnly).map(secret);
  return { url: location.href, title: document.title.slice(0, LONG), quiet: performance.now() - last, password: asked.includes("password"), code: asked.includes("code"), captcha: captcha(), ready: document.readyState !== "loading" };
}

let before = null;
/** Finds a control and leaves it where lib/page-tools.js takes it from. */
function look(target) {
  const found = find(target);
  if (!found.node) return { ...found, state: state() };
  const { node, nameless = false } = found;
  const world = (globalThis.fnqAgent ??= { next: 1, refs: new Map(), known: new WeakMap() });
  world.refs.set("replay", new WeakRef(node));
  const r = node.getBoundingClientRect();
  const still = before?.node === node && Math.abs(before.x - r.x) < 1 && Math.abs(before.y - r.y) < 1;
  before = { node, x: r.x, y: r.y };
  const checked = node.type === "checkbox" || node.type === "radio" ? node.checked : node.hasAttribute("aria-checked") ? node.getAttribute("aria-checked") === "true" : null;
  return {
    found: { expect: label(node), name: nameOf(node), kind: kind(node), signs: signsOf(node), near: nearOf(node), form: formOf(node), send: formOf(node, true), nameless, checked, secret: secret(node), disabled: Boolean(node.disabled || node.getAttribute("aria-disabled") === "true"), still },
    state: state(),
  };
}
const held = () => globalThis.fnqAgent?.refs.get("replay")?.deref() ?? null;
/** A new tab for a click of a program would be blocked, so the page opens here. */
function here() {
  const node = held()?.closest("a[target], area[target]");
  if (node && !/^_(self|top|parent)$/i.test(node.target)) node.target = "_self";
}
/** Presses Enter in the field without touching what is in it. */
function enter() {
  const node = held();
  if (!node?.isConnected) return false;
  node.focus();
  const key = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
  const go = node.dispatchEvent(new KeyboardEvent("keydown", key));
  node.dispatchEvent(new KeyboardEvent("keyup", key));
  if (go && node.localName === "input") node.form?.requestSubmit();
  return true;
}

/* ---------- the picture ---------- */

/** Draws the page from its places: names of controls and headings as words, all other text as lines, fields empty. */
function sketch() {
  const [w, h] = [innerWidth || 1280, innerHeight || 800];
  const scale = 640 / w;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [640, Math.round(Math.min(h, w) * scale)];
  const g = canvas.getContext("2d");
  g.scale(scale, scale);
  const box = (r, fill, line) => { g.beginPath(); g.roundRect(r.x, r.y, r.width, r.height, Math.min(8, r.height / 3)); if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = 1.5 / scale; g.stroke(); } };
  const words = (text, r, color, size) => { g.save(); g.beginPath(); g.rect(r.x, r.y, r.width, r.height); g.clip(); g.fillStyle = color; g.font = `600 ${size}px system-ui, sans-serif`; g.textBaseline = "middle"; g.fillText(text, r.x + 6, r.y + r.height / 2); g.restore(); };
  g.fillStyle = "#151930";
  g.fillRect(0, 0, w, h);
  const seen = (n) => { const r = n.getBoundingClientRect(); return r.width > 3 && r.height > 3 && r.bottom > 0 && r.right > 0 && r.top < h && r.left < w ? r : null; };
  let count = 0;
  for (const n of all(document)) {
    if (count > 1500) break;
    const pressed = control(n);
    const heading = n.matches(HEADINGS);
    const plain = !pressed && !heading && [...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim()) && !n.closest("a, button, script, style");
    if (!pressed && !heading && !plain && !["img", "svg", "video", "canvas", "iframe"].includes(n.localName)) continue;
    const r = shown(n) && seen(n);
    if (!r) continue;
    count++;
    const size = Math.max(11 / scale, Math.min(r.height * 0.6, 26));
    if (pressed) {
      const field = ["field", "list"].includes(kind(n));
      box(r, field ? "#0d1021" : "#272d4d", field ? "#5b659f" : "#7c8cf0");
      words(nameOf(n), r, field ? "#9ba2c6" : "#e8eaf7", size);
    } else if (heading) words(squeeze(n.innerText), r, "#e8eaf7", size);
    else if (plain) for (const line of [...n.getClientRects()].slice(0, 12)) for (let y = line.y + 6; y < line.bottom && y < line.y + 200; y += 18) box({ x: line.x, y, width: Math.max(8, line.width * 0.9), height: 6 }, "#323963");
    else box(r, "#1c2140", "#323963");
  }
  const node = held();
  if (node?.isConnected && seen(node)) { const r = node.getBoundingClientRect(); box({ x: r.x - 5, y: r.y - 5, width: r.width + 10, height: r.height + 10 }, null, "#f7c744"); }
  return canvas.toDataURL("image/webp", 0.75);
}

globalThis.fnqSigns = { all, control, shown, label, nameOf, kind, secret, describe, find, look, state, formOf, here, enter, sketch, held, pointed, words: WORDS };
})();
