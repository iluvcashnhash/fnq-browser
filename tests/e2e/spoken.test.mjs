/** What the voice gets instead of the printed text of a book, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { spoken } from "../../extension/lib/book/spoken.js";
import { textOf, textOfPage } from "../../extension/lib/book/text.js";

/** Numbers the letters of a body like the host does. */
function body(...blocks) {
  let at = 0;
  const size = (node) => (typeof node === "string" ? node.length : node[0] === "br" ? 1 : node.slice(2).reduce((n, kid) => n + size(kid), 0));
  const LEAVES = /^(p|h[1-6]|pre|figcaption)$/;
  const walk = (node) => {
    const [tag, attrs, ...kids] = node;
    if (!LEAVES.test(tag)) return [tag, attrs, ...kids.map(walk)];
    const o = at;
    at += size(node) + 1;
    return [tag, { ...attrs, o }, ...kids];
  };
  return blocks.map((b) => walk(typeof b === "string" ? ["p", {}, b] : b));
}
const p = (...kids) => ["p", {}, ...kids];
const phrases = (blocks, more) => spoken(body(...blocks), { part: 0, ...more }).phrases;
const say = (blocks, more) => phrases(blocks, more).map((s) => s.text);
/** One paragraph, as one text. */
const one = (text) => phrases([text]).map((s) => s.text).join(" ");
const same = (table) => { for (const [printed, said] of table) assert.equal(one(printed), said, printed); };

test("every phrase lies where its words are printed", () => {
  const list = body(["h1", {}, "Глава I"], p("Лиса жила в XIX в. и весила 5 кг.", ["a", { to: [3, 0], n: 1 }, "12"], " Она крепко спала до утра.", ["br", {}], "Потом про\u00adснулась 🦊 и ушла."), ["hr", {}], "Конец.");
  const text = textOf(list);
  const { phrases } = spoken(list, { part: 7 });
  assert.deepEqual(phrases.map(({ text: said, from, to }) => [said, from[0], text.slice(from[1], to[1])]), [
    ["Глава 1", 7, "Глава I"],
    ["Лиса жила в девятнадцатом веке и весила 5 килограммов.", 7, "Лиса жила в XIX в. и весила 5 кг."],
    ["Она крепко спала до утра.", 7, "Она крепко спала до утра."],
    ["Потом проснулась 🦊 и ушла.", 7, "Потом про\u00adснулась 🦊 и ушла."],
    ["Конец.", 7, "Конец."],
  ]);
});

test("notes and their numbers are left out", () => {
  assert.deepEqual(say([p("Лиса", ["a", { to: [3, 0], n: 1 }, "[1]"], " спит", ["sup", {}, "2"], ", а волк", ["a", { to: [3, 9] }, "3"], " нет[4].")]), ["Лиса спит, а волк нет."]);
  assert.deepEqual(say([["aside", {}, p("1. Это примечание.")], p("Текст.")]), ["Текст."]);
  assert.deepEqual(say([p("Было 10", ["sup", {}, "6"], " лис."), p("Поле в 5 км", ["sup", {}, "2"], " большое."), p("В 1995", ["sup", {}, "7"], " году.")]), ["Было 10 в степени 6 лис.", "Поле в 5 квадратных километров большое.", "В 1995 году."]);
  assert.deepEqual(say([p("The fox*, as was said", ["sup", {}, "a"], ", sleeps.")]), ["The fox, as was said, sleeps."]);
});

test("headings, rules and empty lines are pauses", () => {
  const list = phrases([p("Первый абзац книги."), ["h2", {}, "Заголовок"], p("Второй абзац этой книги. В нём ровно два предложения."), p("* * *"), p("Третий абзац книги."), ["hr", { c: "gap" }], p("Четвёртый абзац книги.")]);
  assert.deepEqual(list.map((s) => s.text), ["Первый абзац книги.", "Заголовок", "Второй абзац этой книги.", "В нём ровно два предложения.", "Третий абзац книги.", "Четвёртый абзац книги."]);
  const [before, heading, inside, scene, rule] = list.map((s) => s.rest);
  assert.ok(before > 1 && heading >= 1, `${before} ${heading}`);
  assert.ok(inside < 0.5, `${inside}`);
  assert.ok(scene > before && rule === scene, `${scene} ${rule}`);
});

test("verses keep their lines and are not torn", () => {
  const list = phrases([["p", { c: "poem" }, "Мороз и солнце; день чудесный!", ["br", {}], "Ещё ты дремлешь, друг прелестный."]]);
  assert.equal(list.length, 2);
  assert.ok(list[0].rest <= 0.4);
});

