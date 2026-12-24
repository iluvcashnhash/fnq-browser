/** Writes a board down as Markdown, so that an AI chat sees what belongs to what. */
import { readable } from "../markdown.js";
import { linesTo } from "./links.js";

const inOrder = (a, b) => a.y - b.y || a.x - b.x;

/** Headings of a note go under the heading of its card. Code stays as it is. */
function lowered(text, by) {
  let code = false;
  return text.split("\n").map((line) => {
    if (/^\s*```/.test(line)) code = !code;
    return code ? line : line.replace(/^(#{1,6}) /, (_, signs) => `${"#".repeat(Math.min(6, signs.length + by))} `);
  }).join("\n");
}

/** Ink and bare shapes say nothing in words. Files are named, because their content cannot go along. */
const says = (c) => Boolean(!c.art || c.label || c.links?.length || c.title || c.body.trim() || c.art.kind === "media");

/**
 * `list` are cards, `name` is the board. The numbers show the branches, also deeper than Markdown has headings.
 * Answers the text, and how many things it could only name or had to leave out.
 */
export function outline(name, list) {
  const here = new Map(list.map((c) => [c.id, c]));
  const children = Map.groupBy(list, (c) => (here.has(c.parent) ? c.parent : null));
  const out = [`# ${name}`];
  let mute = 0;
  let count = 0;
  // Lines can lead to any other card, so all numbers are given before the first word is written.
  const starts = new Set(list.flatMap((c) => (c.links ?? []).map((l) => l.from)));
  const numbers = new Map();
  const give = (cards, before) => {
    let at = 0;
    for (const card of cards.toSorted(inOrder)) {
      const below = children.get(card.id) ?? [];
      // A shape without words still holds its branches together.
      if (!says(card) && !below.length && !starts.has(card.id)) continue;
      numbers.set(card.id, [...before, ++at]);
      give(below, numbers.get(card.id));
    }
  };
  give(children.get(null) ?? [], []);
  const write = (cards) => {
    for (const card of cards.toSorted(inOrder)) {
      const below = children.get(card.id) ?? [];
      if (!says(card) || card.art?.kind === "media") mute++;
      const number = numbers.get(card.id);
      if (!number) continue;
      const level = Math.min(6, number.length + 1);
      const { source, art } = card;
      count++;
      out.push(`${"#".repeat(level)} ${number.join(".")}. ${card.title || (art?.kind === "media" ? `[${art.name}]` : "")}`.trimEnd());
      for (const { from, label } of linesTo(card)) {
        // The number tells about the parent already, unless there are words on that line.
        if (numbers.has(from) && (label || from !== card.parent)) out.push(`*${numbers.get(from).join(".")} → ${number.join(".")}${label ? `: ${label}` : ""}*`);
      }
      if (source?.quote) out.push(source.quote.replace(/^/gm, "> "));
      if (/^https?:/.test(source?.url ?? "")) out.push(`${source.title || source.url}: ${source.url}`);
      else if (source?.title) out.push(source.title);
      if (card.body.trim()) out.push(lowered(readable(card.body).trim(), level));
      write(below);
    }
  };
  write(children.get(null) ?? []);
  return { text: `${out.join("\n\n")}\n`, count, mute };
}

/** The same cards one by one, for an agent that makes flashcards. `path` are the titles above a card. */
export function notesOf(list) {
  const here = new Map(list.map((c) => [c.id, c]));
  const nameOf = (c) => c.title || readable(c.body).trim().split("\n")[0].slice(0, 80);
  return list.toSorted(inOrder).filter((c) => c.art?.kind !== "media" && says(c)).map((card) => {
    const path = [];
    for (let [low, up] = [card, here.get(card.parent)]; up; [low, up] = [up, here.get(up.parent)]) if (nameOf(up)) path.unshift(`${nameOf(up)}${low.label ? ` → ${low.label}` : ""}`);
    return { card: card.id, rev: card.rev, path, text: [card.title, card.source?.quote, readable(card.body)].map((s) => s?.trim()).filter(Boolean).join("\n\n") };
  }).filter((n) => n.text);
}
