/** The vertical list of tabs in the panel. */
import { attempt, el, favicon, icon, t } from "./lib/ui.js";
import { arrange } from "./lib/sort.js";

const NONE = -1;
const $ = (s) => document.querySelector(s);
const list = $("#tabs");
const find = $("#find-tab");
const rows = new Map();
const heads = new Map();

let windowId;
let look = null;
let dragged = null;
let front = null;
let drawing = false;
let again = false;

export function start(id) {
  windowId = id;
  for (const event of ["onCreated", "onUpdated", "onRemoved", "onMoved", "onActivated", "onAttached", "onDetached"]) chrome.tabs[event].addListener(later);
  for (const event of ["onCreated", "onUpdated", "onRemoved", "onMoved"]) chrome.tabGroups[event].addListener(later);
}

/** Shows the list for these modes and this folder, or stops showing it. */
export function show(next) {
  look = next.modes.tabs ? next : null;
  $("#strip").hidden = !look;
  return draw();
}

let timer;
function later() {
  if (!look) return;
  clearTimeout(timer);
  timer = setTimeout(draw, 40);
}

async function draw() {
  if (drawing) { again = true; return; }
  drawing = true;
  try {
    do { again = false; await redraw(); } while (again);
  } finally { drawing = false; }
}

function belongs(tab) {
  if (!look.modes.folder || tab.pinned) return true;
  if (look.active) return tab.groupId === look.groups[look.active];
  return !Object.values(look.groups).includes(tab.groupId);
}

async function redraw() {
  if (!look || dragged) return;
  const [tabs, groups] = await Promise.all([chrome.tabs.query({ windowId }), chrome.tabGroups.query({ windowId })]);
  if (!look || dragged) return;
  const words = find.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = tabs.filter((tab) => belongs(tab) && words.every((w) => `${tab.title} ${tab.url}`.toLocaleLowerCase().includes(w)));

  const nodes = [];
  let last = NONE;
  for (const tab of shown) {
    const group = groups.find((g) => g.id === tab.groupId);
    if (tab.groupId !== last && !(look.modes.folder && look.active)) {
      if (group) nodes.push(head(group));
      else if (last !== NONE) nodes.push(head(null));
    }
    last = tab.groupId;
    nodes.push(row(tab));
  }
  const open = new Set(tabs.map((tab) => tab.id));
  for (const id of rows.keys()) if (!open.has(id)) rows.delete(id);
  for (const id of heads.keys()) if (id !== NONE && !groups.some((g) => g.id === id)) heads.delete(id);

  arrange(list, nodes);
  $("#no-tabs").hidden = shown.length > 0;
  $("#no-tabs").textContent = t(words.length ? "nothingFound" : "noTabsHere");
  const active = shown.find((tab) => tab.active)?.id ?? null;
  if (active !== front) rows.get(active)?.li.scrollIntoView({ block: "nearest" });
  front = active;
}

function head(group) {
  const id = group?.id ?? NONE;
  if (!heads.has(id)) heads.set(id, el("li", { class: "head" }));
  const node = heads.get(id);
  node.textContent = group ? group.title || t("tabGroup") : t("noFolder");
  if (group) node.dataset.color = group.color;
  return node;
}

function row(tab) {
  if (!rows.has(tab.id)) rows.set(tab.id, build(tab.id));
  const r = rows.get(tab.id);
  const url = tab.url || tab.pendingUrl || "";
  const title = tab.title || url;
  r.pinned = tab.pinned;
  if (r.li.dataset.url !== url) r.picture.src = favicon(url);
  r.li.dataset.url = url;
  if (r.title.textContent !== title) {
    r.title.textContent = r.open.title = title;
    label(r.shut, t("closeTab", title));
  }
  r.open.setAttribute("aria-current", tab.active);
  r.pin.setAttribute("aria-pressed", tab.pinned);
  label(r.pin, t(tab.pinned ? "unpinTab" : "pinTab"));
  return r.li;
}
const label = (button, text) => { button.title = text; button.setAttribute("aria-label", text); };

