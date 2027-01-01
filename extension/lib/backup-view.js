/** Backups in the settings of fnq: where they go, how often, and the way back. Every step that asks for something has a window of its own. */
import { attempt, el, explain, host, icon, onEvent, send, t, toast } from "./ui.js";
import { has, message } from "./system.js";

const PLACES = ["folder", "icloud", "drive"].filter(has);
const CONSOLE = "https://console.cloud.google.com/auth/clients";
const API = "https://console.cloud.google.com/apis/library/drive.googleapis.com";
const AUDIENCE = "https://console.cloud.google.com/auth/audience";

const root = el("section", { data: { part: "backup" } });
const step = document.querySelector("#backup-step");
let state;

const reason = (code) => message(`error_${code}`) || t("backupLateUnknown");
const day = (ms) => new Date(ms).toDateString();
export function time(ms) {
  const language = chrome.i18n.getUILanguage();
  const clock = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(ms);
  if (day(ms) === day(Date.now())) return t("backupToday", clock);
  return `${new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric" }).format(ms)}, ${clock}`;
}
const change = (fields) => attempt(async () => { try { await ask("backup_set", fields); } finally { draw(); } });
const button = (text, run, more = "") => el("button", { type: "button", class: `button ${more}`, onclick: attempt(run) }, t(text));

function tick(text, on, run, more = {}) {
  return el("label", { class: "tick" }, el("input", { type: "checkbox", checked: on, onchange: run, ...more }), el("span", {}, text));
}

/* ---------- the section ---------- */

const pick = () => ask("backup_pick");

const NOTES = {
  folder: ({ path, same_disk: same, cloud }) => [path && el("span", { class: "path", title: path }, path), cloud ? t("backupFolderCloud") : same && t("backupSameDisk")],
  icloud: () => [],
  drive: ({ account }) => [account],
};
function place(key) {
  const it = state[key];
  const first = key === "folder" ? !it.path : key === "drive" && !it.signed;
  const turn = (e) => {
    if (!e.target.checked || !first) return change({ place: key, used: e.target.checked })();
    // Without a folder or a sign-in there is nothing to turn on yet.
    e.target.checked = false;
    return attempt(key === "folder" ? pick : connect)();
  };
  const notes = [...NOTES[key](it), it.on && it.last > 0 && t("backupLast", time(it.last))].filter(Boolean);
  return el("div", { class: "place", data: { place: key } },
    el("div", { class: "line" }, tick(t(`backup_${key}`), it.on && !first, turn),
      key === "folder" ? button("backupChoose", pick) : null,
      key === "drive" ? (it.signed ? button("backupSignout", () => ask("backup_drive_signout")) : button("backupConnect", connect)) : null),
    ...notes.map((note) => el("p", { class: "muted small" }, note)),
    it.on && it.error ? el("p", { class: "problem small", role: "status" }, reason(it.error)) : null);
}

function status() {
  const { work } = state;
  if (work) return t(work.back ? "backupComing" : "backupGoing", work.done, work.all || "…");
  const last = Math.max(...PLACES.filter((key) => state[key].on).map((key) => state[key].last), 0);
  if (!PLACES.some((key) => state[key].on)) return t("backupNowhere");
  return last ? t("backupLast", time(last)) : t("backupNone");
}

function number(name) {
  return el("label", {}, el("input", { type: "number", min: "0", max: "99", required: true, value: state.keep[name], onchange: (e) => {
    if (!e.target.reportValidity()) return;
    change({ keep: { ...state.keep, [name]: Number(e.target.value) } })();
  } }), ` ${t(`backup_${name}`)}`);
}

