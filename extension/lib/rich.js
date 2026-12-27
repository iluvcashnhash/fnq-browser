/**
 * The field in which a note is written. It shows the text the way it will look, and gives and takes it as Markdown.
 *
 * A note is a list of lines, and every line is one element of the field. The browser types inside a line; whatever
 * goes beyond one line is done here. A line never changes, a new one takes its place, so a step back is just an older list.
 *
 * A formula is a part of the text of its line. While the caret is elsewhere, one element that nobody can type into is
 * drawn in its place and counts as many letters as its source has. The caret opens the source.
 */
import { attempt, el, icon, t } from "./ui.js";
import { askName } from "./dialog.js";
import { mediaView } from "./canvas/art.js";
import { upload } from "./canvas/media.js";
import { openMenu } from "./menu.js";
import { cut, lengthOf, linesOf, plain, runsOf, sameMarks, textOf, tidyRuns, TYPED, write } from "./rich-lines.js";
import { linesFromHtml } from "./rich-paste.js";
import { blockAt, formulas, unfinished } from "./math/find.js";
import { drawing, load, ready } from "./math/view.js";
import { keys } from "./system.js";

const OWN = "application/x-fnq-note";
const LISTS = ["ul", "ol", "task"];
const STYLES = [["p", "styleText"], ["h1", "styleTitle"], ["h2", "styleHeading"], ["h3", "styleSmall"]];
const WHOLE = ["media", "wait", "hr"]; // nothing can be typed into these
const MOST_STEPS = 200;
const PIECES = { strong: "strong", em: "em", s: "s", mark: "mark", code: "code" };
const isWhole = (line) => WHOLE.includes(line.type);
const empty = () => ({ type: "p", runs: [] });
/** A text that lost the end of its block of formulas goes on as one line. */
const flat = (runs) => runs.map((run) => ({ ...run, t: run.t.replaceAll("\n", " ") }));

const found = new WeakMap(); // line -> its formulas
const NOT_TEXT = "\ue000"; // stands for code, in which there are no formulas
function formulasOf(line) {
  if (isWhole(line) || line.type === "code") return [];
  if (!found.has(line)) {
    const text = line.runs.map((run) => (run.m.code ? NOT_TEXT.repeat(run.t.length) : run.t)).join("");
    found.set(line, formulas(text).filter((f) => !text.slice(f.from, f.to).includes(NOT_TEXT)).map((f) => ({ ...f, source: text.slice(f.from, f.to) })));
  }
  return found.get(line);
}

