/** A book that is read aloud, with a voice, a host and a clock made up by the test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Aloud } from "../../extension/lib/book/aloud.js";
import { textOf, textOfPage } from "../../extension/lib/book/text.js";

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const chapter = (n, count = 4) => {
  let at = 0;
  return [["h1", `Глава ${n}`], ...Array.from({ length: count }, (_, i) => ["p", `Это фраза номер ${i} из главы ${n} этой книги.`])].map(([tag, text]) => { const node = [tag, { o: at }, text]; at += text.length + 1; return node; });
};

/** A reader that says a phrase whenever the test calls `go()`. */
function desk(bodies, { paged = false, toc, ...more } = {}) {
  const texts = bodies.map((b) => (paged ? textOfPage(b) : textOf(b)));
  const book = { id: "b", title: "Книга", author: "", cover: false, lang: "ru", paged, parts: bodies.length, sizes: texts.map((x) => [x.length, 0]), place: [0, 0], done: 0,
    toc: toc ?? bodies.map((_, i) => [`Глава ${i + 1}`, 0, [i, 0]]), ...more };
  const saves = [], timers = [];
  let clock = 1e9;
  let list = [], options = {};
  const reader = {
    status: "idle", index: 0, over: false, source: null, error: null,
    get state() { return { status: this.status, index: this.index, over: this.over, source: this.source, error: this.error }; },
    async start(phrases, _, o) { list = [...phrases]; options = o; this.over = false; this.source = o.source; this.index = o.at; this.status = "playing"; aloud.changed(); },
    async stop(error = null) { if (this.status !== "idle" || error) { this.status = "idle"; this.error = error; aloud.changed(); } },
    pause() { this.status = "paused"; aloud.changed(); },
    resume() { this.status = "playing"; aloud.changed(); },
    lacks(by) { return Math.max(0, -by - this.index * 4); }, // every phrase lasts four seconds here
    jump(by) { this.move(Math.trunc(by / 4)); },
    move(by) { this.index = Math.max(0, Math.min(list.length - 1, this.index + by)); aloud.changed(); },
  };
  // Another book with the same parts, unless the test gives it its own.
  const other = { ...book, id: "c", title: "Другая", place: [0, 0], done: 0 };
  const host = { slow: null, refuse: null };
  const ask = async ({ op, ...m }) => {
    const its = m.id === "c" ? other : book;
    if (op === "book_get") return structuredClone(its);
    if (op === "book_part") { await host.slow; return { body: (its.bodies ?? bodies)[m.part], pictures: {} }; }
    const code = host.refuse?.(m);
    if (code) throw Object.assign(new Error("refused"), { code });
    saves.push(m);
    [its.place, its.done] = [m.place, m.done];
  };
  const aloud = new Aloud({ reader, ask, now: () => clock, tell() {}, later: (work, ms) => { const t = { work, at: clock + ms }; timers.push(t); return () => timers.splice(timers.indexOf(t), 1); } });
  /** The voice says `count` phrases. */
  const go = async (count = 1, seconds = 2) => {
    for (let i = 0; i < count && reader.status === "playing"; i++) {
      clock += seconds * 1000;
      for (const t of timers.filter((t) => t.at <= clock)) { timers.splice(timers.indexOf(t), 1); t.work(); }
      if (reader.index + 1 >= list.length) { const next = await options.more(); if (next) list.push(...next); }
      options.passed(reader.index);
      if (reader.index + 1 >= list.length) { reader.over = true; await reader.stop(); } else { reader.index++; aloud.changed(); }
      await settle();
    }
  };
  const words = () => { const { from, to } = aloud.about; return texts.slice(from[0], to[0] + 1).join("").slice(from[1], from[0] === to[0] ? to[1] : undefined); };
  return { aloud, reader, book, other, host, saves, go, words, texts, tick: (ms) => { clock += ms; } };
}

test("a book sounds from its place to its end, over its parts", async () => {
  const { aloud, reader, saves, go, words, texts } = desk([chapter(1), [["p", { o: 0 }, ""]], chapter(3)], { place: [0, 20], toc: [["Первая", 0, [0, 0]], ["Третья", 0, [2, 0]]] });
  await aloud.start("b", null, {});
  assert.equal(words(), "Это фраза номер 0 из главы 1 этой книги.");
  assert.deepEqual([aloud.about.chapter, aloud.about.next], ["Первая", true]);
  await go(4);
  assert.equal(words(), "Глава 3");
  assert.deepEqual([aloud.about.chapter, aloud.about.next], ["Третья", false]);
  await go(5);
  assert.deepEqual([reader.status, aloud.about], ["idle", null]);
  await settle();
  assert.equal(saves.at(-1).done, 1);
  const heard = saves.flatMap((s) => s.heard);
  assert.equal(heard.filter(([p]) => p === 2).reduce((n, [, a, b]) => n + b - a, 0), texts[2].length, "the last chapter was heard as a whole");
  assert.equal(Math.min(...heard.filter(([p]) => p === 0).map(([, a]) => a)), 8, "the heading of the first one was not");
});

