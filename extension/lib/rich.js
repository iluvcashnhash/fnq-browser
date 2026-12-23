/**
 * The field in which a note is written. It shows the text the way it will look, and gives and takes it as Markdown.
 *
 * A note is a list of lines, and every line is one element of the field. The browser types inside a line; whatever
 * goes beyond one line is done here. A line never changes, a new one takes its place, so a step back is just an older list.
 */
import { attempt, el, icon, t } from "./ui.js";
import { askName } from "./dialog.js";
import { mediaView } from "./canvas/art.js";
import { upload } from "./canvas/media.js";
import { openMenu } from "./menu.js";
import { cut, lengthOf, linesOf, plain, runsOf, sameMarks, textOf, tidyRuns, TYPED, write } from "./rich-lines.js";
import { linesFromHtml } from "./rich-paste.js";

const OWN = "application/x-fnq-note";
const LISTS = ["ul", "ol", "task"];
const STYLES = [["p", "styleText"], ["h1", "styleTitle"], ["h2", "styleHeading"], ["h3", "styleSmall"]];
const WHOLE = ["media", "wait", "hr"]; // nothing can be typed into these
const MOST_STEPS = 200;
const PIECES = { strong: "strong", em: "em", s: "s", mark: "mark", code: "code" };
const isWhole = (line) => WHOLE.includes(line.type);
const empty = () => ({ type: "p", runs: [] });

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

  function runView({ t: text, m }) {
    let node = document.createTextNode(text);
    for (const [name, tag] of Object.entries(PIECES)) if (m[name]) node = el(tag, {}, node);
    return m.a ? el("a", { href: m.a, title: `${m.a}\n${t("linkOpenHow")}` }, node) : node;
  }
  const remove = (node) => () => { const i = lines.indexOf(node.line); if (i >= 0) act(() => { lines.splice(i, 1, ...(lines.length > 1 && i < lines.length - 1 ? [] : [empty()])); return { i, at: 0 }; }); };
  function lineView(line) {
    const node = el("div", { class: "line", data: { type: line.type } });
    node.line = line;
    if (isWhole(line)) node.contentEditable = "false";
    if (line.type === "media") {
      const box = el("figure", { class: `media ${line.art.mime.split("/")[0]}` }, ...mediaView(line, true));
      box.append(el("button", { type: "button", class: "square remove", title: t("removeFile"), "aria-label": `${t("removeFile")}: ${line.art.name}`, onclick: remove(node) }, icon("close")));
      node.append(box);
    } else if (line.type === "wait") node.append(el("div", { class: "arriving" }, el("b", { class: "ellipsis" }, line.name), line.progress));
    else if (line.type === "hr") node.append(el("hr"));
    else node.append(...(line.runs.length ? line.runs.map(runView) : [el("br")]));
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

  /* ---------- where the caret is ---------- */

  function spot(node, offset) {
    if (node === root) return offset < lines.length ? { i: offset, at: 0 } : { i: lines.length - 1, at: lengthOf(lines.at(-1)) };
    let top = node;
    while (top && top.parentNode !== root) top = top.parentNode;
    const i = top ? [...root.children].indexOf(top) : -1;
    if (i < 0) return null;
    if (!lines[i] || isWhole(lines[i])) return { i, at: 0 };
    const range = document.createRange();
    range.setStart(top, 0);
    range.setEnd(node, offset);
    return { i, at: range.toString().length };
  }
  function look() {
    const now = getSelection();
    if (!now.anchorNode || !root.contains(now.anchorNode) || !root.contains(now.focusNode)) return null;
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
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let rest = at, text = null;
    while (walker.nextNode()) { text = walker.currentNode; if (rest <= text.length) return [text, rest]; rest -= text.length; }
    return text ? [text, text.length] : [node, 0];
  }
  function select(anchor, focus = anchor) {
    last = { anchor, focus };
    root.focus({ preventScroll: true });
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
    const head = isWhole(a) ? empty() : a;
    const runs = [...(isWhole(a) ? [] : cut(a.runs, 0, from.at)), ...(isWhole(b) ? [] : cut(b.runs, to.at))];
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
      const goesOn = LISTS.includes(line.type) || line.type === "quote";
      // An empty item ends the list.
      if (goesOn && !line.runs.length) { lines[at.i] = line.indent ? { ...line, indent: line.indent - 1 } : empty(); return at; }
      lines[at.i] = { ...line, runs: cut(line.runs, 0, at.at) };
      const next = plainOne || !(goesOn || line.type === "code") ? { type: at.at ? "p" : line.type } : { ...line, done: false };
      lines.splice(at.i + 1, 0, { ...next, runs: cut(line.runs, at.at) });
      return { i: at.i + 1, at: 0 };
    });
  }
  function joinBack({ i }) {
    act(() => {
      const line = lines[i];
      if (line.indent) { lines[i] = { ...line, indent: line.indent - 1 }; return { i, at: 0 }; }
      if (line.type !== "p") { lines[i] = isWhole(line) ? empty() : { type: "p", runs: line.runs }; return { i, at: 0 }; }
      if (!i) return { i, at: 0 };
      if (isWhole(lines[i - 1])) { lines.splice(i - 1, 1); return { i: i - 1, at: 0 }; }
      return take({ i: i - 1, at: lengthOf(lines[i - 1]) }, { i, at: 0 });
    });
  }
  function joinForward({ i, at }) {
    if (i === lines.length - 1 && !isWhole(lines[i])) return;
    act(() => {
      if (isWhole(lines[i])) { lines.splice(i, 1); return { i, at: 0 }; }
      if (isWhole(lines[i + 1])) { lines.splice(i + 1, 1); return { i, at }; }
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
        const { runs, indent } = lines[i];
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
      // Markdown has no way to slant a part of a word.
      if (name === "em") {
        const text = plain(lines[i]);
        while (from > 0 && /[\p{L}\p{N}]/u.test(text[from - 1]) && /[\p{L}\p{N}]/u.test(text[from])) from--;
        while (to < text.length && /[\p{L}\p{N}]/u.test(text[to - 1]) && /[\p{L}\p{N}]/u.test(text[to])) to++;
      }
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
        nodes[i].line = lines[i] = { ...lines[i], runs: runsOf(nodes[i]) };
      }
      return false;
    }
    // The browser has made something of its own. Its text counts, and it is drawn anew.
    lines = nodes.map((node) => (node.line && isWhole(node.line) ? node.line : { type: "p", ...node.line, runs: node.nodeType === Node.TEXT_NODE ? tidyRuns([{ t: node.data, m: {} }]) : runsOf(node) }));
    if (!lines.length) lines = [empty()];
    render();
    if (at) select(at.anchor, at.focus);
    return true;
  }
  /** Turns signs of Markdown into what they mean, as soon as they are complete. */
  function typed() {
    const at = (look() ?? last).focus;
    const line = lines[at.i];
    if (isWhole(line) || line.type === "code") return;
    const found = TYPED(line, plain(line));
    if (found) {
      const { skip, ...to } = found;
      return act(() => {
        lines[at.i] = to.type === "hr" ? { type: "hr" } : { ...to, runs: cut(line.runs, skip) };
        if (to.type === "hr") { lines.splice(at.i + 1, 0, empty()); return { i: at.i + 1, at: 0 }; }
        return { i: at.i, at: Math.max(0, at.at - skip) };
      });
    }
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
      if (a.i !== b.i || (isMark(marked) && isWhole(lines[a.i]))) return own(() => act(() => take(a, b)));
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
      if (a.i !== b.i || isWhole(lines[a.i]) || pending) return own(() => put(text, pending));
    }
    if (type === "insertLink" || type === "insertHorizontalRule" || /List$/.test(type)) return own();
    remember("typing");
  });
  root.addEventListener("compositionstart", () => {
    const [a, b] = range();
    if (a.i !== b.i || isWhole(lines[a.i])) act(() => take(a, b));
  });
  root.addEventListener("input", (e) => {
    pending = null;
    read();
    if (!e.isComposing) typed();
    root.toggleAttribute("data-empty", lines.length === 1 && lines[0].type === "p" && !lines[0].runs.length);
    tell();
  });
  root.addEventListener("compositionend", () => { read(); typed(); tell(); });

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
    showBar();
  });
  root.addEventListener("pointerdown", (e) => {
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

  const button = (name, label, keys, run) => el("button", { type: "button", class: "square", title: keys ? `${t(label)} (${keys})` : t(label), "aria-label": t(label), data: { do: name }, onclick: run }, icon(name));
  const style = el("button", { type: "button", class: "button style", "aria-haspopup": "menu", title: t("textStyle"), "aria-label": t("textStyle"), onclick: () => openMenu(style, STYLES.map(([type, label]) => ({ label: t(label), icon: type === "p" ? "text" : "heading", checked: lines[range()[0].i].type === type, run: () => setType(type) }))) }, el("span", { class: "ellipsis" }), icon("chevron"));
  const marks = { strong: button("bold", "bold", "⌘B", () => setMark("strong")), em: button("italic", "italic", "⌘I", () => setMark("em")), mark: button("marker", "highlight", "⇧⌘H", () => setMark("mark")) };
  const types = { ul: button("list", "bulletList", "", () => setType("ul")), ol: button("numbers", "numberList", "", () => setType("ol")), task: button("check", "taskList", "", () => setType("task")), quote: button("quote", "quoteBlock", "", () => setType("quote")) };
  const more = button("more", "moreStyles", "", () => openMenu(more, [
    { label: t("strike"), icon: "strike", hint: "⇧⌘X", run: () => setMark("s") }, { label: t("codeInline"), icon: "code", run: () => setMark("code") }, { label: t("codeBlock"), icon: "code", run: () => setType("code") }, { label: t("divider"), icon: "minus", run: () => insertLines([{ type: "hr" }, empty()]) },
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
      showBar();
    },
  });
  root.dataset.hint = t("cardBody");
  root.value = "";
  return { addFiles, busy: () => arriving.size > 0, settled: async () => { while (arriving.size) await Promise.allSettled([...arriving]); await null; } };
}
