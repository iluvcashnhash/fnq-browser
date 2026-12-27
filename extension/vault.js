import { attempt, el, explain, favicon, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { followNewTab } from "./lib/panel-page.js";
import { choosePassword, enterPassword } from "./lib/vault-password.js";

const $ = (s) => document.querySelector(s);
const view = $("#view");
const { id: windowId } = await chrome.windows.getCurrent();

const KINDS = {
  login: { label: "kindLogin", icon: "key", fields: [["username"], ["password", "secret"], ["sites", "sites"], ["otp", "secret"]] },
  card: { label: "kindCard", icon: "card", fields: [["holder"], ["number", "secret"], ["month"], ["year"]] },
  address: { label: "kindAddress", icon: "home", fields: ["name", "street", "city", "region", "postcode", "country", "phone", "email"].map((f) => [f]) },
};

let status = {};
let items = [];
let code = null; // a recovery code that is on screen right now
let replacing = false; // that code is meant to replace an older one
let choosing = false; // a password is on its way

/** Ignores repeated clicks while the first one is still at work. */
const once = (work) => {
  let busy = false;
  return attempt(async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try { await work(e); } finally { busy = false; }
  });
};

async function allItems() {
  const out = [];
  for (let offset = 0; offset !== null;) {
    const page = await host("vault_list", { offset });
    out.push(...page.items);
    offset = page.next;
  }
  return out;
}
let tab = null;
/** The window for signing in leads here, to a site that has no login yet. */
let add = new URLSearchParams(location.search).get("add");
$("#back").hidden = Boolean(add);

async function refresh() {
  try {
    status = await host("vault_status");
    items = status.unlocked ? await allItems() : [];
  } catch (e) {
    // Without the host nothing may stay open either.
    status = {};
    items = [];
    hideSecrets();
    $("#lock").hidden = $("#more").hidden = true;
    return view.replaceChildren(el("p", { class: "notice" }, explain(e)));
  }
  if (!status.unlocked) {
    hideSecrets();
    // The host forgot the new code when it locked, so nobody should write it down.
    if (code && status.exists) { code = null; if (replacing) toast(t("codeExpired")); }
  }
  $("#lock").hidden = $("#more").hidden = !status.unlocked;
  if (code) return; // the code, or the field to repeat it, stays on screen
  if (!status.unlocked) choosing = false;
  if (choosing) return;
  if (status.unlocked) {
    showItems();
    if (add) { const sites = [add]; add = null; await edit("login", null, { sites }); }
    return;
  }
  view.replaceChildren(status.exists ? locked() : welcome());
  view.querySelector("input[name=password]")?.focus();
}

function hideSecrets() {
  const draft = $("#item").open;
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  if (draft) toast(t("lostDraft")); // after closing, or it would vanish with the dialog
  $("#fields").replaceChildren(); // at once, not when the close event arrives
}

/* ---------- opening ---------- */

const start = (name, title, ...rest) => el("section", { class: "start" }, icon(name), el("h2", {}, t(title)), ...rest);

const welcome = () => start("lock", "vaultWelcome", el("p", { class: "muted" }, t("vaultWelcomeText")),
  el("button", { class: "button main", onclick: attempt(prepare) }, t("vaultCreate")));

async function prepare() {
  ({ code } = await host("vault_prepare"));
  replacing = status.exists;
  showCode();
}

function showCode() {
  const groups = code.split("-").map((g) => el("span", {}, g));
  view.replaceChildren(start("key", "codeTitle", el("p", {}, t("codeText")),
    el("p", { class: "code", "aria-label": code }, ...groups),
    el("button", { class: "button main", onclick: askCode }, t("codeWritten")),
    el("button", { class: "link", onclick: () => { code = null; refresh(); } }, t("cancel"))));
}

function askCode() {
  view.replaceChildren(start("key", "codeRepeat", el("p", { class: "muted" }, t("codeRepeatText")),
    codeForm("done", async (typed) => {
      const fresh = !status.exists;
      const answer = await host("vault_confirm", { code: typed });
      code = null;
      if (fresh && status.way === "password") return askPassword(true);
      await refresh();
      if (fresh && !answer.touch) toast(t("noTouch"));
      else if (!fresh) toast(t("codeChanged"));
    }),
    el("button", { class: "link", onclick: showCode }, t("codeShowAgain"))));
  view.querySelector("input").focus();
}

