import { attempt, el, explain, favicon, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { showDialog } from "./lib/dialog.js";
import { openMenu } from "./lib/menu.js";
import { followNewTab } from "./lib/panel-page.js";
import { ALL, ago, days, said } from "./lib/watch-view.js";

const $ = (s) => document.querySelector(s);
const { id: windowId } = await chrome.windows.getCurrent();
const OFTEN = [30, 60, 180, 720, 1440, 10080];
const USUAL = 180;
const POINTS = 12;
const isWeb = (url) => /^https?:/.test(url ?? "");
const access = (url) => { const { protocol, hostname } = new URL(url); return { origins: [`${protocol}//${hostname}/*`] }; };
const label = (name, field) => el("label", {}, el("span", {}, t(name)), field);
const activeTab = async () => (await chrome.tabs.query({ windowId, active: true }))[0];

/* ---------- what to wait for ---------- */

const choice = (name, all, value) => el("select", { name }, ...all.map(([key, words]) => el("option", { value: key, selected: String(key) === String(value) }, words)));

/** The fields that a new watch and an old one share. `read` gives what the host wants to know. */
function fields(seen, { name, goal = { when: "change" }, every = USUAL, alone = true }, left) {
  const { what } = seen;
  const goals = { number: ["change", "below", "above"], text: ["change", "has", ...(seen.off || goal.when === "free" ? ["free"] : [])], list: ["change"] }[what];
  const title = el("input", { name: "name", required: true, maxLength: 200, autocomplete: "off", value: name });
  const when = choice("when", goals.map((g) => [g, t(g === "change" ? `watchChange_${what}` : `watchGoal_${g}`)]), goal.when);
  const than = el("input", { name: "than", inputMode: "decimal", autocomplete: "off", value: goal.than ?? (what === "number" ? seen.number : ""), "aria-label": t("watchThan") });
  const words = el("input", { name: "words", autocomplete: "off", maxLength: 200, value: goal.words ?? "", placeholder: t("watchWords"), "aria-label": t("watchWords") });
  const often = choice("often", [...OFTEN.map((n) => [n, t(`watchEvery_${n}`)]), [0, t("watchOwn")]], alone ? every : 0);
  const about = el("p", { class: "hint" });
  const warn = el("p", { class: "warn" }, left ? t("watchLeft") : "");
  const update = () => {
    than.hidden = !["below", "above"].includes(when.value);
    words.hidden = when.value !== "has";
    about.textContent = t(often.value === "0" ? "watchOwnAbout" : "watchEveryAbout");
    warn.hidden = !left || often.value === "0";
  };
  for (const field of [when, often]) field.addEventListener("change", update);
  update();
  return {
    nodes: [label("watchName", title), what === "list" ? el("p", { class: "hint" }, t("watchChange_list")) : label("watchWhen", when), than, words, label("watchOften", often), about, warn],
    read() {
      const number = Number(than.value.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
      if (!than.hidden && (!than.value.trim() || !Number.isFinite(number))) throw Object.assign(new Error("no number"), { code: "watch_number" });
      if (!words.hidden && !words.value.trim()) throw Object.assign(new Error("no words"), { code: "watch_words" });
      const by = { below: { than: number }, above: { than: number }, has: { words: words.value.trim() } }[when.value] ?? {};
      const minutes = Number(often.value);
      return { name: title.value.trim(), goal: { when: when.value, ...by }, every: minutes || every, alone: minutes > 0 };
    },
  };
}

/* ---------- a new watch ---------- */

async function drawDraft() {
  const { watchDraft: draft } = await chrome.storage.session.get("watchDraft");
  const box = $("#draft");
  const mine = draft?.windowId === windowId;
  box.hidden = !mine;
  if (!mine) return box.replaceChildren();
  const kinds = Object.keys(draft.ways);
  const drop = () => chrome.storage.session.remove("watchDraft");
  const build = (kind) => {
    const { piece, seen } = draft.ways[kind];
    const form = fields(seen, { name: draft.title, alone: !draft.left }, draft.left);
    const kindField = choice("kind", kinds.map((k) => [k, t(`watchKind_${k}`)]), kind);
    kindField.addEventListener("change", () => build(kindField.value));
    box.replaceChildren(el("h2", {}, t("watchNew")), el("p", { class: "value" }, said(seen)), el("form", { onsubmit: attempt(async (e) => {
      e.preventDefault();
      const wish = form.read();
      // Asked straight from the click, for this one site.
      if (!await chrome.permissions.request(access(draft.url))) return toast(t("accessDenied"));
      await host("memory_watch_add", { url: draft.url, piece, seen, ...wish });
      await drop();
      toast(t("watchAdded"));
    }) }, ...(kinds.length > 1 ? [label("watchKind", kindField)] : []), ...form.nodes,
    el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: drop }, t("cancel")), el("button", { class: "button main" }, t("watchStart")))));
  };
  build(kinds[0]);
  box.scrollIntoView({ block: "start" });
}

