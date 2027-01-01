/** Opens what was chosen in the address bar. `hands` are the functions of the worker that open things elsewhere too. */
import { openWindow } from "../web.js";

export function opener({ call, request, board, book, media, folder, copy }) {
  /** A page in this tab, in a new one, or behind the others. */
  const page = (url, how, { tab, windowId }) => (how === "open" && tab ? chrome.tabs.update(tab.id, { url })
    : chrome.tabs.create({ windowId, url, active: how !== "back", ...(tab ? { index: tab.index + 1 } : {}) }));
  const behind = (name, at) => page(chrome.runtime.getURL(name), "back", at);
  const q = encodeURIComponent;

  const open = {
    async tab(row) {
      await chrome.tabs.update(row.tab, { active: true });
      await chrome.windows.update(row.window, { focused: true });
    },
    folder: (row, how, at) => folder(row.folder, at.windowId),
    board: (row, how, at) => (how === "back" ? behind(`board.html?folder=${q(row.board)}`, at) : board(at.windowId, row.board)),
    card: (row, how, at) => page(chrome.runtime.getURL(`board.html?${row.folder ? `folder=${q(row.folder)}&` : ""}card=${q(row.card)}`), how === "open" ? "tab" : how, at),
    book: (row, how, at) => (how === "back" ? behind(`book.html?id=${q(row.book)}`, at) : book(row.book)),
    media: (row, how, at) => (how === "back" ? behind(`media.html?id=${q(row.media)}`, at) : media(row.media)),
    mark: (row, how, at) => (row.url ? page(row.url, how, at) : call({ op: "shelf_open", id: row.thing.id })),
    async old(row, how, at) {
      await request({ op: "archive_remove", id: row.id });
      await page(row.url, how, at);
    },
    item(row, how, at) {
      if (row.target.kind === "book") return open.book({ book: row.target.book }, how, at);
      if (row.target.kind === "media") return open.media({ media: row.target.media }, how, at);
      if (row.target.kind === "window") return openWindow(row.target);
      return row.url ? page(row.url, how, at) : call({ op: "item_open", folder: row.folder, item: row.item });
    },
    sum: (row) => copy(row.copy),
  };
  return open;
}
