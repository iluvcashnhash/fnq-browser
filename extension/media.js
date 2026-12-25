/** The player: films, songs and photos, and the ways from them to the rest of fnq. */
import { attempt, el, explain, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { openMenu } from "./lib/menu.js";
import { askName, confirmThat } from "./lib/dialog.js";
import { mediaAt, mediaUrl } from "./lib/web.js";
import { folderMenuFor, frameToBoard, photoToBoard, momentToBoard } from "./lib/media/keep.js";
import { imageCard, isOpen, openCard, PLAIN, soundCard, speedCard, speedName, SPEEDS, tracksCard } from "./lib/media/cards.js";
import { Desk, PRESETS } from "./lib/media/desk.js";
import { address, AUDIO, clock, coverUrl, dropped, exact, find, hue, isMedia, PHOTO, pick, SHEET, stem, who } from "./lib/media/files.js";
import { setUpKeys, showKeys } from "./lib/media/keys.js";
import { drawNotes, Gallery, notesOf, PAUSES } from "./lib/media/photos.js";
import { Player } from "./lib/media/player.js";
import { Queue } from "./lib/media/queue.js";
import { plain, readSheet, readTrack, Subtitles } from "./lib/media/subtitles.js";
import { Timed } from "./lib/media/timed.js";
import { Track } from "./lib/media/track.js";

const $ = (s) => document.querySelector(s);
const body = document.body;
const film = $("#film");
const locale = chrome.i18n.getUILanguage();
const SAVE_EVERY = 5000;
const SHORT = 600; // seconds: a song begins at its beginning, a story where it was left
const WAVE_MOST = 4000;
const NEXT_IN = 8;

translate();
const { id: windowId } = await chrome.windows.getCurrent();
const usual = { volume: 1, bands: PRESETS.flat, night: false, even: false, size: 1, raise: 0, back: false, side: false, follow: true, audioLang: null, textLang: null, slide: 5, ...(await chrome.storage.local.get("media")).media };
const remember = (part) => { Object.assign(usual, part); chrome.storage.local.set({ media: usual }).catch(() => {}); };

const player = new Player(film);
const desk = new Desk(film);
let entry = null; // what the host knows about this one
let facts = null;
let tune = {};
let folder = { files: [], sheets: [] };
let marks = [];
let sleep = null;
const kind = () => body.dataset.kind;

/* ---------- words on the screen ---------- */

let hush;
function say(text) {
  $("#say").textContent = text;
  $("#say").classList.add("show");
  clearTimeout(hush);
  hush = setTimeout(() => $("#say").classList.remove("show"), 900);
}
function notice(...children) {
  const box = $("#notice");
  box.hidden = !children.length;
  box.replaceChildren(...children);
}
function setKind(name) {
  body.dataset.kind = name;
  wake();
  layout();
}
const button = (label, run, main = false) => el("button", { class: `button${main ? " main" : ""}`, data: { do: label }, onclick: attempt(run) }, t(label));

function offer() {
  setKind("none");
  $("#title").textContent = document.title = t("media");
  $("#under").textContent = "";
  const big = icon("media");
  big.classList.add("big");
  notice(big, el("h2", {}, t("mediaEmpty")), el("p", { class: "muted" }, t("mediaEmptyNote")), el("div", { class: "row" }, button("mediaOpenFiles", () => pickAnd("files"), true), button("mediaOpenFolder", () => pickAnd("folder"))));
}

/** Says plainly what is wrong, and what can be done about it. */
function wrong(e) {
  console.warn("fnq:", e.code, e.message);
  const again = async () => { const [found] = (await host("media_pick", { what: "again", id: entry.id })).added; if (found) await openEntry(found.id, {}); };
  const rows = [el("h2", {}, e.code === "media_unplayable" ? t("mediaCannot", e.name || t("mediaThis")) : explain(e))];
  if (e.code === "media_unplayable") {
    rows.push(el("p", { class: "muted" }, t("mediaCannotNote")));
    if (e.audio) rows.push(button("mediaOnlySound", () => openFilm(entry, { ...facts, video: [] }, { play: true }), true));
  }
  if (e.code === "media_missing" && entry) rows.push(button("mediaLookFor", again, true));
  if (queue.beside(1) != null) rows.push(button("mediaNext", () => queue.go(1)));
  notice(...rows);
  wake();
}

/* ---------- opening ---------- */

let opening = 0;
/** Opens an entry of the shelf, or a neighbour of one. */
async function openEntry(id, { name, at = null, play = true, list = null, keepQueue = false } = {}) {
  const turn = ++opening;
  save();
  let next;
  try { next = await host("media_open", { id, ...(name && !PHOTO.test(name) ? { name } : {}) }); } catch (e) {
    if (e.code === "media_missing" && !name) entry = await host("media_get", { id }).catch(() => null);
    if (entry && turn === opening) { setKind(kind() === "none" ? entry.kind : kind()); titles(); }
    throw e;
  }
  if (turn !== opening) return;
  if (next.kind === "photos") return openPhotos(next, name ?? next.seen);
  const probed = host("media_probe", { id: next.id });
  if (!keepQueue) {
    folder = await host("media_folder", { id: next.id }).catch(() => ({ files: [], sheets: [] }));
    if (turn !== opening) return;
    if (!list || !await queue.playlist(list, next.id)) await queue.folder(next, folder.files);
  }
  entry = next;
  let seen;
  try { seen = await probed; } catch (e) { if (turn === opening) { setKind(next.kind); titles(); } throw e; }
  if (turn !== opening) return;
  await openFilm(seen.entry, seen, { at, play });
}

async function openFilm(next, about, { at = null, play = true, blob = null } = {}) {
  gallery.stop();
  [entry, facts, tune, marks] = [next, about, { ...next?.tune }, next?.marks ?? []];
  const isVideo = blob ? !AUDIO.test(blob.name) : about.video.length > 0;
  notice();
  $("#next-up").hidden = true;
  setKind(isVideo ? "video" : "audio");
  arrive(blob);
  const from = at ?? resumeAt();
  const track = facts?.audio.find((a) => a.id === tune.audio) ?? facts?.audio.find((a) => a.lang && a.lang === usual.audioLang);
  player.setSpeed(tune.speed ?? player.speed);
  turnImage();
  try {
    if (!await player.load({ entry, facts, blob }, { at: from, play, audio: track?.id ?? null })) return;
  } catch (e) { return wrong(e); }
  track_.previews.set(!isVideo ? null : blob ? { length: player.length, address: player.source.address } : { id: entry.id, video: facts.video[0], length: facts.length, decode: facts.video[0].decodes && !(facts.video[0].fits && player.way.way === "direct" || player.way.decode === false) });
  if (from > 5 && at == null) toast(t("mediaResumed", clock(from)), { label: t("mediaFromStart"), run: () => player.seek(0) });
}

const reloaded = performance.getEntriesByType("navigation")[0]?.type === "reload";
let first = true;
function resumeAt() {
  const again = first && reloaded;
  first = false;
  if (!entry || entry.done || entry.place < 5) return 0;
  return entry.kind === "video" || entry.length >= SHORT || again ? entry.place : 0;
}

/** Everything that belongs to a film or song besides its bytes. Also when it follows another without a gap. */
function arrive(blob = null) {
  titles(blob);
  history.replaceState(null, "", entry ? mediaUrl(entry.id, { list: queue.list?.id }) : "media.html");
  if (entry) queue.learn(queue.now, entry);
  track_.set({ chapters: facts?.chapters ?? [], marks });
  drawPlaces();
  desk.set({ loudness: facts?.gain != null ? -18 - facts.gain : null });
  listen();
  setUpTexts();
  announce();
}

function titles(blob = null) {
  const name = entry?.title || stem(blob?.name ?? "");
  $("#title").textContent = document.title = name;
  $("#title").title = [entry?.name ?? blob?.name, entry?.folder].filter(Boolean).join("\n");
  const under = [entry?.artist, entry?.album].filter(Boolean).join(" · ") || (entry ? entry.folder : t("mediaLoose"));
  $("#under").textContent = kind() === "photos" ? entry.folder : under;
  $("#song-title").textContent = name;
  $("#song-under").textContent = under;
  const cover = $("#cover");
  cover.style.setProperty("--h", hue(entry?.album || entry?.artist || name));
  cover.replaceChildren(icon("music"));
  if (entry?.cover) coverUrl(entry).then((src) => { if (src && name === $("#song-title").textContent) cover.replaceChildren(el("img", { src, alt: "" })); });
}

async function openPhotos(next, name) {
  player.close();
  film.pause();
  notice();
  entry = next;
  marks = [];
  folder = await host("media_folder", { id: next.id });
  setKind("photos");
  await gallery.open(next, folder.files, name);
}

const pickAnd = async (what) => { const added = await pick(what); if (added.length) await openPicked(added); };
/** Several files that were chosen together are the queue. */
async function openPicked(added) {
  const films = added.filter((a) => a.kind !== "photos");
  if (films.length < 2) return openEntry(added[0].id, { name: added[0].kind === "photos" ? added[0].seen : undefined });
  queue.given(films.map((f) => ({ id: f.id, title: f.title })));
  folder = await host("media_folder", { id: films[0].id }).catch(() => ({ files: [], sheets: [] }));
  await openEntry(films[0].id, { keepQueue: true });
}

/** A file whose place on the disk is not known. It plays from the bytes that the browser holds. */
function openLoose(file) {
  save();
  opening++;
  folder = { files: [], sheets: [] };
  return openFilm(null, null, { blob: file });
}

document.addEventListener("dragover", (e) => { if (!e.dataTransfer?.types.includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; body.classList.add("dropping"); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) body.classList.remove("dropping"); });
document.addEventListener("drop", attempt(async (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  body.classList.remove("dropping");
  const files = await dropped(e.dataTransfer);
  const sheet = files.find((f) => SHEET.test(f.name));
  const good = files.filter((f) => isMedia(f.name));
  if (!good.length && sheet && ["video", "audio"].includes(kind())) return addSheet(sheet.name, { data: new Uint8Array(await sheet.arrayBuffer()).toBase64() });
  if (!good.length) return toast(t("error_media_unknown"));
  const found = [];
  const loose = [];
  // The first one plays at once. The others only need their names.
  for (const file of good.slice(0, 200)) { const known = await find(file); if (known) { if (!found.some((f) => f.id === known.id)) found.push(known); } else loose.push(file); }
  if (found.length) return openPicked(found);
  const playable = loose.filter((f) => !PHOTO.test(f.name));
  if (!playable.length) return toast(t("mediaPhotoLoose"));
  queue.given(playable.map((blob) => ({ blob, title: stem(blob.name) })));
  await openLoose(playable[0]);
}));

/* ---------- what plays next ---------- */

const queue = new Queue($("#queue"), {
  async open(item) {
    try { if (item.blob) await openLoose(item.blob); else await openEntry(item.id ?? item.from, { name: item.id ? undefined : item.name, keepQueue: true }); } catch (e) { wrong(e); }
  },
  changed() {
    $("#previous").disabled = $("#next").disabled = queue.items.length < 2;
    prepared = null;
    player.source?.queue?.(null);
  },
});
let prepared = null; // the item that will follow without a gap

async function prepare() {
  const { source, way } = player;
  if (prepared || kind() !== "audio" || way?.way !== "repack" || queue.repeat === "one" || sleep?.minutes === "end" || player.loop || player.length - player.time > 25) return;
  const index = queue.beside(1);
  if (index == null || index === queue.now) return;
  const item = queue.items[index];
  if (item.blob) return;
  prepared = { index };
  try {
    const next = await host("media_open", { id: item.id ?? item.from, ...(item.id ? {} : { name: item.name }) });
    const about = await host("media_probe", { id: next.id });
    const sound = about.audio.find((a) => a.default) ?? about.audio[0];
    if (about.video.length || !sound?.decodes || source !== player.source || prepared?.index !== index) return;
    prepared.what = { entry: about.entry, facts: about, audio: sound };
    source.queue({ id: next.id, audio: sound.id, length: about.length, index, what: prepared.what });
  } catch (e) { console.warn("fnq:", e.code, e.message); }
}
player.addEventListener("began", ({ detail: { entry: next } }) => {
  if (!next) return;
  finish();
  if (sleep?.minutes === "end") endSleep();
  queue.now = next.index;
  ({ entry, facts } = next.what);
  Object.assign(player, { entry, facts, track: next.what.audio });
  [tune, marks] = [{ ...entry.tune }, entry.marks];
  prepared = null;
  queue.draw();
  arrive();
});
player.addEventListener("back", attempt(({ detail: { back, at } }) => openEntry(back.id, { at, keepQueue: true, play: !player.paused })));

film.addEventListener("ended", attempt(async () => {
  finish();
  if (sleep?.minutes === "end") return endSleep();
  if (queue.repeat === "one") { player.seek(0); return player.play(); }
  const index = queue.beside(1);
  if (index == null) return wake();
  if (kind() === "audio") return queue.to(index);
  nextUp(index);
}));
function finish() {
  if (!entry) return;
  host("media_save", { id: entry.id, save: { place: 0, length: player.length || entry.length, done: true } }).catch((e) => console.warn("fnq:", e.code, e.message));
  Object.assign(entry, { place: 0, done: true });
  dirty = false;
}
function nextUp(index) {
  const box = $("#next-up");
  let left = NEXT_IN;
  const count = el("small", { class: "muted" });
  const over = () => { clearInterval(timer); box.hidden = true; };
  const go = attempt(() => { over(); return queue.to(index); });
  const tell = () => { count.textContent = t("mediaNextIn", left); };
  const timer = setInterval(() => { if (box.hidden) return clearInterval(timer); if (--left <= 0) go(); else tell(); }, 1000);
  tell();
  box.replaceChildren(count, el("b", {}, queue.items[index].title), el("div", { class: "row" }, el("button", { class: "button main", data: { do: "now" }, onclick: go }, t("mediaNextNow")), el("button", { class: "button", onclick: over }, t("cancel"))));
  box.hidden = false;
  film.addEventListener("play", over, { once: true });
}

/* ---------- where it is ---------- */

const track_ = new Track($("#track"), player);
let dirty = false;
let saved = 0;
function save() {
  if (!dirty || !entry || entry.kind === "photos") return;
  dirty = false;
  saved = performance.now();
  const { time, length } = player;
  // The names at the end are not worth coming back for.
  const over = length > 60 && length - time < Math.min(entry.kind === "video" ? 120 : 15, length * 0.04);
  Object.assign(entry, { place: over ? 0 : time, done: over });
  return host("media_save", { id: entry.id, save: { place: entry.place, length: length || entry.length, done: over } }).catch((e) => console.warn("fnq:", e.code, e.message));
}
/** The shelf shows where the film stopped, if the film has no picture of its own. */
let posted = null;
async function poster() {
  if (!entry || kind() !== "video" || facts?.pictured || !film.videoWidth || player.time < 1 || posted === entry.id && document.hidden) return;
  const { id } = entry;
  posted = id;
  const scale = Math.min(1, 480 / Math.max(film.videoWidth, film.videoHeight));
  const canvas = new OffscreenCanvas(Math.round(film.videoWidth * scale), Math.round(film.videoHeight * scale));
  canvas.getContext("2d").drawImage(film, 0, 0, canvas.width, canvas.height);
  try {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
    await host("media_poster", { id, data: new Uint8Array(await blob.arrayBuffer()).toBase64() });
  } catch (e) { console.warn("fnq:", e.code, e.message); }
}
let tuning;
/** Settings of this film alone. */
function keepTune(part) {
  Object.assign(tune, part);
  if (!entry) return;
  const { id } = entry;
  const now = structuredClone(tune);
  clearTimeout(tuning);
  tuning = setTimeout(() => host("media_save", { id, save: { tune: now } }).catch((e) => console.warn("fnq:", e.code, e.message)), 300);
}
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
addEventListener("pagehide", save);

let long = false; // whether the clock counts down
function showTime() {
  const { time, length } = player;
  if (!track_.held) track_.draw(time);
  const hours = length >= 3600;
  $("#clock").replaceChildren(el("b", {}, film.paused && player.stepping != null ? exact(time) : clock(time, hours)), ` / ${long ? `−${clock(length - time, hours)}` : clock(length, hours)}`);
  const chapter = track_.chapterAt(time);
  $("#where").textContent = chapter?.title ?? "";
  for (const row of document.querySelectorAll("#chapters button[data-at]")) row.setAttribute("aria-current", String(Number(row.dataset.at) === chapter?.at));
  timed.follow(time - (tune.delay ?? 0));
  verses(time - (tune.delay ?? 0));
  if (sleep?.minutes === "chapter" && sleep.chapter !== chapter?.at) endSleep();
  if (performance.now() - saved > SAVE_EVERY && !film.paused) save();
  prepare();
  if (performance.now() - told > 10_000 && !film.paused) tellMini();
}
$("#clock").addEventListener("click", () => { long = !long; showTime(); });
const drawWords = () => {
  if (kind() !== "video") return;
  // The controls must not lie on what is said.
  const { top, height } = frame();
  subtitles.lift = body.dataset.idle === undefined ? Math.max(0, top + height - $("#screen").clientHeight + 88) : 0;
  subtitles.draw(player.time);
};
film.addEventListener("timeupdate", () => { dirty = dirty || !film.paused; showTime(); drawWords(); });
player.addEventListener("moved", () => { dirty = true; wake(); showTime(); });
for (const event of ["seeked", "progress", "durationchange"]) film.addEventListener(event, () => { showTime(); drawWords(); });
const each = () => { drawWords(); if (!film.paused) requestAnimationFrame(each); };

function drawPlay() {
  const on = !film.paused && !film.ended;
  $("#play").replaceChildren(icon(on ? "pause" : "resume"));
  $("#play").title = $("#play").ariaLabel = t(on ? "mediaPause" : "mediaPlay");
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = kind() === "photos" || kind() === "none" ? "none" : on ? "playing" : "paused";
}
film.addEventListener("play", () => {
  player.stepping = null;
  drawPlay();
  requestAnimationFrame(each);
  wake();
  sounded ||= !film.muted;
  tellMini();
  // One thing sounds at a time: a book that is read aloud makes room.
  if (!film.muted) send({ action: "reading", order: "state" }).then(({ status }) => { if (["playing", "preparing"].includes(status)) return send({ action: "reading", order: "pause" }); }).catch(() => {});
});
film.addEventListener("pause", () => { drawPlay(); wake(); save(); tellMini(); poster(); });
film.addEventListener("ended", drawPlay);
player.addEventListener("ready", () => { body.dataset.ready = "true"; body.dataset.way = player.way.way; drawPlay(); track_.set({}); layout(); showTime(); announce(); });
player.addEventListener("trouble", ({ detail }) => wrong(detail));
player.addEventListener("silent", ({ detail }) => toast(t("mediaSilent", detail ?? "")));
player.addEventListener("speed", () => { $("#speed").textContent = speedName(player.speed); $("#speed").classList.toggle("on", player.speed !== 1); position(); });
player.addEventListener("loop", () => { track_.loop(); drawLoop(); });

/* ---------- picture ---------- */

const image = () => ({ ...PLAIN, ...tune.image });
const filter = () => { const i = image(); return i.light === 1 && i.contrast === 1 && i.color === 1 ? "none" : `brightness(${i.light}) contrast(${i.contrast}) saturate(${i.color})`; };
let pan = [0, 0];
/** Where the picture is on the screen, without the black around it. */
function frame() {
  const { clientWidth: w, clientHeight: h } = $("#screen");
  const { turned, shape } = image();
  const lying = turned % 180 !== 0;
  const [a, b] = [film.videoWidth || 16, film.videoHeight || 9];
  const ratio = /^\d/.test(shape) ? shape.split(":").reduce((x, y) => x / y) : lying ? b / a : a / b;
  if (shape === "fill") return { left: 0, top: 0, width: w, height: h };
  const width = Math.min(w, h * ratio);
  return { left: (w - width) / 2, top: (h - width / ratio) / 2, width, height: width / ratio };
}
function layout() {
  if (kind() !== "video") return;
  const { turned, flip, zoom, shape } = image();
  const { clientWidth: w, clientHeight: h } = $("#screen");
  const lying = turned % 180 !== 0;
  const s = film.style;
  // A picture on its side needs a box on its side.
  Object.assign(s, { inset: "auto", left: "50%", top: "50%", width: `${lying ? h : w}px`, height: `${lying ? w : h}px` });
  let stretch = "";
  if (shape === "fill") s.objectFit = "cover";
  else if (/^\d/.test(shape)) {
    const f = frame();
    s.objectFit = "fill";
    Object.assign(s, { width: `${lying ? f.height : f.width}px`, height: `${lying ? f.width : f.height}px` });
  } else s.objectFit = "contain";
  if (zoom <= 1) pan = [0, 0];
  s.transform = `translate(-50%, -50%) translate(${pan[0]}px, ${pan[1]}px) scale(${zoom}) rotate(${turned}deg)${flip ? " scaleX(-1)" : ""}${stretch}`;
  s.filter = filter();
  subtitles.seen = "";
  drawWords();
}
const turnImage = () => { pan = [0, 0]; layout(); };
const setImage = (part) => { keepTune({ image: { ...image(), ...part } }); layout(); };
new ResizeObserver(layout).observe($("#screen"));
film.addEventListener("resize", layout);

function zoomBy(by) { const zoom = Math.min(4, Math.max(1, Math.round((image().zoom + by) * 20) / 20)); setImage({ zoom }); say(`${Math.round(zoom * 100)} %`); }
$("#screen").addEventListener("wheel", (e) => {
  e.preventDefault();
  if (e.ctrlKey) return setImage({ zoom: Math.min(4, Math.max(1, image().zoom * Math.exp(-e.deltaY * 0.01))) });
  if (image().zoom > 1) { pan = [pan[0] - e.deltaX, pan[1] - e.deltaY]; return layout(); }
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return player.seek(player.time + e.deltaX * 0.05);
  acts.louder(-Math.sign(e.deltaY) * Math.min(0.03, Math.abs(e.deltaY) / 800));
}, { passive: false });
let press = null;
$("#screen").addEventListener("pointerdown", (e) => { if (e.button === 0) press = { x: e.clientX, y: e.clientY, pan, moved: false }; });
$("#screen").addEventListener("pointermove", (e) => {
  if (!press || !(e.buttons & 1) || image().zoom <= 1) return;
  press.moved ||= Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4;
  pan = [press.pan[0] + e.clientX - press.x, press.pan[1] + e.clientY - press.y];
  layout();
});
let click;
$("#screen").addEventListener("click", (e) => {
  if (press?.moved || e.detail > 1) return;
  // The same click that closes a card does not stop the film.
  if (performance.now() - Number($("#card").dataset.shut ?? -1e9) < 300) return;
  click = setTimeout(attempt(() => player.toggle()), 190);
});
$("#screen").addEventListener("dblclick", () => { clearTimeout(click); acts.full(); });

/* ---------- what lies over the picture goes away ---------- */

let idle;
function wake() {
  const was = body.dataset.idle !== undefined;
  delete body.dataset.idle;
  if (was) drawWords();
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (kind() === "video" && !film.paused && !isOpen() && !document.querySelector("dialog:modal, .menu:popover-open, #controls:hover, header:hover") && !track_.held && !document.activeElement?.matches("#controls :focus-visible, header :focus-visible")) body.dataset.idle = "";
    else if (kind() === "video" && !film.paused) wake();
  }, 2500);
}
for (const event of ["pointermove", "pointerdown", "focusin"]) document.addEventListener(event, wake, { passive: true });