test("the place is saved every few seconds, and at once when the voice pauses", async () => {
  const { aloud, reader, saves, go } = desk([chapter(1, 20)]);
  await aloud.start("b", null, {});
  await settle();
  assert.deepEqual(saves.splice(0).map((s) => s.place), [[0, 0]], "at the beginning");
  await go(2, 1);
  assert.equal(saves.length, 0);
  await go(4, 1);
  assert.equal(saves.length, 1);
  reader.pause();
  await settle();
  assert.equal(saves.length, 2);
  assert.deepEqual(saves[1].place, aloud.about.from);
  assert.ok(saves[1].done > 0 && saves[1].done < 1);
  assert.equal(saves[0].heard.length, 1, "joined");
});

test("after a pause the voice goes on where the person has read on", async () => {
  const { aloud, reader, book, go, words } = desk([chapter(1), chapter(2)]);
  await aloud.start("b", null, {});
  await go(2);
  const here = words();
  reader.pause();
  await aloud.resume({});
  await settle();
  assert.deepEqual([words(), reader.status], [here, "playing"]);
  reader.pause();
  await settle();
  book.place = [1, 10];
  await aloud.resume({});
  assert.equal(words(), "Это фраза номер 0 из главы 2 этой книги.");
});

test("a jump over a chapter is not heard, and going back crosses the beginning", async () => {
  const { aloud, saves, go, words, reader } = desk([chapter(1), chapter(2), chapter(3)]);
  await aloud.start("b", null, {});
  await go(1);
  await aloud.nextChapter({});
  assert.equal(words(), "Глава 2");
  await aloud.nextChapter({});
  await go(1);
  assert.equal(words(), "Это фраза номер 0 из главы 3 этой книги.");
  await aloud.start("b", [2, 0], {});
  await settle();
  assert.equal(saves.flatMap((s) => s.heard).some(([p]) => p === 1), false);
  assert.equal(reader.index, 0);
  await aloud.back({});
  assert.equal(words(), "Это фраза номер 3 из главы 2 этой книги.");
});

test("fifteen seconds back cross the beginning of a chapter, also in a pause", async () => {
  const { aloud, reader, words } = desk([chapter(1, 8), chapter(2)]);
  await aloud.start("b", [1, 0], {});
  assert.equal(words(), "Глава 2");
  await aloud.jump(-15, {});
  // About three seconds each.
  assert.match(words(), /^Это фраза номер [345] из главы 1/);
  await aloud.jump(8, {});
  assert.match(words(), /^Это фраза номер [567] из главы 1/);
  await aloud.start("b", [1, 0], {});
  reader.pause();
  await aloud.jump(-15, {});
  await settle();
  assert.match(words(), /из главы 1/);
  assert.equal(reader.status, "paused");
  await aloud.start("b", [0, 0], {});
  await aloud.jump(-15, {});
  assert.equal(words(), "Глава 1", "nothing comes before the beginning");
});

test("the sleep timer lets the voice end its sentence", async () => {
  const { aloud, reader, go, tick } = desk([chapter(1, 30), chapter(2)]);
  await aloud.start("b", null, {});
  aloud.sleep(15);
  assert.ok(aloud.about.sleep.until);
  await go(2);
  tick(15 * 60_000);
  await go(1);
  assert.deepEqual([reader.status, reader.index, aloud.about.sleep], ["paused", 3, null]);
  await aloud.resume({});
  aloud.sleep("chapter");
  await go(60);
  assert.deepEqual([reader.status, aloud.about.chapter, aloud.about.sleep], ["paused", "Глава 2", null]);
  await aloud.resume({});
  aloud.sleep("chapter");
  await aloud.start("b", [0, 0], {});
  assert.equal(reader.status, "playing", "a jump is not the end of the chapter");
});

test("a book without words says so at once, and notes are read to those who ask for them", async () => {
  const scan = desk(Array.from({ length: 5000 }, () => ({ spans: [], links: [] })), { paged: true });
  await scan.aloud.start("b", null, {});
  assert.deepEqual([scan.reader.error, scan.aloud.about], ["book_silent", null]);
  const { aloud, words, reader } = desk([chapter(1), [["h1", { o: 0 }, "Примечания"], ["p", { o: 11 }, "1. Лиса это такой рыжий зверь."]]]);
  await aloud.start("b", [1, 11], {});
  assert.equal(words(), "1. Лиса это такой рыжий зверь.");
  // Left at its end, the book begins again.
  await aloud.start("b", null, {});
  assert.deepEqual([reader.status, words()], ["playing", "Глава 1"]);
});

