import { call, onNotice } from "./lib/host.js";
import { has, message as words } from "./lib/system.js";
import * as folders from "./lib/folders.js";
import { extractPage } from "./lib/extract.js";
import * as archive from "./lib/archive.js";
import * as modes from "./lib/modes.js";
import * as columns from "./lib/columns.js";
import * as checks from "./lib/checks.js";
import { fillCode, fillLogin } from "./lib/fill.js";
import * as login from "./lib/login.js";
import * as agents from "./lib/agents.js";
import * as blocked from "./lib/blocked.js";
import * as helper from "./lib/helper.js";
import * as eyes from "./lib/eyes.js";
import { closeText, forgetText, showText } from "./lib/clear.js";
import * as upload from "./lib/upload.js";
import * as masks from "./lib/mask/keep.js";
import { create as addressBar } from "./lib/address/keep.js";
import { opener } from "./lib/address/open.js";
import * as pdf from "./lib/pdf.js";
import * as news from "./lib/news/keep.js";
import * as video from "./lib/video.js";
import * as reading from "./lib/reading.js";
import * as mini from "./lib/mini.js";
import * as oneSound from "./lib/one-sound.js";
import { cardsOf, noteOf } from "./lib/note.js";
import { addSticker, putTask, taskLine } from "./lib/tasks.js";
import * as updates from "./lib/update.js";
import { isPage, openBeside, tabsOf } from "./lib/beside.js";
import { openChat } from "./lib/chat.js";
import { bookAt, bookUrl, mediaAt, mediaUrl } from "./lib/web.js";
import * as mediaNow from "./lib/media/now.js";
import * as marks from "./lib/bookmark-menu.js";
import * as remind from "./lib/calendar/remind.js";
import * as backup from "./lib/backup.js";
import * as stats from "./lib/stats/keep.js";
import * as watch from "./lib/watch.js";
import * as memory from "./lib/memory.js";
import * as table from "./lib/table.js";
import { boardsToPick, remember } from "./lib/pick-board.js";
import * as replay from "./lib/replay/keep.js";
import * as reshape from "./lib/reshape/keep.js";

const t = words;
const READ_ONLY = new Set(["ping", "folder_list", "board_list", "card_list", "search", "item_open", "export", "archive_list", "shelf_list", "shelf_find", "shelf_open", "obsidian_list"]);
const FLASH_CHANGES = new Set(["flash_add", "flash_grade", "flash_put", "flash_edit", "flash_remove", "flash_move", "flash_set_add", "flash_set_name", "flash_set_remove", "flash_set_restore", "flash_set_exam", "flash_star", "flash_unlearn"]);

const VAULT_CHANGES = new Set(["vault_confirm", "vault_unlock", "vault_unlock_code", "vault_unlock_password", "vault_set_password", "vault_lock", "vault_save", "vault_trash", "vault_restore", "vault_erase", "vault_import", "vault_browser_import"]);

const BOOK_CHANGES = new Set(["book_pick", "book_add", "book_edit", "book_mark", "book_unmark", "book_remove"]);

const MEDIA_CHANGES = new Set(["media_pick", "media_find", "media_rename", "media_forget", "media_playlist_save", "media_playlist_remove"]);

/** `from` is the tab that asked, so that it can tell its own changes from others. */
async function request(message, from) {
  // The statistics learn the title of a book when they hear of it, so they hear of the last hour first.
  if (message.op === "book_remove") await stats.handOver().catch((e) => console.warn("fnq:", e.code, e.message));
  const result = await call(message);
  if (message.op.startsWith("backup_")) await backup.arm(result);
  if (message.op === "folder_update") await folders.restyle(result);
  if (message.op === "folder_delete") {
    await folders.forget(message.id);
    await chrome.storage.local.remove(`boardIn:${message.id}`);
  }
  if (/^folder_(create|update|delete|reorder|move)$/.test(message.op)) marks.renew(call);
  if (VAULT_CHANGES.has(message.op)) announce("vault");
  else if (AV_CHANGES.has(message.op)) announce("quarantine");
  else if (message.op === "archive_remove") announce("archive");
  else if (BOOK_CHANGES.has(message.op)) {
    announce("books", { by: message.op, id: message.id });
    if (message.op === "book_remove") {
      announce("data"); // it was in folders too
      await reading.forget(message.id);
    }
  }
  else if (MEDIA_CHANGES.has(message.op)) {
    announce("media", { by: message.op, ids: message.ids });
    if (message.op === "media_forget") announce("data"); // it was in folders too
  }
  else if (FLASH_CHANGES.has(message.op)) announce("flash");
  else if (message.op === "event_change") { announce("calendar"); remind.look(); }
  else if (message.op === "mac_save" || message.op === "mac_remove") announce("calendar");
  else if (/^memory_watch_(add|edit|remove|restore)$/.test(message.op)) await watch.arm();
  else if (/^memory_(forget|rule|wipe)$/.test(message.op)) await memory.erased();
  else if (!READ_ONLY.has(message.op) && !/^(vault|av|file|book|flash|event|mac|stat|backup|media|memory|table)_/.test(message.op)) announce("data", { from, by: message.op });
  return result;
}

