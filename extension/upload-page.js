/**
 * Clean uploads, in web pages, in a world of its own, once the owner has turned them on.
 *
 * One rule: a photo or a PDF goes out by itself only when it is clean. Otherwise it is kept back until the owner clicks.
 * So a file is taken away from the page first, at the very first event, and everything else comes after that.
 */
(() => {
const alive = () => Boolean(chrome.runtime?.id);
if (globalThis.fnqUpload) return; // a page can get this file twice
globalThis.fnqUpload = true;
if (!(document.documentElement instanceof HTMLElement) && document.documentElement) return;

const t = (name, ...values) => chrome.i18n.getMessage(name, values.map(String));
/** Said when fnq was loaded anew, and then it can no longer look up any text. */
const LOST = t("uploadLost"), CLOSE = t("uploadOk"), HIDE = t("close");
const LIMIT = 100 * 1024 * 1024;
const PIECE = 512 * 1024;
const AT_ONCE = 4;
const NEXT_LASTS = 5 * 60_000;

/* ---------- which files ---------- */

const HEIC = /\.(hei[cf]|hif)$/i;
const NEEDS = /\.(jpe?g|jpe|jfif|png|webp|pdf|hei[cf]|hif|avif|jxl|tiff?|dng|cr[23]|nef|arw|raf|orf|rw2)$/i;
const DRAWN = /^image\/(gif|svg\+xml|bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon)$/;
const TOLD = /\.(gif|svg|mp4|m4v|mov|avi|mkv|webm|mp3|m4a|wav|docx?|xlsx?|pptx?|odt|ods|odp|rtf|pages|numbers|key|epub)$/i;
/** Decided by name and type, because an event cannot wait until a file is read. */
const needs = (f) => NEEDS.test(f.name) || f.type === "application/pdf" || (f.type.startsWith("image/") && !DRAWN.test(f.type));
const told = (f) => TOLD.test(f.name) || /^(video|audio)\//.test(f.type) || DRAWN.test(f.type);
/** Whether this is a photo or a PDF under another name. */
async function disguised(file) {
  const head = new TextDecoder("latin1").decode(await file.slice(0, 16).arrayBuffer());
  return /^(\xff\xd8\xff|\x89PNG|RIFF[^]{4}WEBP|%PDF-|II\*\0|MM\0\*|[^]{4}ftyp(hei|mif1|avif))/.test(head);
}

/* ---------- where and when ---------- */

let state = { on: true, hidden: [] };
let known = false; // until then every file is kept
let gone = false; // whether a newer script has taken over
let next = 0; // until when the next upload may go out as it is
const frames = location.ancestorOrigins;
const site = frames.length ? URL.parse(frames[frames.length - 1])?.hostname : location.hostname;
const wanted = () => state.on && !state.hidden.includes(site);
const load = (upload) => { state = { on: true, hidden: [], ...upload }; known = true; };
const loaded = chrome.storage.local.get("upload").then(({ upload }) => load(upload));
const onStored = ({ upload }) => { if (upload) load(upload.newValue); };
chrome.storage.local.onChanged.addListener(onStored);

const tell = (message) => chrome.runtime.sendMessage(message).then((r) => r?.ok === true, () => false);
/** Uses up the permission for one upload in this tab. */
function takeNext() {
  const yes = Date.now() < next;
  if (yes) { next = 0; tell({ upload: "next", on: false }); }
  return yes;
}

/** The last click: whether Option was held, and where the card should stand. */
let click = { alt: false, at: null, when: 0 };
function onClick(e) {
  if (!e.isTrusted || e.target === host) return;
  const box = e.target instanceof Element ? e.target.getBoundingClientRect() : null;
  const at = box && box.width > 0 && box.height < 200 ? { x: box.left, y: box.bottom } : { x: e.clientX, y: e.clientY };
  const now = Date.now();
  // A label clicks its field by itself, right after the person.
  click = now - click.when < 100 ? { ...click, alt: click.alt || e.altKey } : { alt: e.altKey, at, when: now };
}
function onKey(e) { if (e.isTrusted && e.key !== "Alt") click = { ...click, alt: false }; }

/* ---------- cleaning ---------- */

const kept = (file, reason) => ({ file, reason });

function jpegName(name) {
  const bare = name.replace(HEIC, "");
  return /\.(jpe?g|jpe|jfif)$/i.test(bare) ? bare : `${bare}.jpg`;
}

/** Resolves to `{ file, clean, turned, removed, stays }` or `{ file, reason }`, and never fails. */
async function cleaned(file, job) {
  if (!alive()) return kept(file, "lost");
  if (file.size > LIMIT) return kept(file, "too_big");
  let port;
  try {
    port = chrome.runtime.connect({ name: "upload" });
    const waiting = [];
    port.onMessage.addListener(({ ok, error }) => { const w = waiting.shift(); if (error) w?.reject(Object.assign(new Error(error), { code: error })); else w?.resolve(ok); });
    port.onDisconnect.addListener(() => { for (const w of waiting.splice(0)) w.reject(Object.assign(new Error("closed"), { code: "host_stopped" })); });
    job.stop = () => { port.disconnect(); for (const w of waiting.splice(0)) w.reject(new Error("stopped")); };
    const ask = (message) => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); port.postMessage(message); });
    const inPieces = async (size, one) => {
      let at = 0;
      const run = async () => { while (at < size && !job.off) { const from = at; at += PIECE; await one(from); } };
      await Promise.all(Array.from({ length: AT_ONCE }, run));
    };
    // Reading takes a different time for each part, but they have to leave in their order.
    let line = Promise.resolve();
    await inPieces(file.size, (from) => {
      const bytes = file.slice(from, from + PIECE).bytes().catch(() => { throw Object.assign(new Error("unreadable"), { code: "unreadable" }); });
      const sent = line.then(async () => { const put = (await bytes).toBase64(); return { answer: ask({ put }) }; });
      line = sent.catch(() => {});
      return sent.then(({ answer }) => answer);
    });
    if (job.off) return kept(file, "crashed");
    const done = await ask({ run: true });
    if (done.state !== "clean") return kept(file, done.reason ?? "crashed");
    const parts = [];
    let size = 0;
    await inPieces(done.size, async (from) => { const part = Uint8Array.fromBase64((await ask({ get: from })).data); parts[from / PIECE] = part; size += part.length; });
    if (size !== done.size) return kept(file, "crashed");
    // The new time says when it was cleaned, not when the picture was taken.
    // Some programs give a JPEG the name of a HEIC.
    const jpeg = done.converted || (done.kind === "jpeg" && HEIC.test(file.name));
    const clean = new File(parts, jpeg ? jpegName(file.name) : file.name, { type: jpeg ? "image/jpeg" : file.type });
    return { file, clean, turned: done.converted, removed: done.removed, stays: done.stays };
  } catch (e) {
    return kept(file, e.code === "unreadable" ? "unreadable" : e.code === "too_large" ? "too_big" : !alive() ? "lost" : "host");
  } finally {
    job.stop = () => {};
    try { port?.disconnect(); } catch { /* it has gone with fnq */ }
  }
}

