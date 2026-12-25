/** The shelf of films, music and photos on the new tab: what was opened, where it stopped, and the way to open more. */
import { attempt, el, explain, host, icon, onEvent, t, toast } from "../ui.js";
import { openMenu } from "../menu.js";
import { askName, confirmThat } from "../dialog.js";
import { mediaUrl } from "../web.js";
import { about, addressOf, allLists, allMedia, compare, coverUrl, find, hue, isMedia, pick } from "./files.js";
import { folderMenuFor } from "./keep.js";
import { openMedia } from "./open.js";

const box = document.querySelector("#media-shelf");
const button = document.querySelector("#media");
const KINDS = ["all", "video", "audio", "photos"];
const GOING = 4; // films to go on with
const ALBUM = 3; // songs of one folder that stand together
const MOST = 240; // tiles that are drawn

let media = [];
let lists = [];
let kind = "all";
let words = "";
let problem = null;

const isOpen = () => box.matches(":popover-open");
export const mediaShelf = {
  show: attempt(async () => {
    if (!isOpen()) { build(); box.showPopover(); }
    button.ariaExpanded = "true";
    box.querySelector("input").focus();
    await load();
  }),
  hide() { if (isOpen()) box.hidePopover(); button.ariaExpanded = "false"; },
};
const go = (url) => location.assign(url);

async function load() {
  try { [media, lists, problem] = [...await Promise.all([allMedia(), allLists()]), null]; } catch (e) { problem = e; }
  draw();
}

function build() {
  words = "";
  box.replaceChildren(el("header", {}, el("h2", {}, t("media")),
    el("label", { class: "field" }, icon("search"), el("input", { type: "search", autocomplete: "off", spellcheck: false, placeholder: t("mediaFind"), "aria-label": t("mediaFind"), oninput: (e) => { words = e.target.value; draw(); } })),
    el("div", { class: "kinds", role: "group" }, ...KINDS.map((k) => el("button", { "aria-pressed": k === kind, data: { kind: k }, onclick: (e) => { kind = k; for (const b of e.currentTarget.parentElement.children) b.ariaPressed = String(b.dataset.kind === k); draw(); } }, t(`mediaKind_${k}`)))),
    el("button", { class: "button main", data: { do: "open" }, "aria-haspopup": "menu", onclick: (e) => openMenu(e.currentTarget, [
      { label: t("mediaOpenFiles"), icon: "media", run: attempt(() => pickAnd("files")) }, { label: t("mediaOpenFolder"), icon: "folder", run: attempt(() => pickAnd("folder")) },
    ]) }, icon("plus"), t("mediaOpen"))), el("div", { id: "media-list" }));
}
async function pickAnd(what) { const [first] = await pick(what); if (first) go(addressOf(first)); }

function draw() {
  const place = box.querySelector("#media-list");
  if (!place) return;
  if (problem) return void place.replaceChildren(el("p", { class: "notice" }, explain(problem)));
  const plain = (s) => s.normalize("NFKC").toLocaleLowerCase();
  const wanted = plain(words).split(/\s+/).filter(Boolean);
  const good = media.filter((m) => (kind === "all" || m.kind === kind) && wanted.every((w) => plain(`${m.title} ${m.artist} ${m.album} ${m.name} ${m.folder}`).includes(w)));
  const going = wanted.length ? [] : good.filter((m) => m.kind === "video" && m.place > 5 && !m.done).slice(0, GOING);
  const rest = good.filter((m) => !going.includes(m));
  const part = (title, tiles, songs = false) => (tiles.length ? [el("h3", {}, t(title)), el("div", { class: `plays${songs ? " songs" : ""}` }, ...tiles)] : []);
  const shown = lists.filter((l) => ["all", "audio"].includes(kind) && wanted.every((w) => plain(l.name).includes(w)));
  place.replaceChildren(...(good.length || shown.length ? [
    ...part("mediaGoOn", going.map(tile)),
    ...(shown.length ? [el("h3", {}, t("mediaLists")), el("div", { class: "lists" }, ...shown.map((l) => el("button", { class: "button", disabled: !l.items.length, onclick: () => go(mediaUrl(l.items[0], { list: l.id })) }, icon("list"), l.name)))] : []),
    ...part("mediaKind_video", rest.filter((m) => m.kind === "video").slice(0, MOST).map(tile)),
    ...part("mediaKind_audio", albums(rest.filter((m) => m.kind === "audio")).slice(0, MOST).map(tile), true),
    ...part("mediaKind_photos", rest.filter((m) => m.kind === "photos").slice(0, MOST).map(tile)),
  ] : [wanted.length || kind !== "all" && media.length ? el("p", { class: "muted" }, t("nothingFound"))
    : el("div", { class: "nothing" }, icon("media"), el("p", {}, t("mediaShelfEmpty")), el("small", { class: "muted" }, t("mediaShelfNote")))]));
}

