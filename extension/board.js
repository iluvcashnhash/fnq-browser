import { attempt, el, explain, host, icon, onEvent, t, toast, translate } from "./lib/ui.js";
import { editBoard, openBoards, shelfOf } from "./lib/boards.js";
import { confirmThat } from "./lib/dialog.js";
import { markdown, tick } from "./lib/markdown.js";
import { withMath } from "./lib/math/view.js";
import { openMenu } from "./lib/menu.js";
import { noteOf } from "./lib/note.js";
import { artClass, artName, artView, dress, lettersOf, saveFile, svg } from "./lib/canvas/art.js";
import { SIDES, lineAround, lineBetween, sidesOf, spotFor, trace } from "./lib/canvas/geometry.js";
import { setupHandles } from "./lib/canvas/handles.js";
import { tidy } from "./lib/canvas/layout.js";
import { joined, leadsBack, linesTo, withLines, withLinesOf } from "./lib/canvas/links.js";
import { release, upload } from "./lib/canvas/media.js";
import { outline } from "./lib/canvas/outline.js";
import { setupFlash } from "./lib/flash/make.js";
import { bookAt, mediaAt } from "./lib/web.js";
import { openBook } from "./lib/books.js";
import { openMedia } from "./lib/media/open.js";
import { richText } from "./lib/rich.js";
import { setupTools, stepSize } from "./lib/canvas/tools.js";
import { MAC, command, keys } from "./lib/system.js";

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const view = $("#view");
const plane = $("#plane");
const WIDTH = 230;
const EMPTY = 50; // how high a card without text is
const PREVIEW = 1200; // characters of a card's text that its board shows

let board = params.get("folder"); // a folder, a board of its own, or null for the shared one
let shelf = []; // all boards, in the order they are switched through
let cards = new Map();
let camera = { x: 60, y: 60, zoom: 1 };
const cameras = new Map(); // where each board was left
const picked = new Set();

/* ---------- loading and drawing ---------- */

async function allCards(where, trashed) {
  const out = [];
  for (let offset = 0; offset !== null;) {
    const page = await host("card_list", { folder: where, trashed, offset });
    out.push(...page.cards);
    offset = page.next;
  }
  return out;
}

const ownTab = (await chrome.tabs.getCurrent())?.id;
let held = false; // the pointer is down
let changed = 0; // how often this tab has changed something
let storing = Promise.resolve();
let later;
for (const [name, on] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false]]) addEventListener(name, () => { held = on; }, true);
/** Nothing may move under a hand that draws, drags or writes. */
const atWork = () => held || editing || document.activeElement?.matches("textarea, input, [contenteditable]");
function catchUp() {
  clearTimeout(later);
  if (atWork()) later = setTimeout(catchUp, 500);
  else load({ calm: true }).catch(() => {});
}

let known = null;
/** Notes and quotes go to the board that was open last, and inside a folder to the one of its boards that was. */
function noteOpened({ id, folder, main }) {
  const now = `${folder} ${id}`;
  if (known === now) return; // a tab in the background that loads again was not opened
  known = now;
  chrome.storage.local.set({ ...(main ? {} : { board: id }), ...(folder ? { [`boardIn:${folder}`]: id } : {}) });
}

let turn = 0;
/** `calm`: only if the person at this board changes nothing meanwhile. Otherwise the answer is old and it asks again. */
async function load({ calm = false } = {}) {
  const mine = ++turn;
  const before = [storing, changed];
  await storing; // or the answer would miss what was just changed
  const all = shelfOf(...await Promise.all([host("folder_list"), host("board_list")]));
  const where = all.some((b) => b.id === board) ? board : null;
  const list = await allCards(where, false);
  if (mine !== turn) return; // another board was chosen meanwhile
  if (calm && (atWork() || before[0] !== storing || before[1] !== changed)) return catchUp();
  if (where !== board) forgetSteps();
  [shelf, board] = [all, where];
  // An open editor holds on to its card, so that card must stay the same object.
  cards = new Map(list.map((c) => [c.id, c.id === editing?.id ? Object.assign(editing, { label: "", links: [], ...c, rev: editing.rev, title: editing.title, body: editing.body }) : c]));
  for (const id of picked) if (!cards.has(id)) picked.delete(id);
  const here = shelf.find((b) => b.id === board);
  $("#where b").textContent = here.path;
  $("#where").dataset.color = here.color ?? "";
  $("#where").title = here.path;
  document.title = `${here.name} · fnq`;
  const url = new URL(location.href);
  url.search = board ? new URLSearchParams({ folder: board }) : "";
  history.replaceState(null, "", url); // the browser finds an open board by its address
  noteOpened(here);
  draw();
}

const nodes = new Map(); // card id -> its element
const arts = new WeakMap();
/** Changes when the inside of a card has to be drawn again. Its place and size do not count. */
function sign(card) {
  const { art } = card;
  if (art && !arts.has(art)) arts.set(art, JSON.stringify(art));
  return [card.title, card.body, card.color, art ? arts.get(art) : card.source?.quote, ["rect", "ellipse"].includes(art?.kind) ? `${card.w} ${card.h}` : ""].join("\0");
}

/** Only what changed is drawn again, so a video keeps playing and thousands of strokes stay quick. */
function draw() {
  for (const [id, node] of nodes) if (!cards.has(id)) { node.remove(); nodes.delete(id); }
  for (const card of cards.values()) refresh(card);
  $("#hint").hidden = cards.size > 0;
  drawLines();
  handles.draw();
  tools.show();
}
function refresh(card) {
  let node = nodes.get(card.id);
  const now = sign(card);
  if (node?.sign !== now) {
    const fresh = card.art ? thingView(card) : cardView(card);
    fresh.sign = now;
    const focused = node?.contains(document.activeElement);
    if (node) node.replaceWith(fresh); else plane.append(fresh);
    nodes.set(card.id, node = fresh);
    if (focused) node.focus({ preventScroll: true });
  }
  place(node, card);
  mark(node);
}

