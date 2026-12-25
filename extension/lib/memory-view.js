/** The part of fnq's settings that says what is remembered of pages, and erases it. */
import { confirmThat } from "./dialog.js";
import { attempt, el, host, icon, onEvent, send, t, toast } from "./ui.js";
import { ALL } from "./watch-view.js";

const size = (bytes) => new Intl.NumberFormat(chrome.i18n.getUILanguage(), { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(bytes / 1e6);

function kept({ pages, bytes, rules }) {
  const lift = ({ site }) => el("button", { type: "button", class: "button", title: t("memoryNoRule", site), "aria-label": t("memoryNoRule", site), onclick: attempt(() => host("memory_rule", { site, rule: null })) }, icon("undo"), site);
  const part = (rule, words) => { const mine = rules.filter((r) => r.rule === rule); return mine.length ? [el("p", {}, t(words)), el("div", { class: "row sites" }, ...mine.map(lift))] : []; };
  return [
    ...(pages ? [el("p", {}, t("memoryKept", pages, size(bytes)))] : []), ...part("never", "memoryNeverList"), ...part("allow", "memoryAllowList"),
    ...(pages ? [el("button", { type: "button", class: "button danger", onclick: () => confirmThat({
      title: t("memoryWipe"), text: t("memoryWipeAbout"), ok: t("memoryWipeOk"), run: async () => { await host("memory_wipe"); toast(t("memoryWiped")); },
    }) }, t("memoryWipe"))] : []),
  ];
}

export const memoryPart = {
  key: "memory", access: ALL, state: () => send({ action: "memory" }), more: kept,
  // Not offered on the new tab: whoever wants fnq to remember pages turns it on.
  quiet: true,
  // What was kept can be erased also after it is turned off.
  off: (state) => (state.pages || state.rules.length ? kept(state) : []),
  onChange(fn) {
    chrome.storage.local.onChanged.addListener((c) => { if (c.memory) fn(); });
    // Every page that is read makes news, so numbers are only fetched while somebody looks at them.
    onEvent((event) => { if (event === "news" && document.querySelector("#options").open) fn(); });
    document.querySelector("#options-open").addEventListener("click", fn);
  },
};