function draw() {
  if (!state) return;
  const { on, closed, waiting } = state;
  const turn = attempt(async () => {
    if (!on && (!state.has_code || state.code_changed)) return askCode();
    await ask("backup_set", { on: !on });
  });
  const back = button("backupRestore", askPlace);
  const head = el("header", {}, el("h3", {}, t("backupTitle")),
    closed ? null : el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(on), "aria-label": t("backupTitle"), onclick: turn }));
  if (waiting) root.replaceChildren(head, el("p", { class: "problem", role: "status" }, t("backupWaiting")), button("backupRestart", () => send({ action: "backup_restart" })));
  else if (closed) root.replaceChildren(head, el("p", { class: "problem", role: "status" }, t("backupClosed")), back);
  else if (!on) root.replaceChildren(head, el("p", { class: "muted" }, t("backupAbout")), back);
  else root.replaceChildren(head, el("p", { class: "muted", role: "status" }, status()),
    ...(state.code_changed ? [el("p", { class: "problem" }, t("error_backup_code")), button("backupNewCode", askCode)] : []),
    el("div", { class: "places", role: "group", "aria-label": t("backupWhere") }, ...PLACES.map(place)),
    el("label", { class: "line" }, el("span", {}, t("backupWhen")), el("select", { onchange: (e) => change({ every: e.target.value })() },
      ...["day", "week", "hand"].map((v) => el("option", { value: v, selected: v === state.every }, t(`backup_every_${v}`))))),
    el("div", { class: "keep", role: "group", "aria-label": t("backupKeep") }, el("span", {}, t("backupKeep")), ...["days", "weeks", "months"].map(number)),
    ...(state.has_vault ? [el("div", { class: "keep", role: "group", "aria-label": t("backupVault") }, el("span", {}, t("backupVault")),
      tick(t("backupVaultNear"), state.vault_near, (e) => change({ vault_near: e.target.checked })()),
      has("drive") || state.folder.cloud ? tick(t("backupVaultCloud"), state.vault_cloud, (e) => change({ vault_cloud: e.target.checked })()) : null)] : []),
    el("div", { class: "row" }, el("button", { type: "button", class: "button main", disabled: Boolean(state.work) || !PLACES.some((key) => state[key].on), onclick: attempt(async () => { await send({ action: "backup_run" }); await load(); }) }, t("backupNow")), back));
}

/** The host answers in any order. Only the answer to the latest question tells how things are now. */
let asked = 0;
async function ask(op, fields) {
  const mine = ++asked;
  const next = await host(op, fields);
  if (mine === asked && !next.cancelled) state = next;
  draw();
  return next;
}
const load = () => ask("backup_state");

/* ---------- windows for single steps ---------- */

/** Fills the window and shows it. Closing it forgets whatever it held, above all a code. */
function open(title, ...inside) {
  step.replaceChildren(el("header", {}, el("h2", {}, t(title)), el("button", { type: "button", class: "square", "aria-label": t("close"), title: t("close"), onclick: () => step.close() }, icon("close"))), ...inside.filter(Boolean));
  if (!step.open) step.showModal();
}
step.addEventListener("close", () => step.replaceChildren());

const codeField = () => el("input", { name: "code", required: true, autocomplete: "off", spellcheck: false, "aria-label": t("codeTitle"), placeholder: "XXXX-XXXX-…" });
/** One click, one run: a second one waits until the first has ended. */
function form(label, run, ...fields) {
  const go = el("button", { class: "button main" }, t(label));
  return el("form", { onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    await attempt(run)(new FormData(e.target));
    go.disabled = false;
  } }, ...fields, el("div", { class: "row end" }, go));
}

async function askCode() {
  const repeat = () => open("backupCodeTitle", el("p", { class: "muted" }, t(state.has_vault ? "backupCodeVault" : "codeRepeatText")),
    form("done", async (data) => {
      await ask("backup_code", { code: data.get("code") });
      step.close();
    }, codeField()));
  if (state.has_vault) return repeat();
  const { code } = await host("backup_prepare");
  open("backupCodeTitle", el("p", {}, t("backupCodeNew")), el("p", { class: "code", "aria-label": code }, ...code.split("-").map((g) => el("span", {}, g))),
    el("div", { class: "row end" }, button("codeWritten", repeat, "main")));
}