/** Tells open fnq pages to refresh. Nobody listening is fine. */
function announce(event, more = {}) {
  address?.forget();
  chrome.runtime.sendMessage({ event, ...more }).catch(() => {});
}
folders.onSwitch(() => announce("folder"));
modes.onModes(() => announce("window"));
columns.onColumns(() => announce("window"));
onNotice((event, message) => {
  if (event === "vault") { announce("vault-locked"); login.check(); }
  if (event === "books") announce("books", { work: message.work });
  if (event === "flash") announce("flash", { by: "agent" });
  if (event === "calendar") announce("calendar");
  if (event === "backup") announce("backup", { signin: message.signin });
  // The page with the flashcards plays its own sentences. Their numbers are the upper half.
  if (event === "voice_sound" && message.ticket >= 2 ** 31) announce("card_sound", { ticket: message.ticket, pcm: message.pcm });
  else if (event === "voice_sound") reading.sound(message);
  if (event === "voice_models") reading.modelsChanged().catch((e) => console.warn("fnq:", e.code, e.message));
});

/** The board that was open last. Inside a folder it is one of the folder's boards. */
async function currentBoard(windowId) {
  const folder = await folders.active(windowId);
  const key = folder ? `boardIn:${folder}` : "board";
  const last = (await chrome.storage.local.get(key))[key];
  const board = last && last !== folder && (await call({ op: "board_list" })).boards.find((b) => b.id === last && (!folder || b.folder === folder));
  if (board || !folder) return board || null;
  return (await call({ op: "folder_list" })).find((f) => f.id === folder) ?? null;
}

async function openBoard(windowId, board) {
  if (board === undefined) board = (await currentBoard(windowId))?.id ?? null;
  const url = new URL(chrome.runtime.getURL("board.html"));
  if (board) url.searchParams.set("folder", board);
  const base = chrome.runtime.getURL("board.html");
  const tabs = await tabsOf(windowId);
  const open = tabs.find((tab) => tab.url?.startsWith(base) && (new URL(tab.url).searchParams.get("folder") ?? null) === board);
  const page = tabs.find((tab) => tab.active);
  // Next to the page one can take notes while reading. A board that stands there already may change to this one.
  const gives = (tab) => tab.url.startsWith(base);
  if (isPage(page) && await openBeside({ page, url: url.href, open, tabs, gives }).catch((e) => console.warn("fnq:", e.message))) return;
  if (open) await chrome.tabs.update(open.id, { active: true });
  else await chrome.tabs.create({ windowId, url: url.href });
}

/** Shows a book in the tab that has it already, or else in a new one. A new tab page gives its place to the book. */
async function openBook({ id, at }, sender) {
  const tabs = (await chrome.tabs.query({})).map((tab) => ({ ...tab, url: tab.pendingUrl || tab.url }));
  const open = tabs.find((tab) => bookAt(tab.url)?.id === id);
  const url = bookUrl(id, at);
  if (!open) {
    if (sender.url === chrome.runtime.getURL("newtab.html")) await chrome.tabs.update(sender.tab.id, { url });
    else await chrome.tabs.create({ url, ...(sender.tab ? { windowId: sender.tab.windowId, index: sender.tab.index + 1 } : {}) });
    return;
  }
  await chrome.tabs.update(open.id, { active: true });
  await chrome.windows.update(open.windowId, { focused: true });
  if (!at) return;
  // A page that sleeps or is still loading does not answer.
  if (!await chrome.runtime.sendMessage({ book: id, at }).catch(() => false)) await chrome.tabs.update(open.id, { url });
}

/** The same for a film, a song or a photo. */
async function openMedia({ id, at = null, name = null }, sender) {
  const tabs = (await chrome.tabs.query({})).map((tab) => ({ ...tab, url: tab.pendingUrl || tab.url }));
  const open = tabs.find((tab) => mediaAt(tab.url)?.id === id);
  const url = mediaUrl(id, { at, name });
  if (!open) {
    if (sender.url === chrome.runtime.getURL("newtab.html")) await chrome.tabs.update(sender.tab.id, { url });
    else await chrome.tabs.create({ url, ...(sender.tab ? { windowId: sender.tab.windowId, index: sender.tab.index + 1 } : {}) });
    return;
  }
  await chrome.tabs.update(open.id, { active: true });
  await chrome.windows.update(open.windowId, { focused: true });
  if (at == null && !name) return;
  if (!await chrome.runtime.sendMessage({ media: id, at, name }).catch(() => false)) await chrome.tabs.update(open.id, { url });
}