const tint = (card) => (card.color ? { color: card.color } : {});
function thingView({ id, ...card }) {
  return el("article", { class: `item ${artClass(card)}`, tabIndex: 0, data: { id, ...tint(card) }, "aria-label": artName(card), oncontextmenu: (e) => cardMenu(e, cards.get(id)) }, ...artView(card), mediaAt(card.source?.url) ? bookLink(card.source) : null);
}
/** Whole lines only, so that nothing is cut in its middle. */
function beginning(text) {
  if (text.length <= PREVIEW) return text;
  const end = text.lastIndexOf("\n", PREVIEW);
  return text.slice(0, end > 0 ? end : PREVIEW);
}
function cardView({ id, ...card }) {
  const quote = card.source?.quote;
  return el("article", { class: "item card", tabIndex: 0, data: { id, ...tint(card) }, "aria-label": card.title || t("untitled"), oncontextmenu: (e) => cardMenu(e, cards.get(id)) },
    card.title || (!quote && !card.body) ? el("h2", {}, ...withMath(card.title || t("untitled"))) : null,
    quote ? el("p", { class: "quote" }, ...withMath(quote.slice(0, 400))) : null,
    bookAt(card.source?.url) || mediaAt(card.source?.url) ? bookLink(card.source) : null,
    card.body ? el("div", { class: "text" }, ...markdown(beginning(card.body), attempt((line) => tickBox(cards.get(id), line)))) : null,
    // A pointer is handled on the board itself, because these buttons also pull lines. One of them is enough for the keyboard.
    ...Object.keys(SIDES).map((side) => el("button", { class: "branch", data: { side }, tabIndex: side === "right" ? 0 : -1, "aria-label": t("branch"), title: t("branchHow"), onclick: (e) => { e.stopPropagation(); if (e.detail === 0) branch(cards.get(id), side); } }, icon("plus"))));
}
/** Leads to the place in the book or film, in the tab that shows it already. */
function bookLink({ url, title }) {
  return el("a", { class: "to-book", href: url, title, draggable: false, onclick: toBook }, icon(mediaAt(url) ? "media" : "books"), el("span", { class: "ellipsis" }, title));
}
function toBook(e) {
  const media = mediaAt(e.currentTarget.href);
  if (media) { e.preventDefault(); return attempt(openMedia)(media.id, media); }
  const book = bookAt(e.currentTarget.href);
  if (!book) return;
  e.preventDefault();
  attempt(openBook)(book.id, book.at);
}
$("#source a").addEventListener("click", toBook);
const nodeOf = (id) => nodes.get(id);
// Drawn formulas have another size than their source, and lines end at the edges of the cards.
document.addEventListener("math", () => { drawLines(); handles.draw(); });
function place(node, card) {
  const { art } = card;
  const px = (v) => (v == null ? "" : `${v}px`);
  Object.assign(node.style, { left: px(card.x), top: px(card.y), zIndex: card.layer || "", width: px(card.w), fontSize: art?.kind === "text" ? px(art.size) : "", maxWidth: art?.kind === "text" && card.w != null ? "none" : "",
    height: art?.kind === "media" ? "" : px(card.h) });
  // A player has a caption under it, so its height belongs to the picture alone.
  if (art?.kind === "media" && card.h) node.firstElementChild.style.height = px(card.h);
}
function mark(node) {
  node.classList.toggle("open", node.dataset.id === editing?.id);
  node.classList.toggle("picked", picked.has(node.dataset.id));
  node.classList.toggle("written", Boolean(writing?.card) && node.dataset.id === writing.card.id);
}
function markAll() { for (const node of nodes.values()) mark(node); handles.draw(); tools.show(); }

const boxOf = (card) => { const { offsetWidth: w, offsetHeight: h } = nodeOf(card.id); return { x: card.x, y: card.y, w, h }; };
let lines = new Map(); // the ids of both cards -> the line between them
const isFurther = ({ card, from }) => card.parent !== from;
/** `pulled` is a line on its way from a card to the pointer. */
function drawLines(pulled) {
  lines = new Map();
  const boxes = new Map(); // measured once, and only where a line needs it
  const box = (id) => boxes.get(id) ?? boxes.set(id, boxOf(cards.get(id))).get(id);
  const put = (card, from, label, line) => lines.set(`${from} ${card.id}`, { card, from, label, ...line });
  for (const [id, branches] of Map.groupBy([...cards.values()].filter((c) => cards.has(c.parent)), (c) => c.parent)) {
    sidesOf(box(id), branches.map((c) => box(c.id))).forEach((side, i) => put(branches[i], id, branches[i].label, lineBetween(box(id), box(branches[i].id), side)));
  }
  const further = [...cards.values()].flatMap((card) => (card.links ?? []).filter((l) => cards.has(l.from)).map((l) => [card, l]));
  if (further.length) {
    // Branches have their place on a map. The other lines go across it, so they and their words look for a way.
    const solid = [...cards.values()].filter((c) => !c.art || ["text", "media"].includes(c.art.kind)).map((c) => box(c.id));
    for (const [card, { from, label }] of further) put(card, from, label, lineAround(box(from), box(card.id), solid));
    const words = [];
    const size = ({ label }) => ({ w: Math.min(170, label.length * 7 + 20), h: label.length * 7 > 150 ? 42 : 25 });
    const spot = (line, p) => { line.spot = p; const { w, h } = size(line); words.push({ x: p.x - w / 2, y: p.y - h / 2, w, h }); };
    const named = [...lines.values()].filter((l) => l.label);
    for (const line of named) if (!isFurther(line)) spot(line, line.at(0.5));
    const crossing = named.filter(isFurther);
    const traces = new Map(crossing.length ? [...lines.values()].map((l) => [l, trace(l)]) : []);
    for (const line of crossing) spot(line, spotFor(line, size(line), [...solid, ...words], [...traces].flatMap(([l, points]) => (l === line ? [] : points))));
  }
  // The page is only measured above and written once here, or each line would lay it out again.
  $("#lines").replaceChildren(...[...lines].flatMap(([id, line]) => [svg("path", { d: line.d, class: "reach", "data-link": id }), svg("path", { d: line.d, class: isFurther(line) ? "line further" : "line" })]),
    ...(pulled ? [svg("path", { d: lineBetween(box(pulled.card.id), { ...pulled.to, w: 0, h: 0 }, pulled.side).d, class: "line" })] : []));
  drawLabels();
}

/* ---------- lines and the words on them ---------- */

const labels = new Map(); // the same ids -> the words
let naming = null; // closes the open field
const lineAt = (e) => { const id = e.target.closest("[data-link]")?.dataset.link; return lines.has(id) ? id : null; };
function drawLabels() {
  for (const [id, node] of labels) if (!lines.get(id)?.label) { node.remove(); labels.delete(id); }
  for (const [id, { label, at, spot = at(0.5) }] of lines) {
    if (!label) continue;
    let node = labels.get(id);
    // A pointer is handled on the board itself, which can also be moved from here.
    if (!node) $("#labels").append(node = el("button", { class: "label", data: { link: id }, title: t("labelEdit"), onclick: (e) => { if (e.detail === 0) writeLabel(id); } }));
    labels.set(id, node);
    if (node.words !== label) node.replaceChildren(...withMath(node.words = label));
    Object.assign(node.style, { left: `${spot.x}px`, top: `${spot.y}px` });
  }
}
const lay = (card, list) => [card, withLines(cards, card, list)];
const setLabel = ({ card, from }, label) => arrange([card.parent === from ? [card, { label }] : [card, { links: card.links.map((l) => (l.from === from ? { from, label } : l)) }]]);
const cut = ({ card, from }) => arrange([lay(card, linesTo(card).filter((l) => l.from !== from))]);
/** One more line. Two cards need only one between them. */
function connect(from, to) {
  if (joined(from, to)) return toast(t("alreadyJoined"));
  return arrange([lay(to, [...linesTo(to), { from: from.id, label: "" }])]);
}
function writeLabel(id) {
  naming?.();
  const line = lines.get(id);
  const { x, y } = line.spot ?? line.at(0.5);
  const field = el("input", { class: "label-field", value: line.label ?? "", maxLength: 120, autocomplete: "off", placeholder: t("labelHint"), "aria-label": t("labelLine") });
  Object.assign(field.style, { left: `${x}px`, top: `${y}px` });
  const close = (keep = true) => {
    if (naming !== close) return;
    naming = null;
    const label = field.value.trim().replace(/\s+/g, " ");
    field.remove();
    const now = lines.get(id); // drawn again meanwhile, it is another object
    if (keep && now && label !== (now.label ?? "")) setLabel(now, label);
  };
  naming = close;
  field.addEventListener("blur", () => close());
  field.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || !["Enter", "Escape"].includes(e.key)) return;
    e.preventDefault();
    close(e.key === "Enter");
    (labels.get(id) ?? nodeOf(line.card.id))?.focus({ preventScroll: true });
  });
  $("#labels").append(field);
  field.focus({ preventScroll: true });
  field.select();
}
function lineMenu(e, id) {
  const { card, from, label } = lines.get(id);
  openMenu(e, [
    { label: t(label ? "labelEdit" : "labelLine"), icon: "label", run: () => writeLabel(id) },
    ...(label ? [{ label: t("labelRemove"), icon: "eraser", run: () => setLabel({ card, from }, "") }] : []),
    // Arranging the board follows one line to each card.
    ...(isFurther({ card, from }) && !leadsBack(cards, from, card) ? [{ label: t("mainLine"), icon: "tree-right", run: () => arrange([lay(card, linesTo(card).toSorted((a, b) => (b.from === from) - (a.from === from)))]) }] : []),
    null,
    { label: t("cutLine"), icon: "close", run: () => cut({ card, from }) },
  ]);
}

