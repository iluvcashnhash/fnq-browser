/** Tables in notes: lines between `|`, with a line of dashes under the first one. */
import { el } from "./ui.js";

const RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const LINK = /^\[((?:\\.|[^\]\\])+)\]\((https?:\/\/[^\s)]+)\)$/u;
const plain = (s) => s.replace(/\\([\\|[\]<>`*_~=$()])/g, "$1");
const cells = (line) => {
  const all = [...line.trim().replace(/^\|/, "").matchAll(/((?:\\.|[^|\\])*)(\||$)/g)].map((m) => m[1].trim());
  while (all.length > 1 && !all.at(-1)) all.pop();
  return all;
};

/** The table that begins on this line, with the number of its last line, or null. */
export function tableAt(lines, at) {
  if (!/^\s*\|/.test(lines[at]) || !lines[at + 1]?.includes("|") || !RULE.test(lines[at + 1])) return null;
  const head = cells(lines[at]), right = cells(lines[at + 1]).map((c) => /-:$/.test(c) && !c.startsWith(":"));
  let last = at + 1;
  while (/^\s*\|/.test(lines[last + 1] ?? "")) last++;
  return { head, right, rows: lines.slice(at + 2, last + 1).map((l) => cells(l).slice(0, head.length)), last };
}
/** `inline` draws text with marks. A text with escaped signs has none, so that a table from a page stays as it was there. */
export function tableView({ head, right, rows }, inline) {
  const inside = (text) => {
    const link = LINK.exec(text);
    if (link) return [el("a", { href: link[2], target: "_blank", rel: "noreferrer noopener", draggable: false }, plain(link[1]))];
    return text.includes("\\") ? [plain(text)] : inline(text);
  };
  const row = (tag, all) => el("tr", {}, ...head.map((_, i) => el(tag, right[i] ? { class: "n" } : {}, ...inside(all[i] ?? ""))));
  return el("div", { class: "table" }, el("table", {}, el("thead", {}, row("th", head)), el("tbody", {}, ...rows.map((r) => row("td", r)))));
}
