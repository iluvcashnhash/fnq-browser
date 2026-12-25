/** All sites whose look the owner has changed. Rules go into a file and come from one. */
import { attempt, el, explain, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { showDialog } from "./lib/dialog.js";
import { today } from "./lib/calendar/days.js";
import { accessTo, bare, siteOf } from "./lib/reshape/site.js";
import { accessNote, describe, groupsOf, offerRow, row } from "./lib/reshape/view.js";

const $ = (s) => document.querySelector(s);
const LARGEST = 2_000_000;
let rules = [];

let drawing = 0;
async function load() {
  const mine = ++drawing;
  try {
    const next = await send({ action: "reshape_all" });
    const sites = [...Map.groupBy(next.rules, (r) => r.site)].sort(([a], [b]) => a.localeCompare(b));
    const open = await Promise.all(sites.map(([site]) => chrome.permissions.contains(accessTo(site))));
    if (mine !== drawing) return;
    ({ rules } = next);
    $("#sites").replaceChildren(...sites.map(([site, list], i) => el("section", { class: "site", data: { site } }, el("h2", { class: "ellipsis" }, site),
      open[i] ? null : accessNote(site), el("ul", { class: "rules" }, ...groupsOf(list, next.offers).map((g) => row(g))))),
    ...(sites.length ? [] : [el("p", { class: "notice" }, t("reshapeEmpty"))]));
    const offers = next.offers.filter((o) => !rules.some((r) => r.ready === o.ready));
    $("#offers").hidden = !offers.length;
    $("#offers ul").replaceChildren(...offers.map(offerRow));
    $("#export").disabled = !rules.length;
  } catch (e) { $("#sites").replaceChildren(el("p", { class: "notice" }, explain(e))); }
}

$("#export").addEventListener("click", attempt(() => {
  const href = URL.createObjectURL(new Blob([JSON.stringify({ fnq: "reshape", version: 1, rules: rules.map(bare) }, null, 1)], { type: "application/json" }));
  el("a", { href, download: `fnq ${t("reshape")} ${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}));

/** The same rule, whatever the order of its fields. */
const same = (value) => JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** A file may come from anybody. Here it is only read and shown. What it may contain is decided by fnq-host, for all of it or nothing. */
function read(text) {
  const bad = () => Object.assign(new Error("not a file with rules"), { code: "reshape_file" });
  let file;
  try { file = JSON.parse(text); } catch { throw bad(); }
  if (file?.fnq !== "reshape" || file.version !== 1 || !Array.isArray(file.rules) || !file.rules.length || file.rules.length > 2000) throw bad();
  for (const rule of file.rules) if (typeof rule?.site !== "string" || siteOf(`http://${rule.site}/`) !== rule.site || typeof rule.name !== "string" || typeof rule.change?.kind !== "string" || typeof rule.reach?.kind !== "string") throw bad();
  return file.rules;
}
function show(list) {
  const known = new Set(rules.map((r) => same(bare(r))));
  const fresh = list.filter((r) => !known.has(same(bare(r))));
  if (!fresh.length) return toast(t("reshapeKnown"));
  const sites = [...Map.groupBy(fresh, (r) => r.site)];
  const line = (rule) => { try { const [group] = groupsOf([{ ...rule, ready: null }]); return `${group.title} · ${describe(rule)}`; } catch { throw Object.assign(new Error("not a rule"), { code: "reshape_file" }); } };
  let busy = false;
  const dialog = el("dialog", { id: "incoming" }, el("h2", {}, t("reshapeIncoming", fresh.length)), el("div", { class: "stack" }, el("p", { class: "muted" }, t("reshapeIncomingAbout")),
    el("div", { class: "list" }, ...sites.map(([site, some]) => el("section", {}, el("h3", {}, site), el("ul", {}, ...some.map((r) => el("li", {}, line(r))))))),
    el("div", { class: "row end" }, el("button", { class: "button", autofocus: true, onclick: () => dialog.close() }, t("cancel")),
      el("button", { class: "button main", id: "take", onclick: attempt(async () => {
        if (busy) return;
        busy = true;
        try {
          const access = chrome.permissions.request(accessTo(...sites.map(([site]) => site))); // straight from the click
          await access.catch(() => false); // without access the rules wait, and the page says so
          await send({ action: "reshape_import", rules: fresh });
          toast(t("reshapeAdded", fresh.length));
        } finally { busy = false; dialog.close(); }
      }) }, t("reshapeAdd")))));
  showDialog(dialog);
}
$("#import").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", attempt(async () => {
  const [file] = $("#file").files;
  $("#file").value = "";
  if (!file) return;
  if (file.size > LARGEST) throw Object.assign(new Error("too large"), { code: "reshape_file" });
  show(read(await file.text()));
}));
$("#home").addEventListener("click", () => location.assign("newtab.html"));

translate();
document.title = `${t("reshape")} – fnq`;
onEvent((event) => { if (event === "reshape") load(); });
chrome.permissions.onAdded.addListener(load);
chrome.permissions.onRemoved.addListener(load);
load();
