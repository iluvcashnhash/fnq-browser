/** The bookshelf of the new tab: a button that opens it, covers, search and everything one does with a book. */
import { attempt, el, explain, host, icon, onEvent, send, t, toast } from "./ui.js";
import { addFiles, allBooks, around, bar, coverOf, duration, folderMenuFor, listenTo, NAMES, openBook, pageAt, pagesOf, percent, pickBooks, state, told } from "./books.js";
import { removeBook, renameBook } from "./book/dialogs.js";
import { askGoal } from "./goal-button.js";
import { openMenu } from "./menu.js";
import { has } from "./system.js";
import { dropped, isMedia } from "./media/files.js";
import { openDropped } from "./media/shelf.js";

const $ = (s) => document.querySelector(s);
const box = $("#shelf");
const button = $("#books");
const field = box.querySelector("input");
const compare = new Intl.Collator(chrome.i18n.getUILanguage(), { numeric: true, sensitivity: "base" }).compare;
const SORTS = {
  recent: () => 0, // as the host lists them
  added: (a, b) => b.added - a.added,
  title: (a, b) => compare(a.title, b.title),
  author: (a, b) => compare(a.author || "\uffff", b.author || "\uffff") || compare(a.title, b.title),
  progress: (a, b) => b.done - a.done,
};
const SEARCH_FROM = 3; // letters
const HITS = 3; // from one book
const MOST_HITS = 40;

let books = [];
let sort = "recent";
let work = [];
let asked = 0;
let sounds = null; // the number of the book that is read aloud now

const isOpen = () => box.matches(":popover-open");
export const shelf = {
  show: attempt(async () => {
    if (!isOpen()) box.showPopover();
    button.ariaExpanded = "true";
    field.focus();
    await load();
  }),
  hide() {
    if (isOpen()) box.hidePopover();
    button.ariaExpanded = "false";
    asked++;
  },
};

async function load() {
  sort = (await chrome.storage.local.get("shelf")).shelf?.sort ?? "recent";
  try { [books, sounds] = await Promise.all([allBooks(), sounding()]); } catch (e) {
    $("#shelf-list").replaceChildren(el("p", { class: "notice" }, explain(e)));
    return;
  }
  draw();
}

const sounding = async () => { const { book, status } = await send({ action: "reading", order: "state" }); return book && status !== "paused" ? book.id : null; };

/* ---------- drawing ---------- */

const plain = (s) => s.normalize("NFKC").toLocaleLowerCase();
const words = () => plain(field.value).split(/\s+/).filter(Boolean);

function draw() {
  const wanted = words();
  $("#shelf-sort span").textContent = t(`shelf_${sort}`);
  $("#shelf-work").hidden = !work.length;
  $("#shelf-work").textContent = work.length > 1 ? t("booksReading", work.length) : t("bookReading", work[0] ?? "");
  const shown = books.filter((b) => wanted.every((w) => plain(`${b.title} ${b.author} ${b.name}`).includes(w))).sort(SORTS[sort]);
  const now = wanted.length ? null : books.find((b) => b.opened && percent(b) < 100);
  $("#shelf-now").replaceChildren(...(now ? [current(now)] : []));
  $("#shelf-list").replaceChildren(...(books.length ? shown.filter((b) => b !== now).map(tile) : [empty()]));
}

const empty = () => el("div", { class: "nothing" }, icon("books"), el("p", {}, t("shelfEmpty")), el("small", { class: "muted" }, "EPUB, FB2, MOBI, AZW3, PDF, DjVu, TXT, Markdown, HTML, RTF, DOCX, ODT, CBZ"));

function current(book) {
  const page = book.paged ? book.place[0] + 1 : pageAt(book, book.done * book.units);
  const left = (1 - book.done) * book.units;
  return el("div", { class: "now", oncontextmenu: (e) => bookMenu(e, book) }, coverOf(book),
    el("div", {}, el("h3", { class: "ellipsis" }, book.title),
      el("p", {}, `${t("pageOf", page, pagesOf(book))}${left > 0 ? `. ${t("timeLeft", duration(left))}` : ""}`), bar(book)),
    el("div", { class: "row" },
      el("button", { class: "square", title: t(sounds === book.id ? "readPause" : "listen"), "aria-label": t(sounds === book.id ? "readPause" : "listen"), data: { do: "listen", needs: "voice" },
        onclick: attempt(() => voice(book)) }, icon(sounds === book.id ? "pause" : "headphones")),
      el("button", { class: "button main", onclick: attempt(() => openBook(book.id)) }, t("readOn"))));
}
const voice = (book) => (sounds === book.id ? send({ action: "reading", order: "pause" }) : listenTo(book.id));

function tile(book) {
  return el("div", { class: "book", data: { id: book.id }, oncontextmenu: (e) => bookMenu(e, book) },
    el("button", { class: "open", title: book.author ? `${book.title}\n${book.author}` : book.title, onclick: attempt(() => openBook(book.id)) },
      coverOf(book), bar(book), el("b", { class: "ellipsis" }, book.title), el("small", {}, `${sounds === book.id ? t("listening") : state(book)} · ${book.format}`)),
    el("button", { class: "square", title: t("bookActions", book.title), "aria-label": t("bookActions", book.title), "aria-haspopup": "menu", onclick: (e) => bookMenu(e.currentTarget, book) }, icon("more")));
}