/* ---------- moving around ---------- */

function applyCamera() {
  const { x, y, zoom } = camera;
  plane.style.setProperty("--zoom", zoom); // dots and frames keep their size on the screen
  plane.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  view.style.backgroundPosition = `${x}px ${y}px`;
  view.style.backgroundSize = `${26 * zoom}px ${26 * zoom}px`;
  $("#zoom").textContent = `${Math.round(zoom * 100)}%`;
}
function toPlane(clientX, clientY) {
  const box = view.getBoundingClientRect();
  return { x: (clientX - box.left - camera.x) / camera.zoom, y: (clientY - box.top - camera.y) / camera.zoom };
}
function zoomTo(wanted, clientX, clientY) {
  const box = view.getBoundingClientRect();
  const at = toPlane(clientX ?? box.left + box.width / 2, clientY ?? box.top + box.height / 2);
  const zoom = Math.min(2, Math.max(0.2, wanted));
  camera.x += at.x * (camera.zoom - zoom);
  camera.y += at.y * (camera.zoom - zoom);
  camera.zoom = zoom;
  applyCamera();
}
view.addEventListener("wheel", (e) => {
  e.preventDefault();
  // A trackpad pinch arrives as ctrl + wheel.
  if (e.ctrlKey || e.metaKey) return zoomTo(camera.zoom * Math.exp(-e.deltaY / 120), e.clientX, e.clientY);
  camera.x -= e.deltaX;
  camera.y -= e.deltaY;
  applyCamera();
}, { passive: false });

function fit() {
  if (!cards.size) camera = { x: 60, y: 60, zoom: 1 };
  else {
    const all = [...cards.values()];
    const [x1, y1] = [Math.min(...all.map((c) => c.x)), Math.min(...all.map((c) => c.y))];
    const [x2, y2] = [Math.max(...all.map((c) => c.x + (nodeOf(c.id)?.offsetWidth || 0))), Math.max(...all.map((c) => c.y + (nodeOf(c.id)?.offsetHeight || 0)))];
    const zoom = Math.max(0.2, Math.min(1, (view.clientWidth - 120) / Math.max(1, x2 - x1), (view.clientHeight - 220) / Math.max(1, y2 - y1)));
    camera = { zoom, x: (view.clientWidth - (x1 + x2) * zoom) / 2, y: (view.clientHeight - 60 - (y1 + y2) * zoom) / 2 }; // the tools lie at the bottom
  }
  applyCamera();
}

function show(card) {
  camera.x = view.clientWidth / 2 - (card.x + WIDTH / 2) * camera.zoom;
  camera.y = view.clientHeight / 2 - (card.y + 60) * camera.zoom;
  applyCamera();
}

/* ---------- pointer ---------- */

/** The card under each of the last two presses, if any. */
let pressed = [];
view.addEventListener("pointerdown", (e) => {
  pressed = [pressed.at(-1), under(e)[0]?.id];
  const panning = e.button === 1 || spaceDown || tools.state.tool === "hand";
  if ((e.button !== 0 && !panning) || e.ctrlKey || writing || e.target.closest(".label-field")) return;
  const node = e.target.closest(".item");
  const card = node && cards.get(node.dataset.id);
  const line = lineAt(e);
  const adding = e.shiftKey || command(e);
  let drag = panning ? pan() : tools.press(e);
  if (!drag) {
    // Links, boxes and players answer to the mouse themselves.
    if (e.target.closest("a, input, video, audio, button:not(.branch, .label)")) return;
    drag = handles.press(e) ?? (e.target.closest(".branch") ? pullLine(card, e.target.closest(".branch").dataset.side) : card ? moveCards(card, adding) : e.shiftKey ? frame(e) : line ? { ...pan(), click: () => writeLabel(line) } : pan());
  }
  if (tools.state.tool !== "select") e.preventDefault(); // no text gets selected and nothing takes the focus
  let moved = false;
  view.setPointerCapture(e.pointerId);
  const move = (m) => {
    const [dx, dy] = [m.clientX - e.clientX, m.clientY - e.clientY];
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    view.classList.add("dragging");
    drag.move(dx, dy, m);
  };
  const finish = (up) => {
    view.removeEventListener("pointermove", move);
    view.removeEventListener("pointerup", finish);
    view.removeEventListener("pointercancel", finish);
    view.classList.remove("dragging");
    if (moved) drag.end?.(up); else drag.click?.(up);
  };
  view.addEventListener("pointermove", move);
  view.addEventListener("pointerup", finish);
  view.addEventListener("pointercancel", finish);
});

function pan() {
  const from = { ...camera };
  return {
    move(dx, dy) { camera.x = from.x + dx; camera.y = from.y + dy; applyCamera(); },
    click() { pick([]); document.activeElement?.closest(".item")?.blur(); },
  };
}

function moveCards(card, adding) {
  // A picked card takes the other picked ones along.
  const group = picked.has(card.id) ? chosen() : [card];
  const from = group.map(({ x, y }) => ({ x, y }));
  return {
    move(dx, dy) {
      // With the grid on, the first card lands on it and the others keep their distance.
      const first = tools.snap({ x: from[0].x + dx / camera.zoom, y: from[0].y + dy / camera.zoom });
      group.forEach((c, i) => {
        c.x = from[i].x + first.x - from[0].x;
        c.y = from[i].y + first.y - from[0].y;
        place(nodeOf(c.id), c);
      });
      drawLines();
      handles.draw();
    },
    end() {
      const to = group.map(({ x, y }) => ({ x, y }));
      group.forEach((c, i) => Object.assign(c, from[i]));
      arrange(group.map((c, i) => [c, to[i]]));
    },
    click() {
      if (!adding && card.art) return pick([card.id]);
      if (!adding) { pick([]); return attempt(openEditor)(card); }
      pick(picked.has(card.id) ? [...picked].filter((id) => id !== card.id) : [...picked, card.id]);
    },
  };
}