const list = (words) => new Intl.ListFormat(chrome.i18n.getUILanguage(), { type: "conjunction" }).format(words);
const NOT_HERE = () => [["next", t("uploadNext")], ["hide", t("uploadNotHere")]];

/**
 * Turns the files that the owner gave into those that the site gets, in the same order, or into null for none.
 * Asks whenever something cannot be cleaned or would be left.
 */
async function decide(files, { job, at, folder, alt = null }) {
  if (!alive()) { card({ id: job.id, at, rows: [{ text: LOST, bad: true }], acts: [["ok", CLOSE]] }); return null; }
  await loaded;
  if (!wanted()) return files;
  // Given before fnq knew its settings, so nobody has looked yet whether they may go out as they are.
  if (alt !== null && !folder && (alt || takeNext())) { report(files.map((file) => ({ file, [needs(file) ? "asIs" : "passed"]: true })), job.id, at); return files; }
  const answers = (spec) => new Promise((resolve) => { waiting.set(job.id, resolve); card({ ...spec, id: job.id, at, asks: true }); });
  if (folder) {
    const answer = await answers({ rows: [{ text: t("uploadFolder"), bad: true }], acts: [["next", t("uploadNext")], ["none", t("uploadOk")]], cross: "none" });
    if (answer === "next") allowNext(job.id, at);
    else uncard(job.id);
    return null;
  }
  const busy = setTimeout(() => answers({ rows: [{ text: files.length > 1 ? t("uploadBusyMany", files.length) : t("uploadBusy", files[0].name) }], acts: [["none", t("uploadDont")]] })
    .then(() => cancel(job)), 300);
  const results = [];
  // One after another, because large ones together would use up the memory.
  for (const file of files) if (!job.off) results.push(needs(file) ? await cleaned(file, job) : { file, clean: file, passed: true });
  clearTimeout(busy);
  waiting.delete(job.id);
  if (job.off) { uncard(job.id); return null; }
  if (results.some((r) => r.reason === "lost")) { card({ id: job.id, at, rows: [{ text: LOST, bad: true }], acts: [["ok", CLOSE]] }); return null; }

  const open = new Map(results.flatMap((r, n) => (r.reason || r.stays?.length ? [[String(n), r]] : [])));
  while (open.size) {
    const rows = [...open].map(([n, { file, reason, stays }]) => ({
      bad: true, text: reason ? t(`uploadKept_${reason}`, file.name) || t("uploadKept_crashed", file.name) : t(`uploadStays_${stays.join("_")}`, file.name),
      acts: [[n, t(reason ? "uploadSendAsIs" : "uploadSend")]],
    }));
    const answer = await answers({ rows, strong: t("uploadNotSent"), acts: [["none", t("uploadDont")]], cross: "none" });
    if (!open.has(answer)) { uncard(job.id); return null; }
    if (open.get(answer).reason) Object.assign(open.get(answer), { clean: open.get(answer).file, asIs: true });
    open.delete(answer);
  }
  if (job.off) return null;
  report(results, job.id, at);
  return results.map((r) => r.clean);
}

