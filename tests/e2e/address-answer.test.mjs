import assert from "node:assert/strict";
import { test } from "node:test";
import { answerTo } from "../../extension/lib/address/answer.js";
import { create } from "../../extension/lib/address/keep.js";

const tab = (id, title, url) => ({ id, windowId: 1, title, url, lastAccessed: id });
const data = { tabs: [tab(1, "Лекция", "https://video.example/")], folders: [{ id: "f", name: "Физика", color: "blue", items: [] }], boards: [{ id: "b", name: "Формулы", folder: "f" }] };
const seen = [{ title: "YouTube", url: "https://youtube.com/", visitCount: 3, typedCount: 1 }];
const history = async (text) => seen.filter((p) => `${p.title} ${p.url}`.toLowerCase().includes(text.toLowerCase()));
const ask = (text, more) => answerTo(text, data, { language: "ru", history, ...more });
const names = (a) => a.rows.map((r) => `${r.kind} ${r.title}`);

test("finds, without the history that the browser has itself", async () => {
  const a = await ask("физика");
  assert.equal(a.text, "физика");
  assert.deepEqual(names(a), ["folder Физика"]);
  assert.equal(a.fix, null);
  assert.deepEqual((await ask("youtube")).rows, []);
});
test("the text comes back exactly as it was asked", async () => assert.equal((await ask("  физика ")).text, "  физика "));
test("a sum", async () => assert.deepEqual((await ask("2+2")).sum, { text: "4", copy: "4" }));
test("the other layout, with the history", async () => {
  const a = await ask("нщгегиу");
  assert.deepEqual(a.fix, { text: "youtube", found: true });
  assert.deepEqual(names(a), ["page YouTube"]);
  assert.deepEqual((await ask("abpbrf")).fix, { text: "физика", found: true });
  assert.deepEqual((await ask("ghbdtn")).fix, { text: "привет", found: false });
});
test("no other layout where something was found, for a sum, or for an address", async () => {
  for (const text of ["физика", "youtube", "2+2", "habr.com", "zzz"]) assert.equal((await ask(text)).fix, null, text);
});
test("before typing: recent tabs and the folder", async () => assert.deepEqual(names(await ask("", { folder: "f" })), ["tab Лекция", "folder Физика", "board Формулы"]));

/* ---------- in the worker ---------- */

function world(more = {}) {
  const did = [], asked = [];
  const answers = { folder_list: data.folders, board_list: { boards: data.boards }, archive_list: { tabs: [] }, book_list: { books: [] }, media_list: { media: [] }, shelf_list: { entries: [{ type: "group", id: "g" }, { type: "thing", id: "m", folder: "f", title: "Таблица", what: { kind: "bookmark", url: "https://table.example/" } }], next: null }, shelf_find: { things: [] }, search: [] };
  const bar = create({
    call: async ({ op }) => { asked.push(op); if (more.fail === op) throw new Error("no"); if (more.slow === op) await new Promise((r) => setTimeout(r, 2000)); return answers[op]; },
    place: async () => ({ windowId: 1, tab: { id: 1, url: "https://video.example/" }, folder: "f" }), tabs: async () => data.tabs, history, language: "ru",
    actions: [{ id: "read", title: "Прочитать вслух", words: "голос", run: (at) => did.push(["read", at.tab.id]) }],
    open: Object.fromEntries(["tab", "folder", "board", "card", "book", "media", "item", "mark", "old", "sum"].map((kind) => [kind, (row, how) => did.push([kind, row, how])])),
  });
  return { bar, did, asked };
}
const reply = (bar, text) => new Promise((resolve) => bar.changed(text, (given) => resolve(JSON.parse(given[0].content))));

test("one answer for each question, with what is loaded once", async () => {
  const { bar, asked } = world();
  assert.deepEqual(names(await reply(bar, "")), ["folder Физика", "board Формулы", "mark Таблица"]);
  assert.deepEqual(names(await reply(bar, "физ")), ["folder Физика"]);
  await reply(bar, "физи");
  assert.equal(asked.filter((op) => op === "folder_list").length, 1);
});
test("after a change, such as a lock on a folder, everything is loaded anew", async () => {
  const { bar, asked } = world();
  await reply(bar, "физ");
  bar.forget();
  await reply(bar, "физ");
  assert.equal(asked.filter((op) => op === "folder_list").length, 2);
});
test("a change while it loads is not lost", async () => {
  const { bar, asked } = world();
  const first = reply(bar, "физ");
  bar.forget();
  await first;
  await reply(bar, "физ");
  assert.equal(asked.filter((op) => op === "folder_list").length, 2);
});
test("a source that failed is tried again", async () => {
  const { bar, asked } = world({ fail: "board_list" });
  await reply(bar, "физ");
  await reply(bar, "физ");
  assert.equal(asked.filter((op) => op === "board_list").length, 2);
});
test("half an emoji stays at home", async () => {
  const a = await answerTo("физика", { folders: [{ id: "f", name: `Физика ${"я".repeat(292)}😀`, items: [] }] }, { language: "ru", history });
  assert.ok(a.rows[0].title.isWellFormed());
});
test("a source that fails or is slow does not keep the others", async () => {
  assert.deepEqual(names(await reply(world({ fail: "board_list" }).bar, "физ")), ["folder Физика"]);
  const started = Date.now();
  assert.deepEqual(names(await reply(world({ slow: "search" }).bar, "физ")), ["folder Физика"]);
  assert.ok(Date.now() - started < 500);
});
test("a row that comes back is opened", async () => {
  const { bar, did } = world();
  const { rows: [folder] } = await reply(bar, "физ");
  await bar.chosen({ actionName: "open", content: JSON.stringify(folder) });
  await bar.chosen({ actionName: "back", content: JSON.stringify({ kind: "board", board: "b" }) });
  const { rows: [action] } = await reply(bar, "прочитать");
  await bar.chosen({ actionName: "open", content: JSON.stringify(action) });
  assert.deepEqual(did, [["folder", folder, "open"], ["board", { kind: "board", board: "b" }, "back"], ["read", 1]]);
});
test("what is no row opens nothing", async () => {
  const { bar, did } = world();
  for (const content of ["", "[]", "{}", "{\"kind\":\"constructor\"}", "{\"kind\":\"do\",\"action\":\"nope\"}"]) await bar.chosen({ actionName: "open", content }).catch(() => {});
  assert.deepEqual(did, []);
});
