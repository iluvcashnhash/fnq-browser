/** The reader: one book, its contents, marks, search, voice, and the ways from it to the rest of fnq. */
import { attempt, el, explain, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { around, folderMenuFor, listenTo, minutes, pageAt, pagesOf, percent } from "./lib/books.js";
import { openMenu } from "./lib/menu.js";
import { noteOf } from "./lib/note.js";
import { countTime } from "./lib/goal.js";
import { taskLine } from "./lib/tasks.js";
import { bookAt, bookUrl, searchUrl } from "./lib/web.js";
import { askNote, removeBook, renameBook } from "./lib/book/dialogs.js";
import { FlowView } from "./lib/book/flow.js";
import { paint, placeUnder, selected } from "./lib/book/letters.js";
import { loadLook, setUpLooks, viewLook } from "./lib/book/looks.js";
import { PagesView } from "./lib/book/pages.js";
import { Source } from "./lib/book/source.js";
import { after, chapterAt, chapterEnd, coverage, unwrap } from "./lib/book/text.js";
import { setUpVoice } from "./lib/book/voice.js";

const $ = (s) => document.querySelector(s);
const MARKS = ["yellow", "green", "blue", "pink"];
const SAVE_AFTER = 700;
const NOTE = 1200; // letters of a footnote that are shown
const SNIPPET = 120;

translate();
const asked = bookAt(location.href);
const { id: windowId } = await chrome.windows.getCurrent();
const view = $("#view");

let book;
try { book = await host("book_get", { id: asked.id }); } catch (e) {
  view.classList.add("notice-only");
  view.replaceChildren(el("p", { class: "notice" }, explain(e)));
  for (const b of document.querySelectorAll("header .square:not(#back)")) b.disabled = true;
  $("#back").addEventListener("click", () => location.assign("newtab.html"));
  throw e;
}
const { id } = book;
await loadLook();
// The place belongs to this visit only. The next one starts where the reading ended.
history.replaceState(null, "", bookUrl(id));

const source = new Source(id, book.paged);
/** Letters before each part. */
const before = [0];
for (const [units] of book.sizes) before.push(before.at(-1) + units);
const total = before.at(-1);

const letters = ([part, letter]) => before[part] + letter;
const pageOf = (place) => (book.paged ? place[0] + 1 : pageAt(book, letters(place)));
const placeName = (place) => t("onPage", pageOf(place));
/** The place that lies this far into the book. */
function placeAt(share) {
  if (book.paged) return [Math.min(book.parts - 1, Math.floor(share * book.parts)), 0];
  const at = Math.min(total - 1, Math.floor(share * total));
  const part = Math.max(0, before.findLastIndex((b) => b <= at));
  return [Math.min(part, book.parts - 1), at - before[part]];
}

/* ---------- the view ---------- */

const reader = new (book.paged ? PagesView : FlowView)(view, book, {
  part: source.part, picture: source.picture, page: source.page, sorry: () => t("pageAgain"), follow: attempt(followLink), moved, drawn: repaint,
});

/** Goes somewhere far, and offers the way back. */
async function jump(place) {
  const from = reader.place();
  closePops();
  await reader.go(place);
  if (narrow.matches) turnSide(false);
  toast(t("jumped", pageOf(place)), { label: t("jumpBack"), run: attempt(() => reader.go(from)) });
}

async function followLink(to, note, link) {
  if (!note) return jump(to);
  const { text } = await source.part(to[0]);
  // A note begins with its number, and the next one starts a new line with a number.
  const words = text.slice(to[1], to[1] + NOTE);
  const next = /\n(?=\s*(\[?\d+[.)\]]?|\*+)\s*\S)/.exec(words)?.index ?? words.length;
  const box = $("#note");
  box.replaceChildren(words.slice(0, next).trim() || "…", el("button", { onclick: attempt(() => jump(to)) }, t("goThere")));
  box.hidden = false;
  put(box, link.getBoundingClientRect());
}