/* ---------- sound ---------- */

const loud = $("#volume");
function drawVolume() {
  const { volume } = desk.now;
  loud.value = String(volume);
  loud.style.setProperty("--done", `${volume / 1.5 * 100}%`);
  $("#mute").ariaPressed = String(film.muted);
  $("#mute").replaceChildren(icon(film.muted || !volume ? "mute" : "speak"));
}
function setVolume(volume) { film.muted = false; desk.set({ volume: Math.min(1.5, Math.max(0, volume)) }); remember({ volume: desk.now.volume }); drawVolume(); }
loud.addEventListener("input", () => setVolume(Number(loud.value)));
desk.set({ volume: usual.volume, bands: usual.bands, night: usual.night, even: usual.even });
drawVolume();

/** Looks through a song once, for its wave and for how loud it is. A film or a long book would take too long. */
let heard = 0;
async function listen() {
  const mine = ++heard;
  track_.setWave(null);
  if (kind() !== "audio" || !entry || !facts || facts.length > WAVE_MOST || !facts.audio[0]?.decodes) return;
  try {
    const { loudness, peaks } = await host("media_wave", { who, id: entry.id, points: 1200 });
    if (mine !== heard) return;
    track_.setWave(Uint8Array.fromBase64(peaks));
    if (loudness != null) desk.set({ loudness });
  } catch (e) { console.warn("fnq:", e.code, e.message); }
}