/** Asks for a password of the person's own. Without one the code opens the vault. */
async function askPassword(fresh) {
  choosing = true;
  await refresh();
  if (!choosing) return; // locked meanwhile
  const end = () => { choosing = false; return refresh(); };
  view.replaceChildren(start("lock", fresh || !status.password ? "vaultPasswordNew" : "vaultPasswordChange", el("p", { class: "muted" }, t("vaultPasswordText")),
    choosePassword(async () => { await end(); toast(t("vaultPasswordSaved")); }),
    el("button", { class: "link", onclick: attempt(end) }, t(fresh ? "vaultPasswordLater" : "cancel"))));
  view.querySelector("input").focus();
}

function codeForm(label, run) {
  return el("form", { class: "start", onsubmit: once((e) => run(new FormData(e.target).get("code"))) }, el("input", { name: "code", required: true, autocomplete: "off", spellcheck: false, "aria-label": t("codeTitle"), placeholder: "XXXX-XXXX-…" }),
  el("button", { class: "button main" }, t(label)));
}

function locked() {
  const byCode = () => {
    view.replaceChildren(start("key", "codeEnter", codeForm("unlock", async (typed) => {
      await host("vault_unlock_code", { code: typed });
      await refresh();
    }), status.touch || status.password ? el("button", { class: "link", onclick: refresh }, t("back")) : null));
    view.querySelector("input").focus();
  };
  return start("lock", "vaultLocked",
    status.touch ? el("button", { class: "button main", onclick: attempt(async () => {
      const { cancelled } = await host("vault_unlock");
      if (!cancelled) await refresh();
    }) }, t("unlockTouch")) : null,
    status.password ? enterPassword(refresh) : null,
    el("button", { class: status.touch || status.password ? "link" : "button main", onclick: byCode }, t("useCode")));
}

/* ---------- list ---------- */

const bare = (origin) => origin.replace("://www.", "://");
const here = () => (/^https?:/.test(tab?.url ?? "") ? new URL(tab.url).origin : null);
let query = "";
let risksOpen = false;

function showItems() {
  const search = el("input", { type: "search", value: query, placeholder: t("findPasswords"), "aria-label": t("findPasswords"), autocomplete: "off",
    oninput: (e) => { query = e.target.value; fillLists(); } });
  const add = el("div", { class: "row" }, ...Object.entries(KINDS).map(([kind, k]) =>
    el("button", { class: "button", onclick: () => edit(kind) }, icon("plus"), t(k.label))));
  view.replaceChildren(el("div", { id: "site" }), search, add, el("div", { id: "risks" }), el("div", { id: "all" }));
  fillLists();
}

