import { attempt, el, explain, favicon, host, icon, offerUpdate, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { needsLook, onChange, recent } from "./lib/checks.js";
import { askName } from "./lib/dialog.js";
import { folderMenu, newFolder, openSpace } from "./lib/folder-menu.js";
import { openMenu } from "./lib/menu.js";
import { CHATS, lastChat } from "./lib/chat.js";
import { avatarOf } from "./lib/look.js";
import { sortable } from "./lib/sort.js";
import { followNewTab } from "./lib/panel-page.js";
import { tidy, untidy } from "./lib/tidy.js";
import { bookMenu, openBook } from "./lib/books.js";
import { askTabs } from "./lib/keep-tabs.js";
import { openWindow, webUrl } from "./lib/web.js";
import { refreshBar } from "./bar.js";

const $ = (s) => document.querySelector(s);
const desks = $("#desks");
const { id: windowId } = await chrome.windows.getCurrent();

let folders = [];
let current = null;

const switchTo = attempt(async (folder) => {
  current = folder;
  mark();
  await send({ action: "switch", folder, windowId });
});

async function refresh() {
  try {
    [folders, current] = [await host("folder_list"), await send({ action: "active", windowId })];
  } catch (e) {
    desks.replaceChildren(el("section", { class: "desk" }, el("p", { class: "notice" }, explain(e)),
      el("button", { class: "button", onclick: refresh }, "↻")));
    return;
  }
  draw();
}

function draw() {
  $("#beads").replaceChildren(
    el("button", { class: "bead home", "aria-label": t("noFolder"), title: t("noFolder"), data: { id: "" }, onclick: () => switchTo(null) }, icon("home")),
    ...folders.map((f) => el("button", {
      class: "bead", title: f.name, "aria-label": f.name, draggable: true, data: { id: f.id, color: f.color },
      // A second click goes on to the folder's own page.
      onclick: () => (current === f.id ? attempt(openSpace)(f.id, windowId) : switchTo(f.id)), oncontextmenu: (e) => folderMenu(e, f, folders, windowId),
    }, avatarOf(f) ?? [...new Intl.Segmenter().segment(f.name)][0].segment.toUpperCase())),
  );
  desks.replaceChildren(home(), ...folders.map(desk));
  mark("instant");
}

/** Shows which desktop is current. Scrolling is what slides the desktops. */
function mark(behavior = "smooth") {
  if (current && !folders.some((f) => f.id === current)) current = null;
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
  if (folder !== undefined && folder !== current) switchTo(folder);
});
new ResizeObserver(() => mark("instant")).observe(desks);

function home() {
  const rows = folders.map((f) => el("li", { oncontextmenu: (e) => folderMenu(e, f, folders, windowId) }, el("button", { class: "item", onclick: () => switchTo(f.id) },
    el("span", { class: "dot", data: { color: f.color } }), el("span", { class: "ellipsis" }, f.name))));
  return el("section", { class: "desk" }, el("header", {}, el("h1", {}, t("noFolder"))),
    rows.length ? el("ul", { class: "items" }, ...rows) : el("p", { class: "empty muted" }, t("noFolders")),
    el("div", {}, el("button", { class: "button", onclick: () => newFolder(folders, windowId) }, icon("plus"), t("newFolder"))));
}

function desk(folder) {
  const add = (label, name, run) => el("button", { class: "button", onclick: attempt(run) }, icon(name), el("span", { class: "ellipsis" }, t(label)));
  return el("section", { class: "desk", data: { color: folder.color } },
    el("header", {}, el("h1", {}, folder.name),
      el("button", { class: "square", "aria-label": t("folderActions", folder.name), title: t("folderActions", folder.name), "aria-haspopup": "menu", onclick: (e) => folderMenu(e.currentTarget, folder, folders, windowId) }, icon("more"))),
    folder.items.length ? itemList(folder)
      : el("p", { class: "empty muted" }, t("emptyFolder")),
    el("div", { class: "adders", role: "group", "aria-label": t("addTo") },
      add("addPage", "page", () => addPage(folder)),
      add("addTabs", "window", () => askTabs(folder.id, windowId)),
      add("addApp", "app", () => host("item_pick_app", { folder: folder.id })),
      add("addFile", "file", () => host("item_pick_file", { folder: folder.id })),
      add("addBook", "book", (e) => bookMenu(e.target.closest("button"), folder.id))));
}

function itemList(folder) {
  const list = el("ul", { class: "items" }, ...folder.items.map((i) => row(folder, i)));
  sortable(list, attempt((ids) => host("item_reorder", { folder: folder.id, ids })));
  return list;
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

$("#copy").addEventListener("click", attempt(async () => {
  const tab = await activeTab();
  if (!/^https?:/.test(tab?.url ?? "")) return toast(t("openPageFirst"));
  const { protocol, hostname } = new URL(tab.url);
  // Access is asked for one site at a time, on the first copy from it.
  if (!(await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] }))) return toast(t("accessDenied"));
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
sortable($("#beads"), attempt((ids) => host("folder_reorder", { ids })));
for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

followNewTab();

translate();
const showBar = () => refreshBar().catch((e) => console.warn("fnq:", e.code, e.message));
onEvent(async (event) => {
  if (["window", "folder", "data"].includes(event)) showBar();
  if (event === "window") return;
  if (event === "data") return refresh();
  current = await send({ action: "active", windowId }).catch(() => current);
  mark();
});
refresh();
showBar();
offerUpdate();
