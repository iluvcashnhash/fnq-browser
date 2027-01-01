/** The page of one folder: its tabs, bookmarks, notes, books and files in one place. */
import { attempt, el, explain, favicon, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { openFile, saveFile, size } from "./lib/canvas/art.js";
import { kindOf, upload, urlOf } from "./lib/canvas/media.js";
import { askName } from "./lib/dialog.js";
import { boardActions, newBoard, shelfOf } from "./lib/boards.js";
import { editFolder, folderMenu, folderRows, lockSign, mayLieIn, newFolder, openSpace, putInto } from "./lib/folder-menu.js";
import { branch, childrenOf, pathOf } from "./lib/tree.js";
import { avatarOf, coverImage } from "./lib/look.js";
import { editLook } from "./lib/look-dialog.js";
import { askTabs, keep as keepTabs } from "./lib/keep-tabs.js";
import { COLORS, openMenu } from "./lib/menu.js";
import { cardsOf, noteOf } from "./lib/note.js";
import { readable } from "./lib/markdown.js";
import { papers, placeOfCard } from "./lib/paper.js";
import { arrange, sortable } from "./lib/sort.js";
import { untidy } from "./lib/tidy.js";
import { isWeb, openWindow, webUrl } from "./lib/web.js";
import { allBooks, bookMenu, pictureOf, state as readSoFar } from "./lib/books.js";
import { addLinks, askGroup, groupMenu, isRepo, linkMissing, linkOf, shelvesOf, tellAdded, vaultMenu } from "./lib/shelves.js";
import { command, keys as signs } from "./lib/system.js";

translate();
const $ = (s) => document.querySelector(s);
const id = new URLSearchParams(location.search).get("folder");
const own = await chrome.tabs.getCurrent();
const ask = ({ op, ...fields }) => host(op, fields);

const VIEWS = { all: "spaceAll", tabs: "modeTabs", marks: "spaceMarks", notes: "spaceNotes", books: "books", repos: "spaceRepos", vaults: "spaceVaults", files: "spaceFiles" };
const PANEL = { open: "tabs", saved: "tabs", notes: "notes", books: "books", repos: "repos", vaults: "vaults", files: "files" };
/** Shelves that are shown only when something lies on them. */
const RARE = ["books", "repos", "vaults"];
/** How many of each fit next to the others. The rest waits behind a button. */
const SHORT = { open: 12, saved: 18, notes: 8, books: 8, repos: 8, vaults: 8, files: 14 };
const SHORT_MARKS = 12;
const FIRST_MARKS = 300; // bookmarks of a group in the whole view, and 1000 more with every click
/** Every group of bookmarks is a group on the page. The one without a name is for those that have none. */
const markGroup = (group) => `marks:${group ?? ""}`;
const isMarks = (name) => name.startsWith("marks:");
const panelOf = (name) => (isMarks(name) ? "marks" : PANEL[name]);
const OPEN_LIMIT = 20; // more tabs at once would stall the browser
const ORDERS = { mine: "orderMine", name: "orderName", new: "orderNew" };

let windowId = own.windowId;
let folders = [];
let folder = null;
let cards = [];
let shelf = []; // all boards
let shelves = { groups: [], things: [] }; // bookmarks and what else is kept for long
let books = new Map(); // the books of this folder
const more = new Map(); // group -> how many of its bookmarks are shown
let tabs = [];
let around = []; // open sites in all windows
let copying = null; // how much of the dropped files is here
let things = new Map(); // key -> thing
let started = false; // somebody chose to write a note in an empty folder
let dragged = null; // keys of what is being dragged
let lifted = false; // a group of bookmarks or a folder is being dragged
let view = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "all";
let { spaceOrder: order = "mine" } = await chrome.storage.local.get("spaceOrder");
const picked = new Set();
let lastPicked = null;
const field = $("#go").elements.q;

/* ---------- loading ---------- */

let turn = 0;
/** The head of the page can be pressed before the folder is there. */
const { promise: folderIsHere, resolve: folderCame } = Promise.withResolvers();
async function load() {
  const mine = ++turn;
  try {
    const all = await host("folder_list");
    const here = all.find((f) => f.id === id);
    if (!here) return location.replace("newtab.html");
    // Nothing of a shut folder is asked for, and what was drawn before is covered.
    document.body.classList.toggle("shut", here.lock === "shut");
    $("#shut").hidden = here.lock !== "shut";
    if (here.lock === "shut") {
      [folders, folder] = [all, here];
      drawRail();
      drawHead();
      return folderCame();
    }
    const reads = here.items.some((i) => i.target.kind === "book");
    const [found, boards, kept, library] = await Promise.all([cardsOf(ask, id), host("board_list"), shelvesOf(id), reads ? allBooks().catch(() => []) : [], loadTabs()]);
    if (mine !== turn) return;
    [folders, folder, cards, shelf, shelves] = [all, here, found, shelfOf(all, boards), kept];
    books = new Map(library.map((book) => [book.id, book]));
    $("#problem").hidden = !kept.old;
    if (kept.old) $("#problem").textContent = t("oldHost");
    draw();
    folderCame();
  } catch (e) {
    $("#problem").textContent = explain(e);
    $("#problem").hidden = false;
  }
}
async function loadTabs() {
  [tabs, around] = await Promise.all([
    send({ action: "folder_tabs", folder: id, windowId }),
    chrome.tabs.query({ windowType: "normal" }).then((all) => all.filter((tab) => isWeb(tab.url) && !tab.incognito)),
  ]);
}

let timer;
function later() {
  if (document.hidden) return;
  clearTimeout(timer);
  timer = setTimeout(() => loadTabs().then(draw, (e) => console.warn("fnq:", e.code, e.message)), 60);
}

/* ---------- things ---------- */

const site = (url) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };

const ofTab = (tab) => {
  const url = tab.pendingUrl || tab.url || "";
  return { key: `tab:${tab.id}`, group: "open", kind: "tab", title: tab.title || url, sub: isWeb(url) ? site(url) : "", url, when: tab.lastAccessed ?? 0, state: tab.audible ? "sound" : tab.discarded ? "moon" : null, tab };
};
const ofItem = (item, at) => {
  const { kind } = item.target;
  const url = webUrl(item.target);
  if (kind === "window") {
    const { tabs: inside } = item.target;
    return { key: `item:${item.id}`, group: "saved", kind, title: item.title, sub: t("tabCount", inside.length), also: inside.map((tab) => `${tab.title} ${tab.url}`).join(" "), when: at, item };
  }
  if (kind === "book") {
    const book = books.get(item.target.book);
    return { key: `item:${item.id}`, group: "books", kind, title: item.title, sub: book ? readSoFar(book) : t("addBook"), also: book?.author, url, when: at, item };
  }
  if (kind === "media") return { key: `item:${item.id}`, group: "files", kind: "film", title: item.title, sub: t("media"), url, when: at, item };
  return { key: `item:${item.id}`, group: kind === "site" ? "saved" : "files", kind, title: item.title, sub: kind === "site" ? site(url) : t({ search: "addSearch", app: "addApp", file: "addFile" }[kind]), url, when: at, item };
};
const ofCard = (card) => {
  const thing = { key: `card:${card.id}`, when: card.created, card };
  if (!card.art) return { ...thing, group: "notes", kind: "note", title: card.title || readable(card.body).trim().slice(0, 80) || t("untitled") };
  if (card.art.kind !== "media") return null; // ink and shapes make sense only on the board
  return { ...thing, group: "files", kind: "media", title: card.title || card.art.name, sub: size(card.art.bytes) };
};

