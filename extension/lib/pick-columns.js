/** Asks which tabs should stand side by side. */
import { attempt, el, favicon, send, t } from "./ui.js";
import { placeOfTab as addressOf } from "./web.js";

// The same numbers as in columns.js, which only the worker loads.
const LEAST = 2, MOST = 5, NARROWEST = 400;
/** How many tabs are picked at first. */
const OFFERED = 3;

/** The tabs that a person has marked in the row of tabs, or else the one in front and those that were used last. A new tab is nothing to look at. */
function offered(all) {
  const tabs = all.filter((tab) => !/^(chrome|helium):\/\/newtab/.test(addressOf(tab)) && !addressOf(tab).startsWith(chrome.runtime.getURL("newtab.html")));
  const marked = tabs.filter((tab) => tab.highlighted);
  const picked = marked.length >= LEAST ? marked.slice(0, MOST)
    : tabs.toSorted((a, b) => b.active - a.active || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0)).slice(0, OFFERED);
  return new Set(picked.map((tab) => tab.id));
}

/** Brings the columns back if there are any, and otherwise asks for the tabs. */
export async function toggleColumns(windowId) {
  if ((await send({ action: "window", windowId })).columns) await send({ action: "gather", windowId });
  else await pickColumns(windowId);
}

/** `done` is called when the dialog closes. */
export async function pickColumns(windowId, done = () => {}) {
  const tabs = await chrome.tabs.query({ windowId });
  const picked = offered(tabs);
  const { availLeft: left, availTop: top, availWidth: width, availHeight: height } = screen;
  const ok = el("button", { class: "button main" }, t("columnsPlace"));
  const count = el("small", { role: "status" });
  const narrow = el("p", { class: "muted" }, t("columnsNarrow"));
  let busy = false;
  const boxes = tabs.map((tab) => el("input", { type: "checkbox", onchange: (e) => { picked[e.target.checked ? "add" : "delete"](tab.id); draw(); } }));
  const place = attempt(async (e) => {
    e.preventDefault();
    if (busy || picked.size < LEAST) return;
    busy = true;
    try {
      await send({ action: "columns", windowId, tabs: [...picked], area: { left, top, width, height } });
      dialog.close();
    } finally { busy = false; }
  });
  function draw() {
    for (const [i, tab] of tabs.entries()) {
      boxes[i].checked = picked.has(tab.id);
      boxes[i].disabled = picked.size >= MOST && !picked.has(tab.id);
    }
    count.textContent = t("columnsCount", picked.size, MOST);
    narrow.hidden = width >= NARROWEST * picked.size;
    ok.disabled = picked.size < LEAST;
  }
  const dialog = el("dialog", { id: "pick-columns", class: "pick-tabs", onclose: () => { dialog.remove(); done(); } },
    el("header", {}, el("h2", {}, t("columnsTitle")), count),
    el("form", { onsubmit: place },
      el("ul", {}, ...tabs.map((tab, i) => el("li", {}, el("label", { title: addressOf(tab) }, boxes[i], el("img", { src: favicon(addressOf(tab)), alt: "" }), el("b", { class: "ellipsis" }, tab.title || addressOf(tab)))))),
      tabs.length < MOST ? el("p", { class: "muted" }, t("columnsMore")) : null,
      el("p", { class: "muted" }, t("columnsHow")), narrow,
      el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), ok)));
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
