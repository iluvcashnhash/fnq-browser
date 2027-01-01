import { attempt, el, explain, favicon, host, icon, offerUpdate, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { needsLook, onChange, recent } from "./lib/checks.js";
import { askName } from "./lib/dialog.js";
import { folderMenu, lockSign, mayLieIn, newFolder, openSpace, putInto } from "./lib/folder-menu.js";
import { above, branch, childrenOf, pathOf } from "./lib/tree.js";
import { openMenu } from "./lib/menu.js";
import { CHATS, lastChat } from "./lib/chat.js";
import { avatarOf } from "./lib/look.js";
import { sortable } from "./lib/sort.js";
import { followNewTab } from "./lib/panel-page.js";
import { tidy, untidy } from "./lib/tidy.js";
import { bookMenu, openBook } from "./lib/books.js";
import { openMedia } from "./lib/media/open.js";
import { askTabs } from "./lib/keep-tabs.js";
import { openWindow, webUrl } from "./lib/web.js";
import { refreshBar } from "./bar.js";
import { addLinks, openThing, shelvesOf, tellAdded } from "./lib/shelves.js";

const $ = (s) => document.querySelector(s);
const desks = $("#desks");
const { id: windowId } = await chrome.windows.getCurrent();

let folders = [];
let current = null;
let shelves = { groups: [], things: [] };
/** So many bookmarks of a group are shown. The page of the folder has them all. */
const SHOWN = 30;

const switchTo = attempt(async (folder) => {
  current = folder;
  mark();
  await send({ action: "switch", folder, windowId });
});

/** Reads everything anew. Thousands of bookmarks take a while, so after a change of something else they stay as they are. */
async function refresh({ by } = {}) {
  const same = by && !/^(shelf|obsidian)_/.test(by);
  try {
    const [all, active, kept] = [await host("folder_list"), await send({ action: "active", windowId }), same ? null : await shelvesOf()];
    [folders, current, shelves] = [all, active, kept ?? shelves];
  } catch (e) {
    desks.replaceChildren(el("section", { class: "desk" }, el("p", { class: "notice" }, explain(e)),
      el("button", { class: "button", onclick: () => refresh() }, "↻")));
    return;
  }
  draw();
}

let shownBeads = "";
/** The folders of the top and the branch down to the current one. */
function drawBeads() {
  const row = branch(folders, current);
  shownBeads = row.map(({ folder }) => folder.id).join();
  $("#beads").replaceChildren(
    el("button", { class: "bead home", "aria-label": t("noFolder"), title: t("noFolder"), data: { id: "" }, onclick: () => switchTo(null) }, icon("home")),
    ...row.map(({ folder: f, depth }) => el("button", {
      class: depth ? "bead deep" : "bead", title: f.name, "aria-label": f.name, draggable: true, data: { id: f.id, color: f.color },
      // A second click goes on to the folder's own page.
      onclick: () => (current === f.id ? attempt(openSpace)(f.id, windowId) : switchTo(f.id)), oncontextmenu: (e) => folderMenu(e, f, folders, windowId),
    }, avatarOf(f) ?? [...new Intl.Segmenter().segment(f.name)][0].segment.toUpperCase(), lockSign(f))),
  );
}

function draw() {
  drawBeads();
  desks.replaceChildren(home(), ...folders.map(desk));
  mark("instant");
}

/** Shows which desktop is current. Scrolling is what slides the desktops. */
function mark(behavior = "smooth") {
  if (current && !folders.some((f) => f.id === current)) current = null;
  if (branch(folders, current).map(({ folder }) => folder.id).join() !== shownBeads) drawBeads();
  for (const bead of document.querySelectorAll(".bead")) {
    const on = bead.dataset.id === (current ?? "");
    bead.setAttribute("aria-current", on);
    if (on) bead.scrollIntoView({ block: "nearest" });
  }
  const at = folders.findIndex((f) => f.id === current) + 1;
  for (const [i, d] of [...desks.children].entries()) d.inert = i !== at;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) behavior = "instant";
  desks.scrollTo({ left: at * desks.clientWidth, behavior });
}

// A two-finger swipe scrolls to a neighbour; the browser follows once it settles.
desks.addEventListener("scrollend", () => {
  const at = Math.round(desks.scrollLeft / desks.clientWidth);
  const folder = at === 0 ? null : folders[at - 1]?.id;
  // Swiping past a shut folder asks nothing: its desk has a button for that.
  if (folder !== undefined && folder !== current && folders[at - 1]?.lock !== "shut") switchTo(folder);
});
new ResizeObserver(() => mark("instant")).observe(desks);