const ofShelf = (entry, at) => {
  const { title, what } = entry;
  const thing = { key: `shelf:${entry.id}`, title, when: at, shelf: entry };
  if (what.kind === "vault") return { ...thing, group: "vaults", kind: "vault" };
  if (what.kind === "bookmark") return { ...thing, group: markGroup(what.group), kind: "mark", sub: site(what.url), url: what.url };
  const name = what.url.replace("https://github.com/", "");
  return { ...thing, group: "repos", kind: "repo", sub: name === title ? "" : name, url: what.url };
};

const words = () => field.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
function matches(thing, wanted) {
  const text = `${thing.title} ${thing.sub ?? ""} ${thing.url ?? ""} ${thing.also ?? ""} ${thing.card?.body ?? ""}`.toLocaleLowerCase();
  return wanted.every((w) => text.includes(w));
}
const compare = new Intl.Collator(chrome.i18n.getUILanguage(), { numeric: true, sensitivity: "base" }).compare;
function sorted(list, group) {
  if (order === "name") return list.toSorted((a, b) => compare(a.title, b.title));
  // Notes have their places on the board, so here the last one simply comes first.
  if (order === "new" || group === "notes") return list.toSorted((a, b) => b.when - a.when);
  return list;
}

/* ---------- drawing ---------- */

const groupOf = (name) => $(`.group[data-group="${name}"]`);
const listOf = (name) => groupOf(name).querySelector("ul");
const nodes = new Map(); // key -> { node, look }
let railLook = "";
let headLook = "";

function draw() {
  if (!folder || dragged || lifted) return;
  things = new Map([...tabs.map(ofTab), ...shelves.things.map(ofShelf), ...folder.items.map(ofItem), ...cards.map(ofCard)].filter(Boolean).map((x) => [x.key, x]));
  for (const key of picked) if (!things.has(key)) picked.delete(key);
  for (const key of nodes.keys()) if (!things.has(key)) nodes.delete(key);
  drawRail();
  drawHead();

  const all = [...things.values()];
  const wanted = words();
  if (RARE.includes(view) && !all.some((x) => x.group === view)) view = "all"; // its last thing has gone
  const empty = !all.length && !shelves.groups.length && !shelf.some((b) => b.own && b.folder === id) && !started && !notes.busy() && copying === null;
  $("#first").hidden = !empty;
  $("#start-tabs small").textContent = around.length ? t("startTabsHow", around.length, new Set(around.map((tab) => tab.windowId)).size) : t("noTabsOpen");
  $("#chips").hidden = $("#panels").hidden = empty;
  document.body.dataset.view = view;
  drawChips(all);
  drawBoards();
  const folderHits = drawInside(wanted);
  $("#boards").hidden = wanted.length > 0;

  const held = holdFocus();
  let hits = 0;
  drawMarkGroups();
  const byGroup = Map.groupBy(all, (x) => x.group);
  for (const name of groupNames()) {
    const inside = byGroup.get(name) ?? [];
    const fit = sorted(inside.filter((x) => matches(x, wanted)), name);
    const short = view === "all" && !wanted.length;
    const folded = !wanted.length && isMarks(name) && Boolean(markGroupOf(name)?.folded);
    const room = folded ? 0 : isMarks(name) ? (short ? SHORT_MARKS : more.get(name) ?? FIRST_MARKS) : short ? SHORT[name] : Infinity;
    const shown = fit.slice(0, room);
    hits += fit.length;
    const group = groupOf(name);
    const count = group.querySelector("em");
    if (count) count.textContent = inside.length;
    group.dataset.found = fit.length;
    // An open editor stays until its text is saved, and then everything is drawn anew.
    if (name !== "notes" || !notes.busy()) arrange(listOf(name), [...shown.map(nodeOf), ...extra(name, wanted)]);
    const rest = group.querySelector(".all");
    rest.hidden = folded || shown.length === fit.length;
    rest.textContent = t("spaceRest", fit.length);
  }
  for (const panel of document.querySelectorAll("[data-panel]")) {
    const groups = [...panel.querySelectorAll(".group")];
    const { panel: name } = panel.dataset;
    panel.hidden = (view !== "all" && view !== name) || ((wanted.length > 0 || RARE.includes(name)) && groups.every((g) => g.dataset.found === "0"));
    // Bookmarks without a group need no place of their own as long as there are none.
    for (const g of groups) g.hidden = g.dataset.found === "0" && (wanted.length > 0 || ["open", markGroup(null)].includes(g.dataset.group));
  }
  for (const column of document.querySelectorAll(".column")) column.hidden = [...column.children].every((panel) => panel.hidden);
  $("#no-marks").hidden = wanted.length > 0 || shelves.groups.length > 0 || all.some((x) => x.kind === "mark");
  $("#new-note").hidden = wanted.length > 0;
  $("#open-all").hidden = !all.some((x) => x.kind === "site") || wanted.length > 0;
  $("#twins").hidden = !twins().length;
  $("#nothing").hidden = !wanted.length || folderHits.length > 0 || [...document.querySelectorAll("[data-panel]")].some((p) => !p.hidden);
  for (const whole of document.querySelectorAll(".whole")) {
    whole.title = whole.ariaLabel = t(view === "all" ? "spaceWhole" : "spaceBack");
    whole.ariaPressed = view !== "all";
  }
  drawWill(hits, folderHits[0]);
  drawPicked();
  giveFocus(held);
}

function drawRail() {
  const row = branch(folders, id);
  const look = JSON.stringify(row.map(({ folder: f, depth }) => [f.id, f.name, f.color, f.look, depth, f.lock]));
  if (look === railLook) return;
  railLook = look;
  $("#folders").replaceChildren(...row.map(({ folder: f, depth }) => el("button", {
    class: depth ? "place deep" : "place", title: f.name, "aria-label": f.name, "aria-current": String(f.id === id), data: { id: f.id, color: f.color },
    onclick: attempt(() => (f.id === id ? null : openSpace(f.id, windowId))), oncontextmenu: (e) => folderMenu(e, f, folders, windowId),
  }, avatarOf(f) ?? letter(f), lockSign(f))));
  $("#folders [aria-current=true]").scrollIntoView({ block: "nearest" });
}
const letter = (f) => [...new Intl.Segmenter().segment(f.name)][0].segment.toUpperCase();

let insideLook = "";
/** The folders in this one. Returns those that fit what is typed. */
function drawInside(wanted) {
  const all = childrenOf(folders, id);
  const fit = all.filter((f) => matches({ title: f.name }, wanted));
  const look = JSON.stringify([fit.map((f) => [f.id, f.name, f.color, f.look, childrenOf(folders, f.id).length]), wanted.length > 0]);
  $("#inside").hidden = wanted.length > 0 && !fit.length;
  if (look === insideLook) return wanted.length ? fit : [];
  insideLook = look;
  $("#inside").replaceChildren(...fit.map((f) => {
    const deeper = childrenOf(folders, f.id).length;
    return el("button", { class: "inside", draggable: true, title: f.name, data: { id: f.id, color: f.color }, onclick: attempt(() => openSpace(f.id, windowId)), oncontextmenu: (e) => folderMenu(e, f, folders, windowId) },
      el("span", { class: "place", "aria-hidden": "true" }, avatarOf(f) ?? letter(f)), el("span", { class: "names" }, el("b", { class: "ellipsis" }, f.name), deeper ? el("small", {}, t("foldersInside", deeper)) : null));
  }), ...(wanted.length ? [] : [el("button", { id: "new-inside", onclick: () => newFolder(folders, windowId, id) }, icon("plus"), t("newInside"))]));
  return wanted.length ? fit : [];
}

