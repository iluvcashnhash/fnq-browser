import { has, message } from "./system.js";

export const t = (name, ...values) => message(name, values.map(String)) || name;

/** What this system does not have, for the rule in ui.css. */
document.documentElement.dataset.without = ["voice", "antivirus", "translate", "calendar", "media", "agents"].filter((name) => !has(name)).join(" ");

export function translate(root = document) {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const el of root.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of root.querySelectorAll("[data-t-label]")) {
    el.setAttribute("aria-label", t(el.dataset.tLabel));
    el.title = t(el.dataset.tLabel);
  }
  for (const el of root.querySelectorAll("[data-t-hint]")) el.placeholder = t(el.dataset.tHint);
}

/** Builds an element. Text always goes in as text, never as markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "class") node.className = value;
    else if (name === "data") Object.assign(node.dataset, value);
    else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

export const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `icons/ui.svg#${name}`);
  svg.append(use);
  return svg;
};

export async function send(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer) throw Object.assign(new Error("no answer"), { code: "host_stopped" });
  if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
  return answer.ok;
}
export const host = (op, fields = {}) => send({ action: "host", request: { op, ...fields } });

export function explain(e) {
  return message(`error_${e.code}`) || t("error_unknown", e.message);
}

let hide;
export function toast(text, action) {
  let box = document.querySelector(".toast");
  if (!box) box = el("div", { class: "toast", role: "status" });
  // Everything outside an open dialog or pop-up is covered and cannot be clicked.
  const place = [...document.querySelectorAll("dialog:modal, aside:popover-open")].at(-1) ?? document.body;
  if (box.parentElement !== place) place.append(box);
  box.replaceChildren(el("span", {}, text));
  if (action) box.append(el("button", { onclick: () => { box.classList.remove("show"); action.run(); } }, action.label));
  box.classList.add("show");
  clearTimeout(hide);
  hide = setTimeout(() => box.classList.remove("show"), action ? 7000 : 3500);
}

/** Runs an action from a click and shows what went wrong, if anything. */
export const attempt = (work) => async (...args) => {
  try { return await work(...args); } catch (e) { console.warn("fnq:", e.code, e.message); toast(explain(e)); }
};

/** Offers to load new files of fnq. Until then the worker is older than this page, and the two may not understand each other. */
export async function offerUpdate() {
  if (!await send({ action: "update_ready" }).catch(() => false)) return;
  toast(t("updateReady"), { label: t("updateNow"), run: attempt(async () => { if (!await send({ action: "update" })) toast(t("updateFailed")); }) });
}

export function onEvent(fn) {
  chrome.runtime.onMessage.addListener((m) => { if (m.event) fn(m.event, m); });
}

export const favicon = (url) => {
  const src = new URL(chrome.runtime.getURL("/_favicon/"));
  src.search = new URLSearchParams({ pageUrl: url, size: "32" });
  return src.href;
};
