/** Turns loose text into a card: the first line is the title. */
export function noteOf(text) {
  const [first, ...rest] = text.trim().split("\n");
  // A long first line would be cut as a title, so then the whole text goes into the body.
  return first.length <= 200 ? { title: first.trim(), body: rest.join("\n").trim() } : { title: "", body: text.trim() };
}

/** All cards of one board. `ask` sends a request to the host. */
export async function cardsOf(ask, folder) {
  const cards = [];
  for (let offset = 0; offset !== null;) {
    const page = await ask({ op: "card_list", folder, trashed: false, offset });
    cards.push(...page.cards);
    offset = page.next;
  }
  return cards;
}