let pathLook = "";
function drawPath() {
  const path = pathOf(folders, id).slice(0, -1);
  const look = JSON.stringify(path.map((f) => [f.id, f.name]));
  if (look === pathLook) return;
  pathLook = look;
  $("#path").hidden = !path.length;
  $("#path").replaceChildren(...path.flatMap((f, i) => [i ? el("span", { "aria-hidden": "true" }, "/") : null, el("button", { title: f.name, onclick: attempt(() => openSpace(f.id, windowId)) }, f.name)]).filter(Boolean));
}

function drawHead() {
  drawPath();
  $("#back-tabs").hidden = !folder.kept;
  $("#back-tabs span").textContent = folder.kept ? t("lockBack", folder.kept) : "";
  const look = JSON.stringify([folder.name, folder.color, folder.look]);
  if (look !== headLook) {
    headLook = look;
    document.title = $("#head h1").textContent = folder.name;
    document.body.dataset.color = folder.color;
    $("#avatar").replaceChildren(avatarOf(folder) ?? letter(folder));
    $("#glow").replaceChildren(...[coverImage(folder)].filter(Boolean));
  }
  const count = (group) => [...things.values()].filter((x) => x.group === group).length;
  const marks = [...things.values()].filter((x) => x.kind === "mark").length;
  $("#counts").textContent = things.size ? t("spaceCounts", count("open"), count("saved"), marks, count("notes"), count("files")) : t("spaceEmpty");
}

const markGroupOf = (name) => shelves.groups.find((g) => markGroup(g.id) === name);
const groupNames = () => [...Object.keys(PANEL), ...shelves.groups.map((g) => markGroup(g.id)), markGroup(null)];
const marksIn = (name) => [...things.values()].filter((x) => x.group === name);
const markNodes = new Map(); // name of the group on the page -> its element
/** The groups of bookmarks in their order, and last the place for those without one. */
function drawMarkGroups() {
  const list = [...shelves.groups, null];
  const names = new Set(list.map((g) => markGroup(g?.id)));
  for (const name of markNodes.keys()) if (!names.has(name)) markNodes.delete(name);
  arrange($("#mark-groups"), list.map((g) => {
    const name = markGroup(g?.id);
    if (!markNodes.has(name)) markNodes.set(name, buildMarkGroup(name));
    const node = markNodes.get(name);
    node.querySelector("h3").hidden = !shelves.groups.length;
    node.querySelector("b").textContent = g?.name ?? t("noGroup");
    node.querySelector(".open-group").hidden = !things.size || !marksIn(name).length;
    if (g) {
      node.dataset.id = g.id;
      node.querySelector(".fold").ariaExpanded = !g.folded;
      node.querySelector(".group-dots").ariaLabel = t("thingActions", g.name);
    }
    return node;
  }));
}
function buildMarkGroup(name) {
  const own = name !== markGroup(null);
  const now = () => markGroupOf(name);
  const title = [el("b", { class: "ellipsis" }), el("em")];
  const node = el("div", { class: "group", data: { group: name } },
    el("h3", {},
      own ? el("button", { class: "fold", onclick: attempt(async () => { await editGroup(now(), { folded: !now().folded }); await load(); }), onkeydown: (e) => {
        const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (by && e.altKey) { e.preventDefault(); moveGroup(now(), by); }
      } }, icon("chevron"), ...title) : el("span", { class: "fold" }, ...title),
      el("button", { class: "mini open-group", title: t("openAll"), onclick: () => open(marksIn(name)) }, icon("play"), el("span", {}, t("openAll"))),
      own ? el("button", { class: "square group-dots", title: t("action"), "aria-haspopup": "menu", onclick: (e) => markGroupMenu(e.currentTarget, now()) }, icon("more")) : null),
    el("ul", { class: "tiles" }), el("button", { class: "link all", onclick: () => {
      if (view === "all" && !words().length) return show("marks");
      more.set(name, (more.get(name) ?? FIRST_MARKS) + 1000);
      draw();
    } }));
  sortable(node.querySelector("ul"), (order) => reorder(name, order), movable);
  if (!own) return node;
  // Only its heading moves the group. Between the bookmarks one would drag it by accident.
  node.addEventListener("pointerdown", (e) => { node.draggable = Boolean(e.target.closest("h3")); });
  node.draggable = true;
  return node;
}

const openBoard = attempt((board) => send({ action: "board", windowId, board }));
const desk = { shelf: () => shelf, here: () => undefined, go: openBoard, changed: load, before: () => {}, gone: load };
let boardsLook = "";
function drawBoards() {
  const list = shelf.filter((b) => b.folder === id);
  const look = JSON.stringify([list, folders.map((f) => f.id)]);
  if (look === boardsLook) return;
  boardsLook = look;
  $("#boards").replaceChildren(...list.map((b) => el("button", { class: "mini", data: { board: b.id, color: b.color }, onclick: () => openBoard(b.id), oncontextmenu: (e) => boardActions(e, b, desk) },
    el("span", { class: "dot" }), el("span", { class: "ellipsis" }, b.main ? t("mainBoard") : b.name), b.count ? el("small", {}, String(b.count)) : null)),
  el("button", { id: "new-board", class: "mini", onclick: () => newBoard(id, desk) }, icon("plus"), t("newBoard")));
}

function drawChips(all) {
  const count = (name) => all.filter((x) => panelOf(x.group) === name).length;
  if (!$("#views").children.length) {
    $("#views").append(...Object.entries(VIEWS).map(([name, label]) => el("button", { data: { name }, onclick: () => show(name) }, t(label), name === "all" ? null : el("small"))));
  }
  for (const chip of $("#views").children) {
    chip.ariaPressed = chip.dataset.name === view;
    if (chip.dataset.name !== "all") chip.querySelector("small").textContent = count(chip.dataset.name);
    chip.hidden = RARE.includes(chip.dataset.name) && !count(chip.dataset.name);
  }
  $("#order span").textContent = t(ORDERS[order]);
}

function show(name) {
  view = name;
  history.replaceState(null, "", name === "all" ? location.pathname + location.search : `#${name}`);
  draw();
}

/** What stands at the end of a list besides its things. */
const plus = (label, props, run) => el("li", { class: "plus" }, el("button", { ...props, onclick: run }, el("span", { class: "sight" }, icon("plus")), el("b", {}, t(label))));
const addThingNode = plus("addThing", { id: "add-thing", "aria-haspopup": "menu" }, (e) => addMenu(e.currentTarget));
const copyingNode = el("li", { class: "file", role: "status" }, el("span", { class: "main" }, el("span", { class: "sight" }, icon("clock")), el("b")));
function extra(name, wanted) {
  if (wanted.length || name !== "files") return [];
  if (copying !== null) copyingNode.querySelector("b").textContent = t("uploading", Math.floor(copying * 100));
  return [...(copying === null ? [] : [copyingNode]), addThingNode];
}