/* ---------- texts ---------- */

const subtitles = new Subtitles($("#words"), frame);
const timed = new Timed($("#text"), (at) => player.seek(at + (tune.delay ?? 0)));
let sheets = []; // files that were added here
let stopText = () => {};
let shownText = null;
Object.assign(subtitles, { size: usual.size, raise: usual.raise, back: usual.back });

const langName = (code) => { try { return code ? new Intl.DisplayNames([locale], { type: "language" }).of(code) : null; } catch { return code; } };
const trackName = (x, i) => [x.title, langName(x.lang)].filter(Boolean).join(", ") || t("mediaTrackNumber", i + 1);
/** Texts that could be shown: in the film, beside it, and files that were added. */
function texts() {
  const own = (facts?.text ?? []).map((x, i) => ({ key: `track ${x.id}`, track: x.id, lang: x.lang, label: trackName(x, i), hint: x.reads ? x.name : t("mediaPictureText"), off: !x.reads, forced: x.forced, default: x.default }));
  const base = stem(entry?.name ?? "").toLowerCase();
  const near = folder.sheets.map((name) => ({ key: `file ${name}`, name, label: name, hint: "", near: name.toLowerCase().startsWith(base) })).filter((x) => x.near || folder.sheets.length <= 20).sort((a, b) => b.near - a.near);
  const lyrics = facts?.lyrics ? [{ key: "lyrics", label: t("mediaLyricsInside"), hint: "" }] : [];
  return [...lyrics, ...own, ...near, ...sheets].map((x) => ({ ...x, on: x.key === shownText }));
}

