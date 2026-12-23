import { attempt, el, explain, favicon, host, icon, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { followNewTab } from "./lib/panel-page.js";

const SHOWN = 200;
const CHOICES = [0, 1, 3, 7, 30];
const $ = (s) => document.querySelector(s);
let tabs = [];

async function load() {
  try {
    const all = [];
    for (let offset = 0; offset !== null;) {
      const page = await host("archive_list", { offset });
      all.push(...page.tabs);
      offset = page.next;
    }
    tabs = all;
    draw();
  } catch (e) {
    $("#none").textContent = explain(e);
    $("#none").hidden = false;
  }
}

function draw() {
  const words = $("#find").value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = tabs.filter((tab) => words.every((w) => `${tab.title} ${tab.url}`.toLocaleLowerCase().includes(w)));
  const date = new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { day: "numeric", month: "short" });
  $("#tabs").replaceChildren(...found.slice(0, SHOWN).map((tab) => el("li", {},
    el("button", { class: "open", title: tab.url, onclick: attempt(() => reopen(tab)) }, el("img", { src: favicon(tab.url), alt: "" }),
      el("span", { class: "ellipsis" }, tab.title), el("small", { class: "ellipsis" }, `${new URL(tab.url).hostname}, ${date.format(tab.when)}`)),
    el("button", { class: "square", "aria-label": t("remove", tab.title), title: t("remove", tab.title), onclick: attempt(() => host("archive_remove", { id: tab.id })) }, icon("close")))));
  $("#none").hidden = found.length > 0;
  $("#none").textContent = t(tabs.length ? "nothingFound" : "archiveEmpty");
}

async function reopen(tab) {
  await chrome.tabs.create({ url: tab.url });
  await host("archive_remove", { id: tab.id });
}

$("#days").append(...CHOICES.map((n) => el("option", { value: n }, t(`archive_${n}`))));
$("#days").value = await send({ action: "archive_days" });
$("#days").addEventListener("change", attempt(async () => {
  await send({ action: "archive_days", set: Number($("#days").value) });
  if ($("#days").value !== "0") toast(t("archiveOn"));
}));
$("#find").addEventListener("input", draw);
$("#back").addEventListener("click", () => location.assign("panel.html"));
onEvent((event) => { if (event === "archive") load(); });
translate();
followNewTab();
load();
