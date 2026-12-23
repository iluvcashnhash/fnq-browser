import { attempt, el, explain, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { needsLook, onChange, recent } from "./lib/checks.js";
import { followNewTab } from "./lib/panel-page.js";

const $ = (s) => document.querySelector(s);
const LOOKS = { clean: "check", match: "shield", suspicious: "alert", unchecked: "alert" };
const when = (ms) => new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { dateStyle: "medium", timeStyle: "short" }).format(ms);

function meaning(c) {
  if (!c.verdict) return t("avChecking");
  if (c.verdict === "clean") return t("avClean");
  if (c.verdict === "match") return t("avMatch", c.rule);
  if (c.verdict === "suspicious") return c.rule === "DISGUISED" ? t("avDisguised") : t("avSuspicious", c.rule);
  return t("avUnchecked", chrome.i18n.getMessage(`reason_${c.reason}`) || t("reason_crashed"));
}

function finding(look, verdict, name, lines, ...buttons) {
  return el("div", { class: "finding", data: { verdict } }, icon(look),
    el("div", {}, el("b", { class: "ellipsis", title: name }, name), ...lines.filter(Boolean).map((l) => el("p", { class: "muted" }, l))),
    el("div", { class: "acts" }, ...buttons.filter(Boolean)));
}

function drawRecent(checks) {
  $("#recent").replaceChildren(...(checks.length ? [el("section", { class: "block" }, el("h2", {}, t("avRecent")), ...checks.map((c) =>
    finding(LOOKS[c.verdict] ?? "search", c.verdict ?? "", c.name, [
      meaning(c),
      c.inside && c.inside !== c.name ? t("avInside", c.inside) : null,
      c.verdict === "suspicious" && c.reason ? t("avUnchecked", t(`reason_${c.reason}`)) : null,
      c.moved ? t("avMoved") : null,
      c.move_error ? t("avNotMoved") : null,
    ], c.check && !c.moved ? el("button", { class: "button", onclick: attempt(async () => {
      await send({ action: "av_quarantine", id: c.id, check: c.check });
      await drawKept();
    }) }, t("avMove")) : null)))] : []));
}

/** The second click within a few seconds does it; the first explains what will happen. */
function sure(label, warning, run) {
  let until = 0;
  return el("button", { class: "button", onclick: attempt(async () => {
    if (Date.now() > until) { until = Date.now() + 6000; return toast(t(warning)); }
    await run();
    await drawKept();
  }) }, t(label));
}

async function drawKept() {
  const items = await host("av_list");
  $("#kept").replaceChildren(...(items.length ? [el("section", { class: "block" }, el("h2", {}, t("avQuarantine")), ...items.map((q) =>
    finding("shield", "match", q.name, [t("avMatch", q.rule), q.inside && q.inside !== q.name ? t("avInside", q.inside) : null, when(q.when)],
      sure("restore", "avRestoreSure", async () => { toast(t("avRestored", (await host("av_restore", { id: q.id })).path)); }),
      sure("avErase", "eraseSure", () => host("av_erase", { id: q.id })))))] : []));
}

async function check(what) {
  const buttons = [$("#check-file"), $("#check-folder")];
  for (const b of buttons) b.disabled = true;
  $("#working").hidden = false;
  try { await send({ action: "av_check", what }); } finally {
    for (const b of buttons) b.disabled = false;
    $("#working").hidden = true;
  }
}
$("#check-file").addEventListener("click", attempt(() => check("file")));
$("#check-folder").addEventListener("click", attempt(() => check("folder")));
$("#back").addEventListener("click", () => location.assign("panel.html"));

const show = (checks) => {
  drawRecent(checks);
  const ids = checks.filter(needsLook).map((c) => c.id);
  if (ids.length && document.visibilityState === "visible") send({ action: "av_seen", ids }).catch(() => {});
};
document.addEventListener("visibilitychange", async () => show(await recent()));
onChange(show);
onEvent((event) => { if (event === "quarantine") drawKept().catch(() => {}); });

translate();
followNewTab();
show(await recent());
try {
  const { rules } = await host("av_status");
  $("#rules").textContent = rules ? t("avRules", new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { dateStyle: "long" }).format(rules)) : t("reason_no_rules");
  await drawKept();
} catch (e) { $("#rules").textContent = explain(e); }