/** Puts a small window under a place on the screen, or above it. */
function put(box, at) {
  const { offsetWidth: w, offsetHeight: h } = box;
  box.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, at.left + at.width / 2 - w / 2))}px`;
  box.style.top = `${at.bottom + h + 16 < innerHeight ? at.bottom + 8 : Math.max(60, at.top - h - 8)}px`;
}

/* ---------- where the reading is ---------- */

let voice; // set up below, once the page is ready for it
let place = book.place;
let done = book.done;
let timer;
let dirty = false;
// Opening a book is not reading yet. Until somebody moves in it, the saved place stays as it is.
let touched = false;
let hand = 0; // when the person moved something for the last time
for (const event of ["pointerdown", "keydown", "wheel"]) document.addEventListener(event, () => {
  touched = true;
  hand = performance.now();
  // The click may be meant for a player, and the voice should find the place that is read.
  if (event === "pointerdown") remember();
}, { capture: true, passive: true });
/** While the voice reads, somebody may look at another place. Then the text does not run after the voice. */
let away = false;
const HAND = 2500;

function moved(still = false) {
  if (voice?.on && said) {
    const near = reader.shows(said.from);
    if (near || performance.now() - hand < HAND) setAway(!near);
    // One place for eyes and ears: it goes with the voice, and with the page once the voice is silent and out of sight.
    if (voice.leads || near) return showPlace();
  }
  const now = reader.place();
  const end = reader.atEnd();
  const share = end ? 1 : book.paged ? now[0] / book.parts : total ? letters(now) / total : 0;
  if (still || !touched) {
    place = now;
    return showPlace();
  }
  const same = now[0] === place[0] && now[1] === place[1];
  if (!same || share > done) {
    [place, done] = [now, share];
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(remember, SAVE_AFTER);
  }
  showPlace();
}
function remember() {
  if (!dirty) return;
  dirty = false;
  clearTimeout(timer);
  return host("book_place", { id, place, done }).catch((e) => console.warn("fnq:", e.code, e.message));
}
function setAway(on) {
  away = on;
  $("#way").hidden = !on || !voice.on;
}
/** A short book is read without a single turn of a page. */
function goAway() { if (touched) moved(); remember(); }
document.addEventListener("visibilitychange", () => { if (document.hidden) goAway(); });
addEventListener("pagehide", goAway);

function showPlace() {
  const chapter = chapterAt(book.toc, place);
  for (const [i, row] of [...$("#toc").querySelectorAll("button")].entries()) row.setAttribute("aria-current", i === chapter);
  $("#chapter").textContent = book.toc[chapter]?.[0] ?? "";
  const next = book.toc.map(([, , to]) => to).filter((to) => to && after(to, place)).sort((a, b) => (after(a, b) ? 1 : -1))[0];
  const left = (next ? letters(next) : total) - letters(place);
  const parts = [t("placeOf", pageOf(place), pagesOf(book))];
  // A scan without text says nothing about the time.
  if (left > 0) parts.push(t(next ? "chapterLeft" : "bookLeft", minutes(left)));
  $("#where").textContent = parts.join(" · ");
  $("#track").value = String(Math.round(done * 1000));
  $("#track").style.setProperty("--done", `${done * 100}%`);
  $("#track").setAttribute("aria-valuetext", parts[0]);
  $("#keep").ariaPressed = String(Boolean(bookmarkHere()));
}
$("#track").addEventListener("change", attempt((e) => reader.go(placeAt(Number(e.target.value) / 1000))));

/* ---------- contents and marks ---------- */

const narrow = matchMedia("(max-width: 760px)");
function turnSide(on) {
  $("#side").hidden = !on;
  $("#side-turn").ariaExpanded = String(on);
}
$("#side-turn").addEventListener("click", () => {
  const on = $("#side").hidden || !$("#finder").hidden;
  closeSearch();
  turnSide(on);
  chrome.storage.local.set({ bookSide: on });
});

const HEARD = 0.95; // of the letters of a chapter
function drawToc() {
  $("#title").textContent = document.title = book.title;
  $("#title").title = [book.title, book.author].filter(Boolean).join("\n");
  const sizes = book.sizes.map(([units]) => units);
  const end = [book.parts - 1, sizes.at(-1)];
  /** The part of the book that lies before a place, counted like `done`. */
  const share = (at) => (at === end ? 1 : book.paged ? at[0] / book.parts : letters(at) / total);
  $("#toc").replaceChildren(...(book.toc.length ? book.toc.map(([title, level, to], i) => {
    const until = to && chapterEnd(book.toc, i, end);
    const mark = !to ? null : coverage(book.heard, sizes, to, until) >= HEARD ? "chapterHeard" : done > 0 && done >= share(until) ? "chapterRead" : null;
    const row = el("button", { disabled: !to, onclick: attempt(() => jump(to)) }, el("span", {}, title),
      mark ? el("i", { title: t(mark), role: "img", "aria-label": t(mark), data: { mark } }, icon(mark === "chapterHeard" ? "headphones" : "check")) : null, to ? el("small", {}, String(pageOf(to))) : null);
    row.style.paddingLeft = `${8 + 14 * Math.min(level, 5)}px`;
    return el("li", {}, row);
  }) : [el("li", { class: "muted" }, t("noContents"))]));
}

function drawMarks() {
  $("#marks").replaceChildren(...(book.marks.length ? book.marks.map((m) => el("li", { data: { ...(m.color ? { color: m.color } : {}), mark: m.id } },
    el("button", { onclick: attempt(() => jump(m.from)) }, m.color ? el("i") : icon("bookmark"), el("span", {}, m.note ? el("b", {}, m.note) : null, m.text || placeName(m.from)), el("small", {}, String(pageOf(m.from)))),
    el("button", { class: "square remove", title: t("removeMark"), "aria-label": t("removeMark"), onclick: attempt(() => unmark(m)) }, icon("close")))) : [el("li", { class: "muted" }, t("noMarks"))]));
  repaint();
  showPlace();
}

let hit = null; // the place that a search has led to
let said = null; // what is being read aloud
function repaint() {
  const pieces = book.marks.filter((m) => m.color).map((m) => ({ name: m.color, from: m.from, to: m.to }));
  if (hit) pieces.push({ name: "hit", ...hit });
  if (said) pieces.push({ name: "said", ...said });
  const ranges = paint(reader.parts, pieces);
  for (const name of [...MARKS, "hit", "said"]) CSS.highlights.set(name, new Highlight(...(ranges.get(name) ?? [])));
}

const saveMark = async (mark) => {
  const saved = await host("book_mark", { id, mark: { id: null, note: "", ...mark } });
  book.marks = [...book.marks.filter((m) => m.id !== saved.id), saved].sort((a, b) => (after(a.from, b.from) ? 1 : -1));
  drawMarks();
  return saved;
};
const change = (mark, part) => saveMark({ id: mark.id, from: mark.from, to: mark.to, text: mark.text, color: mark.color, note: mark.note, ...part });
async function unmark(mark) {
  await host("book_unmark", { id, mark: mark.id });
  book.marks = book.marks.filter((m) => m.id !== mark.id);
  drawMarks();
  toast(t("markRemoved"), { label: t("undo"), run: attempt(() => saveMark({ from: mark.from, to: mark.to, text: mark.text, color: mark.color, note: mark.note })) });
}

const bookmarkHere = () => book.marks.find((m) => !m.color && reader.sees(m.from));
$("#keep").addEventListener("click", attempt(async () => {
  const old = bookmarkHere();
  if (old) return unmark(old);
  const here = reader.place();
  const { text } = await source.part(here[0]);
  await saveMark({ from: here, to: here, text: text.slice(here[1], here[1] + SNIPPET).replace(/\s+/g, " ").trim(), color: null });
}));

/* ---------- selected text ---------- */

const pop = $("#pop");
let picked = null; // { from, to, text, mark? }

function closePops() { pop.hidden = true; $("#note").hidden = true; picked = null; }
const tool = (name, label, run) => el("button", { class: "square", title: t(label), "aria-label": t(label), data: { do: label }, onclick: attempt(async (e) => { const what = picked; await run(what, e); }) }, icon(name));
const leave = () => { getSelection().removeAllRanges(); closePops(); };

function showPop(what, box) {
  picked = what;
  $("#note").hidden = true;
  pop.replaceChildren(
    ...MARKS.map((color) => el("button", { class: "swatch", title: t(`color_${color}`), "aria-label": t(`color_${color}`), "aria-checked": what.mark?.color === color, role: "radio", data: { color },
      onclick: attempt(async () => { await (what.mark ? change(what.mark, { color }) : saveMark({ from: what.from, to: what.to, text: what.text, color })); leave(); }) })),
    el("hr"),
    tool("pen", "markNote", ({ mark, from, to, text }) => {
      leave();
      askNote(mark?.note ?? "", (note) => (mark ? change(mark, { note }) : saveMark({ from, to, text, color: MARKS[0], note })));
    }),
    tool("board", "quoteToBoard", async ({ from, text, mark }) => {
      const { board } = await send({ action: "book_quote", windowId, id, at: from, title: book.title, place: placeName(from), quote: text, color: mark?.color });
      leave();
      toast(board ? t("noteSavedOn", board) : t("noteSaved"), { label: t("openBoard"), run: openBoard });
    }),
    tool("check", "helperTask", async ({ from, text }) => {
      await send({ action: "task_put", task: null, line: taskLine(`${text.slice(0, 600)} (${book.title}, ${placeName(from)})`) });
      leave();
      toast(t("helperTaskSaved"));
    }),
    tool("speak", "readFromHere", ({ from }) => { leave(); return speakFrom(from); }),
    tool("copy", "copyText", async ({ text }) => { await navigator.clipboard.writeText(text); leave(); toast(t("copiedText")); }),
    what.mark ? tool("trash", "removeMark", async ({ mark }) => { leave(); await unmark(mark); }) : "",
    tool("more", "more", ({ from, text }, e) => openMenu(e.target.closest("button"), [
      { label: t("helperSticker"), icon: "file", run: attempt(async () => {
        const note = noteOf(text);
        await send({ action: "sticker_add", fields: { ...note, body: `${note.body}\n\n${book.title}, ${placeName(from)}`.trim(), color: "yellow" } });
        leave();
        toast(t("helperStickerSaved"));
      }) },
      { label: t("findInBook"), icon: "search", run: attempt(() => { leave(); return openSearch(text.slice(0, 200)); }) },
      { label: t("findOnWeb"), icon: "page", run: attempt(() => chrome.tabs.create({ windowId, url: searchUrl(text.slice(0, 500)) })) },
    ])),
  );
  pop.hidden = false;
  put(pop, box);
}

/** The text between two places as the book has it, and lines of a page as sentences. */
const wordsOf = async (from, to) => { const text = await source.between(from, to); return book.paged ? unwrap(text) : text; };

view.addEventListener("pointerdown", () => closePops());
view.addEventListener("pointerup", (e) => setTimeout(attempt(async () => { // the selection is ready a moment later
  const found = selected(view);
  if (found) return showPop({ from: found.from, to: found.to, text: await wordsOf(found.from, found.to) || found.text }, found.range.getBoundingClientRect());
  if (e.button !== 0 || e.target.closest("a, button")) return;
  const at = placeUnder(e.clientX, e.clientY);
  const mark = at && book.marks.findLast((m) => m.color && !after(m.from, at) && after(m.to, at));
  if (mark) return showPop({ ...mark, mark }, { left: e.clientX, width: 0, top: e.clientY - 12, bottom: e.clientY + 12 });
  // The outer edges turn the page, like in a book of paper.
  const { left, width } = view.getBoundingClientRect();
  const share = (e.clientX - left) / width;
  if (viewLook().paged && !book.paged && (share < 0.12 || share > 0.88)) await reader.turn(share < 0.5 ? -1 : 1);
})));
document.addEventListener("keyup", attempt(async (e) => {
  const found = e.key === "Shift" && selected(view);
  if (found) showPop({ from: found.from, to: found.to, text: await wordsOf(found.from, found.to) || found.text }, found.range.getBoundingClientRect());
}));
document.addEventListener("copy", (e) => {
  const found = selected(view);
  if (!found || !book.paged) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", unwrap(found.text));
});

/* ---------- search ---------- */

const finder = $("#finder");
const query = finder.querySelector("input");
let question = 0;
let wait;

async function openSearch(text) {
  turnSide(true);
  finder.hidden = false;
  $("#parts").hidden = true;
  $("#search").classList.add("on");
  if (text) query.value = text;
  query.select();
  query.focus();
  if (query.value.trim()) await find();
}
function closeSearch() {
  if (finder.hidden) return false;
  finder.hidden = true;
  $("#parts").hidden = false;
  $("#search").classList.remove("on");
  question++;
  hit = null;
  repaint();
  return true;
}
async function find() {
  const mine = ++question;
  const words = query.value.trim();
  const status = finder.querySelector("p");
  if (!words) { $("#found").replaceChildren(); status.textContent = ""; return; }
  const { hits, count } = await host("book_find", { id, query: words });
  if (mine !== question) return;
  status.textContent = count ? t(count > hits.length ? "foundFirst" : "foundCount", count, hits.length) : t("nothingFound");
  $("#found").replaceChildren(...hits.map((h) => el("li", {}, el("button", { onclick: attempt(async (e) => {
    for (const row of $("#found").querySelectorAll("button")) row.setAttribute("aria-current", row === e.currentTarget);
    hit = { from: h.at, to: [h.at[0], h.at[1] + h.length] };
    await reader.go(h.at, { near: true });
    repaint();
    if (narrow.matches) turnSide(false);
  }) }, el("small", {}, placeName(h.at)), el("span", {}, ...around(h))))));
}
query.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(attempt(find), 200); });
query.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const rows = [...$("#found").querySelectorAll("button")];
  if (!rows.length) return;
  const now = rows.findIndex((r) => r.getAttribute("aria-current") === "true");
  const next = rows.at((now + (e.shiftKey ? -1 : 1) + rows.length) % rows.length);
  next.click();
  next.scrollIntoView({ block: "nearest" });
});
$("#search").addEventListener("click", attempt(() => { if (!closeSearch()) return openSearch(); turnSide(false); }));

/* ---------- voice, board, folders ---------- */

let ready = false; // the text is there, so that it can follow the voice
voice = setUpVoice({ id,
  async show(now, before) {
    said = { from: now.from, to: now.to };
    $("#speak").classList.toggle("on", voice.leads);
    $("#speak").title = $("#speak").ariaLabel = t(voice.leads ? "readPause" : "readResume");
    if (voice.leads) {
      dirty = false; // what the page wanted to save is older than the voice
      clearTimeout(timer);
      [place, done] = [now.from, now.done];
    }
    if (!ready) return;
    // Heard chapters get their mark as soon as the next one begins.
    if (before && (before.chapter !== now.chapter || before.status !== now.status)) reload().catch(() => {});
    if (!away) await reader.follow(now.from);
    setAway(away && !reader.shows(now.from));
    repaint();
    showPlace();
  },
  hide() {
    said = null;
    setAway(false);
    $("#speak").classList.remove("on");
    $("#speak").title = $("#speak").ariaLabel = t("readFromHere");
    repaint();
    reload().catch(() => {});
  } });
countTime(id);
/** The voice begins here, and the page goes with it. */
async function speakFrom(from) {
  remember();
  setAway(false);
  await listenTo(id, from);
}
$("#speak").addEventListener("click", attempt(() => (voice.leads ? voice.order("pause") : voice.on ? Promise.resolve(remember()).then(() => voice.order("resume")) : speakFrom(reader.place()))));
$("#way").append(
  el("button", { class: "button main", data: { do: "toVoice" }, onclick: attempt(async () => { setAway(false); await reader.go(said.from, { near: true }); }) }, icon("speak"), t("toVoice")),
  el("button", { class: "button", data: { do: "listenHere", needs: "voice" }, onclick: attempt(() => speakFrom(reader.place())) }, t("listenHere")));

const openBoard = attempt(() => send({ action: "board", windowId }));
$("#board").addEventListener("click", openBoard);
$("#back").addEventListener("click", () => { goAway(); location.assign("newtab.html#books"); });

$("#more").addEventListener("click", (e) => {
  const button = e.currentTarget;
  openMenu(button, [
    { label: t("bookToFolder"), icon: "folder", run: attempt(() => folderMenuFor(button, book)) },
    { label: t("bookData"), icon: "pen", run: () => renameBook(book, reload) },
    { label: t("toStart"), icon: "up", run: attempt(() => jump([0, 0])) },
    percent({ done }) === 100 ? null : { label: t("bookMarkRead"), icon: "check", run: attempt(async () => { done = 1; dirty = true; remember(); location.assign("newtab.html#books"); }) },
    null,
    { label: t("bookDelete"), icon: "trash", danger: true, run: () => removeBook(book, () => location.assign("newtab.html#books")) },
  ].filter((item, i, all) => item || (i && all[i - 1])));
});

/* ---------- keys and the wheel ---------- */

const looks = setUpLooks($("#looks"), book.paged, () => reader.look(viewLook()));
const busy = (e) => e.defaultPrevented || e.isComposing || document.querySelector("dialog:modal, .menu:popover-open") || e.target.closest?.("textarea, input:not(#track)");
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog:modal, :popover-open")) {
    if (!pop.hidden || !$("#note").hidden) return leave();
    if (closeSearch()) return turnSide(false);
  }
  const command = e.metaKey || e.ctrlKey;
  if (command && !e.altKey && !e.shiftKey && e.code === "KeyF") { e.preventDefault(); return attempt(openSearch)(); }
  if (busy(e)) return;
  const run = (work) => { e.preventDefault(); attempt(work)(); };
  if (command && ["=", "+"].includes(e.key)) return run(() => looks.bigger(1));
  if (command && e.key === "-") return run(() => looks.bigger(-1));
  if (command && e.key === "0") return run(looks.normal);
  if (command || e.altKey) return;
  const own = e.target.closest?.("#track, #looks"); // these need the arrows themselves
  const onButton = own || e.target.closest?.("button, a");
  const lying = book.paged || viewLook().paged; // up and down have nothing else to do then
  if (e.shiftKey && e.key.startsWith("Arrow")) return; // makes the selection longer or shorter
  if (e.key === "PageDown" || (e.key === " " && !e.shiftKey && !onButton) || (e.key === "ArrowRight" && !own)) return run(() => reader.turn(1));
  if (e.key === "PageUp" || (e.key === " " && !onButton) || (e.key === "ArrowLeft" && !own)) return run(() => reader.turn(-1));
  if (!book.paged && lying && !own && ["ArrowDown", "ArrowUp"].includes(e.key)) return run(() => reader.turn(e.key === "ArrowDown" ? 1 : -1));
  if (e.key === "Home" && !own) return run(() => reader.go([0, 0]));
  if (e.key === "End" && !own) return run(() => (book.paged ? reader.end() : reader.go(placeAt(1))));
  if (e.key === "/") return run(() => openSearch());
  if (e.code === "KeyB") return run(() => $("#keep").click());
});

// After a click the keys belong to the book again, or Space would press the button once more.
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("header button, #side button, #pop button");
  if (e.detail > 0 && button && document.activeElement === button) view.focus({ preventScroll: true });
});

let rolled = 0;
let rest;
view.addEventListener("wheel", (e) => {
  if (book.paged || !viewLook().paged || e.ctrlKey) return;
  e.preventDefault();
  clearTimeout(rest);
  // One movement of the hand turns one page, however long it rolls on.
  rest = setTimeout(() => { rolled = 0; }, 160);
  const by = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (rolled === Infinity) return;
  rolled += by;
  if (Math.abs(rolled) < 40) return;
  const to = Math.sign(rolled);
  rolled = Infinity;
  reader.turn(to);
}, { passive: false });

/* ---------- start ---------- */

async function reload() {
  const fresh = await host("book_get", { id });
  book.title = fresh.title;
  book.author = fresh.author;
  [book.marks, book.heard] = [fresh.marks, fresh.heard];
  drawToc();
  drawMarks();
}
onEvent((event, { by, id: which }) => {
  if (event !== "books" || which !== id) return;
  if (by === "book_remove") return location.assign("newtab.html#books");
  if (document.hidden || by === "book_edit") reload().catch(() => {}); // changed on another page
});
chrome.runtime.onMessage.addListener((m, _, respond) => {
  if (m.book !== id) return;
  respond(true);
  if (m.at) attempt(() => jump(m.at))();
});

drawToc();
const { bookSide } = await chrome.storage.local.get("bookSide");
turnSide((bookSide ?? book.toc.length > 1) && !narrow.matches);
await reader.look(viewLook());
await voice.refresh();
const first = voice.on ? place : book.place;
await attempt(() => reader.go(asked.at ?? first, { still: true }))();
if (!voice.on) host("book_place", { id, place: book.place, done: book.done }).catch(() => {}); // now it is the last book that was opened
ready = true;
if (asked.at && book.opened && asked.at[0] !== first[0]) toast(t("jumped", pageOf(asked.at)), { label: t("jumpBack"), run: attempt(() => reader.go(first)) });
drawMarks();
view.focus();
document.body.dataset.ready = "true";
if (voice.on) setAway(!reader.shows(said.from));
