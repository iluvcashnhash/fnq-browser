/** The strip at the bottom of the side panel that shows and controls reading aloud. */
import { attempt, el, explain, icon, onEvent, send, t, toast } from "./lib/ui.js";

const box = document.querySelector("#player");
box.setAttribute("aria-label", t("readAloud"));
const { id: windowId } = await chrome.windows.getCurrent();
const ask = (order, change, what) => send({ action: "reading", order, change, what });
const megabytes = (n) => (n / 1e9).toLocaleString(chrome.i18n.getUILanguage(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const button = (name, label, order) => el("button", { class: "square", title: t(label), "aria-label": t(label), data: { order }, onclick: attempt(async (e) => show(await ask(e.currentTarget.dataset.order))) }, icon(name));
const select = (label, options, change) => el("select", { "aria-label": t(label), title: t(label), onchange: attempt(async (e) => show(await ask("change", change(e.target.value)))) },
  ...options.map(([value, text]) => el("option", { value }, text)));

const line = el("p", { class: "said" });
let id = null; // of the book that is read
const from = el("button", { class: "book ellipsis", title: t("miniOpen"), onclick: attempt(() => send({ action: "book", id })) });
const about = el("small", { class: "muted" });
const toggle = button("pause", "readPause", "pause");
const back = button("back", "readBack", "back");
const next = button("next", "readNext", "next");
const back15 = button("back15", "readBack15", "back15");
const next15 = button("next15", "readNext15", "next15");
const part = button("chapter", "nextChapter", "chapter");
const close = button("close", "readStop", "close");
/** The book that was interrupted, by another text or by the end of the day. */
const goOn = el("button", { class: "button main", data: { order: "resume" }, onclick: attempt(async () => show(await ask("resume"))) }, icon("resume"), t("readResume"));
let sure = 0;
// The first click explains, the second one within a few seconds deletes.
const remove = el("button", { class: "square", title: t("readRemove"), "aria-label": t("readRemove"), data: { order: "remove" }, onclick: attempt(async () => {
  if (Date.now() > sure) { sure = Date.now() + 6000; return toast(t("readRemoveSure")); }
  sure = 0;
  show(await ask("remove"));
}) }, icon("trash"));
let speed, voices, quality;
const sleep = el("select", { "aria-label": t("sleepTimer"), title: t("sleepTimer"), data: { order: "sleep" }, onchange: attempt(async ({ target: { value } }) => show(await ask("sleep", undefined, value === "off" ? null : value === "chapter" ? value : Number(value)))) },
  el("option", { value: "off" }), ...[15, 30, 60].map((n) => el("option", { value: n }, t("minutes", n))), el("option", { value: "chapter" }, t("sleepChapter")));
const left = el("option", { value: "left" });

function showSleep(now) {
  if (document.activeElement === sleep && sleep.matches(":open")) return; // a list that is open stays as it is
  sleep.options[sleep.options.length - 5].textContent = now ? t("sleepNot") : t("sleepTimer");
  const minutes = now?.until ? Math.max(1, Math.ceil((now.until - Date.now()) / 60_000)) : null;
  if (minutes) { left.textContent = t("sleepLeft", minutes); sleep.prepend(left); } else left.remove();
  sleep.value = minutes ? "left" : now ? "chapter" : "off";
}

function controls({ speeds, names }) {
  speed ??= select("readSpeed", speeds.map((s) => [s, `${s.toLocaleString(chrome.i18n.getUILanguage())}×`]), (v) => ({ speed: Number(v) }));
  // Each language has its own voices. Only the list of the language that sounds is shown.
  voices ??= Object.entries(names).map(([of, all]) => [of, select("readVoice", all.map((n) => [n, of === "russian" ? t(`voice_${n}`) : n.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")]), (v) => ({ [of]: v }))]);
  quality ??= select("readQuality", ["auto", "good", "fast"].map((q) => [q, t(`readQuality_${q}`)]), (v) => ({ quality: v }));
}

let shown = "";
function show(state) {
  const download = state.status === "download";
  const { offer } = state;
  box.hidden = state.status === "idle" && !state.error && !offer;
  if (box.hidden) return void (shown = "");
  const kind = download ? "download" : state.error ? "error" : state.status === "idle" ? "offer" : "player";
  if (kind === "player") controls(state);
  // The controls stay in place, so that an open list or the focus is not lost with every sentence.
  if (kind !== shown || kind !== "player") {
    if (kind === "player") box.replaceChildren(el("div", { class: "row top" }, from, line, close), about,
      el("div", { class: "row orders" }, back15, back, toggle, next, next15, part, speed), el("div", { class: "row picks" }, ...voices.map(([, list]) => list), quality, sleep, remove));
    if (kind === "error") box.replaceChildren(el("div", { class: "row top" }, el("p", { role: "alert" }, explain({ code: state.error, message: state.error })), close), offer ? goOn : "");
    if (kind === "offer") box.replaceChildren(el("div", { class: "row top" }, el("b", { class: "ellipsis" }, offer.title), close), el("small", { class: "muted" }, t("listenOffer")), goOn);
    if (kind === "download") showDownload(state.voices);
    shown = kind;
  }
  if (kind !== "player") return;
  line.textContent = state.text;
  const { book } = state;
  id = book?.id ?? null;
  // Only a book has chapters, and a text on a page is short.
  from.hidden = back15.hidden = next15.hidden = part.hidden = sleep.hidden = !book;
  part.disabled = !book?.next;
  if (book) showSleep(book.sleep);
  from.textContent = book?.title ?? "";
  const parts = book ? [book.chapter, t("percent", Math.floor(book.done * 100))].filter(Boolean) : [t("readPlace", state.index + 1, state.count)];
  if (state.status === "preparing") parts.push(t("readPreparing"));
  if (state.model === "fast") parts.push(t("readFast"));
  about.textContent = parts.join(" · ");
  const paused = state.status === "paused";
  toggle.dataset.order = paused ? "resume" : "pause";
  toggle.title = t(paused ? "readResume" : "readPause");
  toggle.setAttribute("aria-label", toggle.title);
  toggle.replaceChildren(icon(paused ? "resume" : "pause"));
  const lang = (state.lang ?? "russian") === "russian" ? "russian" : "english";
  speed.value = String(state.settings.speed);
  for (const [of, list] of voices) { list.hidden = of !== lang; list.value = state.settings[of]; }
  // The Russian voice has one model.
  quality.hidden = lang === "russian";
  quality.value = state.settings.quality;
  back.disabled = !book && state.index === 0;
  next.disabled = !book && state.index + 1 >= state.count;
}

function showDownload(voices) {
  const amount = t("readAmount", megabytes(voices.done), megabytes(voices.total));
  const children = [el("div", { class: "row top" }, el("b", {}, t("readDownloadTitle")), close)];
  if (voices.downloading) children.push(el("progress", { max: voices.total, value: voices.done, "aria-label": t("readDownloadTitle") }), el("small", { class: "muted" }, amount));
  else {
    children.push(el("p", { class: "muted" }, t("readDownloadAbout", megabytes(voices.total))));
    if (voices.error) children.push(el("p", { role: "alert" }, explain({ code: voices.error, message: voices.error })));
    children.push(el("button", { class: "button main", data: { order: "download" }, onclick: attempt(async () => show(await ask("download"))) }, t(voices.done ? "readDownloadGoOn" : "readDownload")));
  }
  box.replaceChildren(...children);
}

let asking = false, again = false;
async function refresh() {
  // Progress comes several times a second; one question at a time is enough.
  if (asking) { again = true; return; }
  asking = true;
  try { do { again = false; show(await ask("state")); } while (again); } catch (e) { console.warn("fnq:", e.code, e.message); } finally { asking = false; }
}
onEvent((event) => { if (event === "reading") refresh(); });
/** While this panel is seen, no page of its window shows a player as well. */
const seen = (yes) => send({ action: "mini_panel", windowId, seen: yes }).catch(() => {});
document.addEventListener("visibilitychange", () => seen(!document.hidden));
addEventListener("pagehide", () => seen(false));
seen(!document.hidden);
refresh();