function setUpTexts() {
  stopText();
  sheets = [];
  shownText = null;
  subtitles.set([]);
  subtitles.delay = tune.delay ?? 0;
  timed.clear();
  sing([]);
  const all = texts().filter((x) => !x.off);
  const wanted = tune.text === null ? null : all.find((x) => x.key === tune.text)
    ?? (kind() === "audio" ? all.find((x) => x.key === "lyrics" || x.near) : all.find((x) => x.near) ?? all.find((x) => x.track && usual.textLang && x.lang === usual.textLang) ?? all.find((x) => x.forced));
  if (wanted) showText(wanted, false).catch((e) => console.warn("fnq:", e.code, e.message));
  else drawSubs();
}
async function showText(which, own = true) {
  stopText();
  if (own) {
    keepTune({ text: which?.key ?? null });
    if (which?.lang !== undefined || !which) remember({ textLang: which?.lang ?? null });
  }
  subtitles.set([]);
  // Other texts, such as a transcript, stay.
  if (shownText) timed.remove(shownText);
  sing([]);
  shownText = which?.key ?? null;
  drawSubs();
  if (!which) return drawWords();
  const { key } = which;
  const add = (cues) => {
    subtitles.add(cues);
    timed.add({ id: key, title: which.label, lines: subtitles.cues.map((c) => ({ from: c.from, to: c.to, text: plain(c) })) });
    if (kind() === "audio") sing(subtitles.cues);
    drawWords();
  };
  if (which.track !== undefined) {
    stopText = readTrack(who, entry.id, which.track, player.time, ({ cues, over, error }) => {
      if (key !== shownText) return;
      if (error) return toast(explain(error));
      if (cues.length || over) add(cues);
    });
    return;
  }
  if (which.cues) return add(which.cues);
  const sheet = await readSheet(which.key === "lyrics" ? { data: new TextEncoder().encode(facts.lyrics).toBase64() } : { id: entry.id, name: which.name }).catch((e) => {
    // Words without times are words as well.
    if (which.key === "lyrics") return { cues: [] };
    throw e;
  });
  if (key !== shownText) return;
  if (sheet.cues.length) add(sheet.cues);
  else if (which.key === "lyrics") sing(facts.lyrics.split("\n").map((text) => ({ from: null, runs: [{ t: text }] })));
}
async function addSheet(name, fields) {
  const { cues } = await readSheet(fields);
  const one = { key: `added ${name}`, label: name, hint: "", cues };
  sheets = [...sheets.filter((s) => s.key !== one.key), one];
  await showText(one, false);
  toast(t("mediaTextAdded", name));
}
const drawSubs = () => { $("#sub").classList.toggle("on", Boolean(shownText)); };

