/** fnq's window for signing in. A web page can neither see it nor draw over it. */
import { attempt, el, explain, favicon, host, icon, onEvent, send, t, translate } from "./lib/ui.js";

const WAIT = 500; // a click or a key meant for the page must not answer here
const view = document.querySelector("#view");
const tab = Number(new URLSearchParams(location.search).get("tab"));
chrome.runtime.connect({ name: `login:${tab}` });
const own = await chrome.tabs.getCurrent();
document.body.classList.toggle("window", Boolean(own));
const close = () => (own ? chrome.tabs.remove(own.id) : window.close());
const hostOf = (site) => new URL(site).host;

function show(...parts) {
  view.replaceChildren(...parts.filter(Boolean));
  const buttons = [...view.querySelectorAll("button")];
  for (const b of buttons) b.disabled = true;
  setTimeout(() => {
    if (!buttons[0]?.isConnected) return;
    for (const b of buttons) b.disabled = false;
    (view.querySelector("input") ?? buttons[0]).focus();
  }, WAIT);
}

async function openVault(site) {
  const page = `vault.html${site ? `?add=${encodeURIComponent(site)}` : ""}`;
  await chrome.windows.create({ type: "popup", url: chrome.runtime.getURL(page), width: 420, height: 680, focused: true });
  close();
}
const vaultButton = (label, site) => el("button", { class: "button main", onclick: attempt(() => openVault(site)) }, t(label));

let asked = false; // Touch ID comes by itself only once
async function unlock() {
  const { cancelled } = await send({ action: "login_unlock", tab });
  if (!cancelled) await draw();
}
function locked({ touch }) {
  const code = () => {
    const field = el("input", { name: "code", required: true, autocomplete: "off", spellcheck: false, placeholder: "XXXX-XXXX-…", "aria-label": t("codeTitle") });
    show(el("h1", {}, t("codeEnter")), el("form", { onsubmit: attempt(async (e) => { e.preventDefault(); await host("vault_unlock_code", { code: field.value }); await draw(); }) }, field, el("button", { class: "button main" }, t("unlock"))));
  };
  if (!touch) return code();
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

let drawing = 0, before = "";
async function draw() {
  const mine = ++drawing;
  let now;
  try { now = await send({ action: "login_look", tab }); } catch (e) { return view.replaceChildren(el("p", { class: "notice" }, icon("alert"), explain(e))); }
  if (mine !== drawing) return;
  if (now.mode === "gone") return close();
  // Drawing the same again would take away the focus and a click.
  const same = JSON.stringify(now);
  if (same === before) return;
  before = same;
  site = now.site;
  if (!now.exists) return show(el("p", {}, t("loginNoVault")), vaultButton("loginOpenVault"));
  if (now.locked) return locked(now);
  choose(now);
}

translate();
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab && change.status) draw(); });
chrome.tabs.onRemoved.addListener((id) => { if (id === tab) close(); });
onEvent((event) => { if (["login", "vault", "vault-locked"].includes(event)) draw(); });
await draw();