/** The element of a thing. It stays the same as long as the thing looks the same. */
function nodeOf(thing) {
  const look = JSON.stringify([thing.kind, thing.title, thing.sub, thing.url, thing.state, thing.card && [thing.card.rev, thing.card.color]]);
  let made = nodes.get(thing.key);
  if (made?.look !== look) nodes.set(thing.key, made = { node: build(thing), look });
  made.node.classList.toggle("picked", picked.has(thing.key));
  made.node.querySelector(".check").ariaPressed = picked.has(thing.key);
  return made.node;
}

const SIGN = { search: "search", app: "app", file: "file", book: "book", film: "media", window: "window", repo: "code", vault: "diamond" };
function build(thing) {
  const { key } = thing;
  const now = () => things.get(key);
  let node;
  if (thing.kind === "note") {
    node = notes.paper(thing.card);
    const pen = node.querySelector(".pen");
    pen.classList.add("main");
    pen.ariaLabel = pen.title = `${t("editNote")}: ${thing.title}`;
  } else {
    const name = [el("b", { class: "ellipsis" }, thing.title), thing.sub ? el("small", { class: "ellipsis" }, thing.sub) : null];
    const large = ["files", "books"].includes(thing.group);
    const main = large
      ? el("button", { class: "main", title: thing.title }, sight(thing), ...name)
      : el("button", { class: "main", title: thing.title }, el("span", { class: "fav" }, SIGN[thing.kind] ? icon(SIGN[thing.kind]) : el("img", { src: favicon(thing.url), alt: "", loading: "lazy", draggable: false })), el("span", { class: "names" }, ...name), thing.state ? stateIcon(thing.state) : null);
    main.addEventListener("click", () => open([now()]));
    main.addEventListener("auxclick", (e) => { if (e.button === 1 && now().tab) remove([now()]); });
    node = el("li", { class: `${large ? "file" : "tile"}${thing.state === "moon" ? " asleep" : ""}`, data: { kind: thing.kind } }, main);
  }
  node.classList.add("thing");
  node.draggable = true;
  node.dataset.id = key;
  node.append(
    el("button", { class: "square check", title: t("pick"), "aria-label": t("pickThis", thing.title), onclick: (e) => { e.stopPropagation(); pick(key, e.shiftKey); } }, icon("check")),
    el("button", { class: "square dots", title: t("action"), "aria-label": t("thingActions", thing.title), "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); thingMenu(e.currentTarget, now()); } }, icon("more")));
  // While something is selected, a click selects more. It has to be caught before the thing itself hears it.
  node.addEventListener("click", (e) => {
    if (e.target.closest(".check, .dots, a, input, textarea") || !(command(e) || e.shiftKey || picked.size)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    pick(key, e.shiftKey);
  }, true);
  node.addEventListener("contextmenu", (e) => { if (!e.target.closest("textarea")) thingMenu(e, now()); });
  node.addEventListener("keydown", (e) => { if (e.target.classList.contains("main")) keys(e, now(), node); });
  return node;
}
const stateIcon = (name) => { const node = icon(name); node.classList.add("state"); return node; };

// Pictures are read only once they come into view.
const seen = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    urlOf(target.art).then((url) => { target.replaceChildren(el("img", { src: url, alt: "", draggable: false })); }, () => {});
  }
}, { rootMargin: "300px" });
function sight(thing) {
  const kind = thing.card && kindOf(thing.card.art);
  const box = el("span", { class: "sight" }, icon(kind ? { image: "picture", video: "play", audio: "sound" }[kind] ?? "file" : SIGN[thing.kind]));
  if (kind === "image") { box.art = thing.card.art; seen.observe(box); }
  if (thing.kind === "book") pictureOf(thing.item.target.book).then((src) => box.replaceChildren(el("img", { src, alt: "", draggable: false })), () => {}); // not every book has a cover
  return box;
}

/* ---------- focus and keys ---------- */

const mains = () => [...document.querySelectorAll("#panels .thing > .main")].filter((m) => m.checkVisibility());

/** A thing that has the focus may be drawn anew or go away. Then the one in its place gets it. */
function holdFocus() {
  const node = document.activeElement?.closest?.(".thing");
  return node ? { key: node.dataset.id, at: mains().indexOf(node.querySelector(".main")) } : null;
}
function giveFocus(held) {
  for (const name of groupNames()) {
    const all = [...listOf(name).querySelectorAll(":scope > .thing")];
    if (!all.some((n) => n.contains(document.activeElement))) rove(all[0], all);
  }
  if (!held || (document.activeElement !== document.body && document.activeElement?.isConnected)) return;
  const node = nodes.get(held.key)?.node;
  (node?.isConnected && node.checkVisibility() ? node.querySelector(".main") : mains().at(Math.min(held.at, mains().length - 1)))?.focus();
}
/** Every list is one stop for the Tab key. Arrows move inside. */
function rove(node, all = [...node.parentElement.querySelectorAll(":scope > .thing")]) {
  for (const n of all) for (const b of n.querySelectorAll(":scope > button")) b.tabIndex = n === node ? 0 : -1;
}
$("#panels").addEventListener("focusin", (e) => { const node = e.target.closest(".thing"); if (node) rove(node); });

function keys(e, thing, node) {
  if (e.isComposing) return;
  const list = picked.has(thing.key) ? chosen() : [thing];
  if (e.key === " ") { e.preventDefault(); return pick(thing.key, e.shiftKey); }
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return remove(list); }
  if (e.key === "F2") { e.preventDefault(); return rename(thing); }
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  if (e.altKey) return shift(node, step[0] || step[1]);
  neighbour(node, step)?.focus();
}
/** The nearest thing in this direction, also in the next block. */
function neighbour(node, [dx, dy]) {
  const all = mains();
  if (dx) return all[all.indexOf(node.querySelector(".main")) + dx];
  const from = node.getBoundingClientRect();
  let best = null;
  for (const main of all) {
    const to = main.closest(".thing").getBoundingClientRect();
    const away = dy > 0 ? to.top - from.bottom : from.top - to.bottom;
    if (away < -4) continue;
    const cost = Math.max(0, away) * 2 + Math.abs(to.left + to.width / 2 - from.left - from.width / 2);
    if (!best || cost < best.cost) best = { main, cost };
  }
  return best?.main ?? (dy < 0 ? field : null);
}

document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.target.closest?.("input, textarea, select, dialog, .menu")) return;
  if (e.key === "/" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); field.focus(); }
  if (e.key === "Escape" && picked.size) { e.preventDefault(); unpick(); }
  if (e.code === "KeyA" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    for (const main of mains()) picked.add(main.closest(".thing").dataset.id);
    draw();
  }
});

/* ---------- selecting ---------- */