/** Puts a quote from a book on the current board. */
const quoteBook = (windowId, { id, at, title, place, quote, color }) =>
  addCard(windowId, { title: "", body: "", color: color ?? null, source: { url: bookUrl(id, at), title: `${title}, ${place}`.slice(0, 300), quote } });

async function copyPage(tabId) {
  let result;
  try {
    const { url } = await chrome.tabs.get(tabId);
    if (url?.startsWith(chrome.runtime.getURL("board.html"))) result = await chrome.runtime.sendMessage({ outline: tabId });
    else [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: extractPage });
  } catch (e) {
    throw Object.assign(new Error(e.message), { code: "page_unreadable" });
  }
  if (!result?.text) throw Object.assign(new Error("empty page"), { code: "page_empty" });
  await writeClipboard(result.text);
  return { characters: result.text.length };
}

/* ---------- antivirus ---------- */

const AV_CHANGES = new Set(["av_restore", "av_erase"]);
// Asked for at once, before a new download can add itself.
if (has("antivirus")) checks.unfinished().then((left) => left.forEach(checkFile));

async function checkDownload(downloadId) {
  const [file] = await chrome.downloads.search({ id: downloadId });
  if (!file?.filename || file.exists === false) return;
  const check = { id: crypto.randomUUID(), path: file.filename, when: Date.now() };
  await checks.begin(check);
  return checkFile(check);
}

async function checkFile({ id, path, when, giveUp }) {
  const name = path.split("/").at(-1);
  await checks.add({ id, name, when });
  let result = { verdict: "unchecked", reason: "crashed" };
  try {
    if (!giveUp) result = await call({ op: "av_check_download", path });
  } catch (e) {
    // Without an answer the file must not look checked.
    result = { verdict: "unchecked", reason: e.code === "not_found" ? "unreadable" : "host" };
  }
  await checks.update(id, result);
  await checks.finish(id);
  if (result.moved) announce("quarantine");
  if (result.verdict === "match") blocked.count("files");
  if (result.verdict !== "clean") warn({ name, ...result });
  return result.verdict;
}

function warn({ verdict, name, rule, reason, moved }) {
  const text = verdict === "unchecked" ? t("avUnchecked", t(`reason_${reason}`) || t("reason_crashed"))
    : verdict === "suspicious" ? (rule === "DISGUISED" ? t("avDisguised") : t("avSuspicious", rule))
    : `${t("avMatch", rule)}. ${t(moved ? "avMoved" : "avNotMoved")}`;
  // A file that could not be checked is no emergency, so it makes no sound.
  chrome.notifications.create({ type: "basic", iconUrl: "icons/fnq-128.png", title: name, message: text, priority: verdict === "unchecked" ? 0 : 2, silent: verdict === "unchecked" });
}
chrome.notifications.onClicked.addListener((id) => {
  if (/^(calendar|watch) /.test(id) || id === "replay" || id === "backup") return; // these open their own pages: a day, a watched page, repeated steps, the backups
  chrome.notifications.clear(id);
  chrome.tabs.create({ url: chrome.runtime.getURL("antivirus.html") });
});
chrome.downloads.onChanged.addListener((change) => {
  if (change.state?.current === "complete" && has("antivirus")) {
    checkDownload(change.id).then((verdict) => pdf.downloaded(change.id, verdict)).catch((e) => console.warn("fnq:", e.code, e.message));
  }
});

async function checkPicked(what) {
  const result = await call({ op: what === "folder" ? "av_check_folder" : "av_check_file" });
  if (!result.cancelled) await checks.add({ id: crypto.randomUUID(), when: Date.now(), ...result });
}

async function moveAway(id, check) {
  await call({ op: "av_quarantine", check });
  await checks.update(id, { moved: true, check: null, move_error: null });
  announce("quarantine");
}

/* ---------- tabs ---------- */

archive.schedule();
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === "archive" && await archive.sweep().catch((e) => console.warn("fnq:", e.code, e.message))) announce("archive");
});

async function archiveDays(set) {
  if (set !== undefined) await archive.setDays(set);
  return archive.days();
}

