import { CHATS } from "./lib/chat.js";
import { has } from "./lib/system.js";
import { attempt, el, explain, favicon, host, icon, offerUpdate, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { find } from "./lib/find.js";
import { openWindow, typedUrl } from "./lib/web.js";
import { folderMenu, lockSign, mayLieIn, newFolder, openSpace, putInto } from "./lib/folder-menu.js";
import { childrenOf } from "./lib/tree.js";
import { askName } from "./lib/dialog.js";
import { COLORS } from "./lib/menu.js";
import { sortable } from "./lib/sort.js";
import { avatarOf, coverImage, coverOf } from "./lib/look.js";
import { openBook } from "./lib/books.js";
import { openMedia } from "./lib/media/open.js";
import { mediaShelf } from "./lib/media/shelf.js";
import { shelf } from "./lib/shelf.js";
import { askGoal } from "./lib/goal-button.js";
import { toggleColumns } from "./lib/pick-columns.js";
import { fling } from "./lib/home-alive.js";
import { openAddress } from "./lib/mask/home.js";
import "./lib/home.js";
import "./lib/sky-line.js";
import "./lib/links.js";
import "./lib/options.js";
import "./lib/flash/button.js";

const shown = (folder) => (folder.look?.avatar ? 3 : 5); // pictures of what is inside
const $ = (s) => document.querySelector(s);
translate();

const { id: windowId } = await chrome.windows.getCurrent();
const form = $("#go");
const field = form.elements.q;
const noting = () => form.elements.mode.value === "note";

form.addEventListener("submit", attempt(async (e) => {
  e.preventDefault();
  const text = field.value;
  if (!text.trim()) return field.focus();
  if (at >= 0) return go(hits[at]);
  if (!noting()) { fling(); return openAddress(typedUrl(text)); }
  const { board } = await send({ action: "note", windowId, text });
  field.value = "";
  suggest();
  field.focus();
  toast(board ? t("noteSavedOn", board) : t("noteSaved"), { label: t("openBoard"), run: openBoard });
}));
field.addEventListener("keydown", (e) => {
  if (hits.length && !e.isComposing && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    // One step past either end goes back to what was typed.
    const next = at + (e.key === "ArrowDown" ? 1 : -1);
    return point(next < -1 ? hits.length - 1 : next >= hits.length ? -1 : next);
  }
  if (e.key === "Escape" && hits.length) { e.preventDefault(); return showHits([]); }
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  form.requestSubmit();
});
for (const mode of form.elements.mode) mode.addEventListener("change", () => {
  const hint = t(noting() ? "writeNote" : "searchOrAddress");
  field.placeholder = hint;
  field.setAttribute("aria-label", hint);
  suggest();
  field.focus();
});
field.addEventListener("input", () => suggest());

/* ---------- what is already here ---------- */

const own = await chrome.tabs.getCurrent();
const KINDS = { do: "action", board: "board", tab: "openTab", folder: "kindFolder", item: "inFolder", card: "board", old: "inArchive", page: "visited", book: "addBook", media: "media" };
const SHELVED = { bookmark: "mark", repo: "addRepo", vault: "addVault" };
let hits = [];
let at = -1;
let asked = 0;

async function suggest() {
  const mine = ++asked;
  point(-1);
  const found = noting() ? [] : await find(field.value, own?.id, ACTIONS);
  if (mine === asked) showHits(found); // otherwise a newer question is on its way
}

function showHits(found) {
  asked++;
  [hits, at] = [found, -1];
  $("#hits").hidden = !hits.length;
  field.setAttribute("aria-expanded", hits.length > 0);
  $("#hits").replaceChildren(...hits.map((h, i) => el("button", {
    type: "button", class: "hit", id: `hit-${i}`, role: "option", tabIndex: -1, "aria-selected": false, data: h.color ? { color: h.color } : {}, onclick: attempt(() => go(h)),
  }, /^https?:/.test(h.url ?? "") && h.target?.kind !== "search" ? el("img", { src: favicon(h.url), alt: "" }) : icon({ folder: "folder", board: "board", card: "card", book: "book", media: "media", mark: "diamond", do: h.icon }[h.kind] ?? h.target.kind),
  el("span", { class: "ellipsis" }, h.title || t("untitled")), el("small", { class: "ellipsis" }, h.note ?? ""), el("small", {}, t(KINDS[h.kind] ?? SHELVED[h.thing.what.kind])))));
  point(-1);
}

function point(to) {
  at = to;
  for (const [i, row] of [...$("#hits").children].entries()) row.setAttribute("aria-selected", i === at);
  if (at >= 0) field.setAttribute("aria-activedescendant", `hit-${at}`);
  else field.removeAttribute("aria-activedescendant");
}

async function go(hit) {
  if (hit.kind === "do") { field.value = ""; suggest(); return hit.run(); }
  if (hit.kind === "tab") {
    await chrome.tabs.update(hit.tab, { active: true });
    await chrome.windows.update(hit.window, { focused: true });
    if (history.length <= 1) await chrome.tabs.remove(own.id); // an unused new tab has done its job
    return;
  }
  if (hit.kind === "folder") return openSpace(hit.folder, windowId);
  if (hit.kind === "card") return toBoard(hit.folder, hit.card);
  if (hit.kind === "board") return toBoard(hit.board);
  if (hit.kind === "media" || hit.target?.kind === "media") return openMedia(hit.media ?? hit.target.media);
  if (hit.kind === "book" || hit.target?.kind === "book") return openBook(hit.book ?? hit.target.book);
  if (hit.kind === "old") await host("archive_remove", { id: hit.id });
  if (hit.target?.kind === "window") return openWindow(hit.target);
  if (hit.thing && !hit.url) return host("shelf_open", { id: hit.thing.id });
  if (!hit.url) return host("item_open", { folder: hit.folder, item: hit.item });
  fling();
  return openAddress(hit.url);
}

function toBoard(board, card) {
  const url = new URL(chrome.runtime.getURL("board.html"));
  if (board) url.searchParams.set("folder", board);
  if (card) url.searchParams.set("card", card);
  location.assign(url);
}

const openBoard = attempt(() => send({ action: "board", windowId }));
// The browser opens the panel only straight from a click, so this cannot go through the worker.
const openPanel = attempt(() => chrome.sidePanel.open({ windowId }));
const showPage = (page) => () => {
  chrome.storage.session.set({ show: { windowId, page } }); // not awaited: the panel opens only straight from a click
  openPanel();
};
const openHistory = attempt(() => chrome.tabs.update({ url: "chrome://history" }));
for (const [button, page] of [["#vault", "vault"], ["#shield", "antivirus"], ["#archive", "archive"], ["#calendar", "calendar"]]) $(button).addEventListener("click", showPage(page));
$("#history").addEventListener("click", openHistory);
const openAgents = attempt(() => chrome.tabs.update({ url: chrome.runtime.getURL("agents.html") }));
$("#agents").addEventListener("click", openAgents);
const openStats = () => location.assign("stats.html");
$("#stats").addEventListener("click", openStats);
const sideBySide = attempt(() => toggleColumns(windowId));
const columns = $("#columns");
columns.addEventListener("click", sideBySide);
/** While there are columns, the button brings them back. */
async function drawColumns() {
  const { columns: on } = await send({ action: "window", windowId });
  columns.setAttribute("aria-pressed", on);
  columns.title = columns.ariaLabel = t(on ? "columnsGather" : "columnsMenu");
}
const showColumns = () => drawColumns().catch((e) => console.warn("fnq:", e.message));
showColumns();
const newBoard = () => askName({ title: "newBoard", label: "boardName", ok: "create", color: COLORS[0], save: async (name, color) => {
  const board = await host("board_create", { name });
  if (board.color !== color) await host("board_update", { id: board.id, name, color });
  toBoard(board.id);
} });
const ACTIONS = [
  ["newFolder", "folder", () => newFolder(folders, windowId)], ["newBoard", "board", newBoard], ["openBoard", "board", openBoard],
  ["passwords", "lock", showPage("vault")], ["antivirus", "shield", showPage("antivirus")], ["archive", "archive", showPage("archive")],
  ["calendar", "calendar", showPage("calendar")], ["watch", "eye", showPage("watch")], ["replayTitle", "repeat", showPage("replay"), t("replayWords")], ["stats", "stats", openStats],
  ["history", "history", openHistory], ["agents", "robot", openAgents], ["columnsMenu", "columns", sideBySide], ["openPanel", "folder", openPanel], ["books", "books", () => shelf.show()], ["media", "media", () => mediaShelf.show(), t("mediaWordsToFind")], ["goalTitle", "clock", askGoal], ["flashcards", "flash", () => location.assign("flash.html")], ["planetarium", "planet", () => location.assign("planetarium.html"), t("planetariumWords")], ["flightOpen", "planet", () => location.assign("planetarium.html#flight"), t("flightWords")],
].filter(([name]) => has(name)).map(([name, picture, run, words]) => ({ title: t(name), icon: picture, run, words }))
  .concat(Object.entries(CHATS).map(([chat, { name }]) => ({ title: name, icon: "chat", run: attempt(() => send({ action: "chat", windowId, chat })) })));
$("#add").addEventListener("click", openPanel);
$("#board").addEventListener("click", openBoard);

const picture = ({ target }) =>
  el("span", { class: "pic" }, target.kind === "site" ? el("img", { src: favicon(target.url), alt: "" }) : icon(target.kind));

let folders = [];
async function draw() {
  try {
    folders = await host("folder_list");
    $("#problem").hidden = true;
    $("#spaces").replaceChildren(...childrenOf(folders).map((f) => el("div", { class: "tile", draggable: true, data: { id: f.id, color: f.color }, oncontextmenu: (e) => folderMenu(e, f, folders, windowId) }, el("button", {
      class: "space-card", data: { cover: coverOf(f), ...(f.lock && { lock: f.lock }) }, ...(f.lock === "shut" && { title: t("lockShut") }), onclick: attempt(() => openSpace(f.id, windowId)),
    }, coverImage(f), el("span", { class: "pics" }, avatarOf(f), lockSign(f), ...f.items.slice(0, shown(f)).map(picture),
      f.items.length > shown(f) ? el("span", { class: "pic" }, `+${f.items.length - shown(f)}`) : null),
    el("span", { class: "names" }, el("b", { class: "ellipsis" }, f.name), childrenOf(folders, f.id).length ? el("small", {}, t("foldersInside", childrenOf(folders, f.id).length)) : null)),
    el("button", { class: "square", "aria-label": t("folderActions", f.name), title: t("folderActions", f.name), "aria-haspopup": "menu", onclick: (e) => folderMenu(e.currentTarget, f, folders, windowId) }, icon("more")))),
    el("div", { class: "tile" }, el("button", { class: "space-card add", onclick: () => newFolder(folders, windowId) }, icon("plus"), el("b", {}, t(folders.length ? "newFolder" : "firstFolder")))));
  } catch (e) {
    $("#problem").textContent = explain(e);
    $("#problem").hidden = false;
  }
}
sortable($("#spaces"), attempt((ids) => host("folder_reorder", { ids })), undefined, { into: (id, to) => mayLieIn(folders)(id, to), put: (id, to) => putInto(folders, id, to) });
onEvent((event) => { if (event === "data") draw(); if (event === "window") showColumns(); });
draw();
offerUpdate();

// Text that was selected on a page and is to be looked up here.
const { find: wanted } = await chrome.storage.session.get("find");
if (wanted) {
  await chrome.storage.session.remove("find");
  field.value = wanted;
  field.focus();
  suggest();
}