const PARTS = ["location", "date", "camera", "author", "title", "program", "comment", "preview", "history", "other"];
/** Tells what happened to files that are on their way. */
function report(results, id, at) {
  const rows = [];
  const say = (some, one, many) => { if (some.length) rows.push({ text: some.length > 1 ? many(some.length) : one(some[0].file.name) }); };
  const done = results.filter((r) => r.removed && !r.asIs);
  const turned = done.filter((r) => r.turned).length;
  const parts = PARTS.filter((part) => done.some((r) => r.removed.includes(part))).map((part) => t(`uploadPart_${part}`));
  if (done.length === 1 && turned) rows.push({ text: parts.length ? t("uploadJpg", done[0].file.name, list(parts)) : t("uploadJpgPlain", done[0].file.name) });
  else if (parts.length) say(done, (name) => t("uploadDone", name, list(parts)), (n) => t("uploadDoneMany", n, list(parts)));
  else say(done, (name) => t("uploadNothing", name), () => t("uploadNothingMany"));
  if (done.length > 1 && turned) rows.push({ text: t("uploadJpgMany", turned) });
  say(results.filter((r) => r.asIs), (name) => t("uploadAsIs", name), (n) => t("uploadAsIsMany", n));
  say(results.filter((r) => r.passed && told(r.file)), (name) => t("uploadNote", name), (n) => t("uploadNoteMany", n));
  if (rows.length) card({ id, rows, acts: parts.length || turned ? NOT_HERE() : [], leave: NEWS });
  else uncard(id);
  look(results.filter((r) => r.passed && !told(r.file)).map((r) => r.file));
}

/** A photo under a wrong name has left already. All that is possible is to say so. */
async function look(files) {
  for (const file of files) {
    if (await disguised(file).catch(() => false)) card({ id: newId(), rows: [{ text: t("uploadMissed", file.name), bad: true }], acts: [], leave: WARNING });
  }
}

/** How long a card stays that only tells something, and one that warns. Nobody has to answer them. */
const NEWS = 2500, WARNING = 8000;

const newId = () => `${Date.now()}-${Math.random()}`; // plain http pages have no crypto.randomUUID()
const newJob = () => ({ id: newId(), off: false, stop: () => {} });
function cancel(job) {
  job.off = true;
  job.stop();
  const go = waiting.get(job.id);
  waiting.delete(job.id);
  go?.("none");
}