test("only the last of several quick starts counts", async () => {
  const { aloud, words } = desk([chapter(1), chapter(2), chapter(3)]);
  await Promise.all([aloud.start("b", [0, 0], {}), aloud.start("b", [1, 0], {}), aloud.start("b", [2, 0], {})]);
  assert.equal(words(), "Глава 3");
});

test("a silent voice does not take back what was read or marked since", async () => {
  const { aloud, reader, book, saves, go } = desk([chapter(1), chapter(2)]);
  await aloud.start("b", null, {});
  await go(2);
  reader.pause();
  await settle();
  const before = saves.length;
  [book.place, book.done] = [[1, 10], 1];
  await aloud.leave(); // a selection is read in between
  await settle();
  assert.deepEqual([saves.length, book.place, book.done], [before, [1, 10], 1]);
  book.done = 0.6;
  await aloud.start("b", null, {});
  assert.deepEqual(aloud.about.from, [1, 8]);
});

test("books do not mix, however quickly one follows the other", async () => {
  const { aloud, reader, book, other, host, saves, go } = desk([chapter(1), chapter(2), chapter(3)]);
  await aloud.start("b", [2, 0], {});
  await go(2);
  reader.pause();
  await settle();
  const place = book.place;
  let open;
  host.slow = new Promise((r) => { open = r; });
  const starts = [aloud.start("c", null, {})];
  await settle();
  starts.push(aloud.start("c", null, {}));
  await settle();
  open();
  await Promise.all(starts);
  await settle();
  assert.deepEqual([book.place, other.place], [place, [0, 0]]);
  assert.ok(saves.filter((s) => s.id === "c").every((s) => s.place[0] === 0 && !s.heard.length));
});

test("marks that the host refuses do not cost the place, and stay with their book", async () => {
  const { aloud, book, other, host, saves, go, reader } = desk([chapter(1), chapter(2)]);
  host.refuse = ({ heard }) => (heard.length ? "invalid" : null);
  await aloud.start("b", null, {});
  await go(2);
  reader.pause();
  await settle();
  assert.deepEqual(book.place, aloud.about.from);
  host.refuse = () => "host_stopped";
  await aloud.resume({});
  await go(1);
  await aloud.start("c", null, {});
  host.refuse = null;
  await go(1);
  reader.pause();
  await settle();
  assert.deepEqual(other.place, aloud.about.from);
  assert.ok(saves.filter((s) => s.id === "c").flatMap((s) => s.heard).every(([part, from]) => part === 0 && from === 0));
});

test("going back leaps over parts without words, and stays when there is nothing before", async () => {
  const imprint = [["p", { o: 0 }, "* * *"]];
  const { aloud, reader, words } = desk([chapter(1), imprint, imprint, chapter(2)]);
  await aloud.start("b", [3, 0], {});
  await aloud.back({});
  assert.equal(words(), "Это фраза номер 3 из главы 1 этой книги.");
  const first = desk([imprint, chapter(1)]);
  await first.aloud.start("b", null, {});
  await first.aloud.back({});
  assert.deepEqual([first.reader.status, first.reader.error, first.words()], ["playing", null, "Глава 1"]);
  assert.equal(reader.error, null);
});

test("the book stays in sight while a part is fetched, and can be paused there", async () => {
  const { aloud, reader, host } = desk([chapter(1), chapter(2)]);
  await aloud.start("b", null, {});
  let open;
  host.slow = new Promise((r) => { open = r; });
  const start = aloud.start("c", [1, 0], {});
  assert.equal(aloud.about.title, "Книга");
  await settle();
  assert.deepEqual([aloud.loading, aloud.about.title, aloud.about.chapter, aloud.about.from], [true, "Другая", "Глава 2", [1, 0]]);
  aloud.pause();
  open();
  await start;
  assert.deepEqual([reader.status, aloud.held], ["paused", false]);
  await aloud.resume({});
  assert.equal(reader.status, "playing");
});

test("the sleep timer also counts when the voice is just preparing", async () => {
  const { aloud, reader, go, tick } = desk([chapter(1, 30)]);
  await aloud.start("b", null, {});
  aloud.sleep(15);
  reader.status = "preparing";
  tick(16 * 60_000);
  const { status } = reader;
  reader.status = "playing";
  await go(1);
  assert.deepEqual([status, reader.status], ["preparing", "paused"]);
});
