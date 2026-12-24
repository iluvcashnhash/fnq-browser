/**
 * The lines of a note and their way from and to Markdown.
 * A line is `{ type, runs }`, and a run is a piece of text with its marks: `{ t, m: { strong, em, s, mark, code, a } }`.
 * A formula is text with its signs. One that goes over several lines is a single line of the type "math" with breaks in it.
 */
import { fileOf, fileMark, pieces } from "./markdown.js";
import { blockAt } from "./math/find.js";

const TAGS = { B: "strong", STRONG: "strong", I: "em", EM: "em", S: "s", STRIKE: "s", DEL: "s", MARK: "mark", CODE: "code" };
const SIGNS = { strong: "**", s: "~~", mark: "==", em: "*", code: "`" };

export const sameMarks = (a, b) => ["strong", "em", "s", "mark", "code", "a"].every((name) => (a[name] ?? false) === (b[name] ?? false));
/** Joins neighbours that look the same. */
export function tidyRuns(runs) {
  const out = [];
  for (const { t, m } of runs) {
    if (!t) continue;
    if (out.length && sameMarks(out.at(-1).m, m)) out[out.length - 1] = { t: out.at(-1).t + t, m };
    else out.push({ t, m });
  }
  return out;
}
export const plain = ({ runs = [] }) => runs.map((run) => run.t).join("");
export const lengthOf = (line) => plain(line).length;
/** The runs between two places. */
export function cut(runs, from, to = Infinity) {
  let at = 0;
  return runs.flatMap(({ t, m }) => {
    const part = t.slice(Math.max(0, from - at), Math.max(0, to - at));
    at += t.length;
    return part ? [{ t: part, m }] : [];
  });
}

/** What stands in an element of the page. A drawn formula counts as its source. `breaks` tells whether the text may have some. */
export function runsOf(node, marks = {}, breaks = false) {
  const out = [];
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out.push({ t: breaks ? child.data : child.data.replace(/[\n\r]/g, " "), m: marks });
    else if (child.nodeType === Node.ELEMENT_NODE && child.classList.contains("math")) out.push({ t: child.dataset.tex, m: marks });
    else if (child.nodeType === Node.ELEMENT_NODE) {
      const name = TAGS[child.tagName];
      out.push(...runsOf(child, name ? { ...marks, [name]: true } : child.tagName === "A" && child.hasAttribute("href") ? { ...marks, a: child.getAttribute("href") } : marks, breaks));
    }
  }
  return tidyRuns(out);
}

/** One line of Markdown as runs. A bare address stays text. */
export function textOf(text) {
  const flat = (parts, m) => parts.flatMap((part) => (typeof part === "string" ? [{ t: part, m }] : part.name === "a" ? [part.bare ? { t: part.bare, m } : { t: part.label, m: { ...m, a: part.href } }]
    : part.name === "math" ? [{ t: part.source, m }] : part.name === "code" ? [{ t: part.text, m: { ...m, code: true } }] : flat(part.inside, { ...m, [part.name]: true })));
  return tidyRuns(flat(pieces(text), {}));
}

const LISTED = /^(\s*)(?:([-*]) (?:\[([ xXхХ])\] )?|(\d+)([.)]) )(.*)$/;
export function linesOf(text) {
  const out = [];
  const all = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    if (/^\s*```/.test(line)) {
      const end = all.findIndex((l, n) => n > i && /^\s*```/.test(l));
      const inside = all.slice(i + 1, end < 0 ? all.length : end);
      (inside.length ? inside : [""]).forEach((l, n) => out.push({ type: "code", runs: l ? [{ t: l, m: {} }] : [], ...(n ? {} : { first: line.trim().slice(3) }) }));
      i = end < 0 ? all.length : end;
      continue;
    }
    const block = blockAt(all, i);
    if (block) { out.push({ type: "math", runs: [{ t: block.text, m: {} }] }); i = block.last; continue; }
    const art = fileOf(line);
    const item = LISTED.exec(line);
    const heading = /^(#{1,6}) (.+)$/.exec(line);
    if (art) out.push({ type: "media", art });
    else if (item) {
      const [, space, , tick, n, , rest] = item;
      const indent = Math.min(4, Math.floor(space.replace(/\t/g, "  ").length / 2));
      out.push({ type: n ? "ol" : tick ? "task" : "ul", ...(indent ? { indent } : {}), ...(n ? { n: Number(n) } : {}), ...(tick ? { done: tick !== " " } : {}), runs: textOf(rest) });
    } else if (heading) out.push({ type: `h${Math.min(3, heading[1].length)}`, runs: textOf(heading[2]) });
    else if (/^(-{3,}|\*{3,})\s*$/.test(line)) out.push({ type: "hr" });
    else if (/^> ?/.test(line)) out.push({ type: "quote", runs: textOf(line.replace(/^> ?/, "")) });
    else out.push({ type: "p", runs: textOf(line) });
  }
  return out;
}

