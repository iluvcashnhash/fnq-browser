/**
 * The lines that come to a card. The first one is from its parent, which decides where the card belongs on a map.
 * The others only connect, so they may go in circles. Nothing here touches the page.
 */
export const linesTo = (card) => [...(card.parent ? [{ from: card.parent, label: card.label ?? "" }] : []), ...(card.links ?? []).map(({ from, label }) => ({ from, label: label ?? "" }))];

/** Whether two cards are connected already, in whichever direction. */
export const joined = (a, b) => linesTo(a).some((l) => l.from === b.id) || linesTo(b).some((l) => l.from === a.id);

/** Whether `card` could not belong to the card `from`, because that one belongs to it. */
export function leadsBack(cards, from, card) {
  for (let id = from, steps = 0; id && steps <= cards.size; id = cards.get(id)?.parent, steps++) if (id === card.id) return true;
  return false;
}

/** The change that gives a card these lines. The first that can be its parent becomes that, and those on the board come first. */
export function withLines(cards, card, lines) {
  const fits = (l) => !leadsBack(cards, l.from, card);
  const main = lines.find((l) => cards.has(l.from) && fits(l)) ?? lines.find(fits);
  const links = lines.filter((l) => l !== main);
  return { parent: main?.from ?? null, label: main?.label ?? "", ...(links.length || card.links?.length ? { links } : {}) };
}

/** The same for several cards at once, given as `[card, lines]`. Each one sees what the earlier ones became. */
export function withLinesOf(cards, list) {
  const now = new Map(cards);
  return list.map(([card, lines]) => { const change = withLines(now, card, lines); now.set(card.id, { ...card, ...change }); return [card, change]; });
}