/** Pulls a line from a card: to another card to connect them, or to an empty place for a new one. */
function pullLine(card, side) {
  const under = (e) => document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest(".item")).find((n) => n && n.dataset.id !== card.id);
  let target;
  const aim = (node) => { target?.classList.remove("target"); target = node; target?.classList.add("target"); };
  return {
    move(dx, dy, e) { aim(under(e)); drawLines({ card, side, to: toPlane(e.clientX, e.clientY) }); },
    end(e) {
      const other = target && cards.get(target.dataset.id);
      aim(null);
      drawLines();
      if (e.type === "pointercancel") return;
      if (other) return connect(card, other);
      const at = toPlane(e.clientX, e.clientY);
      // The new card hangs on the line by the side that the line comes to.
      const [dx, dy] = SIDES[side];
      create({ parent: card.id, x: at.x + ((dx - 1) * WIDTH) / 2, y: at.y + ((dy - 1) * EMPTY) / 2 });
    },
    click() { branch(card, side); },
  };
}

function frame(e) {
  const before = [...picked];
  const box = $("#marquee");
  const base = view.getBoundingClientRect();
  return {
    move(dx, dy) {
      const area = new DOMRect(e.clientX + Math.min(0, dx), e.clientY + Math.min(0, dy), Math.abs(dx), Math.abs(dy));
      box.hidden = false;
      Object.assign(box.style, { left: `${area.x - base.x}px`, top: `${area.y - base.y}px`, width: `${area.width}px`, height: `${area.height}px` });
      const inside = [...nodes.values()].filter((n) => {
        const r = n.getBoundingClientRect();
        return r.left < area.right && r.right > area.left && r.top < area.bottom && r.bottom > area.top;
      });
      pick([...before, ...inside.map((n) => n.dataset.id)]);
    },
    end() { box.hidden = true; },
  };
}

view.addEventListener("dblclick", (e) => {
  if (tools.state.tool !== "select" || writing || naming) return;
  // Pointer capture hides the card from this event, and the first click may already have moved the board.
  const id = pressed.find(Boolean);
  const card = cards.get(id);
  if (card?.art) return writeOn(card);
  if (!id) { const at = toPlane(e.clientX, e.clientY); create({ x: at.x - 30, y: at.y - 20 }); }
});
view.addEventListener("contextmenu", (e) => {
  if (e.target.closest(".item, .label-field")) return;
  const line = lineAt(e);
  if (line) return lineMenu(e, line);
  const at = toPlane(e.clientX, e.clientY);
  openMenu(e, [
    { label: t("newCard"), icon: "plus", run: () => create(at) },
    { label: t("addFiles"), icon: "picture", run: addFiles },
    { label: t("newBoard"), icon: "board", run: newBoard },
    null,
    { label: t("selectAll"), icon: "check", run: () => pick(cards.keys()) },
    { label: t("copyBoardForAi"), icon: "robot", run: () => copyForAi() },
    { label: t("resetView"), icon: "fit", run: fit },
    null,
    ...ways(),
  ]);
});

/* ---------- picking and changing several cards ---------- */

const chosen = () => [...picked].map((id) => cards.get(id)).filter(Boolean);
function pick(ids) {
  const next = [...ids];
  picked.clear();
  for (const id of next) picked.add(id);
  markAll();
}
/** These cards and everything that branches from them. */
function withBranches(list) {
  const out = new Set(list);
  for (const c of out) for (const other of cards.values()) if (other.parent === c.id) out.add(other);
  return [...out];
}

const past = [];
const future = [];
const STEPS = 100;
function forgetSteps() { past.length = future.length = 0; showSteps(); }
function showSteps() { $("#undo").disabled = !past.length; $("#redo").disabled = !future.length; }
const placeOf = ({ id, folder, parent, x, y, color, trashed, w, h, layer }) => ({ id, folder, parent, x, y, color: color ?? null, trashed, w: w ?? null, h: h ?? null, layer: layer ?? 0 });
// A drawing can be long, so it is only sent when it changes. The same goes for words on lines and for further lines.
const stateOf = (card, change) => ({ ...placeOf(card), ...(change.art ? { art: card.art } : {}), ...("label" in change ? { label: card.label ?? "" } : {}), ...("links" in change ? { links: card.links ?? [] } : {}) });

/** Every change except typing goes through here, so every change can be undone. */
function arrange(changes) {
  if (!changes.length) return Promise.resolve();
  // Words on a line belong to the two cards that it connected.
  changes = changes.map(([card, change]) => [card, card.label && "parent" in change && change.parent !== card.parent ? { label: "", ...change } : change]);
  const step = changes.map(([card, change]) => ({ card, before: stateOf(card, change), after: { ...stateOf(card, change), ...change } }));
  apply(step, "after");
  remember(step);
  return store(step, "after", () => { if (past.includes(step)) past.splice(past.indexOf(step), 1); });
}
function remember(step) {
  past.push(step);
  if (past.length > STEPS) past.shift();
  future.length = 0;
  showSteps();
}
function apply(step, side) {
  for (const { card, [side]: to } of step) {
    Object.assign(card, to);
    if (to.trashed || to.folder !== board) { cards.delete(card.id); picked.delete(card.id); } else cards.set(card.id, card);
  }
  draw();
}
// The screen changes at once. Saving follows in the same order, and a step that cannot be saved is taken back.
function store(step, side, failed) {
  const work = storing.then(() => host("card_arrange", { cards: step.map((s) => s[side]) }));
  storing = work.catch(() => {});
  return attempt(() => work.catch((e) => {
    apply(step, side === "after" ? "before" : "after");
    failed(e);
    showSteps();
    throw e;
  }))();
}
/** Changes how picked drawings look. */
function restyle({ color, width, fill, dash, size, step, look }) {
  const dressed = (c) => {
    const to = size ?? (step ? stepSize(c.art.size, step) : c.art.size);
    return { ...(c.w == null ? {} : { w: (c.w * to) / c.art.size }), art: { ...c.art, size: to, look: { ...lettersOf(c.art), ...look } } };
  };
  if (writing && !writing.card.id) { // it is not on the board yet
    Object.assign(writing.card, color === undefined ? size || step || look ? dressed(writing.card) : {} : { color });
    return writing.draw();
  }
  arrange((writing ? [writing.card] : chosen()).filter((c) => c.art && c.art.kind !== "media").map((c) => {
    if (color !== undefined) return [c, { color }];
    if (c.art.kind === "text") return size || step || look ? [c, dressed(c)] : null;
    if (!width && !fill && dash === undefined) return null;
    const style = { ...c.art.style, ...(width ? { width: c.art.soft ? width * 5 : width } : {}), ...(fill ? { fill } : {}), ...(dash === undefined ? {} : { dash }) };
    return [c, { art: { ...c.art, style } }];
  }).filter(Boolean));
  writing?.draw();
}
const back = (from, to, side) => () => {
  const step = from.pop();
  if (!step) return;
  if (step.some((s) => s.card === editing)) attempt(closeEditor)();
  apply(step, side);
  to.push(step);
  showSteps();
  store(step, side, (e) => {
    if (!to.includes(step)) return;
    to.splice(to.indexOf(step), 1);
    if (e.code !== "not_found") from.push(step); // what was erased for good cannot come back
  });
};
const undo = back(past, future, "before");
const redo = back(future, past, "after");

const trash = attempt(async (list) => {
  if (!list.length) return;
  if (list.includes(editing)) await closeEditor();
  await arrange(list.map((c) => [c, { trashed: true }]));
  toast(list.length > 1 ? t("trashedMany", list.length) : t("trashed"), { label: t("undo"), run: undo });
});