/** What the beginning of a line that is being typed turns it into, and how many signs that takes. */
export function TYPED(line, text) {
  if (line.type === "ul" && /^\[[ xXхХ]?\] /.test(text)) return { type: "task", done: /^\[[xXхХ]/.test(text), indent: line.indent, skip: text.indexOf("]") + 2 };
  if (line.type !== "p") return null;
  if (/^(-{3}|\*{3})$/.test(text)) return { type: "hr", skip: 3 };
  if (text === "```") return { type: "code", first: "", skip: 3 };
  const found = /^(?:(#{1,3})|(>)|((?:[-*•] )?\[([ xXхХ]?)\])|([-*•])|(\d{1,3})[.)]) /.exec(text);
  // "- [" may still become the box of a task, which happens above.
  if (!found) return null;
  const skip = found[0].length;
  if (found[1]) return { type: `h${found[1].length}`, skip };
  if (found[2]) return { type: "quote", skip };
  if (found[3]) return { type: "task", done: !["", " "].includes(found[4]), skip };
  if (found[5]) return { type: "ul", skip };
  return { type: "ol", n: Number(found[6]), skip };
}

function writeRuns(runs, names) {
  const [name, ...rest] = names;
  if (!name) return runs.map(({ t, m }) => (m.a && t.trim() && !/[\]\n]/.test(t) ? `[${t}](${m.a})` : t)).join("");
  let out = "";
  for (let i = 0; i < runs.length;) {
    const on = Boolean(runs[i].m[name]);
    let end = i;
    while (end < runs.length && Boolean(runs[end].m[name]) === on) end++;
    const inside = writeRuns(runs.slice(i, end), rest);
    // Spaces at the edges stay outside of the signs.
    const [, before, middle, after] = /^(\s*)([^]*?)(\s*)$/.exec(inside);
    out += on && middle ? before + SIGNS[name] + middle + SIGNS[name] + after : inside;
    i = end;
  }
  return out;
}
/** Some combinations cannot be said in Markdown. Then marks are given up, but never a letter of the text. */
function lineText(runs) {
  const text = runs.map((run) => run.t).join("");
  let names = ["strong", "s", "mark", "em", "code"];
  let now = runs;
  for (;;) {
    const out = writeRuns(now, names);
    if (textOf(out).map((run) => run.t).join("") === text) return out;
    if (names.length) { names = names.slice(0, -1); if (names.length === 4) names = ["strong", "s", "mark", "em"]; continue; }
    if (now.some((run) => run.m.a)) { now = now.map(({ t }) => ({ t, m: {} })); continue; }
    return text;
  }
}

/** Markdown of lines, or of the runs of one line. */
export function write(what) {
  if (what.length && !what[0].type) return lineText(what);
  const out = [];
  for (const [i, line] of what.entries()) {
    const code = line.type === "code";
    const goesOn = code && what[i - 1]?.type === "code" && line.first === undefined;
    if (code && !goesOn) out.push(`\`\`\`${line.first ?? ""}`);
    if (code) out.push(plain(line));
    if (code && !(what[i + 1]?.type === "code" && what[i + 1].first === undefined)) out.push("```");
    if (code || line.type === "wait") continue;
    const space = "  ".repeat(line.indent ?? 0);
    const text = line.type === "math" ? plain(line) : line.runs ? lineText(line.runs) : "";
    out.push({ media: () => fileMark(line.art), hr: () => "---", ul: () => `${space}- ${text}`, ol: () => `${space}${line.n}. ${text}`, task: () => `${space}- [${line.done ? "x" : " "}] ${text}`,
      quote: () => `> ${text}`, h1: () => `# ${text}`, h2: () => `## ${text}`, h3: () => `### ${text}` }[line.type]?.() ?? text);
  }
  return out.join("\n");
}