test("a small table is read row by row, a larger one is only named", () => {
  const cell = (text) => ["td", {}, p(text)];
  const row = (...cells) => ["tr", {}, ...cells.map(cell)];
  assert.deepEqual(say([["table", {}, row("Зверь", "Вес"), row("Лиса", "5 кг"), row("Волк", "")]]), ["Зверь, Вес.", "Лиса, 5 килограммов.", "Волк."]);
  assert.deepEqual(say([p("До таблицы."), ["table", {}, ...Array.from({ length: 13 }, (_, i) => row("Лиса", `${i}`))]]), ["До таблицы.", "Здесь таблица."]);
  assert.deepEqual(say([["table", {}, row("a", "b", "c", "d")]], { lang: "en" }), ["Here is a table."]);
  assert.deepEqual(say([["table", {}, ["tr", {}, cell(`Обычный текст в рамке. ${"Он длинный. ".repeat(40)}`)]]]).slice(0, 2), ["Обычный текст в рамке.", "Он длинный. Он длинный."]);
});

test("code and formulas are only named", () => {
  assert.deepEqual(say([p("Вот так."), ["pre", {}, ["code", {}, "for (let i = 0; i < 3; i++) { go(i); }"]]]), ["Вот так.", "Здесь код."]);
  assert.deepEqual(say([p("See this:"), ["pre", {}, "if (a) {\n  b();\n}"]]), ["See this:", "Here is code."]);
  assert.deepEqual(say([["pre", {}, "Обычный текст,\nкоторый так записан."]]), ["Обычный текст, который так записан."]);
  assert.deepEqual(say([p("Получаем:"), p("∑ x² + ∫ f(x)dx = √2")]), ["Получаем:", "Здесь формула."]);
});

test("addresses become the name of the site, and the words of a link stay", () => {
  same([
    ["Читайте на https://www.example.com/a/b?c=1#d, там всё есть.", "Читайте на example точка com, там всё есть."],
    ["See http://docs.example.org/x.", "See docs dot example dot org."],
  ]);
  assert.deepEqual(say([p("Читайте ", ["a", { to: "https://example.com/long" }, "эту статью"], " дома.")]), ["Читайте эту статью дома."]);
});

test("a picture says its caption only", () => {
  assert.deepEqual(say([p(["img", { src: 1, alt: "IMG_0001" }]), ["figcaption", {}, "Рис. 5. Лиса в лесу."]]), ["Рисунок 5. Лиса в лесу."]);
});

test("contents, index, notes and imprint are left out", () => {
  const link = (text, n) => p(["a", { to: [n, 0] }, text]);
  assert.deepEqual(say([["h1", {}, "Оглавление"], link("Глава первая", 1), link("Глава вторая", 2), ["h1", {}, "Глава первая"], p("Лиса вышла.")]), ["Глава первая", "Лиса вышла."]);
  assert.deepEqual(say([p("Начало."), link("One", 1), link("Two", 2), link("Three", 3), link("Four", 4), p("Конец.")]), ["Начало.", "Конец."]);
  assert.deepEqual(say([p("Введение ........ 3"), p("Глава первая …… 15"), p("Глава вторая . . . . 27"), p("Лиса вышла.")]), ["Лиса вышла."]);
  assert.deepEqual(say([["h2", {}, "Index"], p("fox, 5, 17–19"), p("wolf, 21"), p("owl, 3, 9")]), []);
  assert.deepEqual(say([["h2", {}, "Содержание"], p("В этой главе говорится о содержании вещей, и это обычный длинный текст, который надо прочитать целиком.")]).length, 2);
  assert.deepEqual(say([p("УДК 821.161.1"), p("ББК 84(2Рос)6"), p("Издательство «Лиса», тираж 3000"), p("ISBN 978-5-00000-000-0"), p("© Лиса, 2010")]), []);
  // Notes at the end of a book may go on over several parts.
  const first = spoken(body(["h1", {}, "Примечания"], p("1. Первое.")), { part: 5 });
  assert.deepEqual(first.phrases, []);
  assert.deepEqual(spoken(body(p("2. Второе.")), { part: 6, carry: first.carry }).phrases, []);
  assert.deepEqual(spoken(body(["h1", {}, "Послесловие"], p("Лиса.")), { part: 6, carry: first.carry }).phrases.map((s) => s.text), ["Послесловие", "Лиса."]);
  // Who starts right there wants to hear it.
  assert.equal(spoken(body(["h1", {}, "Примечания"], p("1. Первое.")), { part: 5, all: true }).phrases.length, 2);
});