/** The words of a song, large and beside its cover. */
let sung = [];
let singing = -1;
function sing(cues) {
  sung = cues;
  singing = -1;
  $("#song").classList.toggle("sung", cues.length > 0);
  $("#verses").replaceChildren(...cues.map((c) => el("li", {}, el("button", { disabled: c.from == null, onclick: () => player.seek(c.from + (tune.delay ?? 0)) }, plain(c) || "♪"))));
}
function verses(time) {
  if (!sung.length || sung[0].from == null) return;
  const now = sung.findLastIndex((c) => c.from <= time + 0.1);
  if (now === singing) return;
  singing = now;
  const list = $("#verses");
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  const row = list.children[now]?.firstChild;
  row?.setAttribute("aria-current", "true");
  if (row && !list.matches(":hover")) list.scrollTo({ top: row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2, behavior: "smooth" });
}

/* ---------- chapters and marks ---------- */

function drawPlaces() {
  const chapters = facts?.chapters ?? [];
  const chapterRows = chapters.map((c, i) => el("li", {}, el("button", { data: { at: String(c.at) }, onclick: () => player.seek(c.at) }, el("span", {}, c.title || t("mediaChapter", i + 1)), el("small", {}, clock(c.at)))));
  const markRows = marks.map((m) => el("li", { data: { mark: m.id } }, el("button", { onclick: () => player.seek(m.at), ondblclick: () => editMark(m) }, el("small", {}, clock(m.at)), el("span", {}, m.text || t("mediaMark"))),
    el("button", { class: "square remove", title: t("removeMark"), "aria-label": t("removeMark"), onclick: attempt(async () => {
      marks = await host("media_unmark", { id: entry.id, mark: m.id });
      changedMarks();
      toast(t("markRemoved"), { label: t("undo"), run: attempt(async () => { marks = await host("media_mark", { id: entry.id, mark: null, at: m.at, text: m.text }); changedMarks(); }) });
    }) }, icon("close"))));
  $("#places").replaceChildren(el("div", { class: "places" },
    ...(chapters.length ? [el("h2", {}, t("mediaChapters")), el("ol", { id: "chapters", class: "places" }, ...chapterRows)] : []),
    el("h2", {}, t("mediaMarks")), el("ol", { id: "marks", class: "places" }, ...(markRows.length ? markRows : [el("li", { class: "muted" }, el("p", { class: "muted" }, t("mediaNoMarks")))]))));
}
const changedMarks = () => { if (entry) entry.marks = marks; track_.set({ marks }); drawPlaces(); };
const editMark = (m) => askName({ title: "mediaMarkText", label: "mediaMarkText", name: m.text, max: 1000, save: async (text) => { marks = await host("media_mark", { id: entry.id, mark: m.id, at: m.at, text }); changedMarks(); } });
async function markHere() {
  if (!entry) return toast(t("mediaLooseNote"));
  const at = player.time;
  const text = (subtitles.at(at - subtitles.delay).map(plain).join(" ") || track_.chapterAt(at)?.title || "").replace(/\s+/g, " ").slice(0, 200);
  marks = await host("media_mark", { id: entry.id, mark: null, at, text });
  changedMarks();
  const made = marks.find((m) => Math.abs(m.at - at) < 0.001);
  toast(t("mediaMarked", clock(at)), made && { label: t("mediaMarkText"), run: () => editMark(made) });
}