function allowNext(id, at) {
  tell({ upload: "next", on: true });
  card({ id, rows: [{ text: t("uploadNextSet") }], acts: [], leave: NEWS });
}

/** Files that may pass untouched, with the browser's own event. */
function passes(files, { alt, folder, at }) {
  if (!alive()) return !files.some(needs) || !wanted();
  if (!known) return false;
  if (!wanted()) return true;
  if (files.some(needs) || folder) {
    if (!alt && !takeNext()) return false;
    const some = files.filter(needs);
    report((some.length ? some : files).map((file) => ({ file, asIs: true })), newId(), at);
    return true;
  }
  report(files.map((file) => ({ file, passed: true })), newId(), at);
  return true;
}

/* ---------- fields ---------- */

const halt = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
const inside = (node) => { try { return node instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(node) : null; } catch { return node.shadowRoot ?? null; } };
const isField = (n) => n instanceof HTMLInputElement && n.type === "file";
const nameOf = (files) => [...files].map((f) => `${f.name}/${f.size}/${f.lastModified}`).join("|");
/** The lists of files that fnq has looked at. A new choice makes a new list, also of the same files. */
const settled = new WeakMap();

/** The browser hides what is inside a closed part, so look for the field that has just got its files. */
function fieldOf(event) {
  const from = event.composedPath()[0];
  if (isField(from)) return from;
  if (event instanceof InputEvent) return null; // somebody types
  const search = (root) => {
    for (const n of root?.querySelectorAll("*") ?? []) {
      if (isField(n) && n.files.length && settled.get(n) !== n.files) return n;
      const deep = search(inside(n));
      if (deep) return deep;
    }
  };
  return search(inside(from));
}

/** A page may take its field out while the person still chooses. From then on its events pass by the window. */
function follow(e) {
  const input = e.composedPath()[0];
  if (!isField(input)) return;
  for (const name of ["input", "change"]) input.addEventListener(name, onInput, true);
  // If a site takes only JPEG, the window for choosing greys out HEIC, although fnq can make a JPEG of it.
  const { accept } = input;
  if (!alive() || !known || !wanted() || !/\.jpe?g\b|image\/jpe?g/i.test(accept) || /hei[cf]|image\/\*/i.test(accept)) return;
  const more = ",.heic,.heif,.hif";
  input.accept = accept + more;
  setTimeout(() => { input.accept = input.accept.replace(more, ""); }); // by then the window has read it
}
const seen = new WeakSet();

/** Fields whose file is kept, with the button that wanted to send the form meanwhile. */
const holding = new Map();

