/** fnq's window for signing in. A web page can neither see it nor draw over it. */
import { attempt, el, explain, favicon, host, icon, onEvent, send, t, translate } from "./lib/ui.js";
import { enterPassword } from "./lib/vault-password.js";

const WAIT = 500; // a click or a key meant for the page must not answer here
const view = document.querySelector("#view");
const query = new URLSearchParams(location.search);
const tab = Number(query.get("tab"));
const offer = query.has("offer");
chrome.runtime.connect({ name: `login:${tab}` });
const own = await chrome.tabs.getCurrent();
document.body.classList.toggle("window", Boolean(own));
const close = () => (own ? chrome.tabs.remove(own.id) : window.close());
const hostOf = (site) => new URL(site).host;

/** An offer opens by itself, while the person may be typing in the page. So nothing in it has the focus at first. */
let quiet = false;
function show(...parts) {
  const calm = quiet;
  quiet = false;
  view.replaceChildren(...parts.filter(Boolean));
  const buttons = [...view.querySelectorAll("button")];
  for (const b of buttons) b.disabled = true;
  setTimeout(() => {
    if (!buttons[0]?.isConnected) return;
    for (const b of buttons) b.disabled = false;
    if (!calm) (view.querySelector("input") ?? buttons[0]).focus();
  }, WAIT);
}

async function openVault(site) {
  const page = `vault.html${site ? `?add=${encodeURIComponent(site)}` : ""}`;
  await chrome.windows.create({ type: "popup", url: chrome.runtime.getURL(page), width: 420, height: 680, focused: true });
  close();
}
const vaultButton = (label, site) => el("button", { class: "button main", onclick: attempt(() => openVault(site)) }, t(label));

/** Opens the vault with what the person types, and then goes on with `then`. */
const byHand = (password, then) => (password ? show(el("h1", {}, t("vaultLocked")), enterPassword(then), el("button", { class: "button", onclick: () => byCode(then) }, t("useCode"))) : byCode(then));
/** The recovery code always opens it. */
function byCode(then) {
  const field = el("input", { name: "code", required: true, autocomplete: "off", spellcheck: false, placeholder: "XXXX-XXXX-…", "aria-label": t("codeTitle") });
  show(el("h1", {}, t("codeEnter")), el("form", { onsubmit: attempt(async (e) => { e.preventDefault(); await host("vault_unlock_code", { code: field.value }); await then(); }) }, field, el("button", { class: "button main" }, t("unlock"))));
}

let asked = false; // Touch ID comes by itself only once
async function unlock() {
  const { cancelled } = await send({ action: "login_unlock", tab });
  if (!cancelled) await draw();
}
function locked({ touch, password }) {
  const code = () => byCode(draw);
  if (!touch) return byHand(password, draw);
  show(el("h1", {}, t("vaultLocked")), el("button", { class: "button main", onclick: attempt(unlock) }, t("unlockTouch")), el("button", { class: "button", onclick: code }, t("useCode")));
  if (!asked) { asked = true; attempt(unlock)(); }
}

const line = (login, run) => el("button", { class: "login", onclick: attempt(run) }, el("img", { src: favicon(site), alt: "" }),
  el("span", {}, el("b", { class: "ellipsis" }, login.username || login.title || t("untitled")), el("small", { class: "muted ellipsis" }, login.title)));

let site;
function choose({ mode, logins }) {
  const name = hostOf(site);
  if (!logins.length) return show(el("p", {}, t(mode === "code" ? "loginNoCode" : "loginNone", name)), mode === "code" ? vaultButton("loginOpenVault") : vaultButton("loginAdd", site));
  show(el("h1", {}, t(mode === "code" ? "loginChooseCode" : "loginChoose", name)),
    el("div", { class: "list" }, ...logins.map((login) => line(login, async () => { await send({ action: "login_pick", tab, id: login.id }); close(); }))));
}

/* ---------- an offer to save ---------- */

let ending = false; // an answer was given, so nothing new is drawn
const answer = (work) => attempt(async (e) => {
  e?.preventDefault();
  ending = true;
  try { await work(); } catch (error) {
    ending = false;
    if (error.code === "offer_late" || error.code === "not_found") return late();
    throw error;
  }
});
const same = () => { ending = true; show(el("p", { role: "status" }, t("offerSame"))); setTimeout(close, 1500); };
const late = () => show(el("p", {}, t("offerLate")), el("button", { class: "button main", onclick: close }, t("close")));