function home() {
  const rows = folders.map((f) => {
    const row = folderRow(f);
    row.style.paddingInlineStart = `${Math.min(6, pathOf(folders, f.id).length - 1) * 16}px`;
    return row;
  });
  return el("section", { class: "desk" }, el("header", {}, el("h1", {}, t("noFolder"))),
    rows.length ? el("ul", { class: "items" }, ...rows) : el("p", { class: "empty muted" }, t("noFolders")),
    el("div", {}, el("button", { class: "button", onclick: () => newFolder(folders, windowId) }, icon("plus"), t("newFolder"))));
}

const folderRow = (f) => el("li", { oncontextmenu: (e) => folderMenu(e, f, folders, windowId) }, el("button", { class: "item", title: f.name, onclick: () => switchTo(f.id) },
  el("span", { class: "dot", data: { color: f.color } }), el("span", { class: "ellipsis" }, f.name), lockSign(f)));

function desk(folder) {
  if (folder.lock === "shut") return shutDesk(folder);
  const add = (label, name, run) => el("button", { class: "button", onclick: attempt(run) }, icon(name), el("span", { class: "ellipsis" }, t(label)));
  const inside = childrenOf(folders, folder.id);
  const where = above(folders, folder.id);
  return el("section", { class: "desk", data: { color: folder.color } },
    where ? el("small", { class: "where ellipsis", title: where }, where) : null,
    el("header", {}, el("h1", {}, folder.name),
      el("button", { class: "square", "aria-label": t("folderActions", folder.name), title: t("folderActions", folder.name), "aria-haspopup": "menu", onclick: (e) => folderMenu(e.currentTarget, folder, folders, windowId) }, icon("more"))),
    inside.length ? el("ul", { class: "items folders" }, ...inside.map(folderRow)) : null,
    folder.items.length ? itemList(folder)
      : inside.length || shelves.things.some((x) => x.folder === folder.id) ? null : el("p", { class: "empty muted" }, t("emptyFolder")),
    ...shelfLists(folder),
    el("div", { class: "adders", role: "group", "aria-label": t("addTo") },
      add("addPage", "page", () => addPage(folder)),
      add("toMarks", "bookmark", () => markPage(folder)),
      add("addTabs", "window", () => askTabs(folder.id, windowId)),
      add("addApp", "app", () => host("item_pick_app", { folder: folder.id })),
      add("addFile", "file", () => host("item_pick_file", { folder: folder.id })),
      add("addBook", "book", (e) => bookMenu(e.target.closest("button"), folder.id))));
}

/** A shut folder has its name and a way in. */
const shutDesk = (folder) => el("section", { class: "desk", data: { color: folder.color } },
  el("header", {}, el("h1", {}, folder.name), lockSign(folder)),
  el("p", { class: "empty muted" }, t("lockShut")),
  el("div", {}, el("button", { class: "button", onclick: () => switchTo(folder.id) }, icon("lock"), t("lockOpen"))));

function itemList(folder) {
  const list = el("ul", { class: "items" }, ...folder.items.map((i) => row(folder, i)));
  sortable(list, attempt((ids) => host("item_reorder", { folder: folder.id, ids })));
  return list;
}