const pick = attempt(async () => {
  const tab = await activeTab();
  if (!isWeb(tab?.url)) return toast(t("openPageFirst"));
  if (!await chrome.permissions.request(access(tab.url))) return toast(t("accessDenied"));
  await send({ action: "watch_pick", tabId: tab.id });
  toast(t("watchPoint"));
});

/* ---------- the list ---------- */

let watches = [];
const open = new Set();
async function load() {
  try {
    const all = [];
    // The host is not asked before anything is watched, because that would make its file.
    if ((await chrome.storage.local.get("watching")).watching) {
      for (let offset = 0; offset !== null;) {
        const part = await host("memory_watch_list", { offset });
        all.push(...part.watches);
        offset = part.next;
      }
    }
    watches = all;
    $("#problem").hidden = true;
    $("#watches").replaceChildren(...watches.map(row));
    $("#none").hidden = watches.length > 0;
  } catch (e) {
    $("#problem").textContent = explain(e);
    $("#problem").hidden = false;
  }
}

function state(w) {
  if (w.paused) return [t("watchPaused")];
  if (w.trouble) return [t(`watchTrouble_${w.trouble}`), true];
  return [w.alone ? t("watchChecked", ago(w.found)) : t("watchCheckedOwn", ago(w.found))];
}

function row(w) {
  const last = w.points.at(-1);
  const [words, bad] = state(w);
  const past = open.has(w.id);
  const flip = attempt(async () => { if (!open.delete(w.id)) open.add(w.id); draw(w); });
  return el("li", { class: `watch${w.paused ? " paused" : ""}`, data: { id: w.id }, oncontextmenu: (e) => menu(e, w) },
    el("div", {},
      el("button", { class: "open", "aria-expanded": past, title: w.url, onclick: flip }, el("img", { src: favicon(w.url), alt: "" }), el("span", { class: "ellipsis" }, w.name),
        el("span", { class: "now ellipsis" }, said(last.value)), el("small", bad ? { class: "warn" } : {}, words)),
      el("button", { class: "square", "aria-label": t("watchActions", w.name), title: t("watchActions", w.name), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, w) }, icon("more"))),
    past ? history(w) : null);
}
const draw = (w) => document.querySelector(`.watch[data-id="${CSS.escape(w.id)}"]`)?.replaceWith(row(w));

function history(w) {
  const all = w.points;
  return el("div", { class: "past" }, line(all),
    el("ul", {}, ...all.slice(-POINTS).reverse().map(({ at, value }) => el("li", {}, el("span", {}, value.what === "list" && value.fresh.length ? value.fresh.map((e) => e.text).join("; ").slice(0, 300) : said(value)), el("time", { dateTime: new Date(at).toISOString() }, days(at))))));
}

