/**
 * One search over everything that is already here: what fnq can do, open tabs,
 * folders, their items and bookmarks, boards and cards, books, put away tabs and the browser's history. All of it happens on this Mac.
 */
import { host } from "./ui.js";
import { webUrl } from "./web.js";
import { above } from "./tree.js";

const HISTORY_ASKED = 40;
const LIMITS = { do: 2, tab: 3, folder: 2, board: 2, item: 3, mark: 4, card: 3, old: 2, page: 4, book: 3, media: 3 };

const plain = (s) => (s ?? "").normalize("NFKC").toLocaleLowerCase();
const shownUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** Every typed word has to be there. A word start counts more than its middle. */
function score(words, title, extra = "") {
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

function best(kind, rows) {
  return rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, LIMITS[kind]).map((r) => ({ kind, ...r }));
}

/** `actions` is a list of `{ title, icon, run, words }`. `words` are other names for the same thing. */
export async function find(text, ownTab, actions = []) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // One silent source must not hide the others.
  const [tabs, folders, boards, cards, archive, books, media, kept, pages] = await Promise.all([
    chrome.tabs.query({}), host("folder_list"), host("board_list").then((a) => a.boards), host("search", { query: text }), host("archive_list", { offset: 0 }).then((a) => a.tabs), host("book_list", { offset: 0 }).then((a) => a.books), host("media_list", { offset: 0 }).then((a) => a.media), host("shelf_find", { query: text }).then((a) => a.things),
    chrome.history.search({ text, startTime: 0, maxResults: HISTORY_ASKED }),
  ].map((p) => p.catch(() => [])));

  const taken = new Set();
  const once = (url) => !taken.has(url) && taken.add(url);
  const open = best("tab", tabs.filter((tab) => tab.id !== ownTab && /^https?:/.test(tab.url ?? "")).map((tab) => ({
    title: tab.title || tab.url, note: shownUrl(tab.url), url: tab.url, tab: tab.id, window: tab.windowId, score: score(words, tab.title, tab.url),
  }))).filter((r) => once(r.url));
  // The host has sorted them already.
  const marks = kept.filter((x) => !x.what.url || once(x.what.url)).slice(0, LIMITS.mark)
    .map((x) => ({ kind: "mark", title: x.title, note: folders.find((f) => f.id === x.folder)?.name, url: x.what.url, thing: x }));
  const items = best("item", folders.flatMap((f) => f.items.map((i) => ({
    title: i.title, note: f.name, folder: f.id, item: i.id, target: i.target, url: webUrl(i.target), score: score(words, i.title, i.target.tabs?.map((tab) => `${tab.title} ${tab.url}`).join(" ") ?? webUrl(i.target) ?? ""),
  })))).filter((r) => !r.url || once(r.url));
  const old = best("old", archive.map((a) => ({ title: a.title, note: shownUrl(a.url), url: a.url, id: a.id, score: score(words, a.title, a.url) }))).filter((r) => once(r.url));
  const seen = best("page", pages.filter((p) => /^https?:/.test(p.url)).map((p) => ({
    title: p.title || shownUrl(p.url), note: shownUrl(p.url), url: p.url,
    score: score(words, p.title, p.url) && score(words, p.title, p.url) + Math.log2(1 + p.visitCount + 4 * p.typedCount),
  }))).filter((r) => once(r.url));
  const shelf = best("book", books.map((b) => ({ title: b.title, note: b.author, book: b.id, score: score(words, b.title, `${b.author} ${b.name}`) })));
  const found = new Set(shelf.map((b) => b.book));
  const played = best("media", media.map((m) => ({ title: m.title, note: m.artist || m.folder, media: m.id, score: score(words, m.title, `${m.artist} ${m.album} ${m.name} ${m.folder}`) })));
  for (const m of played) found.add(m.media);
  return [
    ...open,
    ...best("folder", folders.map((f) => ({ title: f.name, note: above(folders, f.id), folder: f.id, color: f.color, score: score(words, f.name) }))),
    ...best("board", boards.map((b) => ({ title: b.name, note: folders.find((f) => f.id === b.folder)?.name, board: b.id, color: b.color, score: score(words, b.name) }))),
    ...shelf,
    ...played,
    ...marks,
    ...items.filter((i) => !found.has(i.target.book ?? i.target.media)),
    ...cards.slice(0, LIMITS.card).map((c) => ({ kind: "card", title: c.title, note: c.snippet || c.source || "", folder: c.folder, card: c.id })),
    ...old,
    ...seen,
    // One letter is too little to guess an action from.
    ...best("do", actions.map((a) => ({ ...a, score: text.trim().length > 1 ? score(words, a.title, a.words) : 0 }))),
  ];
}