function give(input, files) {
  input.files = files;
  settled.set(input, input.files);
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The field that was emptied just now. Its "change" is still to come, and the page must not hear it. */
let emptied = null;
function hush(e) { if (e.isTrusted && emptied && e.composedPath()[0] === emptied) e.stopImmediatePropagation(); }

// "input" comes first and leaves closed parts of a page, "change" does not.
function onInput(e) {
  if (!e.isTrusted || gone || seen.has(e)) return; // a page's own events are about files that came past here before
  seen.add(e);
  const input = fieldOf(e);
  if (!input?.files.length || settled.get(input) === input.files) return;
  const files = [...input.files];
  const { alt } = click;
  click = { ...click, alt: false };
  const box = input.getBoundingClientRect();
  const at = box.width > 1 && box.height > 1 ? { x: box.left, y: box.bottom } : click.at;
  const folder = input.webkitdirectory && files.some(needs);
  if (holding.has(input)) cancel(holding.get(input).job);
  if (Date.now() - dropped.when < 1000 && dropped.name === nameOf(files)) { settled.set(input, input.files); return; }
  if (passes(files, { alt, folder, at })) { holding.delete(input); settled.set(input, input.files); return; }
  halt(e);
  input.value = ""; // from now on nobody can read the original out of the field
  emptied = input;
  // Inside a closed part of the page it does not come past the window.
  const root = input.getRootNode();
  root.addEventListener("change", hush, true);
  setTimeout(() => { emptied = null; root.removeEventListener("change", hush, true); }); // it follows at once
  hold(input, files, { at, folder, alt: known ? null : alt });
}

async function hold(input, files, how) {
  const job = newJob();
  const mine = { job, sent: null };
  holding.set(input, mine);
  const out = await decide(files, { job, ...how }).catch((e) => { console.warn("fnq:", e.message); return null; });
  if (holding.get(input) !== mine) return; // another file was chosen meanwhile
  holding.delete(input);
  if (!out) return;
  const dt = new DataTransfer();
  for (const file of out) dt.items.add(file);
  give(input, dt.files);
  if (mine.sent?.form.isConnected) mine.sent.form.requestSubmit(mine.sent.by?.isConnected ? mine.sent.by : null);
}

function onSubmit(e) {
  const waits = [...holding].find(([input]) => input.form && input.form === e.target)?.[1];
  if (!waits) return;
  halt(e);
  waits.sent = { form: e.target, by: e.submitter };
}

/* ---------- drops and pastes ---------- */

let dropped = { name: "", when: 0 };
const KINDS = { drop: ["dataTransfer", DragEvent], paste: ["clipboardData", ClipboardEvent] };
/** The element under the pointer, also inside closed parts. */
function deepest(e) {
  let node = e.composedPath()[0];
  for (let root; (root = inside(node));) {
    const under = root.elementFromPoint(e.clientX, e.clientY);
    if (!under || under === node) break;
    node = under;
  }
  return node;
}

function onlyPicture(html) {
  if (!html) return true;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return !body.textContent.trim() && !body.querySelector("table") && body.querySelectorAll("img").length === 1;
}
let dragging = false;
function onDrag(e) { if (e.isTrusted) dragging = e.type === "dragstart"; }

function onTransfer(e) {
  const [key, Kind] = KINDS[e.type];
  const from = e[key];
  if (!e.isTrusted || !from?.files.length) return;
  const drop = e.type === "drop";
  // Copied from a page or a table: the browser puts in the text, and the picture is only a spare.
  // A picture alone also comes with a line of HTML, and then the picture is what counts.
  if (!drop && !onlyPicture(from.getData("text/html"))) return;
  // The page's own picture, dragged from one place of the page to another.
  if (drop && dragging && from.types.includes("text/html")) return;
  const files = [...from.files];
  const folder = drop && [...from.items].some((item) => item.webkitGetAsEntry()?.isDirectory);
  const at = drop ? { x: e.clientX, y: e.clientY } : null;
  if (passes(files, { alt: drop && e.altKey, folder, at })) {
    // On a field, the browser now puts them in and says so with an event of its own.
    if (drop) dropped = { name: nameOf(files), when: Date.now() };
    return;
  }
  const words = from.types.filter((type) => type !== "Files").map((type) => [type, from.getData(type)]);
  const { clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey, type } = e;
  const target = drop ? deepest(e) : e.composedPath()[0];
  halt(e);
  const event = { bubbles: true, cancelable: true, composed: true, clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey };
  const send = (name, of, dt) => target.dispatchEvent(new of(name, { ...event, [key]: dt }));
  handOver(files, { at, folder, alt: known ? null : drop && e.altKey }, (out) => {
    const dt = new DataTransfer();
    // The page still shows that something hovers over it.
    if (!out) { if (drop) send("dragleave", DragEvent, dt); return; }
    for (const file of out) dt.items.add(file);
    for (const [name, text] of words) dt.setData(name, text);
    if (!send(type, Kind, dt)) return;
    // Nobody took it, so do what the browser would have done.
    if (drop && isField(target)) give(target, dt.files);
    else if (target.isContentEditable) for (const file of out.filter((f) => f.type.startsWith("image/"))) insert(target, file);
  });
}
async function handOver(files, how, then) {
  const out = await decide(files, { job: newJob(), ...how }).catch((e) => { console.warn("fnq:", e.message); return null; });
  then(out);
}
function insert(target, file) {
  const reader = new FileReader();
  reader.onload = () => { target.focus(); document.execCommand("insertImage", false, reader.result); };
  reader.readAsDataURL(file);
}

/* ---------- the card ---------- */

const CSS = `
* { box-sizing: border-box; }
.box { position: relative; display: grid; gap: 6px; font: 13px/1.4 system-ui, sans-serif; color: #e8eaf7; width: max-content; max-width: min(340px, calc(100vw - 16px)); padding: 10px 12px; padding-inline-end: 38px; margin-bottom: 6px; border: 1px solid #3a4270; border-radius: 14px; background: #1c2140; box-shadow: 0 6px 24px rgb(3 4 14 / .45); animation: come .12s; }
@keyframes come { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .box { animation: none; } }
p { margin: 0; overflow-wrap: anywhere; }
p[data-bad]::before { content: ""; display: inline-block; width: 7px; height: 7px; margin-inline-end: 7px; border-radius: 50%; background: #ffb86b; vertical-align: 1px; }
.acts { display: flex; flex-wrap: wrap; gap: 4px; }
button { height: 28px; margin: 0; padding: 0 10px; border: 0; border-radius: 9px; background: #2b335f; color: inherit; font: inherit; cursor: pointer; }
button:hover { background: #38427a; }
.cross { position: absolute; top: 5px; inset-inline-end: 5px; display: grid; place-items: center; width: 28px; padding: 0; background: none; }
.cross svg { width: 12px; height: 12px; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
button:focus-visible { outline: 2px solid #aab6ff; outline-offset: 1px; }
`;
const presses = new WeakMap();
/**
 * The page must not notice what happens on the card. It would take a click there for one outside of its own window,
 * and close that window together with the field. So the events end here, and the button is found by hand.
 */
function shield(e) {
  if (!host || e.target !== host) return;
  e.stopImmediatePropagation();
  if (e.type === "mousedown") e.preventDefault(); // the focus stays where it is
  if (e.type !== "click" || !e.isTrusted) return;
  const from = e.detail ? root.elementFromPoint(e.clientX, e.clientY) : root.activeElement;
  presses.get(from?.closest("button"))?.();
}
const SHIELDED = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "auxclick", "dblclick", "contextmenu", "touchstart", "touchend", "keydown", "keypress", "keyup", "focusin", "focusout"];