const chosen = () => [...picked].map((key) => things.get(key)).filter(Boolean);
function pick(key, range) {
  const all = mains().map((m) => m.closest(".thing").dataset.id);
  const [a, b] = [all.indexOf(lastPicked), all.indexOf(key)];
  if (range && a >= 0 && b >= 0) for (const k of all.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(k);
  else if (!picked.delete(key)) picked.add(key);
  lastPicked = key;
  draw();
}
function unpick() {
  picked.clear();
  lastPicked = null;
  draw();
}

function drawPicked() {
  const bar = $("#picked");
  const list = chosen();
  bar.hidden = !list.length;
  if (!list.length) return;
  const held = bar.contains(document.activeElement) ? document.activeElement.dataset.do : null;
  const button = (name, label, run, props = {}) => el("button", { title: t(label), "aria-label": t(label), ...props, data: { do: name }, onclick: run }, icon({ open: "play", keep: "archive", group: "bookmark", move: "folder", remove: "trash" }[name]), el("span", {}, t(label)));
  bar.replaceChildren(...[
    el("b", { role: "status" }, t("pickedCount", list.length)),
    list.some((x) => x.kind !== "note") ? button("open", "openItem", () => open(list)) : null,
    list.some(canKeep) ? button("keep", "save", () => keep(list)) : null,
    list.some(canGroup) ? button("group", list.every((x) => x.kind === "mark") ? "toGroup" : "toMarks", (e) => groupPick(e.currentTarget, list), { "aria-haspopup": "menu" }) : null,
    button("move", "toFolder", (e) => moveMenu(e.currentTarget, list), { "aria-haspopup": "menu" }),
    button("remove", "takeOut", () => remove(list), { class: "danger" }),
    el("button", { class: "square", title: t("unpick"), "aria-label": t("unpick"), onclick: unpick }, icon("close")),
  ].filter(Boolean));
  if (held) bar.querySelector(`[data-do="${held}"]`)?.focus();
}

/* ---------- what can be done ---------- */

/** Runs an action on things, and shows the result at once. */
const acting = (work) => attempt(async (...args) => {
  try { return await work(...args); } finally {
    picked.clear();
    await load();
  }
});

const open = attempt(async (list) => {
  if (list.length === 1 && list[0].tab) return chrome.tabs.update(list[0].tab.id, { active: true });
  const pages = list.filter((x) => !x.tab && x.url);
  if (pages.length) await loadTabs(); // while this page was in the back, tabs may have come and gone
  const isOpen = (x) => tabs.find((tab) => (tab.pendingUrl || tab.url) === x.url);
  if (list.length === 1 && pages.length && isOpen(pages[0])) return chrome.tabs.update(isOpen(pages[0]).id, { active: true });
  for (const x of list.filter((y) => y.item && !y.url)) await (x.kind === "window" ? openWindow(x.item.target) : host("item_open", { folder: id, item: x.item.id }));
  for (const x of list.filter((y) => y.kind === "vault")) await host("shelf_open", { id: x.shelf.id });
  for (const { card } of list.filter((x) => x.kind === "media")) await (kindOf(card.art) === "file" ? saveFile : openFile)(card.art);
  if (!pages.length) return;
  const urls = pages.filter((x) => !isOpen(x)).map((x) => x.url);
  const made = await send({ action: "open_in", folder: id, windowId, urls: urls.slice(0, OPEN_LIMIT) });
  if (list.length === 1) return chrome.tabs.update(made[0], { active: true });
  picked.clear();
  toast(!urls.length ? t("openAlready") : urls.length > OPEN_LIMIT ? t("openedSome", OPEN_LIMIT, urls.length) : t("openedMany", urls.length));
  later();
});

const canKeep = (x) => x.tab && isWeb(x.url);
const keep = acting((list) => keepTabs(id, list.filter(canKeep).map((x) => x.tab), { done: load }));

const ids = (list, what) => list.filter((x) => x[what]).map((x) => x[what].id);
/** Runs the steps back, the last one first. */
const undoing = (steps) => ({ label: t("undo"), run: acting(async () => { for (const step of steps.toReversed()) await step(); }) });

const remove = acting(async (list) => {
  const back = [];
  const [closing, items, notes, kept] = [list.filter((x) => x.tab), ids(list, "item"), ids(list, "card"), ids(list, "shelf")];
  // Each way back is known as soon as its step is done, so that a later failure takes nothing with it.
  try {
    if (items.length) { await host("items_remove", { folder: id, items }); back.push(() => host("items_restore", { folder: id, items })); }
    if (kept.length) { await host("shelf_remove", { ids: kept }); back.push(() => host("shelf_restore", { ids: kept })); }
    for (const card of notes) { await host("card_trash", { id: card }); back.push(() => host("card_restore", { id: card })); }
    if (closing.length) {
      await chrome.tabs.remove(closing.map((x) => x.tab.id));
      back.push(async () => {
        const made = await untidy(closing.map((x) => ({ url: x.url })), windowId);
        if (made.length) await send({ action: "move_tabs", tabs: made, folder: id, windowId });
        await chrome.tabs.update(own.id, { active: true }); // the browser brings a tab back to the front
      });
    }
  } finally {
    if (back.length) toast(list.length > 1 ? t("removedMany", list.length) : t(closing.length ? "closedOne" : list[0].kind === "note" ? "removedNote" : "removedMany", 1), undoing(back));
  }
});

const moveTo = acting(async (list, to) => {
  const back = [];
  const [open, items, kept] = [ids(list, "tab"), ids(list, "item"), ids(list, "shelf")];
  try {
    if (kept.length) { await host("shelf_move", { ids: kept, to: to.id }); back.push(() => host("shelf_restore", { ids: kept })); }
    if (items.length) {
      const before = folder.items.map((i) => i.id);
      await host("items_move", { from: id, to: to.id, items });
      back.push(async () => {
        await host("items_move", { from: to.id, to: id, items });
        await host("items_restore", { folder: id, items });
        await host("item_reorder", { folder: id, ids: before });
      });
    }
    const moving = withBranches(ids(list, "card"));
    if (moving.length) {
      const there = await cardsOf(ask, to.id);
      const under = there.reduce((low, c) => Math.max(low, c.y + Math.max(160, c.h ?? 0) + 60), 0);
      const [x, y] = [Math.min(...moving.map((c) => c.x)), Math.min(...moving.map((c) => c.y))];
      const before = moving.map(placeOfCard);
      await host("card_arrange", { cards: before.map((c) => ({ ...c, folder: to.id, x: c.x - x, y: c.y - y + under, parent: moving.some((p) => p.id === c.parent) ? c.parent : null })) });
      back.push(() => host("card_arrange", { cards: before }));
    }
    if (open.length) {
      await send({ action: "move_tabs", tabs: open, folder: to.id, windowId });
      back.push(() => send({ action: "move_tabs", tabs: open, folder: id, windowId }));
    }
  } finally {
    if (back.length) toast(t("movedInto", to.name, list.length), undoing(back));
  }
});
/** Branches stay with their card, because a branch cannot lead to another board. */
function withBranches(start) {
  const all = new Set(start);
  for (let before = -1; before !== all.size;) {
    before = all.size;
    for (const c of cards) if (all.has(c.parent)) all.add(c.id);
  }
  return cards.filter((c) => all.has(c.id));
}

function rename(thing) {
  if (thing.kind === "note" || thing.tab) return;
  if (thing.shelf) return editShelved(thing);
  askName({ title: "rename", label: "itemName", name: thing.title, save: async (title) => {
    if (thing.item) await host("item_rename", { folder: id, item: thing.item.id, title });
    else await host("card_save", { id: thing.card.id, rev: thing.card.rev, title, body: thing.card.body });
    await load();
  } });
}

function editShelved({ shelf: { id: key }, title: name, url, kind }) {
  askName({ title: url ? "edit" : "rename", label: "itemName", name, also: url ? { label: "siteAddress", value: url, max: 8000 } : null, save: async (title, _, typed) => {
    const to = url && typed.trim() !== url ? linkOf(typed) : null;
    if (url && typed.trim() !== url && !to) throw linkMissing();
    if (to && kind === "repo" && !isRepo(to)) throw repoMissing();
    await host("shelf_edit", { id: key, title, url: to });
    await load();
  } });
}
const repoMissing = () => Object.assign(new Error("not a repository"), { code: "not_a_repo" });
const turnOver = acting((thing) => host("shelf_turn", { id: thing.shelf.id }));

/* ---------- groups of bookmarks ---------- */

/** Bookmarks go into a group. Of tabs a bookmark is made, and they stay where they are. */
const canMark = (x) => (x.tab || x.kind === "site") && isWeb(x.url);
const canGroup = (x) => x.kind === "mark" || canMark(x);

const editGroup = (group, change) => host("shelf_group_edit", { id: group.id, name: group.name, folded: group.folded, ...change });
/** What was put into a folded group would be lost from sight. */
const unfold = async (group) => { if (group?.folded) await editGroup(group, { folded: false }); };

const place = (list) => host("shelf_order", { folder: id, places: list.map(({ shelf: { id: key, what } }) => ({ id: key, group: what.group ?? null })) });
const intoGroup = acting(async (list, group) => {
  const back = [];
  const name = markGroup(group?.id);
  const moving = list.filter((x) => x.kind === "mark" && x.group !== name);
  const pages = list.filter(canMark);
  let made = null;
  try {
    if (moving.length) {
      const before = shelves.things.filter((x) => x.what.kind === "bookmark" && (markGroup(x.what.group) === name || moving.some((m) => m.shelf.id === x.id))).map((entry) => ({ shelf: entry }));
      const stay = before.filter((x) => markGroup(x.shelf.what.group) === name);
      await place([...stay, ...moving.map(({ shelf: entry }) => ({ shelf: { ...entry, what: { ...entry.what, group: group?.id ?? null } } }))]);
      back.push(() => place(before));
    }
    if (pages.length) {
      made = await addLinks(id, pages, { group: group?.id });
      if (made.ids.length) back.push(() => host("shelf_remove", { ids: made.ids }));
    }
    if (back.length) await unfold(group);
  } finally {
    if (moving.length && back.length) toast(t("movedInto", group?.name ?? t("noGroup"), moving.length + (made?.ids.length ?? 0)), undoing(back));
    else if (made) tellAdded(made, shelves.groups, undoing(back).run);
  }
});
const groupPick = (at, list) => (shelves.groups.length || list.every((x) => x.kind === "mark") ? groupMenu(at, id, shelves.groups, (group) => intoGroup(list.filter(canGroup), group)) : intoGroup(list.filter(canGroup), null));

const orderGroups = attempt(async (now) => { await host("shelf_group_order", { folder: id, ids: now }); await load(); });
function moveGroup(group, by) {
  const now = shelves.groups.map((g) => g.id);
  const at = now.indexOf(group.id);
  if (at + by < 0 || at + by >= now.length) return;
  [now[at], now[at + by]] = [now[at + by], now[at]];
  orderGroups(now);
}
const removeGroup = acting(async (group) => {
  const inside = marksIn(markGroup(group.id));
  await host("shelf_group_remove", { id: group.id });
  toast(t("groupRemoved", group.name), undoing([() => host("shelf_restore", { ids: [...ids(inside, "shelf"), group.id] })]));
});
function markGroupMenu(at, group) {
  const place = shelves.groups.indexOf(group);
  const inside = marksIn(markGroup(group.id));
  openMenu(at, [
    ...(inside.length ? [{ label: t("openAll"), icon: "play", run: () => open(inside) }] : []),
    { label: t("startMark"), icon: "plus", run: () => askMark(group) },
    { label: t("rename"), icon: "pen", run: () => askName({ title: "rename", label: "groupName", name: group.name, save: async (name) => { await editGroup(group, { name }); await load(); } }) },
    null,
    ...(place > 0 ? [{ label: t("moveUp"), icon: "up", run: () => moveGroup(group, -1) }] : []),
    ...(place < shelves.groups.length - 1 ? [{ label: t("moveDown"), icon: "down", run: () => moveGroup(group, 1) }] : []),
    { label: t("removeGroup"), icon: "trash", danger: true, run: () => removeGroup(group) },
  ]);
}
sortable($("#mark-groups"), orderGroups, () => !words().length);
sortable($("#inside"), attempt((now) => host("folder_reorder", { ids: now })), () => !words().length, { into: (one, to) => mayLieIn(folders)(one, to), put: (one, to) => putInto(folders, one, to) });
document.addEventListener("dragstart", (e) => { lifted = e.target.matches?.(".group, .inside") ?? false; });
document.addEventListener("dragend", () => { if (lifted) { lifted = false; draw(); } });

function thingMenu(at, thing) {
  const many = picked.has(thing.key) && picked.size > 1;
  const list = many ? chosen() : [thing];
  const pages = list.some((x) => x.kind !== "note");
  const button = () => (at instanceof Element ? at : nodes.get(thing.key).node.querySelector(".dots"));
  const marks = list.every((x) => x.kind === "mark");
  openMenu(at, [
    ...(pages ? [{ label: t("openItem"), icon: "play", run: () => open(list) }] : []),
    ...(!many && thing.kind === "note" ? [{ label: t("editNote"), icon: "pen", run: () => notes.write(nodes.get(thing.key).node, thing.card) }] : []),
    ...(!many && thing.shelf ? [{ label: t(thing.url ? "edit" : "rename"), icon: "pen", run: () => rename(thing) }] : []),
    ...(list.some(canGroup) ? [{ label: t(marks ? "toGroup" : "toMarks"), icon: "bookmark", run: () => groupPick(button(), list) }] : []),
    ...(!many && thing.kind === "mark" && isRepo(thing.url) ? [{ label: t("toRepos"), icon: "code", run: () => turnOver(thing) }] : []),
    ...(!many && thing.kind === "repo" ? [{ label: t("toMark"), icon: "bookmark", run: () => turnOver(thing) }] : []),
    ...(!many && (thing.item || thing.kind === "media") ? [{ label: t("rename"), icon: "pen", run: () => rename(thing) }] : []),
    ...(!many && thing.kind === "media" ? [{ label: t("saveToMac"), icon: "export", run: () => saveFile(thing.card.art) }] : []),
    ...(list.some(canKeep) ? [{ label: t("keepIt"), icon: "archive", run: () => keep(list) }] : []),
    { label: t("toFolder"), icon: "folder", run: () => moveMenu(button(), list) },
    { label: t("pick"), icon: "check", run: () => pick(thing.key) },
    ...(!many && thing.kind === "note" ? [{ colors: thing.card.color, none: true, run: attempt(async (color) => { await host("card_arrange", { cards: [{ ...placeOfCard(thing.card), color }] }); await load(); }) }] : []),
    null,
    { label: t(list.every((x) => x.tab) ? "closeIt" : "takeOut"), icon: list.every((x) => x.tab) ? "close" : "trash", danger: true, run: () => remove(list) },
  ]);
}

function moveMenu(button, list) {
  openMenu(button, [
    ...folderRows(folders.filter((f) => f.id !== id), folders, (f) => moveTo(list, f)),
    { label: t("newFolder"), icon: "plus", run: () => askName({
      title: "newFolder", label: "folderName", ok: "create", color: COLORS[folders.length % COLORS.length],
      save: async (name, color) => {
        const made = await host("folder_create", { name });
        await host("folder_update", { id: made.id, name, color });
        moveTo(list, made);
      },
    }) },
  ]);
}

/* ---------- adding ---------- */

const makeCard = (card) => send({ action: "card_add", folder: id, card });
const notes = papers({
  make: (fields) => makeCard(fields), refresh: load, max: 100_000, tag: "li", removable: false,
  words: { edit: "editNote", removed: "removedNote", twice: "noteTwice" },
});
async function newNote() {
  await notes.finish();
  started = true;
  if (view !== "all" && view !== "notes") view = "notes";
  draw();
  const box = el("li");
  listOf("notes").prepend(box);
  notes.write(box, null);
  started = false; // from here on the open editor keeps the blocks on the page
}

/** Every line has to be an address, or the text is something else. */
function linksIn(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const urls = lines.map(linkOf);
  return urls.length && urls.every(Boolean) ? urls : null;
}
/** Keeps addresses for long. In a group they always become bookmarks. */
async function addUrls(urls, { group = null, kind = "auto" } = {}) {
  const made = await addLinks(id, urls.map((url) => ({ url })), { group: group?.id, kind });
  if (made.ids.length) await unfold(group);
  tellAdded(made, shelves.groups, acting(() => host("shelf_remove", { ids: made.ids })));
}
const addNote = async (text) => { await makeCard(noteOf(text)); toast(t("spaceAdded")); };
const addText = acting((text, where) => (linksIn(text) ? addUrls(linksIn(text), where) : addNote(text)));

const askMark = (group = null) => askName({ title: "startMark", label: "siteAddress", ok: "addThing", max: 8000, also: { label: "itemName", value: "", max: 200 }, save: async (text, _, title) => {
  const url = linkOf(text);
  if (!url) throw linkMissing();
  const made = await addLinks(id, [{ url, title: title.trim() }], { group: group?.id });
  await unfold(group);
  tellAdded(made, shelves.groups, acting(() => host("shelf_remove", { ids: made.ids })));
  await load();
} });
const askRepo = () => askName({ title: "addRepo", label: "repoAddress", ok: "addThing", max: 8000, save: async (text) => {
  const url = linkOf(text);
  if (!url || !isRepo(url)) throw repoMissing();
  await addUrls([url], { kind: "repo" });
  await load();
} });

const addMenu = (button) => openMenu(button, [
  { label: t("addMark"), icon: "bookmark", run: () => askMark() },
  { label: t("addRepo"), icon: "code", run: askRepo },
  { label: t("addVault"), icon: "diamond", run: () => vaultMenu(button, id, async (made) => {
    tellAdded(made, shelves.groups, acting(() => host("shelf_remove", { ids: made.ids })));
    await load();
  }) },
  { label: t("addBookLink"), icon: "book", run: attempt(() => bookMenu(button, id, load)) },
  { label: t("newInside"), icon: "folder", run: () => newFolder(folders, windowId, id) },
  null,
  { label: t("addFileLink"), icon: "file", run: attempt(async () => { await host("item_pick_file", { folder: id }); await load(); }) },
  { label: t("addAppLink"), icon: "app", run: attempt(async () => { await host("item_pick_app", { folder: id }); await load(); }) },
  { label: t("addFileCopy"), icon: "copy", run: () => $("#files").click() },
]);

/** Copies files into the folder. They lie on its board, encrypted. */
let copies = Promise.resolve();
function addFiles(files) {
  copies = copies.then(async () => {
    const total = files.reduce((sum, f) => sum + f.size, 0) || 1;
    let before = 0;
    for (const file of files) {
      await attempt(async () => {
        copying = before / total;
        draw();
        await makeCard({ body: "", ...await upload(file, (part) => { copying = (before + part * file.size) / total; draw(); }) });
      })();
      before += file.size;
    }
    copying = null;
    await load();
  });
}
$("#files").addEventListener("change", (e) => { addFiles([...e.target.files]); e.target.value = ""; });

/* ---------- the field ---------- */

const act = (work) => attempt(async (text) => {
  await work(text);
  // Whatever was typed meanwhile stays.
  if (field.value.trim() === text) field.value = "";
  await load();
});
const asNote = act(addNote);
const asLinks = act((text) => addUrls(linksIn(text)));
let will = null; // what Enter does

/** Shows what can become of the text. The first one is what Enter does. */
function drawWill(hits, inside) {
  const box = $("#will");
  const text = field.value.trim();
  box.hidden = !text;
  will = null;
  if (!text) return box.replaceChildren();
  const links = linksIn(text);
  const first = hits ? things.get(mains()[0]?.closest(".thing").dataset.id) : null;
  const ways = [
    ...(links ? [links.length > 1 ? ["bookmark", t("willMarks", links.length), () => asLinks(text)] : isRepo(links[0]) ? ["code", t("willRepo"), () => asLinks(text)] : ["bookmark", t("willMark"), () => asLinks(text)]] : []),
    ...(first ? [["play", t("willOpen", first.title.slice(0, 40)), () => (first.kind === "note" ? mains()[0].click() : open([first]))]] : []),
    ...(!first && inside ? [["folder", t("willOpen", inside.name.slice(0, 40)), () => openSpace(inside.id, windowId)]] : []),
    ["card", t("willNote"), () => asNote(text), "⌘↵"],
  ];
  will = ways[0][2];
  if (box.contains(document.activeElement)) return; // somebody is about to press one of them
  box.replaceChildren(...ways.map(([picture, label, run, key], i) => el("button", { type: "button", onclick: run }, icon(picture), el("span", { class: "ellipsis" }, label), i && !key ? null : el("kbd", { "aria-hidden": "true" }, i ? signs(key) : "↵"))));
}
$("#go").addEventListener("submit", (e) => e.preventDefault());
field.addEventListener("input", draw);
field.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape" && field.value) { e.preventDefault(); field.value = ""; draw(); }
  if (e.key === "ArrowDown" && !field.value.includes("\n")) { e.preventDefault(); mains()[0]?.focus(); }
  if (e.key !== "Enter" || e.shiftKey) return;
  e.preventDefault();
  const text = field.value.trim();
  if (text) (e.metaKey || e.ctrlKey ? () => asNote(text) : will)?.();
});