let shown; // the number of the offer on the screen: an answer is for this one only
let password = false; // whether the vault has one
async function keep(login, username) {
  let said;
  try { said = await send({ action: "login_keep", tab, offer: shown, login, username }); } catch (e) {
    if (e.code !== "vault_locked") throw e;
    return byHand(password, async () => { ending = false; before = ""; await draw(); });
  }
  if (said.done === "same") return same();
  if (said.done) return close();
  ending = false;
  if (said.exists) return update({ site, logins: [said.exists] }, "offerExists");
  before = "";
  if (said.again) await draw();
}

const place = () => el("p", { class: "place" }, el("img", { src: favicon(site), alt: "" }), el("span", { class: "ellipsis" }, hostOf(site)));
const dots = () => el("p", { class: "muted" }, `${t("field_password")}: ••••••••`);
const others = (...more) => el("div", { class: "row" }, ...more.filter(Boolean),
  el("button", { type: "button", class: "button", onclick: answer(async () => { await send({ action: "login_drop", tab, offer: shown }); close(); }) }, t("offerLater")),
  el("button", { type: "button", class: "button", onclick: answer(async () => { await send({ action: "login_never", tab, offer: shown }); close(); }) }, t("offerNever")));
const asNew = (now) => el("button", { type: "button", class: "button", onclick: () => save({ ...now, username: "" }) }, t("offerNew"));
const fresh = (now) => (now.fresh ? el("p", { class: "muted" }, t("offerFresh")) : null);

function save(now) {
  const name = el("input", { name: "username", value: now.username, autocomplete: "off", spellcheck: false });
  show(el("h1", {}, t("offerSave")), place(), fresh(now), el("form", { onsubmit: answer(() => keep(null, name.value)) },
    el("label", {}, t("field_username"), name), dots(), el("button", { class: "button main" }, t("save"))), others());
}
function update(now, title = "offerUpdate") {
  const [login] = now.logins;
  const name = login.username || login.title;
  show(el("h1", {}, t(title, name)), place(), title === "offerUpdate" ? el("p", {}, el("b", {}, name)) : null, fresh(now), dots(),
    el("button", { class: "button main", onclick: answer(() => keep(login.id, login.username)) }, t("offerUpdateYes")), others(asNew(now)));
}
function whose(now) {
  show(el("h1", {}, t("offerPick")), place(), fresh(now),
    el("div", { class: "list" }, ...now.logins.map((login) => line(login, answer(() => keep(login.id, login.username))))), others(asNew(now)));
}
function drawOffer(now) {
  shown = now.id;
  password = Boolean(now.password);
  // The recovery code has opened the vault, and there is nothing new.
  if (now.ask === "none") { same(); return attempt(() => send({ action: "login_drop", tab, offer: shown }))(); }
  quiet = true;
  if (!now.exists) return show(el("h1", {}, t("offerSave")), el("p", {}, t("loginNoVault")), el("button", { class: "button main", onclick: attempt(() => openVault()) }, t("loginOpenVault")), others());
  ({ save, locked: save, update, pick: whose })[now.ask](now);
}

let drawing = 0, before = "";
async function draw() {
  if (ending) return;
  const mine = ++drawing;
  let now;
  try { now = await send({ action: "login_look", tab, offer }); } catch (e) { return view.replaceChildren(el("p", { class: "notice" }, icon("alert"), explain(e))); }
  if (mine !== drawing || ending) return;
  if (now.mode === "gone") return close();
  if (now.mode === "late") { before = ""; return late(); }
  // Drawing the same again would take away the focus and a click.
  const text = JSON.stringify(now);
  if (text === before) return;
  before = text;
  site = now.site;
  if (offer) return drawOffer(now);
  if (!now.exists) return show(el("p", {}, t("loginNoVault")), vaultButton("loginOpenVault"));
  if (now.locked) return locked(now);
  choose(now);
}

translate();
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab && change.status && !offer) draw(); });
chrome.tabs.onRemoved.addListener((id) => { if (id === tab && !ending) close(); });
onEvent((event) => { if (["login", "vault", "vault-locked"].includes(event)) draw(); });
await draw();
