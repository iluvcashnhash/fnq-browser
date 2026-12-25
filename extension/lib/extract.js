/**
 * Runs inside the page and returns its main content as Markdown.
 * It must stay self-contained: the browser sends only this function's source.
 * Form fields are skipped, so typed passwords and drafts are never copied.
 */
export function extractPage() {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "VIDEO", "AUDIO",
    "INPUT", "TEXTAREA", "SELECT", "BUTTON", "DIALOG", "NAV", "FOOTER", "ASIDE"]);
  const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FIGURE", "FIGCAPTION", "UL", "OL", "DL", "DT", "DD", "TABLE", "FORM", "DETAILS", "SUMMARY", "ADDRESS"]);
  // Code waits here so that tidying up spaces cannot touch its indentation.
  const code = [];
  const squeeze = (s) => s.replace(/[\s\u200b]+/g, " ");

  // An element with display: contents (every <slot> too) has no box, so checkVisibility() calls it hidden
  // although its content is on screen. What counts is its own visibility and the elements around it.
  function visible(node) {
    const style = getComputedStyle(node);
    if (style.display !== "contents") return node.checkVisibility({ visibilityProperty: true });
    const around = node.assignedSlot ?? node.parentElement ?? node.getRootNode().host;
    return style.visibility === "visible" && (!around || visible(around));
  }

  const inline = (node) => squeeze(children(node)).trim();
  const children = (node) => [...(node.shadowRoot ?? node).childNodes].map(walk).join("");

  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) return squeeze(node.data.replaceAll("\0", ""));
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toUpperCase();
    if (SKIP.has(tag) || node.isContentEditable || node.getAttribute("aria-hidden") === "true") return "";
    // "Edit" next to every heading of a wiki, and what its makers leave out on paper.
    if (node.matches(".mw-editsection, .noprint")) return "";
    if (!visible(node)) return "";
    if (tag === "SLOT") {
      const given = node.assignedNodes();
      return given.length ? given.map(walk).join("") : children(node);
    }
    if (/^H[1-6]$/.test(tag)) { const s = inline(node); return s && `\n\n${"#".repeat(+tag[1])} ${s}\n\n`; }
    if (tag === "BR") return "\n";
    if (tag === "HR") return "\n\n---\n\n";
    if (tag === "PRE") {
      const text = node.innerText.replace(/\n$/, "");
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((s) => s.length));
      const fence = "`".repeat(longest + 1);
      return `\n\n\0${code.push(`${fence}\n${text}\n${fence}`) - 1}\0\n\n`;
    }
    if (tag === "CODE") { const s = inline(node); return s && `\`${s}\``; }
    if (tag === "STRONG" || tag === "B") { const s = inline(node); return s && ` **${s}** `; }
    if (tag === "A") {
      const s = inline(node);
      return s && /^https?:/.test(node.href) ? `[${s}](${node.href.replaceAll("(", "%28").replaceAll(")", "%29")})` : s;
    }
    if (tag === "IMG") return node.alt ? `![${squeeze(node.alt)}]` : "";
    if (tag === "LI") {
      const list = node.parentElement;
      const mark = list?.tagName === "OL" ? `${[...list.children].indexOf(node) + (list.start || 1)}.` : "-";
      return `\n${mark} ${tidy(children(node)).replace(/\n+/g, "\n  ")}`;
    }
    if (tag === "BLOCKQUOTE") return `\n\n${tidy(children(node)).replace(/^/gm, "> ")}\n\n`;
    if (tag === "TR") {
      const cells = [...node.cells].map((c) => inline(c).replaceAll("|", "\\|"));
      const head = node.rowIndex === 0 ? `\n|${" --- |".repeat(cells.length)}` : "";
      return `\n| ${cells.join(" | ")} |${head}`;
    }
    return BLOCK.has(tag) ? `\n\n${children(node)}\n\n` : children(node);
  }

  const tidy = (s) => s.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+(?![ \t]*(?:[-|>]|\d+\.))/g, "\n")
    .replace(/ {2,}(?=\S)/g, " ").replace(/\n{3,}/g, "\n\n").trim();

  const candidates = [...document.querySelectorAll("article, main, [role=main]")]
    // innerText of something hidden is all of its text, so it would win over what is on screen.
    .filter(visible)
    .sort((a, b) => b.innerText.length - a.innerText.length);
  const whole = document.body?.innerText.length ?? 0;
  // A short <article> next to a long page is usually a teaser, not the content.
  const root = candidates[0]?.innerText.length > whole * 0.3 ? candidates[0] : document.body;
  const text = root ? tidy(walk(root)).replace(/\0(\d+)\0/g, (_, n) => code[n]) : "";
  if (!text) return { text: "" };
  return { text: `# ${squeeze(document.title).trim() || location.hostname}\n\n${location.href}\n\n${text}\n` };
}