/* ---------- loop and sleep ---------- */

let begin = null;
function drawLoop() {
  const b = $("#ab");
  b.classList.toggle("on", Boolean(player.loop) || begin != null);
  b.textContent = player.loop ? `${clock(player.loop.a)}–${clock(player.loop.b)}` : begin != null ? `${clock(begin)}–…` : "A–B";
  if (player.loop) begin = null;
}
/** First press: from here. Second: to here. Third: off. */
function loop() {
  if (player.loop) { player.setLoop(null); say(t("mediaLoopOff")); } else if (begin == null) { begin = player.time; say(t("mediaLoopFrom", clock(begin))); } else {
    const [a, b] = [begin, player.time].sort((x, y) => x - y);
    begin = null;
    player.setLoop({ a, b });
    if (player.loop) { player.seek(a); say(t("mediaLoopOn")); }
  }
  drawLoop();
}
function setSleep(minutes) {
  clearInterval(sleep?.timer);
  film.volume = Math.min(1, desk.now.volume);
  sleep = null;
  if (minutes == null) return;
  sleep = { minutes };
  if (minutes === "chapter") sleep.chapter = track_.chapterAt(player.time)?.at;
  if (typeof minutes !== "number") return;
  const until = sleep.until = Date.now() + minutes * 60_000;
  sleep.timer = setInterval(() => {
    const left = until - Date.now();
    // It gets quieter and does not break off.
    if (left < 15_000) film.volume = Math.max(0, Math.min(1, desk.now.volume) * left / 15_000);
    if (left <= 0) endSleep();
  }, 500);
}
function endSleep() { film.pause(); setSleep(null); toast(t("mediaSlept")); }

/* ---------- photos ---------- */

const gallery = new Gallery({ view: $("#gallery"), strip: $("#strip"), say, told(name) {
  $("#title").textContent = document.title = name;
  $("#title").title = name;
  $("#under").textContent = `${entry.title} · ${t("mediaOf", gallery.now + 1, gallery.files.length)}`;
  history.replaceState(null, "", mediaUrl(entry.id, { name }));
  body.dataset.ready = "true";
  clearTimeout(noting);
  noting = setTimeout(() => { host("media_save", { id: entry.id, save: { seen: name } }).catch(() => {}); if (!$("#side").hidden) showNotes(); }, 250);
} });
gallery.pause = usual.slide;
let noting;
async function showNotes() {
  const { name } = gallery;
  const file = gallery.files[gallery.now];
  try { const notes = await notesOf(entry.id, name); if (name === gallery.name) drawNotes($("#notes"), file, notes); } catch (e) { if (name === gallery.name) $("#notes").replaceChildren(el("p", { class: "muted" }, explain(e))); }
}
async function edit() {
  const { name } = gallery;
  gallery.stop();
  gallery.compare(false);
  drawPhotoButtons();
  const { editPhoto } = await import("./lib/media/edit.js");
  const was = $("#side").hidden;
  body.classList.add("editing");
  turnSide(true, false);
  gallery.editing = true;
  const done = attempt(async (made) => {
    body.classList.remove("editing");
    gallery.editing = false;
    turnSide(!was, false);
    if (!made) return;
    folder = await host("media_folder", { id: entry.id });
    await gallery.open(entry, folder.files, made);
  });
  try { await editPhoto({ view: $("#gallery"), tools: $("#tools"), id: entry.id, name, done }); } catch (e) { done(null); throw e; }
}
function drawPhotoButtons() {
  $("#slides").replaceChildren(icon(gallery.playing ? "pause" : "play"));
  $("#pair").ariaPressed = String(gallery.comparing);
}

/* ---------- the side ---------- */

let tab = "queue";
function turnSide(on, keep = true) {
  $("#side").hidden = !on;
  $("#side-turn").ariaExpanded = String(on);
  body.classList.toggle("side-open", on);
  if (keep) remember({ side: on });
  if (on && kind() === "photos") showNotes();
  if (on) showTab(tab);
  layout();
}
function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll(".tabs button")) { const on = b.id === `tab-${name}`; b.ariaSelected = String(on); $(`#${b.getAttribute("aria-controls")}`).hidden = !on; }
  if (name === "text") { timed.follow(player.time - (tune.delay ?? 0)); timed.look(); }
}
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => showTab(b.id.slice(4)));
$("#side-turn").addEventListener("click", () => turnSide($("#side").hidden));

/* ---------- the small player on other pages ---------- */