/** Shows a link in a small window over the current one. */
async function peek(url, windowId) {
  const { left, top, width, height } = await chrome.windows.get(windowId);
  const size = { width: Math.round(Math.min(1000, width * .75)), height: Math.round(height * .8) };
  const place = { left: Math.round(left + (width - size.width) / 2), top: Math.round(top + (height - size.height) / 2) };
  // The browser refuses places that are mostly off the screen, and then picks its own.
  await chrome.windows.create({ type: "popup", url, ...size, ...place }).catch(() => chrome.windows.create({ type: "popup", url }));
}

/** The panel would take most of a narrow window, so it closes. The menu of any page brings the tabs back. */
async function putColumns({ windowId, tabs, area }) {
  await columns.arrange(windowId, tabs, area);
  await chrome.sidePanel.close?.({ windowId }).catch(() => {}); // it may be closed already
}

/** Opens the window switcher, or moves its selection if it is open already. */
async function openSwitcher(windowId) {
  const base = chrome.runtime.getURL("windows.html");
  if ((await chrome.tabs.query({ windowType: "popup" })).some((tab) => tab.url?.startsWith(base))) return announce("next-window");
  await openSmall(`windows.html?from=${windowId}`, windowId, { width: 440, height: 420 });
}

/** Opens one of fnq's pages in a small window over another one. */
async function openSmall(page, windowId, size) {
  const { left, top, width, height } = await chrome.windows.get(windowId);
  const place = { left: Math.round(left + (width - size.width) / 2), top: Math.round(top + Math.max(0, height - size.height) / 3) };
  const popup = { type: "popup", url: chrome.runtime.getURL(page), focused: true };
  await chrome.windows.create({ ...popup, ...size, ...place }).catch(() => chrome.windows.create({ ...popup, ...size }));
}

/** Goes back to the tab that was in front before this one. */
async function recentTab(windowId) {
  const tabs = await chrome.tabs.query({ windowId, active: false });
  const last = tabs.reduce((a, b) => ((b.lastAccessed ?? 0) > (a?.lastAccessed ?? 0) ? b : a), null);
  if (last) await chrome.tabs.update(last.id, { active: true });
}

/** Fills a login, or its code, that the person picked. The host decides whether the site may have it. */
async function fill(tabId, id, { document, code = false } = {}) {
  const coded = (code) => Object.assign(new Error(code), { code });
  const target = document ? { tabId, documentIds: [document] } : { tabId };
  const func = code ? fillCode : fillLogin;
  let seen;
  try {
    await chrome.scripting.executeScript({ target, files: ["login-fields.js"] });
    [seen] = await chrome.scripting.executeScript({ target, func });
  } catch { throw coded("page_unreadable"); }
  if (!seen.result.found) throw coded("no_form");
  const { origin } = seen.result;
  const found = await call({ op: code ? "vault_fill_code" : "vault_fill", id, origin });
  if (!code) agents.hide(found.password);
  try {
    // Naming the document means a page that navigated away meanwhile gets nothing.
    await chrome.scripting.executeScript({ target: { tabId, documentIds: [seen.documentId] }, func, args: [code ? found.code : found] });
  } catch { throw coded("page_unreadable"); }
  if (code) return;
  replay.filled(tabId).catch((e) => console.warn("fnq:", e.message));
  await login.filled(tabId, id, origin).catch((e) => console.warn("fnq:", e.code, e.message));
}

let offscreen;
/** A service worker has neither a clipboard nor sound, so a hidden fnq page does both. */
async function hiddenPage() {
  offscreen ??= chrome.offscreen
    .createDocument({ url: "offscreen.html", reasons: ["CLIPBOARD", "AUDIO_PLAYBACK"], justification: "Copy page text and read aloud" })
    .catch((e) => { if (!/single offscreen/i.test(e.message)) throw e; })
    // The browser may close the page later, so the next one who needs it asks again.
    .finally(() => { offscreen = undefined; });
  await offscreen;
}
reading.setUp({ openPage: hiddenPage, announce(event) { announce(event); mini.changed(); }, begins: () => oneSound.begin().catch((e) => console.warn("fnq:", e.message)) });
oneSound.start({ aloud: reading.aloud, pause: () => reading.control({ order: "pause" }) });
let sign = ""; // on the button of fnq, while a book sounds
mediaNow.start({ changed() { announce("reading"); mini.changed(); } });
mini.start({ control: mediaNow.over(reading.control), room: mediaNow.room(reading.control), open: async ({ id }, sender) => (await mediaNow.tabOf(id) ? openMedia({ id }, sender) : openBook({ id }, sender)), cover: async (id) => call({ op: await mediaNow.tabOf(id) ? "media_cover" : "book_cover", id }), sign: (on) => { sign = on ? "♪" : ""; showSign(); } });

