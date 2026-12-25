/** How rules look in the panel and on the page of all sites. */
import { attempt, el, icon, send, t, toast } from "../ui.js";
import { accessTo, bare, showKind } from "./site.js";

const VERBS = { hide: "reshapeIsHidden", size: "reshapeIsSize", wide: "reshapeIsWide", pin: "reshapeIsPinned", dim: "reshapeIsDim", column: "reshapeColumn", font: "reshapeFont", calm: "reshapeCalm" };
const widthOf = ({ px }) => (px >= 2400 ? t("reshapeFull") : `${px} px`);
const verb = ({ change, print }) => (change.kind === "hide" && print.many ? t("reshapeAreHidden") : t(VERBS[change.kind], change.percent ?? ""));
const titleOf = ({ change, name }) => (change.kind === "column" ? t("reshapeColumn") : change.kind === "font" ? t("reshapeFont") : change.kind === "calm" ? t("reshapeCalm") : name || t("reshapeBlock"));
const reachOf = ({ reach }) => (reach.kind === "site" ? null : reach.kind === "page" ? t("reshapePage") : t("reshapeKind", showKind(reach.path)));
export const describe = (rule) => [
  rule.print ? verb(rule) : rule.change.kind === "column" ? widthOf(rule.change) : rule.change.kind === "font" ? `${rule.change.percent}%` : null, reachOf(rule)].filter(Boolean).join(" · ");

/** What came from one ready-made offer is switched together. */
export function groupsOf(rules, offers = []) {
  const groups = Map.groupBy(rules, (r) => r.ready ?? r.id);
  return [...groups.values()].map((list) => ({ rules: list, ready: list[0].ready, title: list[0].ready ? t(offers.find((o) => o.ready === list[0].ready)?.title ?? "reshapeReadyRule") : titleOf(list[0]), about: list[0].ready ? t("reshapeReadyRule") : describe(list[0]) }));
}

export const toggle = (on, label, run) => el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(on), "aria-label": label, onclick: attempt(run) });

/** One row. `state` says what is known from the page in front, `more` are buttons that belong to it. */
export function row(group, { state = null, more = [] } = {}) {
  const { rules, title, about } = group;
  const on = rules.some((r) => r.on);
  const lost = on && rules.every((r) => r.lost);
  const ids = rules.map((r) => r.id);
  const remove = attempt(async () => {
    await send({ action: "reshape_remove", ids });
    toast(t("reshapeRemoved"), { label: t("undo"), run: attempt(() => send({ action: "reshape_add", rules: rules.map(bare) })) });
  });
  return el("li", { class: lost ? "rule lost" : "rule" },
    el("div", { class: "what" }, el("span", { class: "ellipsis", title }, title), el("small", {}, [about, state].filter(Boolean).join(" · ")),
      lost ? el("small", { class: "word" }, t("reshapeLost")) : null, ...more),
    el("button", { class: "square", title: t("remove", title), "aria-label": t("remove", title), onclick: remove }, icon("trash")),
    toggle(on, title, () => send({ action: "reshape_turn", ids, on: !on })));
}

export const offerRow = (offer) => el("li", { class: "rule" }, el("div", { class: "what" }, el("span", { class: "ellipsis" }, t(offer.title)), el("small", {}, offer.site)),
  el("button", { class: "button", onclick: attempt(async () => {
    // Asked first of all, because the browser allows it only straight from a click.
    if (!await chrome.permissions.request(accessTo(offer.site))) return toast(t("error_reshape_access"));
    await send({ action: "reshape_ready", ready: offer.ready });
  }) }, t("reshapeTurnOn")));

export const accessNote = (...sites) => el("div", { class: "notice stack" }, el("p", {}, t("reshapeNoAccess")), el("div", {}, el("button", { class: "button", onclick: attempt(async () => {
  if (!await chrome.permissions.request(accessTo(...sites))) toast(t("error_reshape_access"));
}) }, t("reshapeAllow"))));
