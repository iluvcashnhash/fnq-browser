/** The address bar's side of fnq in the worker: answers what is typed, and opens the row that was chosen. */
import { answerTo } from "./answer.js";

/** How long the program may take for cards and bookmarks before the answer goes without them. */
const PATIENCE = 60;
/** What was loaded serves this long, if nothing changes. */
const FRESH = 60_000;

const within = (work, ms, otherwise) => Promise.race([work, new Promise((r) => setTimeout(r, ms, otherwise))]);

/**
 * `place()` tells the window, its tab in front and its folder. `open` has one function for every kind of row:
 * it gets the row, how to open it (`open`, `back` in the background, `tab` in a new one) and the place.
 */
export function create({ call, place, tabs, history, language, actions, open }) {
  let kept = null; // { at, data }, where data is a promise
  let last = null; // where somebody was when they typed
  const quiet = (work, otherwise) => work.catch((e) => { console.warn("fnq:", e.code, e.message); return otherwise; });

  async function load(mine) {
    // What failed is tried again with the next letter.
    const part = (request, pick = (a) => a) => call(request).then(pick).catch((e) => { console.warn("fnq:", e.code, e.message); if (kept === mine) kept = null; return []; });
    const [folders, boards, archive, books, media] = await Promise.all([
      part({ op: "folder_list" }), part({ op: "board_list" }, (a) => a.boards), part({ op: "archive_list", offset: 0 }, (a) => a.tabs),
      part({ op: "book_list", offset: 0 }, (a) => a.books), part({ op: "media_list", offset: 0 }, (a) => a.media),
    ]);
    return { folders, boards, archive, books, media };
  }
  function loaded() {
    if (kept && Date.now() - kept.at <= FRESH) return kept.data;
    const mine = kept = { at: Date.now() };
    return mine.data = load(mine);
  }

  async function answer(text) {
    const typed = text.trim();
    const [now, data, openTabs] = await Promise.all([place(), loaded(), tabs()]);
    last = now;
    const { tab, folder } = now;
    // Only the program can look into cards and bookmarks. A letter does not wait for it long.
    const [cards, things] = await Promise.all(typed
      ? [within(quiet(call({ op: "search", query: typed }), []), PATIENCE, []), within(quiet(call({ op: "shelf_find", query: typed }).then((a) => a.things), []), PATIENCE, [])]
      : [[], folder ? within(quiet(call({ op: "shelf_list", folder, offset: 0 }).then((a) => a.entries.filter((x) => x.type === "thing")), []), PATIENCE, []) : []]);
    return answerTo(text, { ...data, tabs: openTabs, cards, things, actions: actions.map(({ id, title, words }) => ({ action: id, title, words })) }, { language, ownTab: tab?.id, folder, history });
  }

  return {
    /** Something changed in fnq. A locked folder must not be found any more, so nothing stays. */
    forget() { kept = null; },
    /** `suggest` must be called in any case: the browser waits for it. */
    changed(text, suggest) {
      answer(text).catch((e) => { console.warn("fnq:", e.code, e.message); return { text, rows: [], sum: null, fix: null }; })
        .then((a) => suggest([{ content: JSON.stringify(a), description: "fnq" }]));
    },
    async chosen({ actionName: how, content }) {
      const row = JSON.parse(content);
      // The browser lets an action open the side panel only at once, so nothing is asked before it.
      if (row.kind === "do") return actions.find((a) => a.id === row.action)?.run(last ?? await place());
      const at = await place();
      if (Object.hasOwn(open, row.kind ?? "")) return open[row.kind](row, how, at);
    },
  };
}