export function richText(root, bar, { onInput }) {
  let lines = [empty()];
  let given = ""; // the text as it came, until something is changed
  let changed = false;
  let pending = null; // how the next letter looks, if not like the one before it
  let last = { anchor: { i: 0, at: 0 }, focus: { i: 0, at: 0 } };
  let undone = [], done = [], step = { kind: "", when: 0 };
  let session = 0;
  const arriving = new Set();

  /* ---------- drawing ---------- */

  function runView({ t: text, m }, inside = document.createTextNode(text)) {
    let node = inside;
    for (const [name, tag] of Object.entries(PIECES)) if (m[name]) node = el(tag, {}, node);
    return m.a ? el("a", { href: m.a, title: `${m.a}\n${t("linkOpenHow")}` }, node) : node;
  }
  const remove = (node) => () => { const i = lines.indexOf(node.line); if (i >= 0) act(() => { lines.splice(i, 1, ...(lines.length > 1 && i < lines.length - 1 ? [] : [empty()])); return { i, at: 0 }; }); };
  /** What a formula is in the page now: its drawing, or null for its source. `open` tells which ones show that. */
  const shown = (f, open) => (open(f) ? null : drawing(f));
  function textView(line, open) {
    const out = [];
    let at = 0;
    const text = (to) => { out.push(...cut(line.runs, at, to).map((run) => runView(run))); at = to; };
    for (const f of formulasOf(line)) {
      text(f.from);
      const [first] = cut(line.runs, f.from, f.to);
      const math = shown(f, open);
      if (math) out.push(runView(first, el("span", { class: f.block ? "math block" : "math", contentEditable: "false", data: { tex: f.source } }, math)));
      else out.push(el("span", { class: "tex", spellcheck: false }, ...cut(line.runs, f.from, f.to).map((run) => runView(run))));
      at = f.to;
    }
    text(Infinity);
    return out;
  }
  const closed = () => false;
  function lineView(line, open = closed) {
    const node = el("div", { class: "line", data: { type: line.type } });
    node.line = line;
    if (isWhole(line)) node.contentEditable = "false";
    if (line.type === "media") {
      const box = el("figure", { class: `media ${line.art.mime.split("/")[0]}` }, ...mediaView(line, true));
      box.append(el("button", { type: "button", class: "square remove", title: t("removeFile"), "aria-label": `${t("removeFile")}: ${line.art.name}`, onclick: remove(node) }, icon("close")));
      node.append(box);
    } else if (line.type === "wait") node.append(el("div", { class: "arriving" }, el("b", { class: "ellipsis" }, line.name), line.progress));
    else if (line.type === "hr") node.append(el("hr"));
    else node.append(...(line.runs.length ? textView(line, open) : [el("br")]));
    if (line.indent) node.style.setProperty("--indent", line.indent);
    if (line.type === "ol") node.dataset.n = `${line.n}.`;
    if (line.type === "task") node.dataset.done = Boolean(line.done);
    return node;
  }
  function render() {
    const known = new Map([...root.children].map((node) => [node.line, node]));
    const wanted = lines.map((line) => known.get(line) ?? lineView(line));
    // Nodes that stay where they are are not touched, or a video would start again.
    wanted.forEach((node, i) => { if (root.children[i] !== node) root.insertBefore(node, root.children[i] ?? null); });
    while (root.childNodes.length > wanted.length) root.lastChild.remove();
    root.toggleAttribute("data-empty", lines.length === 1 && lines[0].type === "p" && !lines[0].runs.length);
  }

  /* ---------- formulas ---------- */

  let held = false; // the pointer is down, and nothing may move under it
  let composing = false;
  const peek = el("div", { class: "math-peek", hidden: true });
  document.body.append(peek);
  const formulaAt = ({ i, at }, inside = false) => formulasOf(lines[i]).find((f) => (inside ? f.from < at && at < f.to : f.from <= at && at <= f.to));

  /** Opens the formula at the caret, closes the others, and shows under the open one how it looks. */
  function dressUp() {
    if (held || composing) return;
    if (!ready()) { if (lines.some((line) => formulasOf(line).length)) load(); return; }
    const { anchor, focus } = last;
    const here = document.activeElement === root;
    const single = anchor.i === focus.i && anchor.at === focus.at;
    const opened = (i) => (f) => here && [anchor, focus].some((p) => p.i === i && (single ? f.from <= p.at && p.at <= f.to : f.from < p.at && p.at < f.to));
    let moved = false;
    lines.forEach((line, i) => {
      const node = root.children[i];
      const list = formulasOf(line);
      if (!node || (!list.length && !node.querySelector(".math, .tex"))) return;
      const open = opened(i);
      const wanted = list.map((f) => (shown(f, open) ? "" : "=") + f.source).join("\0");
      const now = [...node.querySelectorAll(".math, .tex")].map((n) => (n.dataset.tex ?? `=${n.textContent}`)).join("\0");
      if (wanted === now) return;
      node.replaceWith(lineView(line, open));
      if (here && (i === anchor.i || i === focus.i)) moved = true;
    });
    if (moved) getSelection().setBaseAndExtent(...domSpot(anchor), ...domSpot(focus));
    glance(here && single ? formulaAt(focus) : null);
  }
  function glance(f) {
    const math = f && drawing(f);
    const node = math && [...root.children[last.focus.i].querySelectorAll(".tex")].find((n) => n.textContent === f.source);
    peek.hidden = !node;
    if (!node) return;
    peek.replaceChildren(math);
    const [box, field] = [node.getBoundingClientRect(), root.getBoundingClientRect()];
    if (box.bottom < field.top || box.top > field.bottom) { peek.hidden = true; return; }
    const { width, height } = peek.getBoundingClientRect();
    const below = box.bottom + 6;
    Object.assign(peek.style, { left: `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`, top: `${below + height > innerHeight - 8 ? box.top - height - 6 : below}px` });
  }
  document.addEventListener("math", dressUp);
  root.addEventListener("focusin", () => dressUp());
  root.addEventListener("focusout", () => { if (document.hasFocus()) dressUp(); });
  root.addEventListener("scroll", () => { if (!peek.hidden) dressUp(); });
  new ResizeObserver(() => { if (!root.offsetParent) peek.hidden = true; }).observe(root);

  /* ---------- where the caret is ---------- */

  const isDrawn = (node) => node.nodeType === Node.ELEMENT_NODE && node.classList.contains("math");
  const lettersIn = (node) => (node.nodeType === Node.TEXT_NODE ? node.length : isDrawn(node) ? node.dataset.tex.length : [...node.childNodes].reduce((sum, child) => sum + lettersIn(child), 0));
  /** How many letters of the line stand before a place in the page. */
  function lettersBefore(top, node, offset) {
    const drawn = node.parentElement?.closest(".math") ?? (isDrawn(node) ? node : null);
    if (drawn && top.contains(drawn)) return lettersBefore(top, drawn.parentNode, [...drawn.parentNode.childNodes].indexOf(drawn)) + (offset ? drawn.dataset.tex.length : 0);
    let sum = node.nodeType === Node.TEXT_NODE ? offset : [...node.childNodes].slice(0, offset).reduce((all, child) => all + lettersIn(child), 0);
    for (let now = node; now !== top; now = now.parentNode) for (let prior = now.previousSibling; prior; prior = prior.previousSibling) sum += lettersIn(prior);
    return sum;
  }

  function spot(node, offset) {
    if (node === root) return offset < lines.length ? { i: offset, at: 0 } : { i: lines.length - 1, at: lengthOf(lines.at(-1)) };
    let top = node;
    while (top && top.parentNode !== root) top = top.parentNode;
    const i = top ? [...root.children].indexOf(top) : -1;
    if (i < 0) return null;
    if (!lines[i] || isWhole(lines[i])) return { i, at: 0 };
    return { i, at: lettersBefore(top, node, offset) };
  }
  function look() {
    const now = getSelection();
    // Without the focus the page may have lost the place, and the last one is right.
    if (document.activeElement !== root || !now.anchorNode || !root.contains(now.anchorNode) || !root.contains(now.focusNode)) return null;
    const [anchor, focus] = [spot(now.anchorNode, now.anchorOffset), spot(now.focusNode, now.focusOffset)];
    return anchor && focus ? { anchor, focus } : null;
  }
  const before = (a, b) => a.i < b.i || (a.i === b.i && a.at <= b.at);
  /** The marked part, from its beginning to its end. */
  function range() {
    const { anchor, focus } = look() ?? last;
    const fit = ({ i, at }) => { const n = Math.min(i, lines.length - 1); return { i: n, at: Math.min(at, lengthOf(lines[n])) }; };
    const [a, b] = [fit(anchor), fit(focus)];
    return before(a, b) ? [a, b] : [b, a];
  }
  function domSpot({ i, at }) {
    const node = root.children[i];
    if (isWhole(lines[i])) return [root, i];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => (n.nodeType === Node.TEXT_NODE || isDrawn(n) ? NodeFilter.FILTER_ACCEPT : n.closest(".math") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP));
    const beside = (n, after) => [n.parentNode, [...n.parentNode.childNodes].indexOf(n) + after];
    let rest = at, end = [node, 0];
    for (let n = walker.nextNode(); n;) {
      const size = lettersIn(n);
      if (isDrawn(n)) { if (rest < size) return beside(n, rest ? 1 : 0); end = beside(n, 1); while ((n = walker.nextNode()) && n.parentElement?.closest(".math")); } else { if (rest <= size) return [n, rest]; end = [n, size]; n = walker.nextNode(); }
      rest -= size;
    }
    return end;
  }
  function select(anchor, focus = anchor) {
    last = { anchor, focus };
    root.focus({ preventScroll: true });
    last = { anchor, focus };
    dressUp();
    getSelection().setBaseAndExtent(...domSpot(anchor), ...domSpot(focus));
    const node = root.children[focus.i];
    node?.scrollIntoView({ block: "nearest" });
  }

  /* ---------- changes ---------- */

  function remember(kind) {
    const now = performance.now();
    // Letters that are typed in one go are one step.
    if (kind === "typing" && step.kind === kind && now - step.when < 900) { step.when = now; return; }
    step = { kind, when: now };
    done.push({ lines: [...lines], at: look() ?? last });
    if (done.length > MOST_STEPS) done.shift();
    undone = [];
  }
  function tell() { changed = true; showBar(); onInput(); }
  /** Numbers follow each other, also after a line came in between. */
  function renumber() {
    const at = [];
    lines = lines.map((line) => {
      const depth = line.indent ?? 0;
      if (!LISTS.includes(line.type)) { at.length = 0; return line; }
      at.length = depth + 1;
      if (line.type !== "ol") { at[depth] = undefined; return line; }
      const n = at[depth] === undefined ? line.n : at[depth] + 1;
      at[depth] = n;
      return n === line.n ? line : { ...line, n };
    });
  }
  /** Runs one change of the lines. `change` returns where the caret, or the marked part, is then. */
  function act(change, kind = "change") {
    remember(kind);
    const to = change();
    if (!lines.length) lines = [empty()];
    // There has to be a place to write on after a picture at the end.
    if (isWhole(lines.at(-1))) lines.push(empty());
    renumber();
    render();
    pending = null;
    if (to) select(...(Array.isArray(to) ? to : [to]));
    tell();
  }
  function walk(from, to) {
    const back = from.pop();
    if (!back) return;
    to.push({ lines: [...lines], at: look() ?? last });
    lines = [...back.lines];
    step = { kind: "", when: 0 };
    render();
    const fit = ({ i, at }) => { const n = Math.min(i, lines.length - 1); return { i: n, at: Math.min(at, lengthOf(lines[n])) }; };
    select(fit(back.at.anchor), fit(back.at.focus));
    tell();
  }
  const undo = () => walk(done, undone);
  const redo = () => walk(undone, done);

  /** Takes out what is marked and joins what is left. Returns the place. */
  function take(from, to) {
    const [a, b] = [lines[from.i], lines[to.i]];
    if (from.i === to.i && isWhole(a)) { lines.splice(from.i, 1, empty()); return { i: from.i, at: 0 }; }
    let head = isWhole(a) ? empty() : a;
    let runs = [...(isWhole(a) ? [] : cut(a.runs, 0, from.at)), ...(isWhole(b) ? [] : cut(b.runs, to.at))];
    if (from.i !== to.i) { runs = flat(runs); if (head.type === "math") head = { type: "p" }; }
    // Several whole lines leave nothing behind, not even their look.
    lines.splice(from.i, to.i - from.i + 1, from.i !== to.i && !runs.length ? empty() : { ...head, runs: tidyRuns(runs) });
    return { i: from.i, at: isWhole(a) ? 0 : from.at };
  }
  const isMark = ([a, b]) => a.i !== b.i || a.at !== b.at;

  function marksAt({ i, at }) {
    let n = 0;
    for (const run of lines[i].runs ?? []) { n += run.t.length; if (n >= at) return run.m; }
    return lines[i].runs?.at(-1)?.m ?? {};
  }
  function put(text, marks) {
    const [a, b] = range();
    act(() => {
      const at = isMark([a, b]) ? take(a, b) : a;
      if (isWhole(lines[at.i])) { lines.splice(at.i + 1, 0, empty()); at.i++; at.at = 0; }
      const line = lines[at.i];
      const m = marks ?? marksAt(at);
      lines[at.i] = { ...line, runs: tidyRuns([...cut(line.runs, 0, at.at), { t: text, m }, ...cut(line.runs, at.at)]) };
      return { i: at.i, at: at.at + text.length };
    }, "typing");
    typed();
  }
  function insertLines(more) {
    const [a, b] = range();
    // Into the source of a formula goes plain text.
    if (!isMark([a, b]) && more.every((line) => !isWhole(line)) && formulaAt(a, true)) return put(more.map(plain).join(lines[a.i].type === "math" ? "\n" : " "), {});
    act(() => {
      const at = isMark([a, b]) ? take(a, b) : a;
      const line = lines[at.i];
      if (more.length === 1 && more[0].type === "p" && !isWhole(line)) {
        lines[at.i] = { ...line, runs: tidyRuns([...cut(line.runs, 0, at.at), ...more[0].runs, ...cut(line.runs, at.at)]) };
        return { i: at.i, at: at.at + lengthOf(more[0]) };
      }
      const whole = isWhole(line);
      const head = whole ? [line] : at.at ? [{ ...line, runs: cut(line.runs, 0, at.at) }] : [];
      const rest = whole ? [] : cut(line.runs, at.at);
      const added = [...more];
      let end = lengthOf(added.at(-1));
      if (rest.length) {
        if (isWhole(added.at(-1))) { added.push({ ...line, runs: rest }); end = 0; } else added.push({ ...added.pop(), runs: tidyRuns([...more.at(-1).runs, ...rest]) });
      }
      lines.splice(at.i, 1, ...head, ...added);
      return { i: at.i + head.length + added.length - 1, at: end };
    });
  }

  function enter(plainOne) {
    const [a, b] = range();
    act(() => {
      const at = isMark([a, b]) ? take(a, b) : a;
      const line = lines[at.i];
      if (isWhole(line)) { lines.splice(at.i + 1, 0, empty()); return { i: at.i + 1, at: 0 }; }
      const f = formulaAt(at, true);
      if (f?.block && ["p", "math"].includes(line.type) && f.source === plain(line).trim() && at.at > f.from + 1 && at.at < f.to - 1) {
        lines[at.i] = { type: "math", runs: tidyRuns([...cut(line.runs, 0, at.at), { t: "\n", m: {} }, ...cut(line.runs, at.at)]) };
        return { i: at.i, at: at.at + 1 };
      }
      const goesOn = LISTS.includes(line.type) || line.type === "quote";
      // An empty item ends the list.
      if (goesOn && !line.runs.length) { lines[at.i] = line.indent ? { ...line, indent: line.indent - 1 } : empty(); return at; }
      lines[at.i] = { ...line, runs: cut(line.runs, 0, at.at) };
      const next = plainOne || line.type === "math" || !(goesOn || line.type === "code") ? { type: at.at || line.type === "math" ? "p" : line.type } : { ...line, done: false };
      lines.splice(at.i + 1, 0, { ...next, runs: cut(line.runs, at.at) });
      return { i: at.i + 1, at: 0 };
    });
  }
  function joinBack({ i }) {
    act(() => {
      const line = lines[i];
      // A block of several lines stays one.
      if (line.type === "math" && line.runs.length) { if (!i) return { i, at: 0 }; if (isWhole(lines[i - 1]) || !lines[i - 1].runs.length) { lines.splice(i - 1, 1); return { i: i - 1, at: 0 }; } return { i: i - 1, at: lengthOf(lines[i - 1]) }; }
      if (line.indent) { lines[i] = { ...line, indent: line.indent - 1 }; return { i, at: 0 }; }
      if (line.type !== "p") { lines[i] = isWhole(line) ? empty() : { type: "p", runs: line.runs }; return { i, at: 0 }; }
      if (!i) return { i, at: 0 };
      if (isWhole(lines[i - 1])) { lines.splice(i - 1, 1); return { i: i - 1, at: 0 }; }
      if (lines[i - 1].type === "math") { if (!line.runs.length) lines.splice(i, 1); return { i: i - 1, at: lengthOf(lines[i - 1]) }; }
      return take({ i: i - 1, at: lengthOf(lines[i - 1]) }, { i, at: 0 });
    });
  }
  function joinForward({ i, at }) {
    if (i === lines.length - 1 && !isWhole(lines[i])) return;
    act(() => {
      if (isWhole(lines[i])) { lines.splice(i, 1); return { i, at: 0 }; }
      if (isWhole(lines[i + 1])) { lines.splice(i + 1, 1); return { i, at }; }
      if (lines[i].type === "math" && lines[i].runs.length) { if (!lines[i + 1].runs?.length) lines.splice(i + 1, 1); return { i, at }; }
      if (lines[i + 1].type === "math") { if (!lines[i].runs.length) { lines.splice(i, 1); return { i, at: 0 }; } return { i: i + 1, at: 0 }; }
      return take({ i, at }, { i: i + 1, at: 0 });
    });
  }

  function setType(type) {
    const { anchor, focus } = look() ?? last;
    const [a, b] = range();
    act(() => {
      const all = lines.slice(a.i, b.i + 1).filter((line) => !isWhole(line));
      const off = type !== "p" && all.length > 0 && all.every((line) => line.type === type);
      for (let i = a.i; i <= b.i; i++) {
        if (isWhole(lines[i])) continue;
        const { indent } = lines[i];
        const runs = lines[i].type === "math" ? flat(lines[i].runs) : lines[i].runs;
        const to = off ? "p" : type;
        lines[i] = { type: to, runs: to === "code" ? tidyRuns(runs.map((run) => ({ t: run.t, m: {} }))) : runs, ...(LISTS.includes(to) && indent ? { indent } : {}), ...(to === "ol" ? { n: 1 } : {}) };
      }
      return [anchor, focus];
    });
  }
  function shift(by) {
    const { anchor, focus } = look() ?? last;
    const [a, b] = range();
    act(() => {
      for (let i = a.i; i <= b.i; i++) if (LISTS.includes(lines[i].type)) lines[i] = { ...lines[i], indent: Math.max(0, Math.min(4, (lines[i].indent ?? 0) + by)) };
      return [anchor, focus];
    });
  }
  const tickLine = (i) => { const { anchor, focus } = look() ?? last; act(() => { lines[i] = { ...lines[i], done: !lines[i].done }; return [anchor, focus]; }); };
  function setMark(name, value = true) {
    const { anchor, focus } = look() ?? last;
    let [a, b] = range();
    if (!isMark([a, b])) {
      if (name === "a" || isWhole(lines[a.i]) || lines[a.i].type === "code") return;
      const now = { ...(pending ?? marksAt(a)) };
      if (now[name]) delete now[name]; else now[name] = value;
      root.focus();
      pending = now;
      return showBar();
    }
    const parts = [];
    for (let i = a.i; i <= b.i; i++) {
      if (isWhole(lines[i]) || lines[i].type === "code") continue;
      let [from, to] = [i === a.i ? a.at : 0, i === b.i ? b.at : lengthOf(lines[i])];
      // On Windows a double click takes the space after the word too. A link does not begin or end with one.
      if (name === "a" && value) {
        const text = plain(lines[i]);
        while (from < to && /\s/.test(text[to - 1])) to--;
        while (from < to && /\s/.test(text[from])) from++;
      }
      // Markdown has no way to slant a part of a word.
      if (name === "em") {
        const text = plain(lines[i]);
        while (from > 0 && /[\p{L}\p{N}]/u.test(text[from - 1]) && /[\p{L}\p{N}]/u.test(text[from])) from--;
        while (to < text.length && /[\p{L}\p{N}]/u.test(text[to - 1]) && /[\p{L}\p{N}]/u.test(text[to])) to++;
      }
      // A formula has one look.
      for (const f of formulasOf(lines[i])) if (from < f.to && f.from < to) [from, to] = [Math.min(from, f.from), Math.max(to, f.to)];
      if (to > from) parts.push({ i, from, to });
    }
    const off = value === null || (name !== "a" && parts.every(({ i, from, to }) => cut(lines[i].runs, from, to).every((run) => run.m[name] || !run.t.trim())));
    act(() => {
      for (const { i, from, to } of parts) {
        const { runs } = lines[i];
        const inside = cut(runs, from, to).map(({ t: text, m }) => { const { [name]: _, ...rest } = m; return { t: text, m: off ? rest : { ...rest, [name]: value } }; });
        lines[i] = { ...lines[i], runs: tidyRuns([...cut(runs, 0, from), ...inside, ...cut(runs, to)]) };
      }
      return [anchor, focus];
    });
  }
  function link() {
    let [a, b] = range();
    if (isWhole(lines[a.i])) return;
    const now = marksAt(isMark([a, b]) ? { ...a, at: a.at + 1 } : a).a;
    if (now && !isMark([a, b])) {
      // The caret stands in a link, so it is about the whole of it.
      let from = 0;
      for (const run of lines[a.i].runs) { const to = from + run.t.length; if (run.m.a === now && from <= a.at && a.at <= to) { [a, b] = [{ i: a.i, at: from }, { i: a.i, at: to }]; break; } from = to; }
    }
    const back = () => select(a, b);
    askName({ title: "addLink", label: "linkAddress", name: now ?? "", max: 2000, more: now ? [{ label: "linkRemove", run: () => { back(); setMark("a", null); } }] : [], save: async (typedUrl) => {
      const url = address(typedUrl);
      if (!url) throw Object.assign(new Error("not an address"), { code: "bad_link" });
      setTimeout(() => { // the dialog gives the focus back first
        back();
        if (isMark([a, b])) setMark("a", url); else insertLines([{ type: "p", runs: [{ t: url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), m: { a: url } }] }]);
      });
    } });
  }
  function address(text) {
    const url = URL.parse(/^[a-z][\w+.-]*:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
    return url && /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.href.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16)}`) : null;
  }

  /* ---------- typing ---------- */

  /** Reads from the page what the browser has typed. */
  function read() {
    const nodes = [...root.childNodes];
    const fine = nodes.length === lines.length && nodes.every((node, i) => node.line === lines[i]);
    const at = look();
    if (fine && at) {
      for (const i of new Set([at.anchor.i, at.focus.i])) {
        if (isWhole(lines[i])) continue;
        nodes[i].line = lines[i] = { ...lines[i], runs: runsOf(nodes[i], {}, lines[i].type === "math") };
      }
      return false;
    }
    // The browser has made something of its own. Its text counts, and it is drawn anew.
    lines = nodes.map((node) => (node.line && isWhole(node.line) ? node.line : { type: "p", ...node.line, runs: node.nodeType === Node.TEXT_NODE ? tidyRuns([{ t: node.data, m: {} }]) : runsOf(node, {}, node.line?.type === "math") }));
    if (!lines.length) lines = [empty()];
    render();
    if (at) select(at.anchor, at.focus);
    return true;
  }
  /** Turns signs of Markdown into what they mean, as soon as they are complete. */
  function typed() {
    const at = (look() ?? last).focus;
    const line = lines[at.i];
    if (isWhole(line) || line.type === "code" || line.type === "math") return;
    const sign = TYPED(line, plain(line));
    if (sign) {
      const { skip, ...to } = sign;
      return act(() => {
        lines[at.i] = to.type === "hr" ? { type: "hr" } : { ...to, runs: cut(line.runs, skip) };
        if (to.type === "hr") { lines.splice(at.i + 1, 0, empty()); return { i: at.i + 1, at: 0 }; }
        return { i: at.i, at: Math.max(0, at.at - skip) };
      });
    }
    // The last sign of a formula that was written over several lines makes one of them.
    if (line.type === "p" && /(?:\$\$|\\\])\s*$/.test(plain(line))) {
      for (let i = at.i - 1; i >= 0 && lines[i].type === "p" && lines[i].runs.length; i--) {
        const block = blockAt(lines.slice(i, at.i + 1).map(plain), 0);
        if (block?.last !== at.i - i) continue;
        return act(() => { lines.splice(i, at.i - i + 1, { type: "math", runs: [{ t: block.text, m: {} }] }); return { i, at: block.text.length - lengthOf(line) + at.at }; });
      }
    }
    if (unfinished(plain(line).slice(0, at.at)) || formulaAt(at, true)) return;
    const runs = textOf(write(line.runs));
    const less = lengthOf(line) - lengthOf({ runs });
    if (less <= 0) return;
    const outside = marksAt(at);
    act(() => { lines[at.i] = { ...line, runs }; return { i: at.i, at: Math.max(0, at.at - less) }; });
    // What comes next is not bold any more.
    if (!sameMarks(marksAt((look() ?? last).focus), outside)) pending = outside;
    showBar();
  }

  const FORMATS = { formatBold: "strong", formatItalic: "em", formatStrikeThrough: "s" };
  root.addEventListener("beforeinput", (e) => {
    const { inputType: type } = e;
    const marked = range();
    const [a, b] = marked;
    const own = (run) => { e.preventDefault(); run?.(); };
    if (type === "historyUndo") return own(undo);
    if (type === "historyRedo") return own(redo);
    if (type.startsWith("format")) return own(FORMATS[type] && (() => setMark(FORMATS[type])));
    if (type === "insertParagraph") return own(() => enter(false));
    if (type === "insertLineBreak") return own(() => enter(true));
    if (type.startsWith("insertFrom") && type !== "insertFromComposition") return own();
    if (type.startsWith("delete")) {
      if (a.i !== b.i || (isMark(marked) && (isWhole(lines[a.i]) || formulasOf(lines[a.i]).length))) return own(() => act(() => take(a, b)));
      if (!isMark(marked)) {
        const forward = /Forward/.test(type);
        if (!forward && (a.at === 0 || isWhole(lines[a.i]))) return own(() => joinBack(a));
        if (forward && (a.at === lengthOf(lines[a.i]) || isWhole(lines[a.i]))) return own(() => joinForward(a));
      }
      return remember("deleting");
    }
    if (type === "insertText" && !e.isComposing) {
      const text = e.data ?? "";
      if (text.includes("\n")) return own(() => insertLines(linesOf(text)));
      if (a.i !== b.i || isWhole(lines[a.i]) || pending || (isMark(marked) && formulasOf(lines[a.i]).length)) return own(() => put(text, pending));
    }
    if (type === "insertLink" || type === "insertHorizontalRule" || /List$/.test(type)) return own();
    remember("typing");
  });
  root.addEventListener("compositionstart", () => {
    composing = true;
    const [a, b] = range();
    if (a.i !== b.i || isWhole(lines[a.i]) || (isMark([a, b]) && formulasOf(lines[a.i]).length)) act(() => take(a, b));
  });
  root.addEventListener("input", (e) => {
    pending = null;
    read();
    if (!e.isComposing) typed();
    root.toggleAttribute("data-empty", lines.length === 1 && lines[0].type === "p" && !lines[0].runs.length);
    last = look() ?? last;
    dressUp();
    tell();
  });
  root.addEventListener("compositionend", () => { composing = false; read(); typed(); last = look() ?? last; dressUp(); tell(); });

  root.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const command = (e.metaKey || e.ctrlKey) && !e.altKey;
    const own = (run) => { e.preventDefault(); run(); };
    if (command && e.code === "KeyZ") return own(e.shiftKey ? redo : undo);
    if (command && !e.shiftKey && { KeyB: 1, KeyI: 1 }[e.code]) return own(() => setMark(e.code === "KeyB" ? "strong" : "em"));
    if (command && e.shiftKey && e.code === "KeyX") return own(() => setMark("s"));
    if (command && e.shiftKey && e.code === "KeyH") return own(() => setMark("mark"));
    if (command && !e.shiftKey && e.code === "KeyK") return own(link);
    const [a] = range();
    if (command && e.key === "Enter" && lines[a.i].type === "task") return own(() => tickLine(a.i));
    // Outside of a list, Tab goes on to the next button as everywhere.
    if (e.key === "Tab" && LISTS.includes(lines[a.i].type)) own(() => shift(e.shiftKey ? -1 : 1));
  });

  document.addEventListener("selectionchange", () => {
    const now = look();
    if (!now) return;
    if (now.focus.i !== last.focus.i || now.focus.at !== last.focus.at) pending = null;
    last = now;
    dressUp();
    showBar();
  });
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, () => { if (held) { held = false; last = look() ?? last; dressUp(); } });
  root.addEventListener("pointerdown", (e) => {
    const drawn = e.target.closest?.(".math");
    if (drawn && e.button === 0 && !e.shiftKey) {
      e.preventDefault();
      const line = drawn.closest(".line");
      const at = lettersBefore(line, drawn, 0) + drawn.dataset.tex.length;
      // Right before the signs at its end.
      return select({ i: [...root.children].indexOf(line), at: at - (/(?:\$\$|\\[)\]])$/.test(drawn.dataset.tex) ? 2 : 1) });
    }
    held = e.button === 0;
    const node = e.target.closest?.(".line[data-type=task]");
    // The box is drawn in front of the text.
    if (node && e.button === 0 && e.clientX < node.getBoundingClientRect().left + parseFloat(getComputedStyle(node).paddingLeft)) { e.preventDefault(); tickLine(lines.indexOf(node.line)); }
  });
  root.addEventListener("click", (e) => {
    const to = e.target.closest?.("a[href]");
    if (!to) return;
    e.preventDefault();
    if ((e.metaKey || e.ctrlKey) && /^https?:/.test(to.href)) chrome.tabs.create({ url: to.href });
  });

  /* ---------- copying, pasting, files ---------- */

  function picked() {
    const [a, b] = range();
    return lines.slice(a.i, b.i + 1).filter((line) => line.type !== "wait").map((line, n) => (isWhole(line) ? line : { ...line, ...(n === 0 && a.at ? { type: "p" } : {}), runs: cut(line.runs, n === 0 ? a.at : 0, a.i + n === b.i ? b.at : undefined) }));
  }
  for (const type of ["copy", "cut"]) root.addEventListener(type, (e) => {
    const [a, b] = range();
    e.preventDefault();
    e.stopPropagation();
    if (!isMark([a, b])) return;
    const part = picked();
    const single = part.length === 1 && !isWhole(part[0]);
    const text = single ? plain(part[0]) : write(part);
    e.clipboardData.setData("text/plain", text.replace(/!\[([^\]\n]*)\]\(fnq-file:[^)\n]*\)/g, "$1"));
    e.clipboardData.setData(OWN, single ? write(part[0].runs) : text);
    if (type === "cut") act(() => take(a, b));
  });
  function bring(data) {
    const own = data.getData(OWN);
    if (own) return insertLines(linesOf(own));
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    const rich = html ? linesFromHtml(html) : [];
    // A copied picture comes with its address, and a copied table with a picture of itself.
    if (data.files.length && !rich.length) return addFiles([...data.files]);
    const [a, b] = range();
    if (isMark([a, b]) && a.i === b.i && /^https?:\/\/\S+$/.test(text.trim()) && address(text)) return setMark("a", address(text));
    if (rich.length && lines[a.i].type !== "code") return insertLines(rich);
    if (text) insertLines(lines[a.i].type === "code" ? text.replace(/\r\n?/g, "\n").split("\n").map((line) => ({ type: "code", runs: line ? [{ t: line, m: {} }] : [] })) : linesOf(text));
  }
  root.addEventListener("paste", (e) => { e.preventDefault(); e.stopPropagation(); bring(e.clipboardData); });
  root.addEventListener("dragstart", (e) => e.preventDefault());
  root.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; });
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const at = document.caretPositionFromPoint(e.clientX, e.clientY);
    const place = at && root.contains(at.offsetNode) ? spot(at.offsetNode, at.offset) : { i: lines.length - 1, at: lengthOf(lines.at(-1)) };
    select(place);
    bring(e.dataTransfer);
  });

  const addFiles = attempt(async (files) => {
    const mine = session;
    let problem = null;
    let before = null; // several files follow each other
    for (const file of files) {
      const wait = { type: "wait", name: file.name, progress: el("progress", { max: 1, value: 0 }) };
      const [a] = range();
      act(() => {
        const follows = lines.indexOf(before);
        const line = lines[a.i];
        const blank = follows < 0 && line.type === "p" && !line.runs.length;
        const at = follows >= 0 ? follows + 1 : blank ? a.i : a.i + 1;
        lines.splice(at, blank ? 1 : 0, wait);
        if (at + 1 >= lines.length) lines.push(empty());
        return { i: at + 1, at: 0 };
      });
      const work = upload(file, (part) => { wait.progress.value = part; }).then(({ art }) => ({ type: "media", art: { ...art, name: art.name.replace(/[[\]\n]/g, " ").trim() || t("aFile"), bytes: file.size } }));
      arriving.add(work);
      let media = null;
      try { media = await work; } catch (e) { problem = e; } finally { arriving.delete(work); }
      if (mine !== session) return;
      // Also in the steps back, or one of them would bring the waiting line again.
      const swap = (all) => all.flatMap((line) => (line === wait ? (media ? [media] : []) : [line]));
      for (const old of [...done, ...undone]) old.lines = swap(old.lines);
      const at = look() ?? last;
      if (media) before = media;
      lines = swap(lines);
      if (!lines.length) lines = [empty()];
      render();
      const fit = ({ i, at: n }) => ({ i: Math.min(i, lines.length - 1), at: n });
      if (document.activeElement === root) select(fit(at.anchor), fit(at.focus));
      tell();
    }
    if (problem) throw problem;
  });
  const picker = el("input", { type: "file", multiple: true, hidden: true, onchange: () => { addFiles([...picker.files]); picker.value = ""; } });

  /* ---------- the buttons ---------- */

  const button = (name, label, combo, run) => el("button", { type: "button", class: "square", title: combo ? `${t(label)} (${keys(combo)})` : t(label), "aria-label": t(label), data: { do: name }, onclick: run }, icon(name));
  const style = el("button", { type: "button", class: "button style", "aria-haspopup": "menu", title: t("textStyle"), "aria-label": t("textStyle"), onclick: () => openMenu(style, STYLES.map(([type, label]) => ({ label: t(label), icon: type === "p" ? "text" : "heading", checked: lines[range()[0].i].type === type, run: () => setType(type) }))) }, el("span", { class: "ellipsis" }), icon("chevron"));
  const marks = { strong: button("bold", "bold", "⌘B", () => setMark("strong")), em: button("italic", "italic", "⌘I", () => setMark("em")), mark: button("marker", "highlight", "⇧⌘H", () => setMark("mark")) };
  const types = { ul: button("list", "bulletList", "", () => setType("ul")), ol: button("numbers", "numberList", "", () => setType("ol")), task: button("check", "taskList", "", () => setType("task")), quote: button("quote", "quoteBlock", "", () => setType("quote")) };
  const more = button("more", "moreStyles", "", () => openMenu(more, [
    { label: t("strike"), icon: "strike", hint: keys("⇧⌘X"), run: () => setMark("s") }, { label: t("codeInline"), icon: "code", run: () => setMark("code") }, { label: t("codeBlock"), icon: "code", run: () => setType("code") }, { label: t("divider"), icon: "minus", run: () => insertLines([{ type: "hr" }, empty()]) },
  ]));
  const linker = button("link", "addLink", "⌘K", link);
  const media = button("picture", "addToNote", "", () => { picker.click(); });
  const line = () => el("span", { class: "bar" });
  bar.append(style, line(), ...Object.values(marks), line(), ...Object.values(types), line(), linker, media, more, picker);
  // The marked text stays marked.
  bar.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  function showBar() {
    const [a, b] = range();
    const here = lines[a.i];
    const now = pending ?? marksAt(isMark([a, b]) ? { ...a, at: a.at + 1 } : a);
    for (const [name, node] of Object.entries(marks)) node.ariaPressed = Boolean(now[name]);
    for (const [name, node] of Object.entries(types)) node.ariaPressed = here.type === name;
    linker.ariaPressed = Boolean(now.a);
    style.firstChild.textContent = t(STYLES.find(([type]) => type === here.type)?.[1] ?? "styleText");
  }

  Object.defineProperty(root, "value", {
    get: () => (changed ? write(lines) : given),
    set(text) {
      given = text;
      changed = false;
      session++;
      lines = linesOf(text);
      if (isWhole(lines.at(-1))) lines.push(empty());
      [done, undone, pending] = [[], [], null];
      last = { anchor: { i: 0, at: 0 }, focus: { i: 0, at: 0 } };
      root.replaceChildren();
      render();
      dressUp();
      showBar();
    },
  });
  root.dataset.hint = t("cardBody");
  root.value = "";
  return { addFiles, busy: () => arriving.size > 0, settled: async () => { while (arriving.size) await Promise.allSettled([...arriving]); await null; } };
}
