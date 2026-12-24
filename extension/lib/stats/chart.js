/** Columns over time. Each one tells its numbers to the pointer and to the keys, and the table below the charts has them all. */
import { el } from "../ui.js";
import { ticks } from "./sums.js";

/**
 * `parts`: `{ value, label, name, more, open }`, where `label` stands under the column or is empty, `name` says what it is,
 * `more` are further lines, and `open` is what a click does. `show(value)` puts a value into words, `axis(value)` briefly.
 * `inner` is a part of `value` that is drawn in the stronger color, and `legend` names both parts from the bottom up.
 * `lines`: `{ value, name, at, to }` of goals, from one column to before another. `each` is the unit of the axis.
 */
export function columns({ title, parts, show, axis, lines = [], each = 1, legend = null }) {
  const marks = ticks(Math.max(...parts.map((p) => p.value), ...lines.map((l) => l.value)) / each).map((n) => n * each);
  const top = marks.at(-1);
  const high = (node, value) => { node.style.bottom = `${(value / top) * 100}%`; return node; };
  const tip = el("div", { class: "tip", hidden: true });
  const plot = el("div", { class: "plot" });
  const tell = (part, node) => {
    tip.replaceChildren(el("b", {}, show(part.value)), el("span", {}, part.name), ...(part.more ?? []).map((text) => el("small", {}, text)));
    tip.hidden = false;
    const middle = node.offsetLeft + node.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(middle - tip.offsetWidth / 2, plot.clientWidth - tip.offsetWidth))}px`;
    tip.style.bottom = `${Math.min(100, (part.value / top) * 100)}%`;
  };
  const hide = () => { tip.hidden = true; };
  const buttons = parts.map((part, i) => {
    const bar = el("i", { class: part.value ? "" : "none" });
    bar.style.height = `${(part.value / top) * 100}%`;
    if (part.inner) {
      const inner = el("s");
      inner.style.height = `${(part.inner / part.value) * 100}%`;
      bar.append(inner);
    }
    const words = [`${part.name}: ${show(part.value)}`, ...(part.more ?? [])].join(", ");
    const button = el("button", { type: "button", class: part.open ? "opens" : "", tabIndex: i === parts.length - 1 ? 0 : -1, "aria-label": words, onpointerenter: () => tell(part, button), onfocus: () => tell(part, button), onblur: hide, onclick: () => (part.open ? part.open() : tell(part, button)) }, bar);
    return button;
  });
  const row = el("div", { class: "bars", role: "group", "aria-label": title, onpointerleave: hide, onkeydown: (e) => {
    if (e.key === "Escape") return hide();
    const at = buttons.indexOf(document.activeElement);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined || at < 0) return;
    e.preventDefault();
    const next = buttons[Math.max(0, Math.min(to, buttons.length - 1))];
    for (const b of buttons) b.tabIndex = b === next ? 0 : -1;
    next.focus();
  } }, ...buttons);
  plot.append(...marks.map((n) => high(el("div", { class: "grid" }), n)), row);
  lines.forEach(({ value, name, at, to }, i) => {
    const line = high(el("div", { class: "goal-line" }, i === lines.length - 1 ? el("span", {}, name) : null), value);
    line.style.left = `${(at / parts.length) * 100}%`;
    line.style.right = `${(1 - to / parts.length) * 100}%`;
    plot.append(line);
  });
  plot.append(tip);
  return el("div", { class: legend ? "chart split" : "chart" }, legend ? el("p", { class: "legend" }, ...legend.map((text) => el("span", {}, el("i", { "aria-hidden": "true" }), text))) : null,
    el("div", { class: "axis", "aria-hidden": "true" }, ...marks.map((n) => high(el("span", {}, axis(n)), n))), plot,
    el("div", { class: "under", "aria-hidden": "true" }, ...parts.map((p) => el("span", {}, p.label ? el("b", {}, p.label) : null))));
}

/** Things by size: a name, a number and a bar. */
export function bars(rows, show) {
  const most = Math.max(1, ...rows.map((r) => r.value));
  return el("dl", { class: "sizes" }, ...rows.map(({ name, value, title = "" }) => {
    const bar = el("i", { "aria-hidden": "true" });
    bar.style.width = `${(value / most) * 100}%`;
    return el("div", { title }, el("dt", { class: "ellipsis" }, name), el("dd", {}, show(value)), bar);
  }));
}