/** Bookmarks by groups, then repositories and vaults. They are put into order on the page of the folder. */
function shelfLists(folder) {
  const mine = shelves.things.filter((x) => x.folder === folder.id);
  const marks = mine.filter((x) => x.what.kind === "bookmark");
  const groups = shelves.groups.filter((g) => g.folder === folder.id);
  const part = (name, icons, list, group = null) => {
    if (!list.length) return null;
    const open = !group?.folded;
    const title = [el("span", { class: "ellipsis" }, name), el("small", {}, String(list.length))];
    return el("section", { class: "shelf" },
      group ? el("button", { class: "shelf-name", "aria-expanded": open, onclick: attempt(() => host("shelf_group_edit", { id: group.id, name: group.name, folded: open })) }, icon("chevron"), ...title)
        : el("h2", { class: "shelf-name" }, icon(icons), ...title),
      open ? el("ul", { class: "items" }, ...list.slice(0, SHOWN).map(thingRow)) : null,
      open && list.length > SHOWN ? el("button", { class: "shelf-rest", onclick: attempt(() => openSpace(folder.id, windowId)) }, t("spaceRest", list.length)) : null);
  };
  return [
    ...groups.map((g) => part(g.name, null, marks.filter((x) => x.what.group === g.id), g)),
    part(t(groups.length ? "noGroup" : "spaceMarks"), "bookmark", marks.filter((x) => !groups.some((g) => g.id === x.what.group))),
    part(t("spaceRepos"), "code", mine.filter((x) => x.what.kind === "repo")),
    part(t("spaceVaults"), "diamond", mine.filter((x) => x.what.kind === "vault")),
  ].filter(Boolean);
}
function thingRow(thing) {
  const { kind, url } = thing.what;
  const go = attempt(() => openThing(thing, windowId));
  const remove = attempt(async () => {
    await host("shelf_remove", { ids: [thing.id] });
    toast(t("removedMany", 1), { label: t("undo"), run: attempt(() => host("shelf_restore", { ids: [thing.id] })) });
  });
  return el("li", { data: { id: thing.id }, oncontextmenu: (e) => openMenu(e, [
    { label: t("openItem"), icon: "play", run: go }, null, { label: t("removeItem"), icon: "trash", danger: true, run: remove },
  ]) },
  el("button", { class: "item", title: thing.title, onclick: go }, kind === "bookmark" ? el("img", { src: favicon(url), alt: "", loading: "lazy" }) : icon(kind === "repo" ? "code" : "diamond"), el("span", { class: "ellipsis" }, thing.title)),
  el("button", { class: "square", "aria-label": t("remove", thing.title), title: t("remove", thing.title), onclick: remove }, icon("close")));
}

function itemMenu(at, folder, item) {
  const ids = folder.items.map((i) => i.id);
  const place = ids.indexOf(item.id);
  const move = (by) => attempt(() => {
    [ids[place], ids[place + by]] = [ids[place + by], ids[place]];
    return host("item_reorder", { folder: folder.id, ids });
  });
  openMenu(at, [
    { label: t("openItem"), icon: "page", run: attempt(() => open(folder, item)) },
    { label: t("rename"), icon: "pen", run: () => askName({
      title: "rename", label: "itemName", name: item.title, save: (title) => host("item_rename", { folder: folder.id, item: item.id, title }),
    }) },
    ...(place > 0 ? [{ label: t("moveUp"), icon: "up", run: move(-1) }] : []),
    ...(place < ids.length - 1 ? [{ label: t("moveDown"), icon: "down", run: move(1) }] : []),
    null,
    { label: t("removeItem"), icon: "trash", danger: true, run: attempt(() => host("item_remove", { folder: folder.id, item: item.id })) },
  ]);
}

function row(folder, item) {
  const { kind } = item.target;
  const picture = kind === "site" ? el("img", { src: favicon(item.target.url), alt: "" }) : icon(kind);
  return el("li", { draggable: true, data: { id: item.id }, oncontextmenu: (e) => itemMenu(e, folder, item) },
    el("button", { class: "item", title: item.title, onclick: attempt(() => open(folder, item)) }, picture, el("span", { class: "ellipsis" }, item.title)),
    el("button", { class: "square", "aria-label": t("remove", item.title), title: t("remove", item.title),
      onclick: attempt(() => host("item_remove", { folder: folder.id, item: item.id })) }, icon("close")));
}

async function open(folder, item) {
  if (item.target.kind === "book") return openBook(item.target.book);
  if (item.target.kind === "media") return openMedia(item.target.media);
  if (item.target.kind === "window") return openWindow(item.target);
  const url = webUrl(item.target);
  if (!url) return host("item_open", { folder: folder.id, item: item.id });
  const tabs = await chrome.tabs.query({ windowId });
  const same = tabs.find((tab) => tab.url === url);
  if (same) await chrome.tabs.update(same.id, { active: true });
  else await chrome.tabs.create({ windowId, url });
}

const activeTab = async () => (await chrome.tabs.query({ windowId, active: true }))[0];

async function addPage(folder) {
  const tab = await activeTab();
  if (!/^https?:/.test(tab?.url ?? "")) return toast(t("openPageFirst"));
  await host("item_add_site", { folder: folder.id, title: tab.title ?? "", url: tab.url });
}

async function markPage(folder) {
  const tab = await activeTab();
  if (!/^https?:/.test(tab?.url ?? "")) return toast(t("openPageFirst"));
  const made = await addLinks(folder.id, [{ url: tab.url, title: tab.title }]);
  tellAdded(made, shelves.groups, attempt(() => host("shelf_remove", { ids: made.ids })));
}