async function writeClipboard(text) {
  await hiddenPage();
  const done = await chrome.runtime.sendMessage({ copy: text });
  if (!done) throw Object.assign(new Error("copy failed"), { code: "copy_failed" });
}

const saveQuote = (info, tab) =>
  addCard(tab.windowId, {
    title: tab.title || "", body: "",
    source: { url: info.pageUrl, title: tab.title || info.pageUrl, quote: info.selectionText },
  });

/** Puts a card under the others on a board. */
async function putCard(folder, card) {
  const y = (await cardsOf(call, folder)).reduce((low, c) => Math.max(low, c.y + Math.max(160, c.h ?? 0) + 60), 0);
  return request({ op: "card_create", folder, parent: null, x: 0, y, color: null, ...card });
}
/** The same on the current board. Returns the name of that board. */
async function addCard(windowId, card) {
  const board = await currentBoard(windowId);
  await putCard(board?.id ?? null, card);
  return { board: board?.name ?? null };
}

const addNote = (windowId, text) => addCard(windowId, { ...noteOf(text), source: null });

/** Adds the open tabs of a folder to its permanent items. */
async function keepTabs(folder, windowId) {
  const tabs = (await folders.tabsOf(folder, windowId)).filter((tab) => /^https?:/.test(tab.url ?? ""));
  if (!tabs.length) return { tabs: 0, added: 0 };
  const before = (await call({ op: "folder_list" })).find((f) => f.id === folder).items.length;
  const { items } = await request({ op: "item_add_sites", folder, sites: tabs.map((tab) => ({ title: (tab.title ?? "").slice(0, 200), url: tab.url })) });
  return { tabs: tabs.length, added: items.length - before };
}

/** Tells on fnq's button that a book sounds. */
async function showSign() {
  if (sign) await chrome.action.setBadgeBackgroundColor({ color: "#5b6fe0" });
  await chrome.action.setBadgeText({ text: sign });
}

/** Feedback for actions that have no window of their own. */
async function badge(work) {
  let ok = true;
  try { await work; } catch (e) { ok = false; console.warn("fnq:", e.code, e.message); }
  await chrome.action.setBadgeBackgroundColor({ color: ok ? "#2f9e6b" : "#c9342f" });
  await chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  setTimeout(showSign, 1800);
}