const moveTo = attempt(async (list, where) => {
  const all = withBranches(list);
  if (all.includes(editing)) await closeEditor();
  // They land under what is already there.
  const there = await allCards(where, false);
  const [x, y] = [Math.min(...all.map((c) => c.x)), Math.min(...all.map((c) => c.y))];
  const left = there.length ? Math.min(...there.map((c) => c.x)) : 0;
  const under = there.length ? Math.max(...there.map((c) => c.y + Math.max(160, c.h ?? 0))) + 60 : 0;
  // Lines hold only inside one board, on both sides of the move.
  const gone = new Set(all.map((c) => c.id));
  const less = [...cards.values()].map((c) => [c, linesTo(c).filter((l) => gone.has(l.from) === gone.has(c.id))]).filter(([c, lines]) => lines.length < linesTo(c).length);
  const cuts = new Map(withLinesOf(cards, less));
  for (const c of all) cuts.set(c, { ...cuts.get(c), folder: where, x: c.x - x + left, y: c.y - y + under });
  await arrange([...cuts]);
  toast(t("movedTo", shelf.find((b) => b.id === where).name), { label: t("undo"), run: undo });
});

/** Puts maps in order: those of the whole board, or only those that `list` belongs to. */
const putInOrder = attempt(async (way, list) => {
  const kind = (c) => (c.art?.kind === "media" ? "file" : c.art ? "drawing" : "card");
  const size = (c) => { const node = labels.get(`${c.parent} ${c.id}`); return node && { w: node.offsetWidth, h: node.offsetHeight }; };
  const places = tidy([...cards.values()].map((c) => ({ ...boxOf(c), id: c.id, parent: c.parent, kind: kind(c), label: size(c) })), way, list && new Set(list.map((c) => c.id)));
  if (!places.size) return toast(t("tidyAlready"));
  await arrange([...places].map(([id, to]) => [cards.get(id), to]));
  if (!list) fit();
  toast(t("tidied"), { label: t("undo"), run: undo });
});
const ways = (list) => [["both", "tidyBoth"], ["right", "tidyRight"], ["down", "tidyDown"]].map(([way, name]) => ({ label: t(name), icon: `tree-${way}`, run: () => putInOrder(way, list) }));

/** Makes cards from `fields` and lets one step take them all back. */
async function add(list) {
  const where = board;
  const made = [];
  for (const fields of list) {
    const card = await host("card_create", { folder: where, parent: null, title: "", body: "", source: null, color: null, w: null, h: null, layer: 0, art: null, ...fields });
    made.push(card);
    if (where === board) cards.set(card.id, card);
  }
  if (where !== board) return [];
  created(made);
  draw();
  return made;
}
async function addCopies(list, by) {
  const made = new Map();
  const steps = past.length;
  for (const c of withParentsFirst(list)) {
    const [copy] = await add([{ parent: made.get(c.parent)?.id ?? null, ...(c.label && made.has(c.parent) ? { label: c.label } : {}), title: c.title, body: c.body, source: c.source ?? null, color: c.color ?? null, w: c.w ?? null, h: c.h ?? null, layer: c.layer ?? 0, art: c.art ?? null, x: c.x + by.x, y: c.y + by.y }]);
    if (!copy) return;
    made.set(c.id, copy);
  }
  past.push(past.splice(steps).flat()); // one step for all of them
  // Further lines wait until all copies are there. Taking the copies back takes them along.
  const further = list.map((c) => [made.get(c.id), linesTo(c).filter((l) => made.has(l.from)).map((l) => ({ ...l, from: made.get(l.from).id }))]).filter(([copy, all]) => all.length > (copy.parent ? 1 : 0));
  const step = withLinesOf(cards, further).map(([copy, change]) => ({ card: copy, before: stateOf(copy, change), after: { ...stateOf(copy, change), ...change } }));
  for (const { card, after: { parent } } of step) for (const side of ["before", "after"]) past.at(-1).find((s) => s.card === card)[side].parent = parent;
  if (step.length) { apply(step, "after"); await store(step, "after", () => {}); }
  pick([...made.values()].map((c) => c.id));
}
const copyCards = attempt((list) => addCopies(list, { x: 30, y: 30 }));
function withParentsFirst(list) {
  const out = new Set();
  const add = (c) => { if (out.has(c)) return; const p = list.find((o) => o.id === c.parent); if (p) add(p); out.add(c); };
  list.forEach(add);
  return [...out];
}
/** Taking back a new card puts it in the trash. */
const created = (list) => remember(list.map((card) => ({ card, before: { ...placeOf(card), trashed: true }, after: placeOf(card) })));

function cardMenu(e, card) {
  if (e.target.closest("a")) return; // the browser's own menu is better for links
  if (!picked.has(card.id)) pick([card.id]);
  const list = chosen();
  const same = list.every((c) => c.color === list[0].color) ? list[0].color ?? null : undefined;
  const layers = [...cards.values()].map((c) => c.layer ?? 0);
  const one = list.length === 1;
  const own = [...lines].filter(([, l]) => list.includes(l.card)).map(([id]) => id);
  openMenu(e, [
    ...(one && !card.art ? [{ label: t("edit"), icon: "pen", run: attempt(() => openEditor(card)) }, { label: t("branch"), icon: "plus", run: () => branch(card) }] : []),
    ...(one && card.art && card.art.kind !== "media" ? [{ label: t("editText"), icon: "text", run: () => writeOn(card) }] : []),
    ...(one && card.art?.kind === "media" ? [{ label: t("saveToMac"), icon: "export", run: () => saveFile(card.art) }] : []),
    { label: t("duplicate"), icon: "copy", run: () => copyCards(list) },
    { label: t("copyBranchForAi"), icon: "robot", run: () => copyForAi(withBranches(list)) },
    { label: t("flashMakeBranch"), icon: "flash", run: () => flash.ask(withBranches(list)) },
    { colors: same ?? null, none: true, run: (color) => arrange(list.map((c) => [c, { color }])) },
    null,
    { label: t("toFront"), icon: "up", run: () => arrange(list.map((c) => [c, { layer: Math.max(...layers) + 1 }])) },
    { label: t("toBack"), icon: "down", run: () => arrange(list.map((c) => [c, { layer: Math.min(...layers) - 1 }])) },
    { label: t("selectBranch"), icon: "board", run: () => pick(withBranches(list).map((c) => c.id)) },
    ...(one && own.length === 1 ? [{ label: t(lines.get(own[0]).label ? "labelEdit" : "labelLine"), icon: "label", run: () => writeLabel(own[0]) }] : []),
    ...(list.length > 1 || cards.has(card.parent) || [...cards.values()].some((c) => c.parent === card.id)
      ? [{ label: t("tidyThese"), icon: "tree-both", run: () => (withBranches(list).length > list.length || list.some((c) => cards.has(c.parent)) ? openMenu(nodeOf(card.id), ways(list)) : putInOrder("both", list)) }] : []),
    ...(own.length ? [{ label: t("detach"), icon: "close", run: () => arrange(list.map((c) => lay(c, []))) }] : []),
    // The first menu is still closing when this one opens.
    { label: t("moveToBoard"), icon: "right", run: () => openMenu(nodeOf(card.id), shelf.filter((b) => b.id !== board).map((b) => ({ label: b.path, color: b.color, hint: b.count || null, run: () => moveTo(list, b.id) }))) },
    null,
    { label: t("moveToTrash"), icon: "trash", danger: true, run: () => trash(list) },
  ]);
}

