/**
 * Draws a note as Markdown. It makes elements and text only, never markup from
 * a string, so nothing in a note can run or load anything.
 */
import { el } from "./ui.js";
import { mediaView } from "./canvas/art.js";
import { blockAt, formulas } from "./math/find.js";
import { mathView, withMath } from "./math/view.js";
import { tableAt, tableView } from "./note-table.js";

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*(?!\*)|~~(.+?)~~|==(?=\S)(.+?)(?<=\S)==|(?<![\p{L}\p{N}*])\*([^\s*](?:[^*]*[^\s*])?)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"»])/u;

/**
 * Text and the marked parts in it: `{ name, inside }`, for code `{ name, text }`, for a link `{ name, href, label }` or
 * `{ name, href, bare }`, and for a formula `{ name, source, tex, block }`.
 */
export function pieces(text) {
  const found = formulas(text);
  if (!found.length || HELD.test(text)) return marked(text);
  // A formula is held by one sign that nobody types, because its own signs would be taken for marks.
  let held = "", at = 0;
  found.forEach(({ from, to }, i) => { held += text.slice(at, from) + String.fromCharCode(FIRST + i); at = to; });
  const source = ({ from, to }) => text.slice(from, to);
  const back = (part) => part.replace(new RegExp(HELD, "g"), (sign) => source(found[sign.charCodeAt(0) - FIRST]));
  const put = (part) => {
    if (typeof part === "string") return part.split(new RegExp(`(${HELD.source})`)).filter(Boolean).map((s) => {
      if (!HELD.test(s)) return s;
      const { tex, block, ...place } = found[s.charCodeAt(0) - FIRST];
      return { name: "math", source: source(place), tex, block };
    });
    if (part.inside) return [{ ...part, inside: part.inside.flatMap(put) }];
    return [Object.fromEntries(Object.entries(part).map(([name, value]) => [name, typeof value === "string" ? back(value) : value]))];
  };
  return marked(held + text.slice(at)).flatMap(put);
}
const FIRST = 0xe000;
const HELD = /[\ue000-\uf8ff]/;
function marked(text) {
  const out = [];
  for (let m; (m = INLINE.exec(text)); text = text.slice(m.index + m[0].length)) {
    if (m.index) out.push(text.slice(0, m.index));
    const [, code, strong, s, mark, em, label, href, bare] = m;
    if (code) out.push({ name: "code", text: code });
    else if (href ?? bare) out.push({ name: "a", href: href ?? bare, label, bare });
    else for (const [name, inside] of Object.entries({ strong, s, mark, em })) if (inside) out.push({ name, inside: marked(inside) });
  }
  if (text) out.push(text);
  return out;
}
const view = (part) => (typeof part === "string" ? part : part.name === "math" ? mathView(part) : part.name === "code" ? el("code", {}, part.text)
  : part.name === "a" ? el("a", { href: part.href, target: "_blank", rel: "noreferrer noopener", draggable: false }, ...withMath(part.label ?? part.bare.replace(/^https?:\/\/(www\.)?/, "")))
    : el(part.name, {}, ...part.inside.map(view)));
export const inline = (text) => pieces(readable(text)).map(view);

// A file inside a note. The host reads these marks too, and keeps the files as long as a note names them.
const FILE = /!\[([^\]\n]*)\]\(fnq-file:([0-9a-fA-F-]{1,64})\/([\w.+-]+\/[\w.+-]+)\/(\d+)\)/;
/** The file that a line shows, or null. */
export function fileOf(line) {
  const found = new RegExp(`^\\s*${FILE.source}\\s*$`).exec(line);
  return found && { kind: "media", name: found[1], file: found[2], mime: found[3], bytes: Number(found[4]) };
}
export const fileMark = ({ name, file, mime, bytes }) => `![${name}](fnq-file:${file}/${mime}/${bytes})`;
/** The text as a person reads it: files are only their names. */
export const readable = (text) => text.replace(new RegExp(FILE.source, "g"), "$1");

const TASK = /^(\s*[-*] \[)([ xXхХ])(\] )(.*)$/;

/** `onTick` gets the number of the line whose box was clicked. */
export function markdown(text, onTick) {
  const out = [];
  let list = null;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const block = blockAt(lines, i);
    if (block) { list = null; out.push(el("p", {}, ...withMath(block.text.trim()))); i = block.last; continue; }
    const table = tableAt(lines, i);
    if (table) { list = null; out.push(tableView(table, inline)); i = table.last; continue; }
    const item = /^(\s*)(?:[-*]|(\d+)[.)]) (.*)$/.exec(line);
    if (item) {
      const tag = item[2] ? "OL" : "UL";
      if (list?.tagName !== tag) out.push(list = el(tag, item[2] ? { start: Number(item[2]) } : {}));
      const task = TASK.exec(line);
      const row = el("li", {});
      row.style.marginLeft = `${Math.min(4, Math.floor(item[1].replace(/\t/g, "  ").length / 2))}em`;
      if (task) {
        row.className = task[2] === " " ? "task" : "task done";
        row.append(el("input", { type: "checkbox", checked: task[2] !== " ", "aria-label": task[4], onclick: (e) => { e.stopPropagation(); onTick?.(i); } }), el("span", {}, ...inline(task[4])));
      } else row.append(...inline(item[3]));
      list.append(row);
      continue;
    }
    list = null;
    const heading = /^(#{1,6}) (.+)$/.exec(line);
    const art = fileOf(line);
    if (/^\s*```/.test(line)) {
      const end = lines.findIndex((l, n) => n > i && /^\s*```/.test(l));
      const last = end < 0 ? lines.length : end;
      out.push(el("pre", {}, lines.slice(i + 1, last).join("\n")));
      i = last;
    } else if (art) out.push(el("figure", { class: `media ${art.mime.split("/")[0]}` }, ...mediaView({ art })));
    else if (heading) out.push(el("h3", { data: { level: Math.min(3, heading[1].length) } }, ...inline(heading[2])));
    else if (/^(-{3,}|\*{3,})\s*$/.test(line)) out.push(el("hr"));
    else if (/^> ?/.test(line)) out.push(el("blockquote", {}, ...inline(line.replace(/^> ?/, ""))));
    else if (line.trim()) out.push(el("p", {}, ...inline(line)));
  }
  return out;
}

/** The same text with the box on this line ticked or cleared. */
export function tick(text, at) {
  return text.split("\n").map((line, i) => (i === at ? line.replace(TASK, (_, a, mark, b, rest) => a + (mark === " " ? "x" : " ") + b + rest) : line)).join("\n");
}