const { id: tabId } = await chrome.tabs.getCurrent();
let sounded = false; // it has played since it was opened, so the small player has something to go on with
const miniState = () => ({
  id: entry.id, title: entry.title, chapter: track_.chapterAt(player.time)?.title || entry.artist || "", done: player.length ? Math.min(1, player.time / player.length) : 0, next: queue.beside(1) != null, cover: Boolean(entry.cover),
  sleep: !sleep ? null : sleep.until ? { until: sleep.until } : { chapter: true }, status: film.paused ? "paused" : "playing", speed: player.speed, speeds: [...new Set([...SPEEDS, player.speed])].sort((a, b) => a - b),
});
let told = 0;
function tellMini(gone = false) {
  if (!sounded) return;
  told = performance.now();
  send({ action: "media_now", state: gone || !entry || kind() === "photos" ? null : miniState() }).catch(() => {});
}
async function obey({ order, change, what }) {
  if (order === "pause" || order === "close") film.pause();
  if (order === "resume") await player.play();
  if (order === "back") acts.by(-10);
  if (order === "next") acts.by(10);
  if (order === "chapter") await queue.go(1);
  if (order === "change") setSpeed(change.speed);
  if (order === "sleep") setSleep(what === "off" ? null : what === "chapter" && !facts?.chapters.length ? "end" : what);
  if (order === "close") { sounded = false; return null; }
  return miniState();
}
addEventListener("pagehide", () => tellMini(true));

/* ---------- the system: "Now Playing" and its keys ---------- */

const session = navigator.mediaSession;
async function announce() {
  if (!entry || kind() === "photos") return;
  const mine = entry;
  const artwork = entry.cover ? await coverUrl(entry) : null;
  if (mine !== entry) return;
  session.metadata = new MediaMetadata({ title: entry.title, artist: entry.artist || entry.folder, album: entry.album, artwork: artwork ? [{ src: artwork }] : [] });
  position();
}
function position() {
  const { length, time, speed } = player;
  if (length > 0 && Number.isFinite(length)) try { session.setPositionState({ duration: length, position: Math.min(length, time), playbackRate: speed }); } catch { /* it moved meanwhile */ }
}
for (const event of ["seeked", "play", "pause"]) film.addEventListener(event, position);
for (const [name, run] of Object.entries({
  play: () => player.play(), pause: () => film.pause(), stop: () => film.pause(), previoustrack: () => acts.previous(), nexttrack: () => acts.next(),
  seekbackward: ({ seekOffset }) => acts.by(-(seekOffset || 10)), seekforward: ({ seekOffset }) => acts.by(seekOffset || 10), seekto: ({ seekTime }) => player.seek(seekTime),
})) session.setActionHandler(name, attempt(run));

/* ---------- buttons and keys ---------- */

const chapterStep = (by) => {
  const list = facts?.chapters ?? [];
  if (!list.length) return;
  const now = list.findLastIndex((c) => c.at <= player.time + 0.01);
  // Back means to the beginning of this one first.
  const to = by < 0 && player.time - (list[now]?.at ?? 0) > 3 ? now : now + by;
  const chapter = list[Math.min(list.length - 1, Math.max(0, to))];
  player.seek(chapter.at);
  say(chapter.title || clock(chapter.at));
};
async function setAudio(id) {
  keepTune({ audio: id });
  remember({ audioLang: facts.audio.find((a) => a.id === id)?.lang ?? null });
  await player.load({ entry, facts }, { at: player.time, play: !film.paused, audio: id });
}
const setLook = (part) => {
  if (part.delay !== undefined) { subtitles.delay = part.delay; keepTune({ delay: part.delay }); } else { Object.assign(subtitles, part); remember(part); }
  subtitles.seen = "";
  drawWords();
};
const setSpeed = (v) => { player.setSpeed(v); keepTune({ speed: player.speed }); };
const shotName = () => `${entry?.title ?? "fnq"} ${exact(player.shown || player.time).replaceAll(":", ".")}`;
async function shot() {
  const canvas = player.picture({ ...image(), turn: image().turned, filter: filter() });
  if (!canvas) return;
  const blob = await new Promise((done) => { canvas.toBlob(done, "image/png"); });
  const link = el("a", { href: URL.createObjectURL(blob), download: `${shotName().replace(/[/\\:]/g, "-")}.png` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  say(t("mediaShotSaved"));
}
async function toBoard() {
  if (!entry) return toast(t("mediaLooseNote"));
  if (kind() === "photos") return photoToBoard({ windowId, entry, name: gallery.name });
  if (kind() === "audio") return momentToBoard({ windowId, entry, at: player.time, text: subtitles.at(player.time - subtitles.delay).map(plain).join(" ") });
  return frameToBoard({ windowId, entry, at: player.time, canvas: player.picture({ ...image(), turn: image().turned, filter: filter() }), text: subtitles.at(player.time - subtitles.delay).map(plain).join(" ") });
}
const step = async (by) => {
  // Like on any player: back leads to the beginning first.
  if (by < 0 && player.time > 5 && player.length) return player.seek(0);
  if (!await queue.go(by)) say(t(by < 0 ? "mediaFirst" : "mediaLast"));
};

const acts = {
  help: () => showKeys(kind()), open: attempt(() => pickAnd("files")), side: () => turnSide($("#side").hidden), board: attempt(toBoard),
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}),
  play: attempt(() => player.toggle()), by: (s) => { player.seek(player.time + s); say(`${s > 0 ? "+" : "−"}${Math.abs(s)} ${t("mediaSecond")}`); },
  back10: () => acts.by(-10), on10: () => acts.by(10), frameBack: () => player.step(-1), frameOn: () => player.step(1),
  part: (share) => player.seek(share * player.length), chapterBack: () => chapterStep(-1), chapterOn: () => chapterStep(1), previous: attempt(() => step(-1)), next: attempt(() => step(1)),
  slower: () => { setSpeed(SPEEDS.findLast((s) => s < player.speed - 0.001) ?? 0.25); say(speedName(player.speed)); }, faster: () => { setSpeed(SPEEDS.find((s) => s > player.speed + 0.001) ?? 4); say(speedName(player.speed)); },
  louder: (by) => { setVolume(Math.round((desk.now.volume + by) * 100) / 100); say(`${t("mediaVolume")} ${Math.round(desk.now.volume * 100)} %`); },
  mute: () => { film.muted = !film.muted; drawVolume(); }, loop, mark: attempt(markHere),
  text: attempt(async () => {
    const all = texts().filter((x) => !x.off);
    const next = all[all.findIndex((x) => x.on) + 1] ?? null;
    await showText(next);
    say(next?.label ?? t("mediaTextsOff"));
  }),
  earlier: () => { setLook({ delay: Math.round((subtitles.delay - 0.1) * 10) / 10 }); say(`${t("mediaDelay")} ${subtitles.delay.toLocaleString(locale)} ${t("mediaSecond")}`); },
  later: () => { setLook({ delay: Math.round((subtitles.delay + 0.1) * 10) / 10 }); say(`${t("mediaDelay")} ${subtitles.delay.toLocaleString(locale)} ${t("mediaSecond")}`); },
  audio: attempt(async () => {
    const all = facts?.audio ?? [];
    if (all.length < 2) return;
    const next = all[(all.findIndex((a) => a.id === player.track?.id) + 1) % all.length];
    await setAudio(next.id);
    say(trackName(next, all.indexOf(next)));
  }),
  pip: attempt(async () => { if (kind() !== "video") return; if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await film.requestPictureInPicture(); }),
  shot: attempt(shot), turn: () => { if (kind() === "video") setImage({ turned: (image().turned + 90) % 360 }); }, zoomIn: () => zoomBy(0.1), zoomOut: () => zoomBy(-0.1), zoomOff: () => { pan = [0, 0]; setImage({ zoom: 1 }); say("100 %"); },
  // photos
  step: attempt((by) => gallery.step(by)), edge: attempt((end) => gallery.to(end ? gallery.files.length - 1 : 0)), slides: () => { gallery.toggle(); drawPhotoButtons(); }, turnPhoto: () => gallery.rotate(90),
  pair: () => { gallery.compare(); drawPhotoButtons(); }, notes: () => turnSide($("#side").hidden), edit: attempt(edit), larger: () => gallery.larger(1), smaller: () => gallery.larger(-1), whole: () => gallery.reset(), real: () => gallery.real(),
};
setUpKeys(kind, acts);
for (const [id, name] of Object.entries({ play: "play", previous: "previous", next: "next", mute: "mute", full: "full", pip: "pip", keep: "mark", shot: "shot", "to-board": "board", ab: "loop", slides: "slides", pair: "pair", "turn-photo": "turnPhoto", edit: "edit" })) $(`#${id}`).addEventListener("click", () => acts[name]());

