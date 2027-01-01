/** Which folder a link from outside goes to. */
import { el, explain, host, send, t, translate } from "./lib/ui.js";
import { lockSign } from "./lib/folder-menu.js";
import { above } from "./lib/tree.js";

translate();
const $ = (s) => document.querySelector(s);
const tabId = Number(new URL(location.href).searchParams.get("tab"));
const show = (e) => { $("#problem").textContent = explain(e); $("#problem").hidden = false; };

async function pick(folder, site) {
  try {
    // `null` means that the person did not unlock the folder, and may choose another.
    if (await send({ action: "route_pick", tab: tabId, folder, site: $("input[name=always]").checked ? site : null })) window.close();
  } catch (e) { show(e); }
}

try {
  const [tab, folders] = await Promise.all([chrome.tabs.get(tabId), host("folder_list")]);
  const site = new URL(tab.url).hostname.replace(/^www\./, "");
  $("#site").textContent = site;
  $(".always span").textContent = t("incomingAlways", site);
  $("#folders").replaceChildren(...folders.map((f) => el("li", {}, el("button", { class: "item", title: above(folders, f.id) ? `${above(folders, f.id)} / ${f.name}` : f.name, onclick: () => pick(f.id, site) },
    el("span", { class: "dot", data: { color: f.color } }), el("span", { class: "ellipsis" }, f.name), lockSign(f)))));
  $("#folders button")?.focus();
} catch (e) { show(e); }
addEventListener("keydown", (e) => { if (e.key === "Escape") window.close(); });