const link = (url, text) => el("a", { href: url, target: "_blank", rel: "noreferrer" }, t(text));
async function connect() {
  const client = state.closed ? state.client : state.drive.client;
  const signin = async () => {
    const { url } = await host("backup_drive_signin", { done: t("backupSignedPage") });
    open("backup_drive", el("p", { role: "status" }, t("backupSigning")));
    await chrome.tabs.create({ url });
  };
  if (client) return signin();
  open("backup_drive", el("p", { class: "muted" }, t("backupDriveWhy")),
    el("ol", {}, el("li", {}, link(API, "backupDrive1")), el("li", {}, link(AUDIENCE, "backupDrive2")), el("li", {}, link(CONSOLE, "backupDrive3")), el("li", {}, t("backupDrive4"))),
    el("div", { class: "row end" }, button("backupDriveFile", async () => {
      if ((await ask("backup_drive_client")).cancelled) return;
      await signin();
    }, "main")));
}

/* ---------- the way back ---------- */

function askPlace() {
  if (PLACES.length === 1) return list(PLACES[0]);
  open("backupRestoreTitle", el("p", { class: "muted" }, t("backupFrom")),
    el("div", { class: "stack" }, ...PLACES.map((key) => el("button", { type: "button", class: "button wide", onclick: attempt(() => list(key)) }, t(`backup_${key}`)))));
}

async function list(key, picked = false) {
  if (key === "drive" && !(state.closed ? state.account : state.drive.signed)) return connect();
  const looking = el("p", { role: "status" }, t("backupLooking"));
  open("backupRestoreTitle", looking);
  let found;
  try { found = await host("backup_list", { place: key, pick: picked }); } catch (e) { found = { copies: [], problem: explain(e) }; }
  if (found.cancelled) return list(key);
  if (!step.contains(looking)) return; // closed meanwhile
  const other = key === "folder" ? button("backupOtherFolder", () => list(key, true)) : null;
  if (!found.copies.length) {
    open("backupRestoreTitle", el("p", { role: "status" }, found.problem ?? t("backupNoCopies")), el("div", { class: "row end" }, other, PLACES.length > 1 ? button("back", askPlace) : null));
    return;
  }
  const names = el("select", { name: "name", "aria-label": t("backupCopy") }, ...found.copies.map(({ name, made, mine }) => el("option", { value: name }, mine ? time(made) : t("backupOther", time(made)))));
  open("backupRestoreTitle", found.path ? el("p", { class: "muted small path", title: found.path }, found.path) : null,
    form("backupOpen", async (data) => confirm(await host("backup_open", { place: key, name: data.get("name"), code: data.get("code") })), names, codeField()),
    el("div", { class: "row" }, other, PLACES.length > 1 ? button("back", askPlace) : null));
}

function confirm({ made, summary: s }) {
  const inside = [["folders", s.folders], ["boards", s.boards], ["cards", s.cards], ["books", s.books], ["flashes", s.flashes]].map(([key, n]) => el("li", {}, t(`backup_has_${key}`, n)));
  open("backupRestoreTitle", el("p", {}, t("backupMade", time(made))), el("ul", { class: "inside" }, ...inside, el("li", {}, t(s.vault ? "backupHasVault" : "backupNoVault"))),
    el("p", { class: "muted" }, t("backupReplaces")),
    el("div", { class: "row end" }, button("cancel", () => step.close()), button("backupDoRestore", async () => {
      open("backupRestoreTitle", el("p", { id: "backup-progress", role: "status" }, t("backupComing", 0, "…")));
      try { await send({ action: "backup_restore" }); } catch (e) { step.close(); throw e; }
    }, "danger")));
}

/* ---------- */

/** The section fills itself only when somebody opens the settings: the new tab does not wait for it. */
export function section(dialog) {
  const visible = attempt(load);
  new MutationObserver(() => { if (dialog.open) visible(); }).observe(dialog, { attributeFilter: ["open"] });
  onEvent(async (event, { signin }) => {
    if (event !== "backup" || !(dialog.open || step.open)) return;
    await load().catch((e) => console.warn("fnq:", e.code, e.message));
    const progress = document.querySelector("#backup-progress");
    if (progress && state?.work) progress.textContent = status();
    if (!signin) return;
    if (step.open) step.close();
    toast(signin === "ok" ? t("backupSigned") : reason(signin));
  });
  // From a notification.
  if (location.hash === "#backup") {
    history.replaceState(null, "", location.pathname);
    queueMicrotask(() => { dialog.showModal(); root.scrollIntoView(); });
  }
  return root;
}