/* ---------- cards ---------- */

const create = attempt(async ({ x, y, parent = null, title = "", body = "" }) => {
  const [card] = await add([{ parent, title, body, x, y, color: cards.get(parent)?.color ?? null }]);
  if (!card) return;
  if (title || body) return pick([card.id]);
  await openEditor(card);
  $("#title").focus();
});
function branch(card, side = "right") {
  const box = boxOf(card);
  const count = sidesOf(box, [...cards.values()].filter((c) => c.parent === card.id).map(boxOf)).filter((s) => s === side).length;
  // Branches fan out to both sides of the middle in turn.
  const row = Math.ceil(count / 2) * (count % 2 ? 1 : -1);
  const [dx, dy] = SIDES[side];
  if (dx) return create({ parent: card.id, x: dx > 0 ? card.x + box.w + 90 : card.x - WIDTH - 90, y: card.y + row * 130 });
  // Above there has to be room for the text to come, because a card grows downwards.
  create({ parent: card.id, x: card.x + (box.w - WIDTH) / 2 + row * (WIDTH + 30), y: dy > 0 ? card.y + box.h + 90 : card.y - 220 });
}
async function tickBox(card, at) {
  if (editing === card) { const error = await save(); if (error) throw error; }
  const body = tick(card.body, at);
  try {
    const saved = await host("card_save", { id: card.id, rev: card.rev, title: card.title, body });
    Object.assign(card, { rev: saved.rev, body: saved.body });
    if (editing === card) $("#body").value = card.body;
  } finally { draw(); }
}
function middle() {
  const box = view.getBoundingClientRect();
  const at = toPlane(box.left + box.width / 2, box.top + box.height / 3);
  return { x: at.x - WIDTH / 2, y: at.y };
}

/* ---------- words right on the board ---------- */

let writing = null; // the open field, with the card that it writes on

/** Opens a field on the board. It changes the text of a card, or makes a new one from a card that has no number yet. */
function write(card) {
  const isNew = !card.id;
  const inside = card.art.kind !== "text";
  const old = card.body ?? "";
  const field = el("textarea", { class: `write${inside ? " inside" : ""}`, value: old, spellcheck: false, "aria-label": t("tool_text") });
  const show = () => {
    Object.assign(field.style, { left: `${card.x}px`, top: `${card.y}px`, fontSize: `${inside ? 16 : card.art.size}px`, ...(card.w ? { width: `${card.w}px`, maxWidth: "none" } : {}), ...(inside ? { minHeight: `${card.h}px` } : {}) });
    if (card.color) field.dataset.color = card.color; else delete field.dataset.color;
    if (!inside) field.classList.toggle("back", Boolean(dress(field, card.art).back));
  };
  let closed = false;
  const close = attempt(async () => {
    if (closed) return;
    closed = true;
    writing = null;
    const body = field.value.trimEnd();
    try {
      if (isNew) { if (body.trim()) pick((await add([{ ...card, body }])).map((c) => c.id)); }
      else if (!body.trim() && !inside) await trash([card]);
      else if (body !== old) {
        const saved = await host("card_save", { id: card.id, rev: card.rev, title: card.title, body });
        Object.assign(card, { rev: saved.rev, body: saved.body });
      }
    } catch (e) {
      if (body !== old) await navigator.clipboard.writeText(body).catch(() => {}); // the text is not lost
      throw e;
    } finally { field.remove(); draw(); }
  });
  field.addEventListener("blur", (e) => {
    const menu = e.relatedTarget?.closest?.(".menu");
    if (!menu) return close();
    // Choosing a font is a part of writing, and the menu gives the focus back. A press elsewhere ends both.
    menu.addEventListener("toggle", (t) => { if (t.newState === "closed" && document.activeElement !== field) close(); });
  });
  field.addEventListener("keydown", (e) => {
    if (!e.isComposing && tools.letterKey(e)) { e.preventDefault(); return e.stopPropagation(); }
    if (e.isComposing || (e.key !== "Escape" && !(e.key === "Enter" && command(e)))) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  });
  writing = { card, draw: show };
  show();
  plane.append(field);
  markAll();
  field.focus();
  field.select();
}
function writeOn(card) {
  if (card.art.kind !== "media") write(card);
}

/* ---------- files ---------- */

const addMedia = attempt(async (files, at = middle()) => {
  let x = at.x;
  const made = [];
  let problem = null;
  for (const file of files) {
    const wait = el("div", { class: "arriving" }, el("b", { class: "ellipsis" }, file.name), el("progress", { max: 1, value: 0 }));
    Object.assign(wait.style, { left: `${x}px`, top: `${at.y}px` });
    plane.append(wait);
    try {
      const fields = await upload(file, (part) => { wait.lastChild.value = part; });
      made.push(...await add([{ ...fields, x, y: at.y }]));
      x += fields.w + 24;
    } catch (e) { problem = e; } finally { wait.remove(); }
  }
  pick(made.map((c) => c.id));
  if (problem) throw problem;
});
const picker = el("input", { type: "file", multiple: true, hidden: true, onchange: () => { addMedia([...picker.files]); picker.value = ""; } });
document.body.append(picker);
const addFiles = () => picker.click();

