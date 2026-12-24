/**
 * The form for a place: a city that is searched for, or a place of one's own with its coordinates and its UTC offset.
 * The new tab and the planetarium share it, and the place that is chosen in it.
 */
import { attempt, el, explain, icon, t } from "../ui.js";
import { findPlaces, ownPlace, setPlace } from "./weather.js";

const language = () => chrome.i18n.getUILanguage().split("-")[0];
/** All offsets that are in use somewhere. Not every one is a full hour. */
const PARTS = { "-9": [30], "-3": [30], 3: [30], 4: [30], 5: [30, 45], 6: [30], 8: [45], 9: [30], 10: [30], 12: [45] };
export const offsets = () => Array.from({ length: 27 }, (_, i) => i - 12).flatMap((hour) => {
  const name = (minutes) => `${hour < 0 ? "-" : "+"}${String(Math.abs(hour)).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const parts = (PARTS[hour] ?? []).map(name);
  return hour < 0 ? [...parts, name(0)] : [name(0), ...parts];
});
export const isOffset = (zone) => /^[+-]\d\d:\d\d$/.test(zone ?? "");
const shown = (offset) => `UTC${offset.replace("-", "−")}`;

let forms = 0;
/** Fills `box`, a form. `done` runs after a place was saved. */
export function placeForm(box, { done }) {
  let searching = 0;
  let here = null;
  let city = null; // the clock that the search found for this place
  const found = el("div", { class: "found", role: "status" });
  const field = el("input", { name: "city", type: "search", autocomplete: "off", spellcheck: false, maxLength: 100, placeholder: t("skyCity"), "aria-label": t("skyCity") });

  const input = (name, more) => el("input", { name, autocomplete: "off", spellcheck: false, ...more });
  const [name, latitude, longitude] = [input("place", { maxLength: 60 }), input("latitude", { inputMode: "decimal", placeholder: "55,8" }), input("longitude", { inputMode: "decimal", placeholder: "37,6" })];
  const zone = el("select", { name: "zone" });
  const wrong = el("p", { class: "wrong", role: "alert", id: `place-wrong-${++forms}` });
  const labelled = (text, control) => el("label", {}, el("span", {}, t(text)), control);
  const own = el("details", { class: "own-place" }, el("summary", {}, icon("chevron"), t("placeOwn")),
    el("div", {}, labelled("placeName", name), el("div", { class: "pair" }, labelled("placeLatitude", latitude), labelled("placeLongitude", longitude)),
      labelled("placeClock", zone), wrong, el("button", { type: "button", class: "button main", onclick: attempt(saveOwn) }, t("save"))));

  // With more than one field, Enter works only where there is a button to submit.
  box.replaceChildren(el("button", { type: "submit", hidden: true }), el("label", { class: "field" }, icon("search"), field), found, own, el("p", { class: "muted small" }, t("skyPrivacy")));

  async function save(place) {
    await setPlace(place);
    clear();
    done(place);
  }
  async function saveOwn() {
    explainAt(null);
    let place;
    try {
      place = ownPlace({ name: name.value, latitude: latitude.value, longitude: longitude.value, zone: zone.value });
    } catch (e) {
      if (!e.field) throw e;
      return explainAt(e);
    }
    // Only the name or the clock of the city was changed.
    const same = here && place.latitude === here.latitude && place.longitude === here.longitude;
    await save({ ...place, ...(same ? { region: here.region, country: here.country } : {}), ...(city && same ? { city } : {}) });
  }
  function explainAt(e) {
    wrong.textContent = e ? explain(e) : "";
    for (const control of [latitude, longitude]) {
      const bad = e?.field === control.name;
      control.setAttribute("aria-invalid", bad);
      if (bad) { control.setAttribute("aria-describedby", wrong.id); control.focus(); } else control.removeAttribute("aria-describedby");
    }
  }
  function fillOwn() {
    name.value = here?.name ?? "";
    latitude.value = here ? new Intl.NumberFormat(chrome.i18n.getUILanguage()).format(here.latitude) : "";
    longitude.value = here ? new Intl.NumberFormat(chrome.i18n.getUILanguage()).format(here.longitude) : "";
    city = here?.city ?? (here?.zone && !isOffset(here.zone) ? here.zone : null);
    zone.replaceChildren(...(city ? [el("option", { value: city }, t("clockCity", city.replaceAll("_", " ")))] : []), el("option", { value: "" }, t("clockMac")),
      ...offsets().map((offset) => el("option", { value: offset }, shown(offset))));
    zone.value = here?.zone ?? "";
    explainAt(null);
  }
  function clear() {
    searching++;
    field.value = "";
    found.replaceChildren();
    own.open = false;
  }

  box.addEventListener("submit", attempt(async (e) => {
    e.preventDefault();
    // Enter in a field of the own place saves it.
    if (own.contains(document.activeElement)) return saveOwn();
    const mine = ++searching;
    const places = await findPlaces(field.value, language());
    if (mine !== searching || !field.value.trim()) return;
    found.replaceChildren(...(places.length ? places.map((p) => el("button", { type: "button", class: "menu-row", onclick: attempt(() => save(p)) },
      el("span", { class: "ellipsis" }, p.name), el("small", { class: "ellipsis" }, [...new Set([p.region, p.country])].filter((x) => x && x !== p.name).join(", "))))
      : [el("p", { class: "muted" }, t("skyNothing"))]));
  }));
  // Nobody loses what they are typing because something was saved elsewhere.
  own.querySelector("summary").addEventListener("click", () => { if (!own.open) fillOwn(); });
  return { show(place) { here = place; }, clear, focus: () => field.focus() };
}