/** The page in front, if fnq may read it. Access is asked for one site at a time, the first time that something needs it. */
async function readable() {
  const tab = await activeTab();
  if (!/^https?:/.test(tab?.url ?? "")) return void toast(t("openPageFirst"));
  const { protocol, hostname } = new URL(tab.url);
  if (!(await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] }))) return void toast(t("accessDenied"));
  return tab;
}
$("#table").addEventListener("click", attempt(async () => {
  const tab = await readable();
  if (tab) await send({ action: "table_open", tabId: tab.id });
}));
$("#copy").addEventListener("click", attempt(async () => {
  const board = await activeTab();
  if (board?.url?.startsWith(chrome.runtime.getURL("board.html"))) return send({ action: "copy", tabId: board.id });
  const tab = await readable();
  if (!tab) return;
  const { characters } = await send({ action: "copy", tabId: tab.id });
  toast(t("copied", characters.toLocaleString()));
}));
$("#board").addEventListener("click", attempt(() => send({ action: "board", windowId })));
/** The first press asks which chat it should be. Later ones open the last chat, and a right click asks again. */
async function nameChat() {
  const chat = await lastChat();
  const label = chat ? t("chatNow", CHATS[chat].name) : t("openChat");
  $("#chat").title = label;
  $("#chat").setAttribute("aria-label", label);
  return chat;
}
const chatMenu = (at, now) => openMenu(at, Object.entries(CHATS).map(([chat, { name }]) => ({
  label: name, icon: "chat", checked: chat === now, run: attempt(async () => { await send({ action: "chat", windowId, chat }); await nameChat(); }),
})));
$("#chat").addEventListener("click", attempt(async () => {
  const chat = await nameChat();
  if (chat) await send({ action: "chat", windowId, chat });
  else chatMenu($("#chat"), chat);
}));
$("#chat").addEventListener("contextmenu", (e) => { e.preventDefault(); nameChat().then((chat) => chatMenu($("#chat"), chat)); });
nameChat();
$("#archive").addEventListener("click", () => location.assign("archive.html"));
$("#calendar").addEventListener("click", () => location.assign("calendar.html"));
$("#watch").addEventListener("click", () => location.assign("watch.html"));
/** The number of new places on the page in front, which its tab has on fnq's button too. */
async function showNews() {
  const tab = await activeTab();
  const { [`news:${tab?.id}`]: news } = await chrome.storage.session.get(`news:${tab?.id}`);
  const some = news?.url === tab?.url && ["changes", "everything"].includes(news?.found);
  $("#watch").classList.toggle("alert", some);
  $("#watch").title = some ? t("memoryHint") : t("watch");
  $("#watch").setAttribute("aria-label", $("#watch").title);
}
chrome.tabs.onActivated.addListener(showNews);
chrome.storage.session.onChanged.addListener((c) => { if (Object.keys(c).some((k) => k.startsWith("news:"))) showNews(); });
$("#replay").addEventListener("click", () => location.assign("replay.html"));
$("#tidy").addEventListener("click", attempt(async () => {
  const closed = await tidy(windowId);
  if (!closed.length) return toast(t("tidyNothing"));
  toast(t("tidyDone", closed.length), { label: t("undo"), run: attempt(() => untidy(closed, windowId)) });
}));
$("#shield").addEventListener("click", () => location.assign("antivirus.html"));
const alertOn = (checks) => $("#shield").classList.toggle("alert", checks.some(needsLook));
onChange(alertOn);
recent().then(alertOn);
$("#vault").addEventListener("click", () => location.assign("vault.html"));
$("#add").addEventListener("click", () => newFolder(folders, windowId));
sortable($("#beads"), attempt((ids) => host("folder_reorder", { ids })), undefined, { into: (id, to) => Boolean(to) && mayLieIn(folders)(id, to), put: (id, to) => putInto(folders, id, to) });
for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

followNewTab();

translate();
showNews();
const showBar = () => refreshBar().catch((e) => console.warn("fnq:", e.code, e.message));
onEvent(async (event, message) => {
  if (["window", "folder", "data"].includes(event)) showBar();
  if (event === "window") return;
  if (event === "data") return refresh(message);
  current = await send({ action: "active", windowId }).catch(() => current);
  mark();
});
refresh();
showBar();
offerUpdate();
