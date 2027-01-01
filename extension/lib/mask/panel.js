/** The button in the search field and its card: as whom the new tab opens a site, over which server, and what the site then learns. */
import { el, icon, t } from "../ui.js";

const SYSTEMS = { windows: "Windows", macos: "macOS", linux: "Linux" };
const PLAIN = "var(--soft)", DICE = "#8f78e0";
const names = (type) => new Intl.DisplayNames(chrome.i18n.getUILanguage(), { type });
const spoken = (mask) => names("language").of(mask.languages[0].split("-")[0]);
const short = (mask) => [SYSTEMS[mask.os], spoken(mask)].join(", ");

/**
 * `state` is `{ masks, chosen, all, servers, server, real, blocked }`: `chosen` is the id of a mask, "random" or null,
 * `server` the one that the choice uses, `all` whether the choice stays, `real` what this computer tells, and
 * `blocked` what was stopped today. `does` has what the buttons do: `choose`, `add`, `more`, `pickServer`, `addServer`, `turnAll`.
 */
export function drawPrivacy(button, card, state, does) {
  const mask = state.masks.find((m) => m.id === state.chosen);
  const random = state.chosen === "random";
  const on = Boolean(mask || random);
  button.classList.toggle("on", on);
  button.style.setProperty("--tint", mask?.color ?? DICE);
  button.replaceChildren(icon(random ? "dice" : "shield"), el("span", {}, mask?.name ?? t(random ? "maskRandom" : "maskNone")));
  button.title = t("privacy");
  button.setAttribute("aria-label", `${t("privacy")}: ${mask?.name ?? t(random ? "maskRandom" : "maskNone")}`);

  const row = (id, sign, color, name, about) => {
    const choice = el("button", { type: "button", role: "radio", "aria-checked": String((state.chosen ?? null) === id), data: { key: id ?? "none" }, onclick: () => does.choose(id) },
      el("i", {}, icon(sign)), el("span", {}, el("b", {}, name), el("small", {}, about)));
    const own = state.masks.find((m) => m.id === id);
    const node = el("div", { class: "mask", oncontextmenu: (e) => { if (own) does.more(e, own); } }, choice,
      own ? el("button", { type: "button", class: "square", "aria-haspopup": "menu", title: t("maskActions", name), "aria-label": t("maskActions", name), data: { key: `more ${id}` }, onclick: (e) => does.more(e, own) }, icon("more")) : null);
    node.style.setProperty("--tint", color);
    return node;
  };
  const { server } = state;
  const real = !server;
  const seen = (name, value, same) => [el("dt", {}, t(name)), el("dd", { class: same ? "real" : "" }, value)];
  const tells = mask ?? state.real;
  card.replaceChildren(
    el("header", {}, el("h2", {}, t("privacy")), el("p", {}, t(mask ? "privacyMask" : random ? "privacyRandom" : "privacyNone"))),
    el("div", { class: "halves" }, el("div", { class: "masks", role: "radiogroup", "aria-label": t("maskOpenAs") },
      row(null, "shield", PLAIN, t("maskNone"), t("maskNoneAbout")),
      row("random", "dice", DICE, t("maskRandom"), t("maskRandomAbout")),
      ...state.masks.map((m) => row(m.id, "pin", m.color, m.name, short(m))),
      el("button", { type: "button", data: { key: "add" }, onclick: does.add }, el("i", {}, icon("plus")), el("span", {}, el("b", {}, t("maskNew"))))),
    el("div", {}, ...(on ? [el("h3", {}, t("vpn")), el("div", { class: "vpn" },
      el("button", { type: "button", class: "button", "aria-haspopup": "menu", data: { key: "server" }, onclick: does.pickServer }, icon(server ? "lock" : "app"), el("span", {}, server?.name ?? t("vpnNone")), icon("chevron")),
      el("button", { type: "button", class: "square", title: t("vpnAdd"), "aria-label": t("vpnAdd"), onclick: does.addServer }, icon("plus")))] : []),
    ...(random ? [] : [el("h3", {}, t("maskSeen")), el("dl", { class: "seen" },
      ...seen("maskPlace", mask ? mask.name : t("maskReal"), !mask), ...seen("maskTime", tells.timezone, !mask), ...seen("maskLanguage", spoken(tells), !mask),
      ...seen("maskSystem", SYSTEMS[tells.os], !mask), ...seen("maskAddress", server ? server.name : t("maskReal"), real))]),
    ...(random ? [el("p", { class: "muted small" }, t("maskRandomSeen"))] : []),
    ...(on && real ? [el("p", { class: "warn" }, t("maskAddressWarn"))] : []),
    ...(server?.gone ? [el("p", { class: "warn" }, t("error_vpn_gone"))] : []), ...(server?.open ? [el("p", { class: "warn" }, t("vpnOpen"))] : []))),
    el("footer", {},
      el("label", {}, t("maskAll"), el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(Boolean(state.all)), data: { key: "stay" }, "aria-label": t("maskAll"), onclick: does.turnAll })),
      el("p", {}, t("privacyBlocked"), el("b", {}, new Intl.NumberFormat(chrome.i18n.getUILanguage()).format(state.blocked)))));
}
