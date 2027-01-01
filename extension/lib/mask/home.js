/** Masks on the new tab: the button in the search field, its card, and the dialogs behind them. */
import * as blocked from "../blocked.js";
import { confirmThat, showDialog } from "../dialog.js";
import { openMenu } from "../menu.js";
import { MAC } from "../system.js";
import { attempt, el, explain, host, icon, onEvent, send, t, toast } from "../ui.js";
import { editMask } from "./edit.js";
import { drawPrivacy } from "./panel.js";

const button = document.querySelector("#who"), card = document.querySelector("#privacy");
const real = () => ({ dpr: devicePixelRatio, width: outerWidth, height: outerHeight });
let state = { able: false };

/**
 * Opens an address from the new tab: as the chosen mask in a tab of its own, which takes the place of this one, or
 * as always. Every way from the new tab to a site has to go through here.
 */
export async function openAddress(url) {
  if (state.able && state.chosen && /^https?:/.test(url)) {
    const own = await chrome.tabs.getCurrent();
    if (await send({ action: "mask_open", url, real: real(), place: { windowId: own.windowId, index: own.index, active: true } })) return chrome.tabs.remove(own.id);
  }
  return chrome.tabs.update({ url });
}

/* ---------- servers ---------- */

function askServer() {
  const text = el("textarea", { name: "text", rows: 5, required: true, spellcheck: false, autocomplete: "off", placeholder: t("vpnPaste"), "aria-label": t("vpnPaste"), oninput: () => { problem.hidden = true; } });
  const problem = el("p", { class: "notice", role: "alert", hidden: true });
  let name = "";
  const file = el("input", { type: "file", accept: ".conf,.txt", hidden: true, onchange: attempt(async () => { const [chosen] = file.files; if (!chosen) return; text.value = await chosen.text(); name = chosen.name.replace(/\.\w+$/, ""); }) });
  const dialog = el("dialog", { id: "server" }, el("h2", {}, t("vpnAdd")), el("form", { onsubmit: async (e) => {
    e.preventDefault();
    try {
      const { ids, failed } = await send({ action: "server_put", text: text.value, name });
      await send({ action: "mask_server", server: ids[0] });
      dialog.close();
      toast(failed.length ? t("vpnSomeAdded", ids.length, failed.length) : t("vpnAdded", ids.length));
    } catch (error) { problem.textContent = explain(error); problem.hidden = false; }
  } }, el("p", { class: "muted" }, t("vpnPasteAbout")), text, file, problem,
  el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => file.click() }, t("vpnFile")), el("span", { class: "space" }),
    el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main" }, t("vpnAdd")))));
  showDialog(dialog);
  text.focus();
}
function pickServer(e) {
  const now = state.server?.id ?? null, set = (server) => attempt(() => send({ action: "mask_server", server }));
  const used = state.servers.find((s) => s.id === now);
  openMenu(e.currentTarget, [
    { label: t("vpnNone"), checked: !now, run: set(null) },
    ...state.servers.map((s) => ({ label: s.name, hint: s.label, checked: s.id === now, run: set(s.id) })),
    null, { label: t("vpnAdd"), icon: "plus", run: askServer },
    ...(used ? [{ label: t("vpnRemove", used.name), icon: "trash", danger: true, run: () => confirmThat({ title: t("vpnRemove", used.name), text: t("vpnRemoveText"), ok: t("remove"), run: async () => { await send({ action: "server_drop", id: used.id }); await draw(); } }) }] : []),
  ]);
}

/* ---------- the card ---------- */

const does = {
  choose: attempt((id) => send({ action: "mask_choose", id })),
  add: () => editMask(null, real(), (mask) => send({ action: "mask_save", mask })),
  more: (e, mask) => openMenu(e.type === "contextmenu" ? e : e.currentTarget, [
    { label: t("edit"), icon: "pencil", run: () => editMask(mask, real(), (next) => send({ action: "mask_save", mask: next })) },
    { label: t("remove"), icon: "trash", danger: true, run: () => confirmThat({ title: t("maskRemove", mask.name), text: t("maskRemoveText"), ok: t("remove"), run: () => send({ action: "mask_remove", id: mask.id }) }) },
  ]),
  pickServer, addServer: askServer,
  turnAll: attempt(() => send({ action: "mask_stay", on: !state.all })),
};

let drawing = 0;
async function draw() {
  const mine = ++drawing;
  const [found, { counts }] = await Promise.all([send({ action: "masks", real: real() }), blocked.sums(1)]);
  if (mine !== drawing) return;
  button.hidden = !found.able;
  if (!found.able) { state = { able: false }; return; }
  const mask = found.masks.find((m) => m.id === found.chosen), id = mask ? mask.server : found.server;
  // One that was deleted is still named, because its tabs wait for another choice.
  const server = id ? found.servers.find((s) => s.id === id) ?? { id, name: t("vpnGone"), gone: true } : null;
  state = { able: true, masks: found.masks, chosen: found.chosen, all: found.stay, servers: found.servers, server, blocked: (counts.ads ?? 0) + (counts.trackers ?? 0),
    real: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, languages: navigator.languages, os: MAC ? "macos" : /win/i.test(navigator.platform) ? "windows" : "linux" } };
  const focus = card.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  drawPrivacy(button, card, state, does);
  if (focus) card.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
}
const redraw = () => draw().catch((e) => { button.hidden = true; console.warn("fnq:", e.code, e.message); });
card.addEventListener("toggle", (e) => button.setAttribute("aria-expanded", String(e.newState === "open")));
onEvent((event) => { if (event === "masks") redraw(); });
chrome.storage.local.set({ maskDpr: devicePixelRatio });
/** Other pages of fnq lead here with newtab.html#privacy. A reload does not open the card again. */
async function fromAddress() {
  if (location.hash !== "#privacy") return;
  history.replaceState(null, "", location.pathname);
  if (state.able) card.showPopover({ source: button });
}
addEventListener("hashchange", fromAddress);
redraw().then(fromAddress);
