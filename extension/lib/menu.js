/** A menu at the pointer or under a button. */
import { el, icon, t } from "./ui.js";

export const COLORS = ["pink", "purple", "blue", "cyan", "green", "yellow", "orange", "red", "grey"];

let closed = { by: null, when: 0 };

/**
 * `at` is a contextmenu event or the button that the menu belongs to.
 * An item is `{ label, run, icon?, color?, font?, hint?, checked?, danger? }`,
 * `{ colors, run }` for a row of colors, or null for a line between groups. A function builds an element of its own;
 * it gets what turns a click into a choice, which closes the menu first.
 */
export function openMenu(at, items) {
  const button = at instanceof Element ? at : null;
  if (!button) at.preventDefault();
  // Pressing the button of an open menu closes it, and the click that follows must not open it again.
  else if (closed.by === button && performance.now() - closed.when < 300) return;

  const pick = (run) => () => { box.hidePopover(); closed = { by: null, when: 0 }; run(); };
  const box = el("div", { class: "menu", role: "menu", popover: "auto" }, ...items.map((item) => {
    if (!item) return el("hr");
    if (typeof item === "function") return item(pick);
    if (item.colors !== undefined) return el("div", { class: "colors", role: "group", "aria-label": t("color") },
      ...[...(item.none ? [null] : []), ...COLORS].map((c) => el("button", {
        class: "swatch", role: "menuitemradio", tabIndex: -1, "aria-checked": c === item.colors, title: t(`color_${c ?? "none"}`), "aria-label": t(`color_${c ?? "none"}`),
        data: c ? { color: c } : {}, onclick: pick(() => item.run(c)),
      })));
    return el("button", {
      class: `menu-row${item.danger ? " danger" : ""}`, role: item.checked === undefined ? "menuitem" : "menuitemradio", tabIndex: -1,
      ...(item.checked === undefined ? {} : { "aria-checked": item.checked }), data: item.color ? { color: item.color } : {}, onclick: pick(item.run),
    }, item.icon ? icon(item.icon) : el("span", { class: "dot" }), el("span", { class: "ellipsis", data: item.font ? { font: item.font } : {} }, item.label), item.hint == null ? null : el("small", {}, String(item.hint)));
  }));

  box.addEventListener("beforetoggle", (e) => { if (e.newState === "closed") closed = { by: button, when: performance.now() }; });
  box.addEventListener("toggle", (e) => { if (e.newState === "closed") box.remove(); });
  box.addEventListener("contextmenu", (e) => e.preventDefault());
  box.addEventListener("keydown", (e) => {
    const all = [...box.querySelectorAll("button")];
    const now = all.indexOf(document.activeElement);
    const to = { ArrowDown: now + 1, ArrowRight: now + 1, ArrowUp: now - 1, ArrowLeft: now - 1, Home: 0, End: -1 }[e.key];
    if (e.key === "Tab") box.hidePopover();
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    all.at(to % all.length).focus();
  });

  // Inside an open pop-up, or opening the menu would close it.
  ((button ?? at.target).closest(":popover-open") ?? document.body).append(box);
  box.showPopover();
  const from = button ? button.getBoundingClientRect() : { left: at.clientX, bottom: at.clientY };
  const fit = (place, size, room) => `${Math.max(8, Math.min(place, room - size - 8))}px`;
  box.style.left = fit(from.left, box.offsetWidth, innerWidth);
  box.style.top = fit(from.bottom + (button ? 6 : 0), box.offsetHeight, innerHeight);
  (box.querySelector(".menu-row[aria-checked=true]") ?? box.querySelector("button")).focus();
}