function fillLists() {
  const site = here();
  const alive = items.filter((i) => !i.trashed);
  const mine = site ? alive.filter((i) => i.sites.some((s) => bare(s) === bare(site))) : [];
  $("#site").replaceChildren(...(!site ? [] : [el("section", { class: "block" }, el("h2", { class: "ellipsis" }, t("forSite", new URL(site).host)),
    ...mine.map((i) => entry(i, codeButton(i), el("button", { class: "button main", onclick: attempt(() => fill(i)) }, t("fill")))),
    mine.length ? null : el("div", { class: "entry" }, el("button", { class: "open", onclick: () => edit("login", null, { sites: [site] }) }, icon("plus"), t("addForSite"))))]));

  const risky = alive.filter((i) => i.risk);
  $("#risks").replaceChildren(...(risky.length ? [el("details", { open: risksOpen, ontoggle: (e) => { risksOpen = e.target.open; } }, el("summary", {}, icon("alert"), t("riskyPasswords", risky.length)),
    el("section", { class: "block" }, ...risky.map((i) => entry(i, el("span", { class: "risk" }, t(`risk_${i.risk}`))))))] : []));

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = alive.filter((i) => { const text = [i.title, i.detail, ...i.sites].join(" ").toLowerCase(); return words.every((w) => text.includes(w)); });
  const trash = items.filter((i) => i.trashed);
  $("#all").replaceChildren(
    hits.length ? el("section", { class: "block" }, ...hits.map((i) => entry(i, codeButton(i), copyButton(i))))
      : el("p", { class: "muted" }, t(query ? "nothingFound" : "vaultEmpty")),
    ...(trash.length ? [el("details", {}, el("summary", {}, `${t("trash")} (${trash.length})`),
      el("section", { class: "block" }, ...trash.map((i) => entry(i,
        el("button", { class: "button", onclick: act("vault_restore", i) }, t("restore")),
        el("button", { class: "square", "aria-label": t("eraseForever", i.title), title: t("eraseForever", i.title), onclick: attempt(async (e) => {
          const b = e.currentTarget;
          if (!b.dataset.sure) { b.dataset.sure = "1"; b.style.color = "var(--danger)"; return toast(t("eraseSure")); }
          await act("vault_erase", i)();
        }) }, icon("close"))))))] : []));
}

const act = (op, item) => attempt(async () => { await host(op, { id: item.id }); await refresh(); });

function entry(item, ...buttons) {
  const picture = item.sites[0] ? el("img", { src: favicon(item.sites[0]), alt: "" }) : icon(KINDS[item.kind].icon);
  return el("div", { class: "entry" },
    el("button", { class: "open", onclick: attempt(() => (item.trashed ? null : edit(item.kind, item.id))) }, picture,
      el("span", {}, el("b", { class: "ellipsis" }, item.title || t("untitled")), el("span", { class: "muted ellipsis" }, item.detail))), ...buttons);
}

function copyButton(item) {
  const field = { login: "password", card: "number" }[item.kind];
  if (!field) return null;
  const label = t(field === "password" ? "copyPassword" : "copyNumber");
  return el("button", { class: "square", "aria-label": `${label}: ${item.title}`, title: label, onclick: attempt(async () => {
    await host("vault_copy", { id: item.id, field });
    toast(t("secretCopied"));
  }) }, icon("copy"));
}

/** Copies the one-time code and says how long it is good for. */
async function copyCode(item) {
  const { left } = await host("vault_code", { id: item.id });
  await host("vault_copy", { id: item.id, field: "code" });
  toast(t("codeCopied", left));
}
function codeButton(item) {
  if (!item.otp) return null;
  return el("button", { class: "square", "aria-label": `${t("copyCode")}: ${item.title}`, title: t("copyCode"), onclick: attempt(() => copyCode(item)) }, icon("clock"));
}

async function fill(item) {
  const { protocol, hostname } = new URL(tab.url);
  if (!(await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] }))) return toast(t("accessDenied"));
  await send({ action: "fill", tabId: tab.id, id: item.id });
  // The next page asks for the code, so it is ready to paste.
  if (item.otp) await copyCode(item); else toast(t("filled"));
}

/* ---------- one item ---------- */