/** Who waits for an answer in this frame. */
const waiting = new Map();
const boxes = new Map();
let host = null, root;

const small = () => frames.length > 0 && (innerWidth < 340 || innerHeight < 180);
/** Shows a card, or puts a new one in the place of the old. A frame without room asks the page around it. */
async function card(spec) {
  if (small() && alive() && await tell({ upload: "card", spec: { ...spec, at: null } })) return;
  draw(spec);
}
const uncard = (id) => { if (boxes.has(id)) remove(id); else if (small()) tell({ upload: "card", spec: { id } }); };

function answered(id, value, at, asks) {
  if (value === "hide") { tell({ upload: "hide" }); remove(id); return; }
  if (waiting.has(id)) { const go = waiting.get(id); waiting.delete(id); go(value); return; }
  // The one who asks may be a frame inside this page.
  if (asks) tell({ upload: "answer", id, value });
  else if (value === "next") allowNext(id, at);
  else remove(id);
}

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** The cross. What it does harms nobody, so it works at once: it hides the card, or answers `cross`, which sends nothing. */
function crossOf(id, cross, at, asks) {
  const node = el("button", { type: "button", className: "cross", ariaLabel: HIDE, title: HIDE });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 12 12");
  path.setAttribute("d", "M2 2l8 8M10 2l-8 8");
  svg.append(path);
  node.append(svg);
  presses.set(node, () => (cross ? answered(id, cross, at, asks) : remove(id)));
  return node;
}