/* ---------- dragging ---------- */

const movable = () => order === "mine" && !words().length;
/** Puts some of the things into a new order. The others keep their places. */
const merged = (all, some) => { const set = new Set(some); let i = 0; return all.map((x) => (set.has(x) ? some[i++] : x)); };
const reorder = attempt(async (name, keysNow) => {
  dragged = null;
  const wanted = keysNow.map((key) => things.get(key));
  if (name === "open") {
    const now = ids(wanted, "tab");
    const first = Math.min(...tabs.filter((tab) => now.includes(tab.id)).map((tab) => tab.index));
    await chrome.tabs.move(now, { index: first });
  } else if (wanted[0]?.shelf) await place(wanted);
  else await host("item_reorder", { folder: id, ids: merged(folder.items.map((i) => i.id), ids(wanted, "item")) });
  await load();
});
for (const name of Object.keys(PANEL)) if (name !== "notes") sortable(listOf(name), (now) => reorder(name, now), movable);

/** Alt and an arrow move a thing by one place. */
function shift(node, by) {
  const name = things.get(node.dataset.id).group;
  if (name === "notes" || !movable()) return;
  const now = [...node.parentElement.children].map((n) => n.dataset.id).filter(Boolean);
  const at = now.indexOf(node.dataset.id);
  if (at + by < 0 || at + by >= now.length) return;
  [now[at], now[at + by]] = [now[at + by], now[at]];
  reorder(name, now);
}