const actions = {
  host: (m, sender) => request(m.request, sender.tab?.id),
  switch: (m) => folders.switchTo(m.folder, m.windowId),
  space: (m, sender) => folders.openPage(m.folder, m.windowId, sender.url === chrome.runtime.getURL("newtab.html") ? sender.tab : null, m.spare),
  go_home: (m) => folders.goHome(m.windowId),
  folder_tabs: async (m) => (await folders.tabsOf(m.folder, m.windowId)).filter((tab) => !folders.isPage(tab)),
  open_in: (m) => folders.openIn(m.folder, m.windowId, m.urls),
  move_tabs: (m) => folders.moveTabs(m.tabs, m.folder, m.windowId),
  active: (m) => folders.active(m.windowId),
  board: (m) => openBoard(m.windowId, m.board),
  chat: (m) => openChat(m.windowId, m.chat),
  book: openBook,
  book_quote: (m) => quoteBook(m.windowId, m),
  media: openMedia,
  media_card: (m) => addCard(m.windowId, m.card),
  media_now: (m, sender) => mediaNow.tell(m.state, sender.tab?.id),
  listen: reading.listen,
  mini: () => mini.state(),
  mini_turn: (m) => mini.turn(m.on),
  mini_panel: (m) => mini.panel(m.windowId, m.seen),
  keep_tabs: (m) => keepTabs(m.folder, m.windowId),
  sleep: (m) => folders.sleep(m.folder, m.windowId, m.stay),
  note: (m) => addNote(m.windowId, m.text),
  card_add: (m) => putCard(m.folder, m.card),
  task_put: (m) => putTask(request, t, m.task, m.line),
  sticker_add: (m) => addSticker(request, t, m.fields),
  copy: (m) => copyPage(m.tabId),
  fill: (m) => fill(m.tabId, m.id),
  window: async (m) => ({ ...await modes.look(m.windowId), columns: await columns.on(m.windowId) }),
  columns: (m) => putColumns(m),
  gather: (m) => columns.gather(m.windowId),
  modes: (m) => modes.change(m.windowId, m.change),
  rename: (m) => modes.rename(m.windowId, m.name),
  sets: () => modes.sets(),
  set_save: (m) => modes.saveSet(m.name, m.modes),
  set_remove: (m) => modes.removeSet(m.id),
  windows: () => modes.list(),
  focus: (m) => modes.focus(m.windowId),
  switcher: (m) => openSwitcher(m.windowId),
  archive_days: (m) => archiveDays(m.set),
  av_check: (m) => checkPicked(m.what),
  av_quarantine: (m) => moveAway(m.id, m.check),
  av_seen: (m) => checks.markSeen(m.ids),
  blocked_turn: (m) => blocked.turn(m.on),
  blocked_clear: async () => { await stats.clearBlocked(); announce("stats"); },
  stats_hand: () => stats.handOver(),
  stats_clear: async (m) => { await stats.clear(m.from, m.until); announce("stats"); },
  helper: () => helper.state(),
  helper_turn: (m) => helper.turn(m.on),
  helper_show: (m) => helper.show(m.site),
  eyes: () => eyes.state(),
  eyes_turn: (m) => eyes.turn(m.on),
  eyes_show: (m) => eyes.show(m.site),
  eyes_save: (m) => eyes.save(m.use, m.look),
  eyes_use: (m) => eyes.use(m.use),
  clear_close: (m, sender) => closeText(sender.tab),
  read_text: (m) => reading.read(m.text),
  pdf: (m) => pdf.state(m.sure),
  pdf_turn: (m) => pdf.turn(m.on),
  upload: () => upload.state(),
  upload_turn: (m) => upload.turn(m.on),
  upload_show: (m) => upload.show(m.site),
  table: () => table.state(),
  table_turn: (m) => table.turn(m.on),
  table_open: async (m) => tables.open(await chrome.tabs.get(m.tabId)),
  table_forget: (m) => tables.forgetSite(m.site),
  login: () => login.state(),
  login_turn: (m) => login.turn(m.on),
  login_show: (m) => login.allow(m.site),
  login_look: (m) => login.look(m.tab, m.offer),
  login_unlock: (m) => login.unlock(m.tab),
  login_pick: (m) => login.pick(m.tab, m.id),
  login_keep: (m) => login.keep(m.tab, m.offer, m.login, m.username),
  login_drop: (m) => login.drop(m.tab, m.offer),
  login_never: (m) => login.never(m.tab, m.offer),
  video: () => video.state(),
  video_turn: (m) => video.turn(m.on),
  watch_pick: async (m) => watch.pick(await chrome.tabs.get(m.tabId)),
  watch_now: (m) => watch.lookNow(m.id),
  watch_open: (m) => watch.openPage(m.url),
  memory: () => memory.state(),
  memory_turn: (m) => memory.turn(m.on),
  memory_page: (m) => memory.pageState(m.tabId),
  memory_show: (m) => memory.show(m.tabId, m.go),
  memory_hide: (m) => memory.hide(m.tabId),
  agents: () => agents.state(),
  agents_turn: (m) => agents.turn(m.on),
  agent_answer: (m) => agents.answer(m.id, m.answer),
  agent_grant: (m) => agents.setGrant(m.who, m.mode),
  reading: (m) => reading.control(m),
  backup_run: () => backup.run(true),
  backup_restore: () => backup.restore(),
  backup_restart: () => updates.reload(),
  update_ready: () => updates.ready(),
  update: () => updates.update(),
  ...masks.actions,
  ...replay.actions,
  ...reshape.actions,
};

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const own = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(""));
  if (!own || !Object.hasOwn(actions, message.action ?? "")) return;
  actions[message.action](message, sender).then(
    (ok) => respond({ ok: ok ?? null }),
    (e) => respond({ error: { code: e.code ?? "unknown", message: e.message } }),
  );
  return true;
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  const windowId = tab?.windowId ?? (await chrome.windows.getLastFocused()).id;
  if (command === "next-folder") badgeOnError(folders.step(1, windowId));
  if (command === "previous-folder") badgeOnError(folders.step(-1, windowId));
  if (command === "board") badgeOnError(openBoard(windowId));
  if (command === "chat") badgeOnError(openChat(windowId));
  if (command === "recent-tab") badgeOnError(recentTab(windowId));
  if (command === "login-fill" && tab) badgeOnError(login.fromKey(tab));
  if (command === "windows") badgeOnError(openSwitcher(windowId));
  if (command === "copy-page" && tab) badge(copyPage(tab.id));
  if (command === "read-aloud" && tab && has("voice")) readAloud(tab);
  if (command === "clear" && tab) badgeOnError(clearPage(tab));
  if (command === "eyes-site" && tab) badgeOnError(eyes.turnSite(tab.url));
  if (command === "table" && tab) badgeOnError(tables.open(tab));
  if (command === "reshape" && tab) badgeOnError(reshape.point(tab));
});
const badgeOnError = (work) => work.catch((e) => badge(Promise.reject(e)));