/* ---------- what can be done with a book ---------- */

function bookMenu(at, book) {
  const over = percent(book) === 100;
  const place = attempt(async (to, done) => { await host("book_place", { id: book.id, place: to, done }); await load(); });
  openMenu(at, [
    { label: t("openItem"), icon: "book", run: attempt(() => openBook(book.id)) },
    ...(has("voice") ? [{ label: t(sounds === book.id ? "readPause" : "listen"), icon: sounds === book.id ? "pause" : "headphones", run: attempt(() => voice(book)) }] : []),
    { label: t("bookToFolder"), icon: "folder", run: attempt(() => folderMenuFor(box.querySelector(`[data-id="${book.id}"] .square`) ?? $("#shelf-sort"), book)) },
    { label: t("bookData"), icon: "pen", run: () => renameBook(book, load) },
    over ? { label: t("bookAgain"), icon: "undo", run: () => place([0, 0], 0) } : { label: t("bookMarkRead"), icon: "check", run: () => place(book.place, 1) },
    null,
    { label: t("bookDelete"), icon: "trash", danger: true, run: () => removeBook(book, load) },
  ]);
}

/* ---------- words inside the books ---------- */

let timer;
field.addEventListener("input", () => {
  asked++;
  clearTimeout(timer);
  draw();
  $("#shelf-hits").replaceChildren();
  if (field.value.trim().length >= SEARCH_FROM) timer = setTimeout(attempt(search), 350);
});

async function search() {
  const mine = ++asked;
  const query = field.value.trim();
  const list = el("ul");
  $("#shelf-hits").replaceChildren(el("h3", {}, t("insideBooks")), list, el("p", { class: "muted" }, t("searching")));
  for (const book of books) {
    if (list.children.length >= MOST_HITS) break;
    const { hits, count } = await host("book_find", { id: book.id, query });
    if (mine !== asked) return;
    list.append(...hits.slice(0, HITS).map((h, i) => el("li", {}, el("button", { class: "found", onclick: attempt(() => openBook(book.id, h.at)) },
      el("small", { class: "ellipsis" }, i === 0 && count > HITS ? `${book.title} · ${t("foundCount", count)}` : book.title),
      el("span", {}, ...around(h))))));
  }
  const line = $("#shelf-hits > p");
  if (list.children.length) line.remove();
  else line.textContent = t("nothingFound");
}

/* ---------- opening, closing, adding ---------- */

button.addEventListener("click", () => (isOpen() ? shelf.hide() : shelf.show()));
const inFront = () => document.querySelector("dialog:modal, .menu:popover-open");
document.addEventListener("pointerdown", (e) => {
  if (isOpen() && !inFront() && !e.target.closest?.("#shelf, #books, dialog, .menu, .toast")) shelf.hide();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !isOpen() || inFront() || e.isComposing) return;
  e.preventDefault();
  if (field.value) { field.value = ""; field.dispatchEvent(new Event("input")); return; }
  shelf.hide();
  button.focus();
});
$("#shelf-sort").addEventListener("click", (e) => openMenu(e.currentTarget, Object.keys(SORTS).map((name) => ({ label: t(`shelf_${name}`), checked: name === sort, run: attempt(async () => {
  sort = name;
  draw();
  await chrome.storage.local.set({ shelf: { sort } });
}) }))));
$("#shelf-goal").addEventListener("click", askGoal);
$("#shelf-add").addEventListener("click", attempt(async () => { await pickBooks(); await load(); }));

const carries = (e) => e.dataTransfer?.types.includes("Files") && !e.target.closest?.("textarea, input, dialog");
document.addEventListener("dragover", (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  document.body.classList.add("dropping");
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
document.addEventListener("drop", attempt(async (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  document.body.classList.remove("dropping");
  const files = await dropped(e.dataTransfer);
  const good = files.filter((f) => NAMES.test(f.name));
  if (!good.length) return has("media") && files.some((f) => isMedia(f.name)) ? openDropped(files) : toast(t("error_book_unknown"));
  await shelf.show();
  const result = await addFiles(good, (file) => { if (!work.includes(file.name)) { work = [file.name]; draw(); } });
  work = [];
  await load();
  toast(told(result));
}));

onEvent(attempt(async (event, more) => {
  if (event === "reading" && isOpen()) {
    const now = await sounding();
    if (now !== sounds) await load();
  }
  if (event !== "books") return;
  if (more.work) { work = more.work; if (isOpen()) draw(); } else if (isOpen()) load();
}));
if (location.hash === "#books") { history.replaceState(null, "", "newtab.html"); shelf.show(); }
document.addEventListener("visibilitychange", () => { if (!document.hidden && isOpen()) load(); });