document.addEventListener("dragstart", (e) => {
  const key = e.target.closest?.(".thing")?.dataset.id;
  if (!key) return;
  dragged = picked.has(key) ? [...picked] : [key];
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("application/x-fnq", key);
});
document.addEventListener("dragend", () => {
  if (!dragged) return;
  dragged = null;
  draw();
});
const held = () => (dragged ?? []).map((key) => things.get(key)).filter(Boolean);

/** Lets things be dropped on an element that is not their own list. */
function target(box, accepts, drop) {
  const over = (e) => (dragged ? accepts(e) : null);
  box.addEventListener("dragover", (e) => {
    const node = over(e);
    if (!node) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    node.classList.add("target");
  });
  box.addEventListener("dragleave", (e) => e.target.closest(".target")?.classList.remove("target"));
  box.addEventListener("drop", (e) => {
    const node = over(e);
    if (!node) return;
    e.preventDefault();
    for (const n of document.querySelectorAll(".target")) n.classList.remove("target");
    const list = held();
    dragged = null;
    drop(list, node);
  });
}
target($("#folders"), (e) => e.target.closest(".place:not([aria-current=true])"), (list, node) => moveTo(list, folders.find((f) => f.id === node.dataset.id)));
target($("#inside"), (e) => e.target.closest(".inside"), (list, node) => moveTo(list, folders.find((f) => f.id === node.dataset.id)));
target(groupOf("saved"), () => (held().every(canKeep) ? groupOf("saved") : null), keep);
target(groupOf("open"), () => (held().every((x) => x.group === "saved" || x.kind === "mark") ? groupOf("open") : null), open);
target($("#mark-groups"), (e) => {
  const node = e.target.closest(".group");
  return node && held().every(canGroup) && held().some((x) => x.group !== node.dataset.group) ? node : null;
}, (list, node) => intoGroup(list, markGroupOf(node.dataset.group)));

