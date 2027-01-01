import assert from "node:assert/strict";
import { test } from "node:test";
import { begin, look } from "../../extension/lib/address/look.js";

const tab = (id, title, url, more) => ({ id, windowId: 1, title, url, lastAccessed: id, ...more });
const mark = (id, folder, title, url) => ({ id, folder, title, what: { kind: "bookmark", url } });
const data = {
  tabs: [tab(1, "Лекция 4, оптика", "https://video.example/4"), tab(2, "Физика: расписание", "https://study.example/"), tab(3, "Новая вкладка", "chrome://newtab/"), tab(4, "Ёлка", "https://tree.example/")],
  folders: [{ id: "f", name: "Физика, 2 курс", color: "blue", items: [{ id: "i", title: "Оптика, сайт", target: { kind: "site", url: "https://optics.example/" } }] }, { id: "g", name: "Грузия", color: "orange", items: [] }],
  boards: [{ id: "b", name: "Формулы", folder: "f", color: "blue" }, { id: "c", name: "Маршрут", folder: "g" }],
  books: [{ id: "k", title: "Общая физика", author: "Иродов", name: "irodov.pdf" }],
  things: [mark("m", "f", "Физика: расписание группы", "https://study.example/"), mark("n", "f", "Таблица по оптике", "https://table.example/")],
  actions: [{ title: "Читать вслух", icon: "speak", words: "голос" }],
  pages: [{ title: "Физика дома", url: "https://home.example/", visitCount: 900, typedCount: 90 }],
};
const names = (rows) => rows.map((r) => `${r.kind}:${r.title}`);

test("every row has its kind and score", () => {
  const rows = look(data, "физика");
  assert.deepEqual(names(rows).sort(), ["book:Общая физика", "folder:Физика, 2 курс", "page:Физика дома", "tab:Физика: расписание"]);
  assert.equal(rows.find((r) => r.kind === "page").score, rows.find((r) => r.kind === "folder").score);
  assert.ok(rows.find((r) => r.kind === "page").visits > 0);
});
test("one row for one address: the tab before the bookmark", () => {
  assert.deepEqual(names(look(data, "расписание")), ["tab:Физика: расписание"]);
  assert.deepEqual(names(look({ ...data, tabs: [] }, "расписание")), ["mark:Физика: расписание группы"]);
});
test("the tab one is in and the browser's own pages are left out", () => {
  assert.deepEqual(names(look(data, "лекция", { ownTab: 1 })), []);
  assert.deepEqual(names(look(data, "вкладка")), []);
});
test("ё and е are the same, and every word must be found", () => {
  assert.deepEqual(names(look(data, "елка")), ["tab:Ёлка"]);
  assert.deepEqual(names(look(data, "физика грузия")), []);
});
test("one letter starts no action", () => {
  assert.deepEqual(names(look({ actions: data.actions }, "ч")), []);
  assert.deepEqual(names(look({ actions: data.actions }, "чи")), ["do:Читать вслух"]);
});
test("missing sources and empty text", () => { assert.deepEqual(look({}, "физика"), []); assert.deepEqual(look(data, "  "), []); });
test("before typing: recent tabs, then the folder with its boards and bookmarks", () => {
  assert.deepEqual(names(begin(data, { ownTab: 2, folder: "f" })), ["tab:Ёлка", "tab:Лекция 4, оптика", "folder:Физика, 2 курс", "board:Формулы", "mark:Физика: расписание группы", "mark:Таблица по оптике"]);
  assert.deepEqual(names(begin(data, { ownTab: 2 })), ["tab:Ёлка", "tab:Лекция 4, оптика"]);
  const many = { ...data, tabs: Array.from({ length: 9 }, (_, i) => tab(i + 1, `T${i + 1}`, `https://t${i}.example/`)) };
  assert.equal(begin(many, { folder: "f" }).length, 6);
  assert.deepEqual(names(begin(many, {})), ["tab:T9", "tab:T8", "tab:T7"]);
});
