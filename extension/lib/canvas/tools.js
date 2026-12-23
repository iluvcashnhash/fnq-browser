/**
 * The drawing tools. `stage` is what the board offers them:
 * `toPlane`, `zoom()`, `add(list)`, `trash(list)`, `items()`, `chosen()`, `pick(ids)`,
 * `restyle(change)`, `write(place)`, `under(event)`, `addFiles()`.
 */
import { attempt, el, icon, t } from "../ui.js";
import { COLORS, openMenu } from "../menu.js";
import { cornersOf, guess, settle, simplify } from "./geometry.js";
import { PLAIN, lettersOf, outline, svg } from "./art.js";

const TOOLS = [["select", "pointer", "KeyV"], ["hand", "hand", "KeyH"], ["pen", "pencil", "KeyP"], ["marker", "marker", "KeyM"], ["eraser", "eraser", "KeyE"],
  ["line", "line", "KeyL"], ["arrow", "arrow", "KeyA"], ["shape", "rect", "KeyR"], ["poly", "poly", "KeyG"], ["text", "text", "KeyT"]];
export const SHAPES = ["rect", "ellipse", "triangle", "diamond", "hexagon", "star"];
export const WIDTHS = [2, 4, 8];
const SIZES = [12, 14, 18, 24, 28, 36, 44, 56, 72, 96, 144, 200];
/** The next usual size of letters in a direction. */
export const stepSize = (size, by) => (by > 0 ? SIZES.find((s) => s > size + 0.5) ?? Math.min(1000, size * 1.25) : SIZES.findLast((s) => s < size - 0.5) ?? Math.max(6, size / 1.25));
const FONTS = ["sans", "serif", "mono", "round", "hand", "poster"];
const SIDES = ["left", "center", "right"];
const LINES = ["bold", "italic", "underline", "strike"];
const STEP = 13; // half of the dots on the board
const HOLD = 550; // milliseconds before a stroke becomes a shape
const KEPT = "fnq-tools";

