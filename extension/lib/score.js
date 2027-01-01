/** How well a text fits a thing. The same for the new tab and the address bar, and touching neither page nor browser. */
export const plain = (s) => (s ?? "").normalize("NFKC").toLocaleLowerCase().replaceAll("ё", "е");
export const shownUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
export const wordsOf = (text) => plain(text).split(/\s+/).filter(Boolean);

/** Every typed word has to be there. A word start counts more than its middle. */
export function score(words, title, extra = "") {
  const [a, b] = [plain(title), plain(extra)];
  let total = 0;
  for (const w of words) {
    const at = a.indexOf(w);
    if (at === 0) total += 4;
    else if (at > 0) total += /[\p{L}\p{N}]/u.test(a[at - 1]) ? 2 : 3;
    else if (b.includes(w)) total += 1;
    else return 0;
  }
  return total;
}
