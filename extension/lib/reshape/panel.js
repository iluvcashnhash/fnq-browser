/** The part of the side panel that tells how the site in front is reshaped. */
import { attempt, el, explain, icon, onEvent, send, t, toast } from "../ui.js";
import { accessTo } from "./site.js";
import { accessNote, groupsOf, offerRow, row, toggle } from "./view.js";

const { id: windowId } = await chrome.windows.getCurrent();
const button = document.querySelector("#reshape");
const sheet = el("aside", { id: "reshape-sheet", popover: "auto", "aria-label": t("reshape") });
document.body.append(sheet);

const front = async () => (await chrome.tabs.query({ windowId, active: true }))[0];
let tab;
let look = null;

let drawing = 0;
async function refresh() {
  const mine = ++drawing;
  const now = await front();
  const next = now ? await send({ action: "reshape", tabId: now.id }).catch((e) => ({ error: e })) : { site: null };
  if (mine !== drawing) return;
  [tab, look] = [now, next];
  const on = look.rules?.some((r) => r.on) ?? false;
  button.classList.toggle("on", on);
  button.classList.toggle("lost", on && look.rules.some((r) => r.on && r.lost));
  if (sheet.matches(":popover-open")) draw();
}

const point = (again) => attempt(async () => {
  const [{ id }, { site }] = [tab, look];
  // Asked first of all, because the browser allows it only straight from a click.
  if (!await chrome.permissions.request(accessTo(site))) return toast(t("error_reshape_access"));
  await send({ action: "reshape_point", tabId: id, again });
  sheet.hidePopover();
});

function stateOf({ rules }) {
  if (!look.page || look.page.original || !rules.some((r) => r.on)) return null;
  const now = look.page.rules.filter((p) => rules.some((r) => r.id === p.id));
  if (!now.some((p) => p.holds)) return t("reshapeElsewhere");
  const count = now.reduce((n, p) => n + (p.count ?? 0), 0);
  return now.every((p) => p.count === null) ? null : count ? t("reshapeFound", count) : t("reshapeNotHere");
}

const WIDTHS = [0, 560, 640, 720, 800, 960, 1120, 2400];
function whole() {
  const { site } = look;
  const of = (kind) => look.rules.find((r) => r.change.kind === kind && r.on)?.change;
  const set = (kind, change) => attempt(async () => {
    if (!await chrome.permissions.request(accessTo(site))) return toast(t("error_reshape_access"));
    await send({ action: "reshape_whole", site, kind, change });
  })();
  const width = of("column")?.px ?? 0;
  const percent = of("font")?.percent ?? 100;
  const size = (by) => set("font", percent + by === 100 ? null : { kind: "font", percent: percent + by });
  const square = (name, label, by, stop) => el("button", { class: "square", title: t(label), "aria-label": t(label), disabled: stop, onclick: () => size(by) }, icon(name));
  return el("div", { class: "whole" },
    el("label", {}, el("span", {}, t("reshapeColumn")), el("select", { id: "reshape-width", onchange: (e) => set("column", Number(e.target.value) ? { kind: "column", px: Number(e.target.value) } : null) },
      ...[...new Set([...WIDTHS, width])].sort((a, b) => a - b).map((px) => el("option", { value: px, selected: px === width }, px === 0 ? t("reshapeAsIs") : px >= 2400 ? t("reshapeFull") : `${px} px`)))),
    el("div", { id: "reshape-font" }, el("span", {}, t("reshapeFont")), square("minus", "reshapeSmaller", -10, percent <= 50), el("output", {}, `${percent}%`), square("plus", "reshapeLarger", 10, percent >= 200)),
    el("div", { id: "reshape-calm" }, el("span", {}, t("reshapeCalm"), el("small", {}, t("reshapeCalmAbout"))), toggle(Boolean(of("calm")), t("reshapeCalm"), () => set("calm", of("calm") ? null : { kind: "calm" }))));
}

function draw() {
  const { site, rules = [], page, access, pointing, offers = [], error } = look;
  const focused = document.activeElement?.closest("#reshape-sheet") && document.activeElement.getAttribute("aria-label");
  const groups = groupsOf(rules.filter((r) => r.print), look.known);
  const on = rules.some((r) => r.on);
  sheet.replaceChildren(...[
    el("header", {}, el("h2", { class: "ellipsis" }, site ?? t("reshape")), el("button", { class: "square", title: t("close"), "aria-label": t("close"), onclick: () => sheet.hidePopover() }, icon("close"))),
    error ? el("p", { class: "notice" }, explain(error)) : !site ? el("p", { class: "muted" }, t("error_reshape_page")) : null,
    ...(site ? [
      pointing ? el("button", { class: "button", id: "reshape-stop", onclick: attempt(() => send({ action: "reshape_stop", tabId: tab.id })) }, icon("close"), t("reshapeStop"))
        : el("button", { class: "button main", id: "reshape-point", onclick: point(null) }, icon("pointer"), t("reshapePoint")),
      on && !access ? accessNote(site) : null,
      groups.length ? el("ul", { class: "rules" }, ...groups.map((g) => row(g, { state: stateOf(g), more: g.rules.every((r) => r.lost && r.on) && !g.ready ? [el("button", { class: "link", onclick: point(g.rules[0].id) }, t("reshapeAgain"))] : [] }))) : el("p", { class: "muted" }, t("reshapeNone")),
      on && page ? el("button", { class: "button", id: "reshape-original", "aria-pressed": String(page.original), onclick: attempt(async () => { await send({ action: "reshape_original", tabId: tab.id, on: !page.original }); await refresh(); }) }, icon("eye"), t(page.original ? "reshapeBackOn" : "reshapeOriginal")) : null,
      whole(),
      offers.length ? el("section", {}, el("h3", {}, t("reshapeOffers")), el("ul", { class: "rules" }, ...offers.map((o) => offerRow({ ...o, site })))) : null,
    ] : []),
    el("button", { class: "link", id: "reshape-all", onclick: attempt(() => chrome.tabs.create({ windowId, url: chrome.runtime.getURL("reshape.html") })) }, t("reshapeAll")),
    sheet.querySelector(":scope > .toast"), // a message may stand here, with the way back
  ].filter(Boolean));
  if (focused) [...sheet.querySelectorAll("[aria-label]")].find((e) => e.getAttribute("aria-label") === focused)?.focus();
}

button.addEventListener("click", attempt(async () => {
  if (sheet.matches(":popover-open")) return sheet.hidePopover();
  await refresh();
  draw();
  sheet.showPopover();
}));
// The page has no keys while the panel has them.
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && look?.pointing) send({ action: "reshape_stop", tabId: tab.id }).catch(() => {}); });
const later = () => refresh().catch((e) => console.warn("fnq:", e.message));
onEvent((event) => { if (event === "reshape") later(); });
chrome.tabs.onActivated.addListener((now) => { if (now.windowId === windowId) later(); });
chrome.tabs.onUpdated.addListener((id, { status }) => { if (id === tab?.id && status) later(); });
later();
