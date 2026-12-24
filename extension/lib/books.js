/** What the shelf, the reader and the other pages share about books. */
import { attempt, el, host, send, t, toast } from "./ui.js";
import { put } from "./canvas/media.js";
import { openMenu } from "./menu.js";
import { above } from "./tree.js";

export const NAMES = /\.(epub|fb2|fb2\.zip|mobi|azw3?|prc|pdf|djvu?|txt|text|md|markdown|html?|xhtml|rtf|docx|odt|cbz)$/i;
/** Goes to the tab that shows the book already, or opens one. */
export const openBook = (id, at = null) => send({ action: "book", id, at });
/** Starts to read a book aloud, from a place or from where it was left. The panel opens only to offer the voices. */
export async function listenTo(id, at = null) {
  if (await send({ action: "listen", id, at }) !== "download") return;
  const { id: windowId } = await chrome.windows.getCurrent();
  await chrome.sidePanel.open({ windowId }).catch((e) => { console.warn("fnq:", e.message); toast(t("listenVoices")); });
}

export async function allBooks() {
  const all = [];
  for (let offset = 0; offset !== null;) {
    const page = await host("book_list", { offset });
    all.push(...page.books);
    offset = page.next;
  }
  return all;
}

/** Words around something found, without the pieces of words at both ends. */
export const around = ({ before, hit, after }) => [before.replace(/^\S+\s/, "…"), el("mark", {}, hit), after.replace(/\s\S+$/, "…")];

const LETTERS = 1500; // on one page of a book whose text flows
const PACE = 1100; // letters that a person reads in a minute
export const minutes = (letters) => Math.max(1, Math.round(letters / PACE));
/** "about 40 minutes", "about 3 hours". */
export const duration = (letters) => (minutes(letters) < 90 ? t("minutes", minutes(letters)) : t("hours", Math.round(minutes(letters) / 60)));
export const pagesOf = (book) => (book.paged ? book.parts : Math.max(1, Math.ceil(book.units / LETTERS)));
export const pageAt = (book, before) => Math.min(pagesOf(book), Math.floor(before / LETTERS) + 1);
export const percent = (book) => (book.done >= 0.995 ? 100 : Math.floor(book.done * 100));
export const state = (book) => (!book.opened ? t("bookNew") : percent(book) === 100 ? t("bookRead") : t("percent", percent(book)));

/** Puts files on the shelf, one after another. Returns what became of them. */
export async function addFiles(files, progress = () => {}) {
  const [added, failed] = [[], []];
  for (const file of files) {
    try {
      const id = await put(file, (part) => progress(file, part));
      added.push(await host("book_add", { file: id, name: file.name.slice(0, 200) }));
    } catch (e) { failed.push({ name: file.name, code: e.code }); }
  }
  return { added, failed };
}

/** What to say after books were added. */
export function told({ added, failed }) {
  if (failed.length) return `${t("bookFailed", failed[0].name)} ${chrome.i18n.getMessage(`error_${failed[0].code}`) || t("error_book_broken")}${failed.length > 1 ? ` ${t("bookFailedMore", failed.length - 1)}` : ""}`;
  if (added.length === 1) return t(added[0].known ? "bookKnown" : "bookAdded", added[0].title);
  return t("booksAdded", added.length);
}

/** Shows the system picker. Returns the books that are on the shelf now. */
export async function pickBooks() {
  const result = await host("book_pick");
  if (result.added.length + result.failed.length) toast(told(result));
  return result.added;
}

const ON_MENU = 12;
/** Offers books for a folder: the last ones, or a file from the Mac. */
export async function bookMenu(at, folder, after = () => {}) {
  const books = await allBooks();
  const add = attempt(async (list) => {
    for (const book of list) await host("item_add_book", { folder, book: book.id });
    await after();
  });
  if (!books.length) return add(await pickBooks());
  openMenu(at, [
    ...books.slice(0, ON_MENU).map((b) => ({ label: b.title, icon: "book", run: () => add([b]) })),
    null,
    { label: t("bookFromMac"), icon: "plus", run: attempt(async () => add(await pickBooks())) },
  ]);
}

/** The folders that a book can be put into. */
export async function folderMenuFor(at, book) {
  const folders = await host("folder_list");
  if (!folders.length) return toast(t("noFolders"));
  openMenu(at, folders.map((f) => ({ label: f.name, hint: above(folders, f.id) || null, color: f.color, checked: f.items.some((i) => i.target.book === book.id), run: attempt(async () => {
    await host("item_add_book", { folder: f.id, book: book.id });
    toast(t("bookInFolder", f.name));
  }) })));
}

/* ---------- covers ---------- */

const covers = new Map(); // book -> promise of an address inside this page
export function pictureOf(id) {
  if (!covers.has(id)) covers.set(id, host("book_cover", { id }).then(({ mime, data }) => URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: mime }))));
  return covers.get(id);
}
// Covers come only once they can be seen. A shelf may be long.
const seen = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    pictureOf(target.dataset.book).then((src) => target.append(el("img", { src, alt: "", draggable: false })), () => {});
  }
}, { rootMargin: "200px" });

/** The cover of the book, over a drawn one that is always there. */
export function coverOf(book) {
  const cover = el("span", { class: "cover", "aria-hidden": "true", data: { book: book.id } }, el("i"), el("b", {}, book.title), book.author ? el("span", {}, book.author) : null);
  cover.style.setProperty("--h", [...(book.author || book.title)].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 7));
  if (book.cover) seen.observe(cover);
  return cover;
}

export function bar(book) {
  const line = el("i");
  line.style.width = `${percent(book)}%`;
  return el("span", { class: "bar", "aria-hidden": "true" }, line);
}
