/** Makes lines of a note from what was copied on a page. Only text and its marks come over, nothing that could load or run. */
import { tidyRuns } from "./rich-lines.js";

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "VIDEO", "AUDIO", "BUTTON", "SELECT", "TEXTAREA", "IMG", "HEAD", "META", "TITLE"]);
const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "ASIDE", "NAV", "FIGURE", "FIGCAPTION", "UL", "OL", "DL", "DT", "DD", "TABLE", "TR", "FORM", "DETAILS", "SUMMARY", "ADDRESS", "BLOCKQUOTE"]);
const MARKS = { STRONG: "strong", B: "strong", EM: "em", I: "em", S: "s", DEL: "s", STRIKE: "s", MARK: "mark", CODE: "code", KBD: "code" };

export function linesFromHtml(html) {
  const out = [];
  let line = null;
  const end = () => {
    if (!line) return;
    const { runs, ...rest } = line;
    line = null;
    const tidy = tidyRuns(runs.map((run, i) => ({ ...run, t: (i ? run.t : run.t.trimStart()) })));
    if (tidy.length) tidy[tidy.length - 1] = { ...tidy.at(-1), t: tidy.at(-1).t.trimEnd() };
    if (tidy.some((run) => run.t)) out.push({ ...rest, runs: tidyRuns(tidy) });
  };
  const open = (more) => { end(); line = { type: "p", ...more, runs: [] }; };

  function walk(node, m, around) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.data.replace(/[\s\u200b]+/g, " ");
      if (!line && !t.trim()) return;
      if (!line) open({ type: around.quote ? "quote" : "p" });
      const last = line.runs.at(-1)?.t;
      line.runs.push({ t: last === undefined || last.endsWith(" ") ? t.replace(/^ /, "") : t, m });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toUpperCase();
    if (tag === "INPUT" && node.type === "checkbox" && line && ["ul", "ol"].includes(line.type) && !line.runs.length) { delete line.n; Object.assign(line, { type: "task", done: node.checked }); return; }
    if (SKIP.has(tag) || tag === "INPUT" || node.getAttribute("aria-hidden") === "true" || node.hidden) return;
    // A formula of a chat or of Wikipedia has its LaTeX with it.
    const tex = node.matches(".katex, math, .mwe-math-element, mjx-container, .MathJax") ? node.querySelector('annotation[encoding="application/x-tex"]')?.textContent.trim() : null;
    if (tex) {
      const own = tex.replace(/^\{\\displaystyle\s*([^]*)\}$/, "$1").trim().replace(/\s*\n\s*/g, " ");
      const block = Boolean(node.closest(".katex-display, .mwe-math-element-block") ?? node.querySelector('math[display="block"]'));
      if (!line) open({ type: around.quote ? "quote" : "p" });
      line.runs.push({ t: block ? `$$${own}$$` : `$${own}$`, m: {} });
      return;
    }
    const inside = (marks = m, more = around) => { for (const child of node.childNodes) walk(child, marks, more); };
    if (tag === "BR") { const now = line?.type; end(); if (now === "quote") open({ type: now }); return; }
    if (tag === "HR") { end(); out.push({ type: "hr" }); return; }
    if (/^H[1-6]$/.test(tag)) { open({ type: `h${Math.min(3, Number(tag[1]))}` }); inside({}); return end(); }
    if (tag === "PRE") {
      end();
      node.textContent.replace(/\n$/, "").split("\n").forEach((t, i) => out.push({ type: "code", ...(i ? {} : { first: "" }), runs: t ? [{ t, m: {} }] : [] }));
      return;
    }
    if (tag === "LI") {
      const list = node.parentElement;
      const indent = Math.max(0, Math.min(4, around.depth - 1));
      open({ type: list?.tagName === "OL" ? "ol" : "ul", ...(list?.tagName === "OL" ? { n: [...list.children].filter((c) => c.tagName === "LI").indexOf(node) + (list.start || 1) } : {}), ...(indent ? { indent } : {}) });
      inside();
      return end();
    }
    if (tag === "TD" || tag === "TH") { if (line?.runs.length) line.runs.push({ t: " | ", m: {} }); return inside(); }
    if (BLOCK.has(tag)) {
      // The first paragraph of an item belongs to it.
      if (line?.runs.length) end();
      inside(m, { quote: around.quote || tag === "BLOCKQUOTE", depth: around.depth + (tag === "UL" || tag === "OL") });
      if (line?.runs.length) end();
      return;
    }
    // Read as text, because the page's rules forbid styles that come from elsewhere.
    const css = (name) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(node.getAttribute("style") ?? "")?.[1].trim() ?? "";
    const fontWeight = css("font-weight");
    const marks = { ...m };
    if (MARKS[tag]) marks[MARKS[tag]] = true;
    // Google Docs wraps everything into a <b> that is not bold.
    if (fontWeight) { if (fontWeight === "bold" || Number(fontWeight) >= 600) marks.strong = true; else delete marks.strong; }
    if (css("font-style") === "italic") marks.em = true;
    if (css("text-decoration(?:-line)?").includes("line-through")) marks.s = true;
    if (tag === "A") { const url = URL.parse(node.getAttribute("href") ?? ""); if (url && /^https?:$/.test(url.protocol)) marks.a = url.href.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16)}`); }
    inside(marks);
  }
  walk(new DOMParser().parseFromString(html, "text/html").body, {}, { quote: false, depth: 0 });
  end();
  return out;
}
