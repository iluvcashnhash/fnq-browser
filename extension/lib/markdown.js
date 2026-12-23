/**
 * Draws a note as Markdown. It makes elements and text only, never markup from
 * a string, so nothing in a note can run or load anything.
 */
import { el } from "./ui.js";
import { mediaView } from "./canvas/art.js";

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*(?!\*)|~~(.+?)~~|==(?=\S)(.+?)(?<=\S)==|(?<![\p{L}\p{N}*])\*([^\s*](?:[^*]*[^\s*])?)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"»])/u;

/** Text and the marked parts in it: `{ name, inside }`, for code `{ name, text }`, for a link `{ name, href, label }` or `{ name, href, bare }`. */
export function pieces(text) {
  const out = [];
  for (let m; (m = INLINE.exec(text)); text = text.slice(m.index + m[0].length)) {
    if (m.index) out.push(text.slice(0, m.index));
    const [, code, strong, s, mark, em, label, href, bare] = m;
    if (code) out.push({ name: "code", text: code });
    else if (href ?? bare) out.push({ name: "a", href: href ?? bare, label, bare });
    else for (const [name, inside] of Object.entries({ strong, s, mark, em })) if (inside) out.push({ name, inside: pieces(inside) });
  }
  if (text) out.push(text);
  return out;
}
const view = (part) => (typeof part === "string" ? part : part.name === "code" ? el("code", {}, part.text)
  : part.name === "a" ? el("a", { href: part.href, target: "_blank", rel: "noreferrer noopener", draggable: false }, part.label ?? part.bare.replace(/^https?:\/\/(www\.)?/, ""))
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
