/** Keeps open tabs and whole windows in a folder. */
import { attempt, el, favicon, host, icon, send, t, toast } from "./ui.js";
import { untidy } from "./tidy.js";
import { isWeb, placeOfTab as addressOf, windowsNow } from "./web.js";

const site = (tab) => ({ title: (tab.title ?? "").slice(0, 200), url: addressOf(tab) });
const sameUrl = (url) => new URL(url).href; // the way the folder writes it

/** Closes tabs and returns the way back. A tab that shows another page by now stays. */
async function shut(tabs) {
  const wanted = new Map(tabs.map((tab) => [tab.id, addressOf(tab)]));
  const back = [];
  for (const win of await windowsNow()) {
    const mine = win.tabs.filter((tab) => wanted.get(tab.id) === addressOf(tab));
    if (!mine.length) continue;
    if (mine.length === win.tabs.length) {
      await chrome.windows.remove(win.id);
      back.push(() => reopen(mine.map(addressOf)));
      continue;
    }
    await chrome.tabs.remove(mine.map((tab) => tab.id));
    for (const [group, some] of Map.groupBy(mine, (tab) => tab.groupId)) {
      back.push(async () => {
        const made = await untidy(some.map((tab) => ({ url: addressOf(tab) })), win.id);
        // fnq puts every new tab into the current folder, so tabs from outside have to leave it again.
        if (group === chrome.tabGroups.TAB_GROUP_ID_NONE) await send({ action: "move_tabs", tabs: made, folder: null, windowId: win.id });
        else await chrome.tabs.group({ tabIds: made, groupId: group }).catch(() => {}); // the group may be gone
      });
    }
  }
  return async () => { for (const step of back) await step(); };
}
/** The browser remembers a closed window with everything that was in it. */
async function reopen(urls) {
  const closed = (await chrome.sessions.getRecentlyClosed()).find((s) => s.window?.tabs.map((tab) => tab.url).join("\n") === urls.join("\n"));
  if (closed) await chrome.sessions.restore(closed.window.sessionId);
  else await chrome.windows.create({ url: urls });
}

/**
 * Keeps tabs in a folder, each on its own or, with a title, together as a window.
 * Only what is really in the folder afterwards is closed.
 */
export async function keep(folder, tabs, { title = null, close = false, done = () => {} } = {}) {
  const front = await chrome.tabs.getCurrent();
  const before = new Set((await host("folder_list")).find((f) => f.id === folder)?.items.map((i) => i.id));
  const { items } = title === null
    ? await host("item_add_sites", { folder, sites: tabs.map(site) })
    : await host("item_add_window", { folder, title: title.slice(0, 200), tabs: tabs.map(site) });
  const added = items.filter((i) => !before.has(i.id)).map((i) => i.id);
  const kept = new Set(items.flatMap(({ target }) => (title === null ? [target.url] : target.tabs?.map((tab) => tab.url) ?? [])));
  const back = close ? await shut(tabs.filter((tab) => kept.has(sameUrl(addressOf(tab))))) : null;
  await done();
  const undo = { label: t("undo"), run: attempt(async () => {
    if (added.length) await host("items_remove", { folder, items: added });
    await back?.();
    if (front) await chrome.tabs.update(front.id, { active: true }); // the browser brings a tab back to the front
    await done();
  }) };
  toast(!added.length ? t("spaceKnown") : title === null ? t("tabsKept", added.length) : t("windowKept", tabs.length), added.length || back ? undo : undefined);
}

/** Shows all windows with their tabs. One can pick tabs from any of them, or take a window as a whole. */
export async function askTabs(folder, windowId, done) {
  const [open, about] = await Promise.all([windowsNow(), send({ action: "windows" })]);
  const names = new Map(about.map((win) => [win.id, win.name]));
  const windows = open.map((win) => ({ id: win.id, name: names.get(win.id) || win.tabs.find((tab) => tab.active)?.title || t("window"), tabs: win.tabs.filter((tab) => isWeb(addressOf(tab))) }))
    .filter((win) => win.tabs.length).sort((a, b) => (b.id === windowId) - (a.id === windowId));
  const picked = new Set();
  const close = el("input", { type: "checkbox", name: "close" });
  const ok = el("button", { class: "button main" });
  let busy = false;
  const save = (tabs, title) => attempt(async () => {
    if (busy) return;
    busy = true;
    try {
      await keep(folder, tabs, { title, close: close.checked, done: async () => { dialog.close(); await done?.(); } });
    } finally { busy = false; }
  })();

  const parts = windows.map((win) => {
    const mine = win.id === windowId;
    const all = el("input", { type: "checkbox", "aria-label": t("pickWindow", win.name), onchange: () => { for (const tab of win.tabs) picked[all.checked ? "add" : "delete"](tab); draw(); } });
    const boxes = win.tabs.map((tab) => el("input", { type: "checkbox", onchange: (e) => { picked[e.target.checked ? "add" : "delete"](tab); draw(); } }));
    const node = el("section", { class: "window" },
      el("header", {}, el("h3", {}, el("label", {}, all, el("span", { class: "ellipsis" }, mine ? t("thisWindowTitle") : win.name))), el("small", {}, t("tabCount", win.tabs.length)),
        el("button", { type: "button", class: "mini whole-window", title: t("keepWindowHow"), onclick: () => save(win.tabs, mine ? names.get(win.id) || win.tabs[0].title || "" : win.name) }, icon("window"), t("keepWindow"))),
      el("ul", {}, ...win.tabs.map((tab, i) => el("li", {}, el("label", { title: addressOf(tab) }, boxes[i], el("img", { src: favicon(addressOf(tab)), alt: "", loading: "lazy" }), el("b", { class: "ellipsis" }, tab.title || addressOf(tab)))))));
    return { node, draw() {
      const count = win.tabs.filter((tab) => picked.has(tab)).length;
      for (const [i, tab] of win.tabs.entries()) boxes[i].checked = picked.has(tab);
      all.checked = count === win.tabs.length;
      all.indeterminate = count > 0 && !all.checked;
    } };
  });
  function draw() {
    for (const part of parts) part.draw();
    ok.disabled = !picked.size;
    ok.replaceChildren(t("keepPicked"), ...(picked.size ? [el("small", {}, picked.size)] : []));
  }

  const dialog = el("dialog", { id: "keep-tabs", onclose: () => dialog.remove() }, el("h2", {}, t("startTabs")),
    el("form", { onsubmit: (e) => { e.preventDefault(); if (picked.size) save(windows.flatMap((win) => win.tabs).filter((tab) => picked.has(tab)), null); } },
      el("div", { class: "windows" }, ...parts.map((part) => part.node), windows.length ? null : el("p", { class: "muted" }, t("noTabsOpen"))),
      el("label", { class: "after" }, close, t("closeAfter")),
      el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), ok)));
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