// From outside: files are copied into the folder, addresses become bookmarks or repositories, and text becomes a note.
const carries = (e) => !dragged && ["Files", "text/uri-list", "text/plain"].some((type) => e.dataTransfer.types.includes(type)) && !e.target.closest?.("textarea, input, dialog");
document.addEventListener("dragover", (e) => {
  const mine = carries(e);
  document.body.classList.toggle("dropping", mine);
  if (mine || e.dataTransfer.types.includes("Files")) { e.preventDefault(); if (mine) e.dataTransfer.dropEffect = "copy"; }
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
document.addEventListener("drop", (e) => {
  document.body.classList.remove("dropping");
  if (e.dataTransfer.types.includes("Files")) e.preventDefault(); // or the file would replace the page
  if (!carries(e)) return;
  e.preventDefault();
  // Among the bookmarks an address is one, whatever it leads to.
  const marks = e.target.closest?.("#marks");
  take(e.dataTransfer, marks ? { kind: "bookmark", group: markGroupOf(e.target.closest(".group")?.dataset.group) } : undefined);
});
document.addEventListener("paste", (e) => {
  if (e.target.closest?.("textarea, input, dialog")) return;
  e.preventDefault();
  take(e.clipboardData);
});
function take(data, where) {
  // A dropped folder looks like a file without content.
  const files = [...data.items].filter((i) => i.kind === "file" && !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile()).filter(Boolean);
  if (files.length) return addFiles(files);
  if (data.types.includes("Files")) return toast(t("noDirectories"));
  const text = data.getData("text/uri-list") || data.getData("text/plain");
  if (text.trim()) addText(text, where);
}

/* ---------- buttons ---------- */

/** Tabs that show the same address as another one of this folder. */
function twins() {
  const known = new Set();
  return tabs.filter((tab) => isWeb(tab.url) && (known.has(tab.url) || !known.add(tab.url))).map(ofTab);
}
$("#twins").addEventListener("click", () => remove(twins()));
$("#open-all").addEventListener("click", () => open([...things.values()].filter((x) => x.kind === "site")));
$("#new-note").addEventListener("click", attempt(newNote));
$("#home").addEventListener("click", attempt(() => send({ action: "go_home", windowId })));
$("#new-folder").addEventListener("click", () => newFolder(folders, windowId));
$("#head h1").addEventListener("dblclick", () => folderIsHere.then(() => editFolder(folder)));
$("#look-of").addEventListener("click", () => folderIsHere.then(() => editLook(folder)));
$("#unlock").addEventListener("click", attempt(() => openSpace(id, windowId)));
$("#back-tabs").addEventListener("click", attempt(() => send({ action: "lock_back", folder: id, windowId })));
$("#more").addEventListener("click", ({ currentTarget: button }) => folderIsHere.then(() => folderMenu(button, folder, folders, windowId)));
$("#sleep").addEventListener("click", attempt(async () => {
  const count = await send({ action: "sleep", folder: id, windowId, stay: true });
  toast(count ? t("folderSleeps", count) : t("nothingToSleep"));
}));
$("#order").addEventListener("click", (e) => openMenu(e.currentTarget, Object.entries(ORDERS).map(([name, label]) => ({
  label: t(label), icon: "check", checked: name === order, run: () => { order = name; chrome.storage.local.set({ spaceOrder: name }); draw(); },
}))));
for (const button of document.querySelectorAll(".whole")) button.addEventListener("click", () => show(view === "all" ? button.closest("[data-panel]").dataset.panel : "all"));
for (const button of document.querySelectorAll(".all")) button.addEventListener("click", () => show(button.closest("[data-panel]").dataset.panel));
for (const button of [$("#start-tabs"), $("#keep")]) button.addEventListener("click", attempt(() => askTabs(id, windowId, load)));
$("#start-note").addEventListener("click", attempt(newNote));
$("#start-board").addEventListener("click", () => newBoard(id, desk));
for (const button of [$("#start-file"), $("#add-any")]) button.addEventListener("click", () => addMenu(button));
for (const button of [$("#start-mark"), $("#add-mark")]) button.addEventListener("click", () => askMark());
$("#add-group").addEventListener("click", () => askGroup(id, load));

/* ---------- staying up to date ---------- */

for (const event of ["onCreated", "onUpdated", "onRemoved", "onMoved", "onActivated", "onAttached", "onDetached"]) chrome.tabs[event].addListener(later);
chrome.tabGroups.onUpdated.addListener(later);
chrome.tabs.onAttached.addListener((tab, { newWindowId }) => { if (tab === own.id) { windowId = newWindowId; load(); } });
let soon;
onEvent((event) => {
  if (event !== "data" || document.hidden) return;
  clearTimeout(soon);
  soon = setTimeout(load, 60); // many changes in a row are drawn once
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
load();