/** Only FnQ has this: its engine asks what fnq finds for the address bar. Elsewhere the event is missing. */
const address = chrome.omnibox?.onActionExecuted && addressBar({
  call, language: chrome.i18n.getUILanguage().startsWith("ru") ? "ru" : "en",
  async place() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const windowId = tab?.windowId ?? (await chrome.windows.getLastFocused()).id;
    return { tab, windowId, folder: await folders.active(windowId) };
  },
  tabs: async () => (await chrome.tabs.query({})).filter((tab) => !tab.incognito),
  history: (text) => chrome.history.search({ text, startTime: 0, maxResults: 40 }),
  actions: [
    { id: "board", title: t("openBoard"), run: ({ windowId }) => openBoard(windowId) },
    { id: "read", title: t("readAloud"), run: ({ tab }) => readAloud(tab), needs: "voice" },
    { id: "copy", title: t("copyPage"), run: ({ tab }) => copyPage(tab.id) },
    { id: "windows", title: t("openWindows"), run: ({ windowId }) => openSwitcher(windowId) },
    { id: "chat", title: t("openChat"), words: "ChatGPT Codex Gemini", run: ({ windowId }) => openChat(windowId) },
    ...[["agents", "agents.html", "agents"], ["stats", "stats.html"], ["flashcards", "flash.html"], ["planetarium", "planetarium.html"]]
      .map(([name, page, needs]) => ({ id: name, title: t(name), needs, run: ({ windowId }) => chrome.tabs.create({ windowId, url: chrome.runtime.getURL(page) }) })),
    { id: "history", title: t("history"), run: ({ windowId }) => chrome.tabs.create({ windowId, url: "chrome://history" }) },
  ].filter(({ needs }) => !needs || has(needs)),
  open: opener({
    call, request, copy: writeClipboard, folder: folders.switchTo, board: openBoard,
    book: (id) => openBook({ id }, {}), media: (id) => openMedia({ id }, {}),
  }),
});
if (address) {
  chrome.omnibox.onInputChanged.addListener(address.changed);
  chrome.omnibox.onActionExecuted.addListener((chosen) => badgeOnError(address.chosen(chosen)));
}

chrome.action.onClicked.addListener((tab) => chrome.sidePanel.open({ windowId: tab.windowId }));

