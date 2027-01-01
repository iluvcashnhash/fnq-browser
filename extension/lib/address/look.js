/** The search of the address bar over what is already loaded, so that no letter waits for the program. */
import { score, shownUrl, wordsOf } from "../score.js";
import { above } from "../tree.js";
import { isWeb, webUrl } from "../web.js";

const RECENT = 3;
const AT_FIRST = 6;

const ofTab = (tab) => ({ kind: "tab", title: tab.title || tab.url, note: shownUrl(tab.url), url: tab.url, tab: tab.id, window: tab.windowId });
const ofFolder = (folders) => (f) => ({ kind: "folder", title: f.name, note: above(folders, f.id), folder: f.id, color: f.color });
const ofBoard = (folders) => (b) => ({ kind: "board", title: b.name, note: nameOf(folders, b.folder), board: b.id, color: b.color });
const ofThing = (folders) => (x) => ({ kind: "mark", title: x.title, note: nameOf(folders, x.folder), url: x.what.url, thing: x });
const nameOf = (folders, id) => folders.find((f) => f.id === id)?.name;

/** Everything that fits, each address once. `data` is what the browser and the program gave; a source may be missing. */
export function look(data, text, { ownTab } = {}) {
  const words = wordsOf(text);
  if (!words.length) return [];
  const { tabs = [], folders = [], boards = [], cards = [], archive = [], books = [], media = [], things = [], actions = [], pages = [] } = data;
  // `extra` is searched as well. The browser scores the rows again together with its own.
  const fit = (rows, extra) => rows.map((r) => ({ ...r, extra: extra(r) ?? "" })).map((r) => ({ ...r, score: score(words, r.title, r.extra) })).filter((r) => r.score);
  const byUrl = (r) => r.url;

  const shelf = fit(books.map((b) => ({ kind: "book", title: b.title, note: b.author, book: b.id, file: b.name })), (b) => `${b.note} ${b.file}`);
  const played = fit(media.map((m) => ({ kind: "media", title: m.title, note: m.artist || m.folder, media: m.id, more: `${m.artist} ${m.album} ${m.name} ${m.folder}` })), (m) => m.more);
  const found = new Set([...shelf.map((b) => b.book), ...played.map((m) => m.media)]);
  const items = folders.flatMap((f) => f.items.map((i) => ({ kind: "item", title: i.title, note: f.name, folder: f.id, item: i.id, target: i.target, url: webUrl(i.target) })))
    .filter((i) => !found.has(i.target.book ?? i.target.media));

  const taken = new Set();
  return [
    ...fit(tabs.filter((tab) => tab.id !== ownTab && isWeb(tab.url)).map(ofTab), byUrl),
    ...fit(things.map(ofThing(folders)), byUrl),
    ...fit(items, (i) => i.target.tabs?.map((tab) => `${tab.title} ${tab.url}`).join(" ") ?? i.url ?? ""),
    ...fit(archive.map((a) => ({ kind: "old", title: a.title, note: shownUrl(a.url), url: a.url, id: a.id })), byUrl),
    ...fit(pages.filter((p) => isWeb(p.url)).map((p) => ({ kind: "page", title: p.title || shownUrl(p.url), note: shownUrl(p.url), url: p.url, visits: p.visitCount + 4 * p.typedCount })), byUrl),
    ...fit(folders.map(ofFolder(folders)), () => ""),
    ...fit(boards.map(ofBoard(folders)), () => ""),
    ...shelf,
    ...played,
    ...fit(cards.map((c) => ({ kind: "card", title: c.title, note: c.snippet || c.source || "", folder: c.folder, card: c.id })), (c) => c.note),
    // One letter is too little to guess an action from.
    ...(text.trim().length > 1 ? fit(actions.map((a) => ({ ...a, kind: "do" })), (a) => a.words) : []),
  ].filter((r) => !r.url || (!taken.has(r.url) && taken.add(r.url)));
}

/** What stands there before the first letter: recent tabs, then the current folder with its boards and bookmarks. */
export function begin({ tabs = [], folders = [], boards = [], things = [] }, { ownTab, folder } = {}) {
  const recent = tabs.filter((tab) => tab.id !== ownTab && isWeb(tab.url)).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0)).slice(0, RECENT).map(ofTab);
  const here = folders.find((f) => f.id === folder);
  if (!here) return recent;
  return [...recent, ofFolder(folders)(here), ...boards.filter((b) => b.folder === folder).map(ofBoard(folders)), ...things.filter((x) => x.folder === folder && x.what.url).map(ofThing(folders))].slice(0, AT_FIRST);
}