test("Russian years, centuries and rulers get the right case", () => {
  same([
    ["Это было в 2010 г. в Москве.", "Это было в 2010 году в Москве."],
    ["Он умер (2010 г.) дома.", "Он умер (2010 год) дома."],
    ["Письмо от 5 мая 1837 г. Потом он уехал.", "Письмо от 5 мая 1837 года. Потом он уехал."],
    ["К 1900 г. всё изменилось, а на 1901 г. ничего не ждали.", "К 1900 году всё изменилось, а на 1901 год ничего не ждали."],
    ["Война шла в 1941–1945 гг.", "Война шла в 1941–1945 годах."],
    ["Музыка 90-х гг. и в 60-х гг.", "Музыка 90-х годов и в 60-х годах."],
    ["Города в XIX в. росли.", "Города в девятнадцатом веке росли."],
    ["Мода XVIII–XIX вв. вернулась к ХХ в. снова.", "Мода восемнадцатого–девятнадцатого веков вернулась к двадцатому веку снова."],
    ["Наступил XXI век.", "Наступил двадцать первый век."],
    ["С III века до н. э. и до XV века н. э.", "С третьего века до нашей эры и до пятнадцатого века нашей эры."],
    ["Пётр I и Екатерина II, при Николае II, для Людовика XIV.", "Пётр Первый и Екатерина Вторая, при Николае Втором, для Людовика Четырнадцатого."],
    ["Глава XIV", "Глава 14"],
    ["Он жил в г. Туле, а сам из г. Орла.", "Он жил в городе Туле, а сам из города Орла."],
  ]);
});

test("Russian short words and signs become whole words", () => {
  same([
    ["Звери, т. е. лисы и т.д., и др. и т. п.", "Звери, то есть лисы и так далее, и другие и тому подобное."],
    ["См. стр. 5 и рис. 7, а также на стр. 12.", "Смотри страницу 5 и рисунок 7, а также на странице 12."],
    ["Дом № 5 на ул. Лесной.", "Дом номер 5 на улице Лесной."],
    ["Выросло на 1%, потом на 3 %, затем на 25% и до 2%.", "Выросло на 1 процент, потом на 3 процента, затем на 25 процентов и до 2 процентов."],
    ["Весит 2,5 кг и стоит 21 руб.", "Весит 2,5 килограмма и стоит 21 рубль."],
    ["Бюджет 5 млн руб. и 3 тыс. лис.", "Бюджет 5 миллионов рублей и 3 тысячи лис."],
    ["Едет 90 км/ч при −5 °C.", "Едет 90 километров в час при минус 5 градусов Цельсия."],
    ["Университет им. Ломоносова", "Университет имени Ломоносова"],
  ]);
});

test("what is not certain stays as it is", () => {
  same([
    ["Он съел 5 г соли.", "Он съел 5 граммов соли."],
    ["Буква X и витамин C.", "Буква X и витамин C."],
    ["А. С. Пушкин и т. Иванов", "А. С. Пушкин и т. Иванов"],
    ["Mix и CD здесь.", "Mix и CD здесь."],
  ]);
});

test("English short words, rulers and signs", () => {
  same([
    ["Animals, e.g. foxes, i.e. red ones, etc.", "Animals, for example foxes, that is red ones, et cetera."],
    ["See p. 5, pp. 7–9 and Fig. 3.", "See page 5, pages 7–9 and figure 3."],
    ["Henry VIII and World War II.", "Henry the Eighth and World War 2."],
    ["Chapter XIV", "Chapter 14"],
    ["It rose by 5% to $3 million & fell to $1.", "It rose by 5 percent to 3 million dollars and fell to 1 dollar."],
    ["No. 5 weighs 3 kg.", "Number 5 weighs 3 kilograms."],
    ["No. That is wrong.", "No. That is wrong."],
  ]);
});

test("signs without a sound are left out", () => {
  same([
    ["Ли\u200bса\u0007 \ue000спит\ufffd.", "Лиса спит."],
    ["Имя ______________ и всё.", "Имя и всё."],
    ["Она думала........ и ушла.", "Она думала… и ушла."],
  ]);
  assert.deepEqual(say([p("•"), p("— — —"), p("ГЛАВА ПЕРВАЯ")]), ["Глава первая"]);
});

test("numbers alone are said in the language of the book", () => {
  assert.deepEqual(phrases([p("The fox sleeps."), p("1984")]).map((s) => s.lang), ["english", "english"]);
  assert.deepEqual(phrases([p("1984"), p("The fox sleeps.")], { lang: "en" }).map((s) => s.lang), ["english", "english"]);
});

/* ---------- pages ---------- */

/** A page of lines: `[text, y, { x, right, h }]`. */
function page(...lines) {
  let at = 0;
  const spans = lines.map(([text, y, { x = 0.1, right = 0.9, h = 0.02 } = {}]) => {
    const span = [at, x, y, right - x, h, text, 0];
    at += text.length + 1;
    return span;
  });
  return { spans, links: [] };
}

