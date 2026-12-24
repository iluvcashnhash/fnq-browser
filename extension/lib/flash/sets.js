/** Sets of flashcards: which there are, how one is chosen, and which of them go into a mix. */
import { el, host, t } from "../ui.js";
import { today } from "./day.js";
import { shuffled } from "./plan.js";

/** A set without an id holds the cards that belong nowhere. It is the last one. */
export async function loadSets() {
  const found = await host("flash_sets", { ...today(), main: t("sharedBoard") });
  const order = new Intl.Collator(chrome.i18n.getUILanguage(), { numeric: true });
  found.sets.sort((a, b) => !a.id - !b.id || order.compare(a.name, b.name));
  return found;
}
export const nameOf = (set) => set.name || t("flashSetLoose");

/** Where flashcards go: a set that is there, or the name of a new one. `read` answers nothing if they stay without a set. */
export function setField(sets, chosen, suggested = "") {
  const name = el("input", { name: "set", maxLength: 200, autocomplete: "off", value: suggested, placeholder: t("flashSetName"), "aria-label": t("flashSetName") });
  const list = el("select", { "aria-label": t("flashSet") }, ...sets.filter((s) => s.id || chosen === "").map((s) => el("option", { value: s.id }, nameOf(s))), el("option", { value: "+" }, t("flashSetNew")));
  list.value = sets.some((s) => s.id === chosen) ? chosen : "+";
  const show = () => { name.hidden = list.value !== "+"; name.required = !name.hidden; };
  list.addEventListener("change", () => { show(); if (!name.hidden) name.focus(); });
  show();
  return {
    node: el("div", { class: "set-field" }, el("span", { class: "muted" }, t("flashSet")), list, name),
    read: () => (list.value === "+" ? { name: name.value.trim() } : list.value ? { id: list.value } : null),
  };
}

/** Two sets or more, but not all of them if there is a choice. Those with cards for today come first. */
export function chance(sets) {
  const full = sets.filter((s) => s.count);
  const waiting = full.filter((s) => s.today);
  const from = waiting.length > 1 ? waiting : full;
  return shuffled(from).slice(0, 2 + Math.floor(Math.random() * Math.max(1, from.length - 2)));
}