const carries = (e) => ["Files", "text/uri-list", "text/plain"].some((type) => e.dataTransfer.types.includes(type));
view.addEventListener("dragover", (e) => { if (carries(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
view.addEventListener("drop", (e) => {
  e.preventDefault();
  const at = toPlane(e.clientX, e.clientY);
  // A dropped folder looks like a file without content.
  const files = [...e.dataTransfer.items].filter((i) => i.kind === "file" && !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile()).filter(Boolean);
  if (files.length) return addMedia(files, at);
  if (e.dataTransfer.types.includes("Files")) return toast(t("noDirectories"));
  const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
  if (text.trim()) create({ ...at, ...noteOf(text) });
});
// A file that misses the board must not replace the page.
for (const type of ["dragover", "drop"]) document.addEventListener(type, (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });

/* ---------- editor ---------- */

let editing = null;
let timer;
let saving = Promise.resolve();

async function openEditor(card) {
  if (editing?.id === card.id) return;
  await closeEditor();
  editing = card;
  $("#title").value = card.title;
  $("#body").value = card.body;
  $("#state").textContent = "";
  $("#source").hidden = !card.source;
  if (card.source) {
    $("#source blockquote").textContent = card.source.quote;
    $("#source a").textContent = card.source.title;
    $("#source a").href = card.source.url;
  }
  $("#editor").hidden = false;
  markAll();
  // The editor takes space on the right. Bring the card back if it got covered.
  const covered = camera.x + (card.x + WIDTH + 24) * camera.zoom - view.clientWidth;
  if (covered > 0) { camera.x -= covered; applyCamera(); }
}

function save() {
  clearTimeout(timer);
  const card = editing;
  const [title, body] = [$("#title").value, $("#body").value];
  // Resolves to the error, or null once the text is safe.
  // Saves run one after another, because each needs the revision of the last.
  saving = saving.then(async () => {
    if (!card || (card.title === title.trim() && card.body === body)) return null;
    $("#state").textContent = t("saving");
    try {
      const saved = await host("card_save", { id: card.id, rev: card.rev, title, body });
      Object.assign(card, { rev: saved.rev, title: saved.title, body: saved.body });
      $("#state").textContent = t("saved");
      draw();
      return null;
    } catch (e) {
      $("#state").textContent = `${t("notSaved")}. ${explain(e)}`;
      return e;
    }
  });
  return saving;
}
const soon = () => { delete $("#done").dataset.sure; clearTimeout(timer); timer = setTimeout(save, 400); };
$("#title").addEventListener("input", soon);
const rich = richText($("#body"), $("#format"), { onInput: soon });

$("#title").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("#body").focus(); }
});
/** Throws when the text could not be saved, so it stays on screen. */
async function closeEditor() {
  if (!editing) return;
  if (rich.busy()) { $("#state").textContent = t("fileArriving"); await rich.settled(); }
  const error = await save();
  if (error) throw error;
  editing = null;
  $("#editor").hidden = true;
  markAll();
}
const done = async () => {
  // After a failed save the first click warns, and the text can still be copied.
  // The second one tries once more, and gives the text up only if that fails too.
  const { sure } = $("#done").dataset;
  delete $("#done").dataset.sure;
  const node = nodeOf(editing?.id);
  try { await closeEditor(); node?.focus({ preventScroll: true }); } catch {
    if (!sure) { $("#done").dataset.sure = "1"; return; }
    editing = null;
    $("#editor").hidden = true;
    await load();
  }
};
$("#done").addEventListener("click", done);
$("#discard").addEventListener("click", () => trash([editing]));
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
addEventListener("beforeunload", (e) => {
  if (editing && (rich.busy() || editing.title !== $("#title").value.trim() || editing.body !== $("#body").value)) { save(); e.preventDefault(); }
});

// The board often stands next to a page, and then its width changes. What was in the middle stays there.
let [wide, high] = [innerWidth, innerHeight];
addEventListener("resize", () => {
  camera.x += (innerWidth - wide) / 2;
  camera.y += (innerHeight - high) / 2;
  [wide, high] = [innerWidth, innerHeight];
  applyCamera();
});

/* ---------- boards ---------- */

const switchBoard = attempt(async (next) => {
  if (next === board) return;
  await closeEditor();
  cameras.set(board, { ...camera });
  forgetSteps();
  picked.clear();
  release();
  board = next;
  await load();
  if (board !== next) return;
  if (cameras.has(board)) { camera = { ...cameras.get(board) }; applyCamera(); } else fit();
  flash.look();
});
function stepBoard(by) {
  const at = shelf.findIndex((b) => b.id === board) + by;
  if (at >= 0 && at < shelf.length) switchBoard(shelf[at].id);
}

const here = () => shelf.find((b) => b.id === board);
const desk = {
  shelf: () => shelf.map((b) => (b.id === board ? { ...b, count: cards.size } : b)), here: () => board, go: switchBoard, changed: load,
  async before() { await closeEditor(); await storing; },
  async gone(id) { cameras.delete(id); if (board === id) await switchBoard(null); else await load(); },
};
$("#where").addEventListener("click", (e) => openBoards(e.currentTarget, desk));
$("#where").addEventListener("contextmenu", (e) => { if (here()?.own) { e.preventDefault(); editBoard(here(), desk); } });

/* ---------- header ---------- */

$("#new").addEventListener("click", () => create(middle()));
$("#fit").addEventListener("click", fit);
$("#tidy").addEventListener("click", (e) => openMenu(e.currentTarget, ways()));
$("#zoom").addEventListener("click", () => zoomTo(1));
$("#undo").addEventListener("click", undo);
$("#redo").addEventListener("click", redo);
/** The whole board, or only some cards of it, as text for a chat. */
async function forAi(list = [...cards.values()]) {
  // What is being written right now goes along.
  if (editing) { const error = await save(); if (error) throw error; }
  return outline(here().name, list);
}
function tellCopied({ text, count, mute }) {
  toast(count ? `${t("copied", text.length.toLocaleString())}${mute ? ` ${t("copiedWithout", mute)}` : ""}` : t("nothingToCopy"));
}
const copyForAi = attempt(async (list) => {
  const made = await forAi(list);
  if (made.count) await navigator.clipboard.writeText(made.text);
  tellCopied(made);
});
// The shortcut and the button of the panel that copy a page copy the board when it is in front.
chrome.runtime.onMessage.addListener((m, _, answer) => {
  if (m.outline === undefined || m.outline !== ownTab) return;
  forAi().then((made) => { answer({ text: made.count ? made.text : "" }); tellCopied(made); }, (e) => { answer({ text: "" }); toast(explain(e)); });
  return true;
});
$("#copy").addEventListener("click", () => copyForAi());
$("#export").addEventListener("click", attempt(async () => {
  toast(t("exportNote"));
  await storing;
  const { count, cancelled } = await host("export");
  if (!cancelled) toast(`${t("exported", count)}. ${t("exportNote")}`);
}));

async function drawBin() {
  const list = (await allCards(null, true)).sort((a, b) => b.updated - a.updated);
  $("#bin-empty").hidden = !list.length;
  const erase = async (ids) => { await host("card_erase", { ids }); await drawBin(); };
  $("#binned").replaceChildren(...(list.length ? list.map((c) => el("div", { class: "row" },
    el("span", {}, el("span", { class: "ellipsis" }, c.title || c.body.slice(0, 60) || c.source?.title || t("untitled")),
      el("small", { class: "muted ellipsis" }, shelf.find((b) => b.id === c.folder)?.path ?? "")),
    el("button", { class: "button", onclick: attempt(async () => {
      await host("card_restore", { id: c.id });
      await Promise.all([drawBin(), load()]);
    }) }, t("restore")),
    el("button", { class: "square", "aria-label": t("eraseForever", c.title || t("untitled")), title: t("eraseForever", c.title || t("untitled")), onclick: attempt(async (e) => {
      const b = e.currentTarget;
      if (!b.dataset.sure) { b.dataset.sure = "1"; return toast(t("eraseSure")); }
      await erase([c.id]);
    }) }, icon("close")))) : [el("p", { class: "muted" }, t("trashEmpty"))]));
  $("#bin-empty").onclick = () => confirmThat({ title: t("emptyTrash"), text: t("emptyTrashNote", list.length), ok: t("emptyTrash"), run: () => erase(list.map((c) => c.id)) });
}
$("#trash").addEventListener("click", attempt(async () => { await drawBin(); $("#bin").showModal(); }));
$("#bin-close").addEventListener("click", () => $("#bin").close());

const KEYS = [["V  H", "keyHands"], ["P  M  E", "keyInk"], ["R  O  L  A  G", "keyShapes"], ["T", "tool_text"], ["S", "snapToGrid"], ["⇧", "keyStraight"], ["…", "keyHold"],
  ["N", "newCard"], ["/", "findCards"], ["[  ]", "keyBoards"], ["⇧ + drag", "keyFrame"], ["Space + drag", "keyPan"], ["⌘A", "selectAll"], ["⌘D", "duplicate"], ["⌘C  ⌘X  ⌘V", "keyPaste"], [MAC ? "⌃⇧C" : "⌃⇧Y", "copyBoardForAi"],
  ["⌫", "moveToTrash"], ["⌘Z  ⇧⌘Z", "keyUndo"], ["+  −  0", "keyZoom"], ["1", "resetView"], ["⌘B  ⌘I", "keyMarks"]];
$("#keys dl").append(...KEYS.flatMap(([key, name]) => [el("dt", {}, keys(key).replace("drag", t("keyDrag")).replace("Space", t("keySpace")).replace("…", t("keyWait"))), el("dd", {}, t(name))]));
$("#help").addEventListener("click", () => $("#keys").showModal());
$("#keys-close").addEventListener("click", () => $("#keys").close());

const find = $("#find input");
let lastQuery = 0;
find.addEventListener("input", attempt(async () => {
  const mine = ++lastQuery;
  const query = find.value.trim();
  const hits = query ? await host("search", { query }) : [];
  if (mine !== lastQuery) return; // a newer query is already on its way
  $("#hits").hidden = !query;
  $("#hits").replaceChildren(...(hits.length ? hits.map((h) => el("button", { class: "hit", onclick: () => jump(h.folder, h.id) },
    el("b", { class: "ellipsis" }, h.title || t("untitled")), el("span", { class: "muted ellipsis" }, h.snippet || h.source || ""),
    h.folder === board ? null : el("small", { class: "muted ellipsis" }, shelf.find((b) => b.id === h.folder)?.path ?? "")))
    : [el("p", { class: "hit muted" }, t("nothingFound"))]));
}));
$("#find").addEventListener("focusout", (e) => { if (!$("#find").contains(e.relatedTarget)) $("#hits").hidden = true; });
$("#find").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { $("#hits").hidden = true; return find.blur(); }
  const rows = [...document.querySelectorAll("#hits button")];
  const at = rows.indexOf(document.activeElement);
  if (e.key === "Enter" && at < 0) { e.preventDefault(); rows[0]?.click(); }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const to = at + (e.key === "ArrowDown" ? 1 : -1);
  (rows[to] ?? find).focus();
});