test("lines of a page become sentences, and words cut at their end are joined", () => {
  const sheet = page(["Лиса вышла на ули-", 0.1], ["цу и прислушалась. Было", 0.13], ["очень тихо вокруг.", 0.16, { right: 0.3 }], ["Новый абзац начался здесь.", 0.19, { x: 0.14 }]);
  const text = textOfPage(sheet);
  const { phrases } = spoken(sheet, { part: 3, paged: true });
  assert.deepEqual(phrases.map((s) => s.text), ["Лиса вышла на улицу и прислушалась.", "Было очень тихо вокруг.", "Новый абзац начался здесь."]);
  assert.equal(text.slice(phrases[0].from[1], phrases[0].to[1]), "Лиса вышла на ули-\nцу и прислушалась.");
  assert.deepEqual(phrases[0].from, [3, 0]);
});

test("page numbers, running heads and notes at the foot are left out", () => {
  const sheet = (n, words) => page(["Повесть о лисе", 0.03], [words, 0.1], ["И она ушла домой спать.", 0.13], ["1 Это примечание внизу страницы.", 0.85, { h: 0.014 }], [`— ${n} —`, 0.95, { x: 0.45, right: 0.55 }]);
  const [a, b, c] = [sheet(11, "Наступила длинная зима."), sheet(12, "Лиса терпеливо ждала весну."), sheet(13, "Весна пришла поздно.")];
  assert.deepEqual(spoken(b, { part: 1, paged: true, around: [a, c] }).phrases.map((s) => s.text), ["Лиса терпеливо ждала весну.", "И она ушла домой спать."]);
});

test("a sentence goes on over the end of the page", () => {
  const first = page(["Начало истории было простым.", 0.1], ["Однажды ранним утром лиса вы-", 0.13]);
  const second = page(["шла из норы. Светило яркое солнце.", 0.1, { right: 0.7 }]);
  const one = spoken(first, { part: 0, paged: true });
  assert.deepEqual(one.phrases.map((s) => s.text), ["Начало истории было простым."]);
  const two = spoken(second, { part: 1, paged: true, carry: one.carry });
  assert.deepEqual(two.phrases.map((s) => s.text), ["Однажды ранним утром лиса вышла из норы.", "Светило яркое солнце."]);
  assert.deepEqual([two.phrases[0].from[0], two.phrases[0].to[0]], [0, 1]);
  // Nothing is lost when the book ends there.
  assert.deepEqual(spoken({ spans: [], links: [] }, { part: 1, paged: true, carry: one.carry, last: true }).phrases.map((s) => s.text), ["Однажды ранним утром лиса вы-"]);
});

test("strange texts are quick", () => {
  const start = performance.now();
  for (const text of ["I".repeat(60_000), "5 ".repeat(30_000), "г. ".repeat(20_000), "https://".repeat(8000), "(".repeat(60_000), "XIX – ".repeat(10_000), ". ".repeat(30_000)]) phrases([text]);
  assert.ok(performance.now() - start < 3000, `${performance.now() - start}`);
});

test("a chapter after the notes or the contents is not lost", () => {
  const texts = (nodes, more = {}) => spoken(body(...nodes), { part: 1, ...more }).phrases.map((s) => s.text);
  const prose = p("Лиса вышла на улицу и долго слушала, как звенит трамвай.");
  assert.deepEqual(texts([["h1", {}, "Примечания"], p("1. Первое."), ["h2", {}, "Глава первая"], prose]), ["Глава первая", "Лиса вышла на улицу и долго слушала, как звенит трамвай."]);
  assert.deepEqual(texts([["h1", {}, "Примечания"], ["h2", {}, "К главе первой"], p("1. Первое."), p("2. Второе.")]), []);
  for (const title of ["Литература", "Содержание"]) {
    const { phrases, carry } = spoken(body(["h1", {}, title], p("Глава, 12"), p("Лиса и лес, 2004")), { part: 0 });
    assert.deepEqual(phrases, []);
    assert.equal(texts([prose], { carry }).length, 1, "a part without a heading");
    assert.equal(texts([["h2", {}, "Глава"], prose], { carry }).length, 2);
  }
  assert.deepEqual(texts([["aside", {}, p("1. Это примечание.")]], { all: true }), ["1. Это примечание."]);
});

test("pages full of digits stay quick", () => {
  for (const unit of ["7", "111 ", "1,", "1.5 ", "9$ "]) for (const lang of ["ru", "en"]) {
    const from = performance.now();
    spoken(body(p(unit.repeat(100_000 / unit.length))), { part: 0, lang });
    assert.ok(performance.now() - from < 3000, `${unit} ${lang}: ${performance.now() - from} ms`);
  }
});