/** Songs of one folder are one album, opened at the song that was heard last. */
function albums(songs) {
  const folders = Map.groupBy(songs, (m) => m.path.slice(0, m.path.lastIndexOf("/")));
  return songs.filter((m) => { const all = folders.get(m.path.slice(0, m.path.lastIndexOf("/"))); return all.length < ALBUM || all[0] === m; }).map((m) => {
    const all = folders.get(m.path.slice(0, m.path.lastIndexOf("/")));
    if (all.length < ALBUM) return m;
    const same = (key) => (all.every((x) => x[key] === m[key]) ? m[key] : "");
    return { ...m, title: same("album") || m.folder, artist: same("artist") || m.title, cover: m.cover, all: all.map((x) => x.id), inner: m };
  });
}

function tile(m) {
  const sight = el("span", { class: "sight", "aria-hidden": "true" }, icon({ video: "media", audio: "music", photos: "picture" }[m.kind]));
  coverUrl(m).then((src) => { if (src) sight.append(el("img", { src, alt: "", draggable: false })); });
  if (m.kind !== "photos" && !m.all && m.place > 5 && m.length) { const line = el("i"); line.style.width = `${m.place / m.length * 100}%`; sight.append(el("span", { class: "bar" }, line)); }
  const node = el("div", { class: "play", data: { id: m.id, kind: m.kind }, oncontextmenu: (e) => menu(e, m) },
    el("button", { class: "open", title: `${m.title}\n${m.path}`, onclick: attempt(() => openMedia(m.id, m.kind === "photos" ? { name: m.seen || null } : {})) }, sight, el("b", { class: "ellipsis" }, m.title), el("small", { class: "ellipsis" }, m.all ? m.artist : about(m))),
    el("button", { class: "square", title: t("bookActions", m.title), "aria-label": t("bookActions", m.title), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, m) }, icon("more")));
  node.style.setProperty("--h", hue(m.album || m.artist || m.folder || m.title));
  return node;
}

function menu(at, m) {
  const ids = m.all ?? [m.id];
  openMenu(at, [
    { label: t("openItem"), icon: "media", run: attempt(() => openMedia(m.id, m.kind === "photos" ? { name: m.seen || null } : {})) },
    ...(m.kind !== "photos" && !m.all ? [m.done || m.place ? { label: t("mediaAgain"), icon: "undo", run: attempt(async () => { await host("media_save", { id: m.id, save: { place: 0, done: false } }); await load(); }) } : null].filter(Boolean) : []),
    { label: t("mediaToFolder"), icon: "folder", run: attempt(() => folderMenuFor(box.querySelector(`[data-id="${m.id}"] > .square`), m)) },
    ...(m.all ? [] : [{ label: t("mediaRename"), icon: "pen", run: () => askName({ title: "mediaRename", label: "mediaName", name: m.title, save: async (title) => { await host("media_rename", { id: m.id, title }); await load(); } }) }]),
    null,
    { label: t("mediaForget"), icon: "trash", danger: true, run: () => confirmThat({ title: t("mediaForget"), text: t("mediaForgetText"), ok: t("mediaForget"), run: async () => { await host("media_forget", { ids }); await load(); } }) },
  ]);
}

/** Files that were dropped onto the new tab. The first one that lies on the disk opens, with its folder. */
export async function openDropped(files) {
  const good = files.filter((f) => isMedia(f.name)).sort((a, b) => compare(a.name, b.name));
  for (const file of good.slice(0, 20)) {
    const found = await find(file);
    if (found) return go(addressOf(found));
  }
  toast(t("mediaDropThere"), { label: t("mediaOpenPlayer"), run: () => go("media.html") });
}

button.addEventListener("click", () => (isOpen() ? mediaShelf.hide() : mediaShelf.show()));
const inFront = () => document.querySelector("dialog:modal, .menu:popover-open");
document.addEventListener("pointerdown", (e) => { if (isOpen() && !inFront() && !e.target.closest?.("#media-shelf, #media, dialog, .menu, .toast")) mediaShelf.hide(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !isOpen() || inFront() || e.isComposing) return;
  e.preventDefault();
  mediaShelf.hide();
  button.focus();
});
onEvent((event) => { if (event === "media" && isOpen()) load(); });
if (location.hash === "#media") { history.replaceState(null, "", "newtab.html"); mediaShelf.show(); }
document.addEventListener("visibilitychange", () => { if (!document.hidden && isOpen()) load(); });