const jump = attempt(async (where, id) => {
  $("#hits").hidden = true;
  if (where !== board) await switchBoard(where);
  const card = cards.get(id);
  if (!card) return;
  if (card.art) pick([card.id]); else await openEditor(card);
  show(card);
});

/* ---------- keyboard ---------- */

let spaceDown = false;
document.addEventListener("keyup", (e) => { if (e.code === "Space") { spaceDown = false; view.classList.remove("panning"); } });
addEventListener("blur", () => { spaceDown = false; view.classList.remove("panning"); });
const busy = (e) => e.defaultPrevented || e.isComposing || e.target.closest?.("input, textarea, [contenteditable=true], dialog, .menu, #hits") || document.querySelector("dialog:modal");
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && editing && !document.querySelector("dialog:modal, .menu") && !e.target.closest("#find")) return done();
  if (busy(e)) return;
  if (e.code === "Space" && !e.target.closest?.("button")) { spaceDown = true; view.classList.add("panning"); return e.preventDefault(); }
  if (tools.letterKey(e) || (!e.metaKey && !e.ctrlKey && !e.altKey && tools.key(e))) return e.preventDefault();
  const focused = document.activeElement?.closest?.(".item");
  const list = picked.size ? chosen() : focused ? [cards.get(focused.dataset.id)] : [];
  const by = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
  // Places of keys, not letters, so that shortcuts also work in a Russian layout.
  const command = (e.metaKey || e.ctrlKey) && !e.altKey && { KeyA: () => pick(cards.keys()), KeyZ: e.shiftKey ? redo : undo, KeyD: () => list.length && copyCards(list) }[e.code];
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && {
    KeyN: () => create(middle()), Slash: () => find.focus(), BracketLeft: () => stepBoard(-1), BracketRight: () => stepBoard(1),
    Equal: () => zoomTo(camera.zoom * 1.2), Minus: () => zoomTo(camera.zoom / 1.2), Digit0: () => zoomTo(1), Digit1: fit,
    Backspace: () => trash(list), Delete: () => trash(list), Escape: () => pick([]),
  }[e.code];
  if (command) command();
  else if (by && list.length && !e.metaKey && !e.altKey) arrange(list.map((c) => [c, { x: c.x + by[0], y: c.y + by[1] }]));
  else if (e.key === "Enter" && list.length && !e.target.closest?.("button")) { if (list.at(-1).art) writeOn(list.at(-1)); else attempt(openEditor)(list.at(-1)); }
  else if (plain) plain();
  else return;
  e.preventDefault();
});
const OWN = "application/x-fnq-cards";
for (const type of ["copy", "cut"]) document.addEventListener(type, (e) => {
  if (busy(e) || !picked.size || !getSelection().isCollapsed) return;
  const list = chosen();
  e.preventDefault();
  e.clipboardData.setData("text/plain", list.map((c) => [c.title, c.body].filter(Boolean).join("\n")).filter(Boolean).join("\n\n"));
  e.clipboardData.setData(OWN, JSON.stringify(list));
  if (type === "cut") trash(list);
});
document.addEventListener("paste", (e) => {
  if (busy(e)) return;
  const { files } = e.clipboardData;
  const own = e.clipboardData.getData(OWN);
  const text = e.clipboardData.getData("text/plain");
  if (!files.length && !text.trim() && !own) return;
  e.preventDefault();
  if (own) {
    const list = JSON.parse(own);
    const [x, y] = [Math.min(...list.map((c) => c.x)), Math.min(...list.map((c) => c.y))];
    const at = middle();
    return attempt(addCopies)(list, { x: at.x - x, y: at.y - y });
  }
  // Copied pictures come with a text such as their address, but the picture is what was meant.
  if (files.length) return addMedia([...files]);
  create({ ...middle(), ...noteOf(text) });
});

/* ---------- start ---------- */

function under(e) {
  const found = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest(".item")).filter(Boolean);
  return [...new Set(found)].map((n) => cards.get(n.dataset.id)).filter(Boolean);
}
const flash = setupFlash({
  board: () => board, name: () => shelf.find((b) => b.id === board)?.name ?? "", cards: () => [...cards.values()],
  /** What is being written goes along, and every card has the revision of its last text. */
  async settled() { if (editing) { const error = await save(); if (error) throw error; } },
});
const tools = setupTools({ toPlane, zoom: () => camera.zoom, add, trash, chosen, pick, restyle, write, under, addFiles, writing: () => (writing?.card.art.kind === "text" ? writing.card : null) });
const handles = setupHandles({ chosen, nodeOf, arrange, toPlane, tools, preview(card, change) { Object.assign(card, change); refresh(card); drawLines(); handles.draw(); } });

translate();
applyCamera();
try {
  const card = params.get("card");
  await load();
  fit();
  if (card) await jump(board, card);
  flash.look();
} catch (e) {
  $("#hint").textContent = explain(e);
  $("#hint").hidden = false;
}
// Changes made elsewhere show up when this tab is not in the middle of an edit. The board can stand next to a page
// or a book that puts quotes on it. What this tab changed itself is drawn already.
onEvent((event, { from }) => {
  if (event !== "data") return;
  if (from === ownTab) changed++;
  if (document.hidden) { if (!editing) load().catch(() => {}); } else if (from !== ownTab) catchUp();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  known = null; // coming back to a board is opening it
  if (!editing) load().catch(() => {});
});