/** A price stays the same until it changes, so the line goes in steps. */
function line(points) {
  const all = points.filter(({ value }) => value.what === "number");
  if (all.length < 3) return null;
  const numbers = all.map(({ value }) => value.number);
  const [low, high, first, end] = [Math.min(...numbers), Math.max(...numbers), all[0].at, Math.max(Date.now(), all.at(-1).at)];
  const x = (at) => (100 * (at - first) / Math.max(1, end - first)).toFixed(2);
  const y = (n) => (60 - 56 * (n - low) / Math.max(high - low, Number.EPSILON)).toFixed(2);
  const NS = "http://www.w3.org/2000/svg";
  const [svg, path] = [document.createElementNS(NS, "svg"), document.createElementNS(NS, "path")];
  svg.setAttribute("viewBox", "0 0 100 64");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "line");
  svg.setAttribute("role", "img");
  const [least, most] = [low, high].map((n) => said(all.find(({ value }) => value.number === n).value));
  svg.setAttribute("aria-label", t("watchRange", least, most));
  path.setAttribute("d", `M0 ${y(numbers[0])}${all.slice(1).map((p) => `H${x(p.at)}V${y(p.value.number)}`).join("")}H100`);
  svg.append(path);
  return el("div", {}, svg, el("p", { class: "ends" }, el("span", {}, t("watchLowest", least)), el("span", {}, t("watchHighest", most))));
}

function menu(at, w) {
  const edit = (change) => host("memory_watch_edit", { id: w.id, name: w.name, goal: w.goal, every: w.every, alone: w.alone, paused: w.paused, ...change });
  openMenu(at, [
    { label: t("watchOpen"), icon: "page", run: attempt(() => send({ action: "watch_open", url: w.url })) },
    ...(w.paused ? [] : [{ label: t("watchNow"), icon: "redo", run: lookNow(w) }]),
    { label: t("watchEdit"), icon: "pen", run: () => editWatch(w, edit) },
    { label: t(w.paused ? "watchResume" : "watchPause"), icon: w.paused ? "play" : "pause", run: attempt(() => edit({ paused: !w.paused })) },
    null,
    { label: t("watchRemove"), icon: "trash", danger: true, run: attempt(async () => {
      await host("memory_watch_remove", { id: w.id });
      toast(t("removedMany", 1), { label: t("undo"), run: attempt(() => host("memory_watch_restore", { id: w.id })) });
    }) },
  ]);
}
const lookNow = (w) => attempt(async () => {
  if (!await chrome.permissions.request(access(w.url))) return toast(t("accessDenied"));
  toast(t("watchLooking"));
  await send({ action: "watch_now", id: w.id });
  const { trouble } = await host("memory_watch_track", { id: w.id });
  toast(t(trouble ? `watchTrouble_${trouble}` : "watchLooked"));
});

async function editWatch(w, edit) {
  const { left } = await host("memory_may", { url: w.url });
  const form = fields(w.points.at(-1).value, w, left);
  const dialog = el("dialog", { id: "edit" }, el("h2", {}, t("watchEdit")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    await edit(form.read());
    dialog.close();
  }) }, ...form.nodes, el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main" }, t("save")))));
  showDialog(dialog);
}

/* ---------- this page ---------- */

let front = null; // the change that was clicked last
async function drawPage() {
  const tab = await activeTab();
  const box = $("#page");
  if (!isWeb(tab?.url)) { box.hidden = true; return; }
  let now;
  try { now = await send({ action: "memory_page", tabId: tab.id }); } catch (e) {
    box.hidden = false;
    return box.replaceChildren(el("h2", { id: "page-title" }, t("memoryPage")), el("p", { class: "muted" }, explain(e)));
  }
  box.hidden = !now.web;
  if (now.web) box.replaceChildren(...pageParts(tab, now));
}