export function setupTools(stage) {
  const plane = document.querySelector("#plane");
  const measure = document.querySelector("#measure");
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEPT)) ?? {}; } catch { return {}; } })();
  const state = { shape: "rect", color: null, width: 4, dash: false, fill: "none", grid: false, size: 28, look: PLAIN, ...saved, tool: "select" };
  let poly = null; // corners of a polygon that is being built

  /* ---------- buttons ---------- */

  const buttons = new Map(TOOLS.map(([name, picture, code]) => [name, el("button", {
    class: "square", title: `${t(`tool_${name}`)} (${code.at(-1)})`, "aria-label": t(`tool_${name}`), onclick: (e) => {
      if (name !== "shape") return use(name);
      openMenu(e.currentTarget, SHAPES.map((s) => ({ label: t(`shape_${s}`), icon: s, checked: s === state.shape, run: () => use("shape", s) })));
    },
  }, icon(picture))]));
  const grid = el("button", { class: "square", title: `${t("snapToGrid")} (S)`, "aria-label": t("snapToGrid"), onclick: () => set({ grid: !state.grid }) }, icon("grid"));
  document.querySelector("#tools").append(...buttons.values(), el("button", { class: "square", title: t("addFiles"), "aria-label": t("addFiles"), onclick: stage.addFiles }, icon("picture")), grid);

  const choice = (name, value, ...inside) => el("button", { class: "square", title: t(`${name}_${value}`), "aria-label": t(`${name}_${value}`), onclick: () => change({ [name]: value }) }, ...inside);
  const colors = [null, ...COLORS].map((c) => [c, el("button", { class: "swatch", title: t(`color_${c ?? "none"}`), "aria-label": t(`color_${c ?? "none"}`), data: c ? { color: c } : {}, onclick: () => change({ color: c }) })]);
  const widths = WIDTHS.map((w) => { const b = choice("width", w, el("span", { class: "thick" })); b.firstChild.style.height = `${w}px`; return [w, b]; });
  const fills = ["none", "tint", "solid"].map((f) => [f, choice("fill", f, el("span", { class: `sample ${f}` }))]);
  const dash = el("button", { class: "square", title: t("dashed"), "aria-label": t("dashed"), onclick: () => change({ dash: !state.dash }) }, icon("dash"));
  const look = document.querySelector("#look");
  const drawing = el("div", { class: "part" }, ...widths.map(([, b]) => b), el("span", { class: "bar" }), ...fills.map(([, b]) => b), dash);

  // Letters have choices of their own.
  let letters = PLAIN; // of what is picked, or of the next text
  const button = (label, onclick, ...inside) => el("button", { class: "square", title: t(label), "aria-label": t(label), onclick }, ...inside);
  const dress = (next) => change({ look: next });
  const font = el("button", { class: "font", title: t("textFont"), "aria-label": t("textFont"), "aria-haspopup": "menu", onclick: (e) => openMenu(e.currentTarget, FONTS.map((f) => ({ label: t(`font_${f}`), font: f, checked: f === letters.font, run: () => dress({ font: f }) }))) });
  const sizeNow = el("button", { class: "size", title: t("textSize"), "aria-label": t("textSize"), "aria-haspopup": "menu", onclick: (e) => openMenu(e.currentTarget, SIZES.map((s) => ({ label: String(s), checked: String(s) === sizeNow.textContent, run: () => change({ size: s }) }))) });
  const lines = LINES.map((name) => [name, button(`text_${name}`, () => dress({ [name]: !letters[name] }), el("span", { class: `letter ${name}`, "aria-hidden": "true" }, t("textLetter")))]);
  const align = button("textAlign", (e) => openMenu(e.currentTarget, SIDES.map((s) => ({ label: t(`align_${s}`), icon: `align-${s}`, checked: s === letters.align, run: () => dress({ align: s }) }))));
  const behind = button("textBack", (e) => openMenu(e.currentTarget, [
    { colors: letters.back, none: true, run: (back) => dress({ back }) },
    { label: t("textSolid"), icon: letters.solid ? "check" : undefined, checked: letters.solid, run: () => dress({ solid: !letters.solid, back: letters.back ?? "yellow" }) },
  ]), el("span", { class: "behind" }, t("textLetter")));
  for (const b of [align, behind]) b.setAttribute("aria-haspopup", "menu");
  const writing = el("div", { class: "part" }, font, el("span", { class: "bar" }), button("textSmaller", () => change({ step: -1 }), icon("minus")), sizeNow, button("textLarger", () => change({ step: 1 }), icon("plus")),
    el("span", { class: "bar" }), ...lines.map(([, b]) => b), el("span", { class: "bar" }), align, behind);
  look.append(el("div", { class: "colors" }, ...colors.map(([, b]) => b)), drawing, writing);

  // A click on a button leaves the focus on the board, so that keys go on working there.
  for (const bar of document.querySelectorAll("#tools, #look")) bar.addEventListener("mousedown", (e) => e.preventDefault());

  function set(next) {
    Object.assign(state, next);
    const { tool, ...rest } = state;
    localStorage.setItem(KEPT, JSON.stringify(rest));
    show();
  }
  /** A new color or line goes to what is picked, and to what is drawn next. */
  function change(next) {
    const { step, look: some, ...rest } = next;
    const one = textNow();
    set({ ...rest, ...(step ? { size: stepSize(one?.size ?? state.size, step) } : {}), ...(some ? { look: { ...state.look, ...some } } : {}) });
    stage.restyle(next);
    show();
  }
  /** The text that is picked or being written. */
  const textNow = () => stage.writing()?.art ?? stage.chosen().find((c) => c.art?.kind === "text")?.art;
  function use(tool, shape = state.shape) {
    cancel();
    set({ tool, shape });
    if (!["select", "hand"].includes(tool)) stage.pick([]);
  }
  function show() {
    for (const [name, b] of buttons) b.setAttribute("aria-pressed", name === state.tool);
    grid.setAttribute("aria-pressed", state.grid);
    buttons.get("shape").replaceChildren(icon(state.shape));
    document.querySelector("#view").dataset.tool = state.tool;
    const art = stage.chosen().filter((c) => c.art && c.art.kind !== "media");
    const words = textNow();
    look.hidden = !art.length && !words && ["select", "hand", "eraser"].includes(state.tool);
    writing.hidden = !words && state.tool !== "text";
    drawing.hidden = art.length ? art.every((c) => c.art.kind === "text") : !writing.hidden;
    // With something picked the bar tells how that looks, otherwise how the next thing will look.
    const one = stage.writing() ?? art[0];
    const now = one ? { color: one.color ?? null, ...art.find((c) => c.art.style)?.art.style } : state;
    letters = words ? lettersOf(words) : state.look;
    font.replaceChildren(el("span", { data: { font: letters.font } }, t(`font_${letters.font}`)), icon("chevron"));
    sizeNow.textContent = Math.round(words?.size ?? state.size);
    for (const [name, b] of lines) b.setAttribute("aria-pressed", letters[name]);
    align.replaceChildren(icon(`align-${letters.align}`));
    behind.firstChild.classList.toggle("solid", letters.solid);
    if (letters.back) behind.firstChild.dataset.color = letters.back; else delete behind.firstChild.dataset.color;
    for (const [c, b] of colors) b.setAttribute("aria-checked", c === now.color);
    for (const [w, b] of widths) b.setAttribute("aria-pressed", w === now.width);
    for (const [f, b] of fills) b.setAttribute("aria-pressed", f === now.fill);
    dash.setAttribute("aria-pressed", Boolean(now.dash));
  }

  /* ---------- drawing ---------- */

  const snap = (p) => (state.grid ? { x: Math.round(p.x / STEP) * STEP, y: Math.round(p.y / STEP) * STEP } : p);
  const style = () => ({ width: state.width, dash: state.dash, fill: state.fill });
  const pathArt = (points, more = {}) => {
    const { box, points: flat } = settle(points);
    return { ...box, color: state.color, art: { kind: "path", points: flat, smooth: false, closed: false, arrow: false, soft: false, style: { ...style(), ...(more.closed ? {} : { fill: "none" }) }, ...more } };
  };
  const boxArt = (kind, box) => (kind === "rect" || kind === "ellipse"
    ? { ...box, color: state.color, art: { kind, style: style() } } : pathArt(cornersOf(kind, box), { closed: true }));

  function draft() {
    const box = svg("svg", { class: "draft" });
    if (state.color) box.dataset.color = state.color;
    plane.append(box);
    return {
      draw(thing) {
        const g = svg("g", { transform: `translate(${thing.x} ${thing.y})` }, ...outline(thing.art, thing.w, thing.h));
        box.replaceChildren(g);
      },
      /** The draft stays until the real thing is there, so nothing blinks. */
      async keep(thing) { try { return await stage.add([thing]); } finally { box.remove(); } },
      drop: () => box.remove(),
    };
  }
  function tell(e, text) {
    measure.hidden = !text;
    const base = measure.parentElement.getBoundingClientRect();
    measure.textContent = text;
    Object.assign(measure.style, { left: `${e.clientX - base.x + 16}px`, top: `${e.clientY - base.y + 16}px` });
  }
  const lineSize = (a, b) => `${Math.round(Math.hypot(b.x - a.x, b.y - a.y))}, ${Math.round(((Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI + 360) % 360)}°`;

  function ink(e) {
    const marker = state.tool === "marker";
    const points = [stage.toPlane(e.clientX, e.clientY)];
    const sheet = draft();
    const look = { smooth: true, soft: marker, style: { ...style(), fill: "none", dash: marker ? false : state.dash, width: marker ? state.width * 5 : state.width } };
    let made = null; // the shape that was recognised, after which the stroke is over
    let timer;
    const stroke = () => pathArt(points.length > 1 ? points : [points[0], { x: points[0].x + 0.1, y: points[0].y }], look);
    const recognise = () => {
      const found = !marker && guess(simplify(points, 1 / stage.zoom()));
      if (!found) return;
      made = found.box ? boxArt(found.kind, found.box) : pathArt(found.points, { closed: found.kind === "polygon" });
      sheet.draw(made);
    };
    sheet.draw(stroke());
    return {
      move(dx, dy, m) {
        if (made) return;
        if (m.shiftKey) points.splice(1); // a straight line from the start
        const all = m.shiftKey ? [m] : m.getCoalescedEvents?.() ?? [];
        for (const p of all.length ? all : [m]) points.push(stage.toPlane(p.clientX, p.clientY));
        sheet.draw(stroke());
        clearTimeout(timer);
        timer = setTimeout(recognise, HOLD);
      },
      end(up) {
        clearTimeout(timer);
        if (up.type === "pointercancel") return sheet.drop();
        if (!made && points.length > 2) points.splice(0, Infinity, ...simplify(points, 0.6 / stage.zoom()));
        attempt(sheet.keep)(made ?? stroke());
      },
      click(up) { this.end(up); }, // a dot
    };
  }

  function dragShape(e) {
    const from = snap(stage.toPlane(e.clientX, e.clientY));
    const sheet = draft();
    const { tool, shape } = state;
    let thing = null;
    return {
      move(dx, dy, m) {
        let to = snap(stage.toPlane(m.clientX, m.clientY));
        if (tool === "shape") {
          let [w, h] = [to.x - from.x, to.y - from.y];
          if (m.shiftKey) { const side = Math.max(Math.abs(w), Math.abs(h)); [w, h] = [side * (Math.sign(w) || 1), side * (Math.sign(h) || 1)]; }
          thing = boxArt(shape, { x: from.x + Math.min(0, w), y: from.y + Math.min(0, h), w: Math.max(1, Math.abs(w)), h: Math.max(1, Math.abs(h)) });
          tell(m, `${Math.round(Math.abs(w))} × ${Math.round(Math.abs(h))}`);
        } else {
          if (m.shiftKey) to = straight(from, to);
          thing = pathArt([from, to], { arrow: tool === "arrow" });
          tell(m, lineSize(from, to));
        }
        sheet.draw(thing);
      },
      end(up) {
        tell(up, "");
        if (!thing || up.type === "pointercancel") return sheet.drop();
        finish(sheet, thing);
      },
      click(up) {
        // A click without a drag makes a shape of a usual size.
        if (tool !== "shape") return sheet.drop();
        finish(sheet, boxArt(shape, { x: from.x - 65, y: from.y - 52, w: 130, h: 104 }));
      },
    };
  }
  const straight = (a, b) => {
    const [long, step] = [Math.hypot(b.x - a.x, b.y - a.y), Math.PI / 12];
    const turn = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step;
    return { x: a.x + long * Math.cos(turn), y: a.y + long * Math.sin(turn) };
  };
  const finish = attempt(async (sheet, thing) => {
    const made = await sheet.keep(thing);
    use("select");
    stage.pick(made.map((c) => c.id));
  });

  function erase(e) {
    const gone = new Set();
    let last = { x: e.clientX, y: e.clientY };
    const rub = (m) => {
      // A quick move skips places, so everything on the way is looked at too.
      const steps = Math.max(1, Math.ceil(Math.hypot(m.clientX - last.x, m.clientY - last.y) / 8));
      for (let i = 1; i <= steps; i++) touch({ clientX: last.x + ((m.clientX - last.x) * i) / steps, clientY: last.y + ((m.clientY - last.y) * i) / steps });
      last = { x: m.clientX, y: m.clientY };
    };
    const touch = (at) => {
      for (const card of stage.under(at)) {
        // Notes and files are too easy to lose with a rubber.
        if (!card.art || card.art.kind === "media" || gone.has(card)) continue;
        gone.add(card);
        plane.querySelector(`[data-id="${card.id}"]`)?.classList.add("rubbed");
      }
    };
    rub(e);
    const end = () => stage.trash([...gone]);
    return { move: (dx, dy, m) => (m.getCoalescedEvents?.() ?? [m]).forEach(rub), end, click: end };
  }

  /* ---------- polygons, one corner at a time ---------- */

  function corner(e) {
    const add = (up) => {
      const at = snap(stage.toPlane(up.clientX, up.clientY));
      const near = (p) => Math.hypot(p.x - at.x, p.y - at.y) * stage.zoom() < 10;
      if (!poly) poly = { points: [at], sheet: draft() };
      else if (poly.points.length > 2 && near(poly.points[0])) return endPoly(true);
      else if (near(poly.points.at(-1))) return endPoly(false);
      else poly.points.push(at);
      follow(up);
    };
    return { move: (dx, dy, m) => follow(m), end: add, click: add };
  }
  function follow(e) {
    if (!poly) return;
    let at = snap(stage.toPlane(e.clientX, e.clientY));
    const last = poly.points.at(-1);
    if (e.shiftKey) at = straight(last, at);
    poly.sheet.draw(pathArt([...poly.points, at], { style: { ...style(), fill: "none" } }));
    tell(e, lineSize(last, at));
  }
  function endPoly(closed) {
    const { points, sheet } = poly;
    poly = null;
    measure.hidden = true;
    if (points.length < 2) return sheet.drop();
    finish(sheet, pathArt(points, { closed }));
  }
  document.querySelector("#view").addEventListener("pointermove", (e) => { if (poly && !e.buttons) follow(e); });

  function cancel() {
    if (!poly) return false;
    poly.sheet.drop();
    poly = null;
    measure.hidden = true;
    return true;
  }

  show();
  return {
    state, show, use, snap, tell, lineSize,
    /** What a press on the board does with the tool in hand, or null when the board decides. */
    press(e) {
      const { tool } = state;
      if (tool === "pen" || tool === "marker") return ink(e);
      if (tool === "eraser") return erase(e);
      if (tool === "poly") return corner(e);
      if (tool === "text") return { click: (up) => { const at = stage.toPlane(up.clientX, up.clientY); use("select"); stage.write({ x: at.x, y: at.y - state.size * 0.65, color: state.color, art: { kind: "text", size: state.size, look: state.look } }); }, move() {} };
      return ["line", "arrow", "shape"].includes(tool) ? dragShape(e) : null;
    },
    /** ⌘B, ⌘I and ⌘U, for text that is picked or being written. */
    letterKey(e) {
      const name = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && textNow() && { KeyB: "bold", KeyI: "italic", KeyU: "underline" }[e.code];
      if (name) dress({ [name]: !lettersOf(textNow())[name] });
      return Boolean(name);
    },
    /** Returns true when the key belongs to a tool. */
    key(e) {
      if (poly && e.key === "Enter") { endPoly(false); return true; }
      if (e.key === "Escape" && (cancel() || state.tool !== "select")) { use("select"); return true; }
      const found = TOOLS.find(([, , code]) => code === e.code);
      if (found) use(found[0], found[0] === "shape" ? "rect" : undefined);
      else if (e.code === "KeyO") use("shape", "ellipse");
      else if (e.code === "KeyS") set({ grid: !state.grid });
      else return false;
      return true;
    },
  };
}