function build(id) {
  const r = { picture: el("img", { alt: "", draggable: false }), title: el("span", { class: "ellipsis" }) };
  const close = attempt(() => chrome.tabs.remove(id));
  r.open = el("button", {
    class: "item", onclick: attempt(() => chrome.tabs.update(id, { active: true })),
    onauxclick: (e) => { if (e.button === 1) close(); },
    onkeydown: (e) => keys(e, id, close),
  }, r.picture, r.title);
  r.pin = el("button", { class: "square pin", onclick: attempt(() => chrome.tabs.update(id, { pinned: !r.pinned })) }, icon("pin"));
  r.shut = el("button", { class: "square shut", onclick: close }, icon("close"));
  r.li = el("li", {
    draggable: true,
    ondragstart: (e) => { dragged = id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); },
    ondragover: (e) => {
      if (!canDrop(id)) return;
      e.preventDefault();
      r.li.dataset.drop = below(e, r.li) ? "after" : "before";
    },
    ondragleave: () => delete r.li.dataset.drop,
    ondrop: attempt(async (e) => {
      e.preventDefault();
      delete r.li.dataset.drop;
      const from = dragged;
      const after = below(e, r.li);
      dragged = null;
      if (from !== null) await move(from, id, after);
    }),
    ondragend: () => { dragged = null; later(); },
  }, r.open, r.pin, r.shut);
  return r;
}

const below = (e, li) => { const { top, height } = li.getBoundingClientRect(); return e.clientY > top + height / 2; };
const canDrop = (id) => dragged !== null && dragged !== id && rows.get(dragged)?.pinned === rows.get(id)?.pinned;

function keys(e, id, close) {
  const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (e.key === "Delete" || e.key === "Backspace") { step(rows.get(id).li, 1) ?? step(rows.get(id).li, -1); return close(); }
  if (!by) return;
  e.preventDefault();
  const next = neighbour(rows.get(id).li, by);
  if (!next) return;
  if (!e.altKey) return step(rows.get(id).li, by);
  const other = [...rows].find(([, r]) => r.li === next)[0];
  if (rows.get(other).pinned === rows.get(id).pinned) attempt(move)(id, other, by > 0);
}
function neighbour(li, by) {
  do li = by > 0 ? li.nextElementSibling : li.previousElementSibling; while (li?.classList.contains("head"));
  return li;
}
function step(li, by) {
  const next = neighbour(li, by)?.querySelector(".item") ?? null;
  next?.focus();
  return next;
}

/** Puts a tab next to another one and into the same group. */
async function move(id, targetId, after) {
  const [a, b] = await Promise.all([chrome.tabs.get(id), chrome.tabs.get(targetId)]);
  if (a.groupId !== b.groupId) {
    if (b.groupId === NONE) await chrome.tabs.ungroup(id);
    else await chrome.tabs.group({ tabIds: id, groupId: b.groupId });
  }
  // Changing the group may move the tab, so the places are read again.
  const [{ index: from }, { index: to }] = await Promise.all([chrome.tabs.get(id), chrome.tabs.get(targetId)]);
  const index = to + (after ? 1 : 0) - (from < to ? 1 : 0);
  if (index !== from) await chrome.tabs.move(id, { index });
  later();
}

find.addEventListener("input", draw);
find.addEventListener("keydown", (e) => {
  const first = list.querySelector(".item");
  if (e.key === "Escape" && find.value) { e.preventDefault(); find.value = ""; draw(); }
  if (e.key === "ArrowDown" && first) { e.preventDefault(); first.focus(); }
  if (e.key === "Enter" && find.value.trim()) first?.click();
});
$("#new-tab").addEventListener("click", attempt(() => chrome.tabs.create({ windowId })));