function draw({ id, rows, strong, acts, leave, at, asks, cross }) {
  if (!rows) return remove(id);
  const since = performance.now();
  // Only a person makes a trusted click, and nobody reads a card in half a second: a page may have lured the click here.
  const button = ([value, label]) => {
    const node = el("button", { type: "button" }, label);
    presses.set(node, () => { if (performance.now() - since > 500) answered(id, value, at, asks); });
    return node;
  };
  const line = ({ text, bad, acts: own = [] }) => {
    const p = el("p", {}, text);
    if (bad) p.dataset.bad = "";
    return own.length ? [p, el("div", { className: "acts" }, ...own.map(button))] : [p];
  };
  const box = el("div", { className: "box", role: strong ? "alert" : "status" }, ...rows.flatMap(line),
    ...(strong ? [el("p", {}, el("b", {}, strong))] : []), ...(acts.length ? [el("div", { className: "acts" }, ...acts.map(button))] : []), crossOf(id, cross, at, asks));
  const old = boxes.get(id);
  clearTimeout(old?.timer);
  appear();
  if (old) old.box.replaceWith(box); else root.append(box);
  const entry = { box, at: leave ? null : at ?? old?.at, timer: null };
  boxes.set(id, entry);
  if (leave) {
    const go = () => { if (box.matches(":hover, :focus-within")) entry.timer = setTimeout(go, 1000); else remove(id); };
    entry.timer = setTimeout(go, leave);
  }
  place();
}

function remove(id) {
  const entry = boxes.get(id);
  if (!entry) return;
  clearTimeout(entry.timer);
  entry.box.remove();
  boxes.delete(id);
  if (boxes.size) place();
  else { host?.remove(); host = null; }
}

function appear() {
  // Everything outside a modal dialog is covered and cannot be clicked.
  const home = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.fullscreenElement ?? document.documentElement;
  if (host?.isConnected && host.parentNode === home) return;
  if (!host) {
    host = document.createElement("fnq-upload");
    // The page's own rules must not change it.
    host.style.cssText = "all: initial !important; position: fixed !important; z-index: 2147483647 !important;";
    root = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  }
  home.append(host);
  host.popover = "manual";
  host.showPopover();
}

/** A question stands at the field or the drop. What only tells something stands at the top right, out of the way. */
function place() {
  const at = [...boxes.values()].findLast((entry) => entry.at)?.at;
  const { width, height } = host.getBoundingClientRect();
  const x = at ? Math.max(8, Math.min(at.x, innerWidth - width - 8)) : innerWidth - width - 16;
  const y = at ? Math.max(8, Math.min(at.y + 8, innerHeight - height - 8)) : 16;
  host.style.setProperty("left", `${x}px`, "important");
  host.style.setProperty("top", `${y}px`, "important");
}

/* ---------- when ---------- */

function onMessage(message, sender, respond) {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.upload === "card") { draw(message.spec); respond(true); }
  if (message?.upload === "answer" && waiting.has(message.id)) answered(message.id, message.value);
  if (message?.upload === "next") next = message.on ? Date.now() + NEXT_LASTS : 0;
}
chrome.runtime.onMessage.addListener(onMessage);

/** What upload-main.js could not send past here. A page can say this too, so it is not repeated all the time. */
let lastMiss = 0, clipboard = false;
function onMissed({ detail }) {
  if (!alive() || !wanted() || !["picker", "clipboard"].includes(detail) || Date.now() - lastMiss < 10_000 || (detail === "clipboard" && clipboard)) return;
  lastMiss = Date.now();
  clipboard ||= detail === "clipboard";
  card({ id: newId(), rows: [{ text: t(`uploadMissed_${detail}`), bad: true }], acts: [], leave: WARNING });
}

const EVENTS = [...SHIELDED.map((name) => [name, shield]), ["click", follow], ["fnq-upload-field", follow], ["dragstart", onDrag], ["dragend", onDrag], ["input", onInput], ["change", hush], ["submit", onSubmit], ["drop", onTransfer], ["paste", onTransfer], ["click", onClick], ["keydown", onKey], ["fnq-upload", onMissed], ["fnq-upload-new", leave]];
/** Adding the same function twice does nothing, so this can run as often as it likes. */
function listen() { for (const [name, fn] of EVENTS) addEventListener(name, fn, true); }
listen();
// document.open() takes all listeners away and puts a new root into the same document.
const watch = new MutationObserver(listen);
watch.observe(document, { childList: true });

/** fnq was loaded anew and has put a new script into this page. That one lives in a world of its own, so it calls. */
function leave() {
  if (alive()) return;
  gone = true;
  watch.disconnect();
  for (const [name, fn] of EVENTS) removeEventListener(name, fn, true);
  for (const id of [...boxes.keys()]) remove(id);
}
dispatchEvent(new CustomEvent("fnq-upload-new"));
})();