const card = (id, draw) => $(id).addEventListener("click", (e) => openCard(e.currentTarget, draw));
card("#speed", speedCard({ speed: () => player.speed, set: setSpeed, sleep: () => sleep, setSleep, isVideo: () => kind() === "video" }));
card("#sub", tracksCard({
  audio: () => (facts?.audio ?? []).map((a, i) => ({ id: a.id, label: trackName(a, i), hint: `${a.name}${a.channels > 2 ? ` ${a.channels === 6 ? "5.1" : a.channels === 8 ? "7.1" : a.channels}` : ""}`, on: a.id === player.track?.id, off: !a.decodes })),
  setAudio, texts, setText: showText, isVideo: () => kind() === "video", look: () => subtitles, setLook,
  addText: async () => { const sheet = await host("media_pick", { what: "sheet" }); if (sheet.data !== undefined) await addSheet(sheet.name, sheet); },
}));
card("#sound", soundCard({ now: () => desk.now, set: (part) => { desk.set(part); remember(part); } }));
card("#image", imageCard({ now: image, set: setImage }));

$("#back").addEventListener("click", () => { save(); location.assign("newtab.html#media"); });
$("#more").addEventListener("click", (e) => {
  const at = e.currentTarget;
  const photo = kind() === "photos";
  openMenu(at, [
    { label: t("mediaOpenFiles"), icon: "plus", hint: "O", run: acts.open },
    { label: t("mediaOpenFolder"), icon: "folder", run: attempt(() => pickAnd("folder")) },
    ...(entry ? [null, { label: t("mediaToFolder"), icon: "folder", run: attempt(() => folderMenuFor(at, entry)) },
      { label: t("mediaRename"), icon: "pen", run: () => askName({ title: "mediaRename", label: "mediaName", name: entry.title, save: async (name) => { Object.assign(entry, await host("media_rename", { id: entry.id, title: name })); if (photo) gallery.told(gallery.name); else { titles(); queue.learn(queue.now, entry); announce(); } } }) },
      ...(photo ? PAUSES.map((s) => ({ label: t("mediaSlideEvery", s), checked: s === gallery.pause, run: () => { gallery.pause = s; remember({ slide: s }); if (gallery.playing) { gallery.stop(); gallery.play(); } } })) : [{ label: t("mediaFromStart"), icon: "undo", run: () => player.seek(0) }]),
      null, { label: t("mediaForget"), icon: "trash", danger: true, run: () => confirmThat({ title: t("mediaForget"), text: t("mediaForgetText"), ok: t("mediaForget"), run: async () => { dirty = false; await host("media_forget", { ids: [entry.id] }); entry = null; location.assign("newtab.html#media"); } }) }] : []),
    null, { label: t("mediaKeys"), icon: "help", hint: "?", run: acts.help },
  ]);
});
// After a click the keys belong to the film again, or Space would press the button once more.
document.addEventListener("click", (e) => { const b = e.target.closest?.("header button, #controls button, #side button, #strip button"); if (e.detail > 0 && b && document.activeElement === b) $("#view").focus({ preventScroll: true }); });
loud.addEventListener("change", () => $("#view").focus({ preventScroll: true }));

/* ---------- start ---------- */

/** For what is built later on top of the player: `add` shows a text with times, `seek` goes to a second. */
export const media = { timed, seek: (seconds) => player.seek(seconds), player };

chrome.runtime.onMessage.addListener((m, _, respond) => {
  if (m.mediaOrder && m.tab === tabId) { obey(m.mediaOrder).then(respond, () => respond(null)); return true; }
  if (!m.media || m.media !== entry?.id) return;
  respond(true);
  if (Number.isFinite(m.at)) player.seek(m.at);
  if (m.name && kind() === "photos") attempt(() => gallery.to(gallery.files.findIndex(([n]) => n === m.name)))();
});
onEvent((event, { by, ids }) => { if (event === "media" && by === "media_forget" && ids?.includes(entry?.id)) location.assign("newtab.html#media"); });

const asked = mediaAt(location.href);
turnSide(usual.side && innerWidth > 760, false);
if (asked?.id) await openEntry(asked.id, { at: asked.at, name: asked.name ?? undefined, list: asked.list }).catch(wrong);
else offer();
$("#view").focus({ preventScroll: true });