function pageParts(tab, { on, page, news }) {
  const title = el("h2", { id: "page-title" }, t("memoryPage"));
  const soft = (...words) => el("p", { class: "muted" }, ...words);
  if (!on) {
    return [title, soft(t("memoryOff")), el("div", {}, el("button", { class: "button", onclick: attempt(async () => {
      if (!await chrome.permissions.request(ALL)) return toast(t("accessDenied"));
      await send({ action: "memory_turn", on: true });
    }) }, t("memoryOn")))];
  }
  const rule = (to, done) => attempt(async () => { await host("memory_rule", { site: page.site, rule: to }); if (done) toast(done); });
  const more = el("button", { class: "square", "aria-label": t("memoryActions"), title: t("memoryActions"), "aria-haspopup": "menu", onclick: (e) => openMenu(e.currentTarget, [
    ...(page.last ? [{ label: t("memoryForget"), icon: "trash", danger: true, run: attempt(async () => { await host("memory_forget", { url: tab.url }); toast(t("memoryForgotten")); }) }] : []),
    page.rule ? { label: t("memoryNoRule", page.site), icon: "undo", run: attempt(() => dropRule(new URL(tab.url).hostname)) } : { label: t("memoryNever", page.site), icon: "close", run: rule("never", t("memoryNeverDone", page.site)) },
  ]) }, icon("more"));
  const head = el("header", {}, title, more);
  const left = page.left ?? news?.left;
  if (left) {
    // The list may be wrong about a site, and then the owner knows better.
    const may = page.left && !["never", "local"].includes(page.left);
    return [head, soft(t("memoryLeft", t(`memoryLeft_${left}`))), ...(may ? [el("div", {}, el("button", { class: "button", onclick: rule("allow") }, t("memoryAllow", page.site)))] : [])];
  }
  if (!news?.known) return [head, soft(page.last ? t("memoryLast", days(page.last)) : t("memoryNew"))];
  const since = t("memorySince", days(news.since));
  if (news.found === "nothing") return [head, soft(t("memoryNothing"), " ", since)];
  if (news.found === "everything") return [head, el("p", {}, t("memoryEverything")), soft(since)];
  const list = el("ul", { id: "changes" }, ...news.changes.map((change, i) => el("li", {}, el("button", {
    "aria-current": front?.url === news.url && front.i === i, onclick: attempt(async (e) => {
      front = { url: news.url, i };
      for (const b of list.querySelectorAll("button")) b.setAttribute("aria-current", b === e.currentTarget);
      if (!await send({ action: "memory_show", tabId: tab.id, go: i })) toast(t("memoryNotThere"));
    }),
  }, el("small", {}, t(`memory_${change.what}`)), el("span", {}, ...shortly(change.parts).flatMap((part, i) => (i ? [" ", part] : [part])))))));
  return [head, el("p", {}, t("memoryChanges", news.changes.length + news.more)), soft(since), list,
    ...(news.more ? [soft(t("memoryMore", news.more))] : []),
    el("div", {}, el("button", { class: "button", onclick: attempt(async () => { front = null; for (const b of list.querySelectorAll("button")) b.removeAttribute("aria-current"); await send({ action: "memory_hide", tabId: tab.id }); }) }, t("memoryHide")))];
}

/** The rule may stand on a larger site that this one is a part of. */
async function dropRule(name) {
  const { rules } = await host("memory_rules");
  const [nearest] = rules.filter(({ site }) => name === site || name.endsWith(`.${site}`)).sort((a, b) => b.site.length - a.site.length);
  if (nearest) await host("memory_rule", { site: nearest.site, rule: null });
}

/** The words around a change, and not the whole paragraph. */
function shortly(parts) {
  const AROUND = 40;
  const LONG = 400;
  return parts.map(({ how, text }, i) => {
    if (how !== "same") { const words = text.length > LONG ? `${text.slice(0, LONG)}…` : text; return el(how === "new" ? "ins" : "del", {}, words); }
    const [first, last] = [i === 0, i === parts.length - 1];
    if (first && text.length > AROUND) return `…${text.slice(-AROUND)}`;
    if (last && text.length > AROUND) return `${text.slice(0, AROUND)}…`;
    return text.length > 2 * AROUND ? `${text.slice(0, AROUND)} … ${text.slice(-AROUND)}` : text;
  });
}

/* ---------- when ---------- */

const quietly = (work) => work().catch((e) => console.warn("fnq:", e.code, e.message));
$("#back").addEventListener("click", () => location.assign("panel.html"));
for (const id of ["#new", "#first"]) $(id).addEventListener("click", pick);
chrome.storage.session.onChanged.addListener((c) => { if (c.watchDraft) quietly(drawDraft); });
chrome.tabs.onActivated.addListener(() => quietly(drawPage));
chrome.tabs.onUpdated.addListener((_, change, tab) => { if (tab.active && tab.windowId === windowId && (change.url || change.status)) quietly(drawPage); });
onEvent((event) => {
  if (event === "watch") load();
  if (event === "news") quietly(drawPage);
});
translate();
followNewTab();
load();
quietly(drawDraft);
quietly(drawPage);