/** The panel opens first: the browser allows that only at the moment of the click. */
function readAloud(tab, info) {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => console.warn("fnq:", e.message));
  badgeOnError(reading.readSelection(tab, info));
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: "copy-page", title: t("copyPage"), contexts: ["page"] });
  chrome.contextMenus.create({ id: "peek", title: t("peek"), contexts: ["link"], targetUrlPatterns: ["http://*/*", "https://*/*"] });
  chrome.contextMenus.create({ id: "save-quote", title: t("saveQuote"), contexts: ["selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  watch.addMenu();
  chrome.contextMenus.create({ id: "table", title: t("tableMenu"), contexts: ["page", "link", "image", "selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  chrome.contextMenus.create({ id: "columns", title: t("columnsMenu"), contexts: ["page", "link", "image", "video", "selection"] });
  chrome.contextMenus.create({ id: "clear", title: t("clearMenu"), contexts: ["page"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  chrome.contextMenus.create({ id: "eyes-site", title: t("eyesMenu"), contexts: ["page"], documentUrlPatterns: ["http://*/*", "https://*/*"], visible: (await eyes.state()).on });
  chrome.contextMenus.create({ id: "reshape", title: t("reshapeMenu"), contexts: ["page", "link", "image", "video", "selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  chrome.contextMenus.create({ id: "gather", title: t("columnsGather"), contexts: ["all"], visible: false });
  chrome.contextMenus.create(replay.MENU);
  // The voices need the graphics part of an Apple silicon Mac.
  if (has("voice") && (await chrome.runtime.getPlatformInfo()).arch.startsWith("arm")) chrome.contextMenus.create({ id: "read-aloud", title: t("readAloud"), contexts: ["selection"] });
  await marks.renew(call);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (marks.folderIn(info)) badge(marks.mark(request, marks.folderIn(info), tab));
  if (/^mask-link /.test(info.menuItemId)) badgeOnError(masks.fromMenu(info, tab));
  if (info.menuItemId === "peek") badgeOnError(peek(info.linkUrl, tab.windowId));
  if (info.menuItemId === "columns") badgeOnError(openSmall(`columns.html?window=${tab.windowId}`, tab.windowId, { width: 500, height: 640 }));
  if (info.menuItemId === "gather") badgeOnError(columns.gather(tab.windowId));
  if (info.menuItemId === "clear") badgeOnError(clearPage(tab));
  if (info.menuItemId === "eyes-site") badgeOnError(eyes.turnSite(tab.url));
  if (info.menuItemId === "table") badgeOnError(tables.open(tab));
  if (info.menuItemId === "copy-page") badge(copyPage(tab.id));
  if (info.menuItemId === "reshape") badgeOnError(reshape.point(tab));
  if (info.menuItemId === "save-quote") badge(saveQuote(info, tab));
  if (info.menuItemId === "read-aloud") readAloud(tab, info);
});

masks.start({ announce });

/* ---------- the owner's own agents ---------- */

if (has("agents")) agents.start({ request, fill, switchTo: folders.switchTo });
// Without this the worker would not wake up with the browser. Agents would find nobody, and new files would wait.
chrome.runtime.onStartup.addListener(() => { marks.renew(call); });
// After an update: what is new in it, once. A browser that loads fnq anew says "installed" at every start, and never "startup".
chrome.runtime.onInstalled.addListener(news.begin);
chrome.runtime.onStartup.addListener(news.begin);
news.begin();

/* ---------- the sign next to selected text ---------- */

/** Into the language of fnq, and a text that is in it already into the other one. macOS does it, on this Mac. */
function translate(op, text) {
  const russian = chrome.i18n.getUILanguage().startsWith("ru");
  return call({ op, text, to: russian ? "ru" : "en", other: russian ? "en" : "ru" });
}

helper.start({
  read: (text, { tab, frameId }) => { readAloud(tab, { frameId, selectionText: text }); },
  boards: async (_, { tab }) => ({ boards: await boardsToPick(call, t, (await currentBoard(tab.windowId))?.id ?? null) }),
  board: async (text, { tab }, to) => {
    const board = (await boardsToPick(call, t, null)).find((b) => b.id === to);
    if (!board) throw Object.assign(new Error("no such board"), { code: "not_found" });
    await putCard(board.id, { title: tab.title || "", body: "", source: { url: tab.url, title: tab.title || tab.url, quote: text } });
    await remember(board.id);
    return { board: board.id === null ? null : board.name };
  },
  task: async (text) => { await putTask(request, t, null, taskLine(text)); },
  sticker: async (text) => { await addSticker(request, t, noteOf(text)); },
  translate: (text) => translate("translate_text", text),
  languages: (text) => translate("translate_prepare", text),
  speak: (text, { tab }) => { readAloud(tab, { given: text }); },
  copy: writeClipboard,
  // The new tab takes the text from here, so that it is in no address and no history.
  find: async (text, { tab }) => { await chrome.storage.session.set({ find: text }); await chrome.tabs.create({ windowId: tab.windowId, index: tab.index + 1, url: chrome.runtime.getURL("newtab.html") }); },
});

/* ---------- clear sight ---------- */

/** The same key opens the text of a page and closes it again. */
const clearPage = (tab) => (tab.url?.startsWith(chrome.runtime.getURL("clear.html")) ? closeText(tab) : showText(tab, extractPage));
eyes.start({ clear: clearPage });
eyes.onChange(async () => chrome.contextMenus.update("eyes-site", { visible: (await eyes.state()).on }).catch(() => {}));
chrome.tabs.onRemoved.addListener(forgetText);
// The setup page works for the film of new people. It goes after its last answer, and when nobody watches the film any more.
chrome.tabs.onUpdated.addListener(async (id, { url }) => {
  const [, answer] = /^chrome:\/\/setup\/?#fnq-(found|done|end)=/.exec(url ?? "") ?? [];
  if (answer === "end" || (answer && !(await chrome.tabs.query({ url: chrome.runtime.getURL("welcome.html") })).length)) chrome.tabs.remove(id).catch(() => {});
});

/* ---------- live tables ---------- */

const tables = table.start({
  ask: call, announce, clip: writeClipboard,
  boards: async (tab) => boardsToPick(call, t, (await currentBoard(tab.windowId))?.id ?? null),
  card: async (to, card) => {
    const board = (await boardsToPick(call, t, null)).find((b) => b.id === to);
    if (!board) throw Object.assign(new Error("no such board"), { code: "not_found" });
    await putCard(board.id, card);
    await remember(board.id);
    return { board: board.id === null ? null : board.name };
  },
});

login.start({ request, fill, small: openSmall, badge });
if (has("upload")) upload.start();
blocked.start();
video.start();
updates.start();
remind.start(call);
backup.start(call, updates.reload);
stats.start();
watch.start({ ask: call, announce, failed: badgeOnError });
memory.start({ ask: call, announce });
replay.start(call);
reshape.start(announce);