let editing = null;
async function edit(kind, id = null, preset = {}) {
  const full = id ? await host("vault_get", { id }) : { title: "", note: "", data: preset };
  editing = { kind, id };
  $("#item h2").textContent = t(KINDS[kind].label);
  $("#item-trash").hidden = !id;
  const field = (name, type, value) => {
    const label = el("span", {}, t(`field_${name}`));
    if (type === "sites") return el("label", {}, label, el("textarea", { name, rows: 2, value: (value ?? []).join("\n"), spellcheck: false }));
    if (type === "long") return el("label", {}, label, el("textarea", { name, rows: 2, value: value ?? "" }));
    const input = el("input", { name, value: value ?? "", autocomplete: "off", spellcheck: false, type: type === "secret" ? "password" : "text" });
    if (type !== "secret") return el("label", {}, label, input);
    const show = el("button", { type: "button", class: "square", "aria-label": t("showHide"), title: t("showHide"), onclick: () => { input.type = input.type === "password" ? "text" : "password"; } }, icon("eye"));
    const make = name === "password" ? el("button", { type: "button", class: "square", "aria-label": t("generate"), title: t("generate"), onclick: attempt(async () => {
      input.value = (await host("vault_generate")).password;
      input.type = "text";
    }) }, icon("dice")) : null;
    return el("div", {}, el("label", {}, label, el("span", { class: "with" }, input, show, make)));
  };
  const old = full.data.old?.length ? el("details", {}, el("summary", {}, t("oldPasswords")), ...full.data.old.map((p) => el("p", {}, p))) : null;
  $("#fields").replaceChildren(field("title", "text", full.title), ...KINDS[kind].fields.map(([name, type]) => field(name, type, full.data[name])),
    ...(kind === "card" ? [el("p", { class: "muted" }, t("noCvc"))] : []), field("note", "long", full.note), ...(old ? [old] : []));
  if (kind === "login") $("#fields [name=otp]").closest("label").append(el("small", {}, t("otpHelp")));
  $("#item").showModal();
}
// Closing wipes the revealed text from the page.
$("#item").addEventListener("close", () => $("#fields").replaceChildren());

$("#item form").addEventListener("submit", once(async (e) => { // the form closes only after the item is safe
  const { title, note, sites, ...rest } = Object.fromEntries(new FormData(e.target));
  const data = { kind: editing.kind, ...rest };
  if (editing.kind === "login") data.sites = sites.split(/\s+/).filter(Boolean);
  await host("vault_save", { id: editing.id, title, note, data });
  $("#item").close();
  await refresh();
}));
// Typing sends nothing to the host, so without this a long note would count as idle time.
let lastStay = 0;
document.addEventListener("input", () => {
  if (!status.unlocked || Date.now() - lastStay < 30_000) return;
  lastStay = Date.now();
  host("vault_stay").catch(() => {});
});
$("#item-trash").addEventListener("click", attempt(async () => {
  const { id } = editing;
  $("#item").close();
  await host("vault_trash", { id });
  await refresh();
  toast(t("itemTrashed"), { label: t("undo"), run: act("vault_restore", { id }) });
}));

/* ---------- settings ---------- */

$("#more").addEventListener("click", () => { $("#touch").textContent = t(status.way === "password" ? (status.password ? "vaultPasswordChange" : "vaultPasswordNew") : status.touch ? "renewTouch" : "enableTouch"); $("#settings").showModal(); });
$("#lock").addEventListener("click", attempt(async () => { await host("vault_lock"); await refresh(); }));
$("#back").addEventListener("click", () => location.assign("panel.html"));
$("#new-code").addEventListener("click", attempt(async () => { $("#settings").close(); await prepare(); }));
$("#touch").addEventListener("click", attempt(async () => { if (status.way === "password") { $("#settings").close(); return askPassword(false); } await host("vault_enable_touch"); $("#settings").close(); await refresh(); }));
$("#import").addEventListener("click", once(async () => {
  $("#settings").close();
  const { cancelled, added, same, skipped } = await host("vault_import");
  if (cancelled) return;
  await refresh();
  $("#import-result").textContent = t("importResult", added, same, skipped);
  // With entries left behind, the file may be their only copy.
  $("#import-left").hidden = !skipped;
  $("#delete-file").classList.toggle("main", !skipped);
  $("#keep-file").classList.toggle("main", Boolean(skipped));
  $("#imported").showModal();
}));
$("#delete-file").addEventListener("click", attempt(async () => {
  await host("vault_import_cleanup");
  $("#imported").close();
  toast(t("fileDeleted"));
}));
for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

/* ---------- following the browser ---------- */

async function follow() {
  [tab] = await chrome.tabs.query({ windowId, active: true });
  if ($("#site")) fillLists();
}
chrome.tabs.onActivated.addListener((e) => { if (e.windowId === windowId) follow(); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab?.id && change.url) follow(); });
onEvent((event) => { if (event === "vault" && !document.querySelector("dialog[open]")) refresh(); else if (event === "vault-locked") refresh(); });

translate();
followNewTab();
await follow();
refresh();
