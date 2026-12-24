/** Text, choice of model and change of speed, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../../extension/lib/reader.js";
import { Router, sentences } from "../../extension/lib/speech.js";
import { Stretch } from "../../extension/lib/stretch.js";

const texts = (text) => sentences(text).map((s) => s.text);
const letters = (text) => text.replace(/[^\p{L}\p{N}]/gu, "");

test("sentences are split where a person would pause", () => {
  assert.deepEqual(texts("Первое предложение здесь. Второе предложение тут! А третье, наверное, вопрос?"),
    ["Первое предложение здесь.", "Второе предложение тут!", "А третье, наверное, вопрос?"]);
  assert.deepEqual(texts("Это написал А. С. Пушкин в 1833 г. в Болдине. Цена выросла на 3.5 процента."),
    ["Это написал А. С. Пушкин в 1833 г. в Болдине.", "Цена выросла на 3.5 процента."]);
  assert.deepEqual(texts("We met Dr. Smith at the station. He was late again, as usual."),
    ["We met Dr. Smith at the station.", "He was late again, as usual."]);
  assert.deepEqual(texts("A long heading of the page\nThe first line goes on\nin the next line here."),
    ["A long heading of the page", "The first line goes on in the next line here."]);
});

test("nothing is lost, whatever the text looks like", () => {
  const odd = ["слово ".repeat(500), "б".repeat(5000), "Да. Нет. Да. Нет.", "раз, два; три — ".repeat(200), "😀".repeat(400) + "конец", "1. 2. 3.", "a\n\n\nb"];
  for (const text of odd) {
    const list = texts(text);
    assert.equal(letters(list.join("")), letters(text));
    for (const s of list) assert.ok(s.length <= 320 && s.isWellFormed(), `${s.length}`);
  }
  assert.deepEqual(texts("*** \n --- \n"), []);
  assert.deepEqual(texts(""), []);
  const start = performance.now();
  const strange = "А. Б. ".repeat(16_000);
  assert.equal(letters(texts(strange).join("")), letters(strange));
  assert.ok(performance.now() - start < 2000, "a strange text does not freeze the page");
});

test("each sentence gets its language", () => {
  const langs = (text) => sentences(text).map((s) => s.lang);
  assert.deepEqual(langs("Это предложение на русском языке. This sentence is in English."), ["russian", "english"]);
  assert.deepEqual(langs("Мы используем Kubernetes и GitHub Actions для этого проекта."), ["russian"]);
  assert.deepEqual(langs("This is the first English line\n1234567890 1234567890 12345\n"), ["english", "english"]);
  assert.deepEqual(langs("これは日本語の文章で、もう少し長くしておきます。"), ["auto"]);
});

test("the good model reads while it keeps up, and the fast one takes over", () => {
  const router = new Router("auto", 2.4); // the good one makes 1.8 s in a second
  const long = { remaining: 600, buffered: 0 };
  assert.equal(router.choose({ need: 1.25, now: 0, ...long }), "good");
  router.reset();
  assert.equal(router.choose({ need: 2.5, now: 0, ...long }), "fast");
  router.reset();
  assert.equal(router.choose({ need: 2.5, now: 0, remaining: 6, buffered: 0 }), "good", "a short text is worth a short wait");
  assert.equal(new Router("fast").choose({ need: 1, now: 0, ...long }), "fast");
  assert.equal(new Router("good").choose({ need: 2.5, now: 0, ...long }), "good");
});

test("a Mac that slows down moves to the fast model and does not flicker", () => {
  const router = new Router("auto", 2.4);
  const at = (now) => router.choose({ need: 1.25, now, remaining: 600, buffered: 3 });
  assert.equal(at(0), "good");
  for (let i = 0; i < 4; i++) router.measured("good", 5, 5);
  assert.equal(at(10_000), "fast");
  for (let i = 0; i < 4; i++) router.measured("fast", 11, 5); // a little better: the good one would make 1.65
  assert.equal(at(60_000), "fast", "just enough is not enough to go back");
  for (let i = 0; i < 4; i++) router.measured("fast", 15, 5);
  assert.equal(at(20_000), "fast", "not so soon");
  assert.equal(at(60_000), "good");
});

function play(samples, speed, piece = 128) {
  const stretch = new Stretch();
  stretch.speed = speed;
  for (let i = 0; i < samples.length; i += 1000) stretch.push(samples.subarray(i, i + 1000));
  stretch.end();
  const all = [], out = new Float32Array(piece);
  for (let n; (n = stretch.read(out)) > 0;) all.push(...out.subarray(0, n));
  assert.ok(stretch.finished);
  assert.equal(stretch.position, samples.length);
  return Float32Array.from(all);
}
const tone = (hertz, length) => Float32Array.from({ length }, (_, i) => Math.sin((i * hertz * 2 * Math.PI) / 24_000) * 0.5);
function pitch(samples) {
  let ups = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) ups++;
  return (ups * 24_000) / samples.length;
}

test("speed changes the length and not the pitch", () => {
  const sound = tone(200, 48_000);
  for (const speed of [0.75, 1.25, 1.5, 1.75, 2, 2.5]) {
    const out = play(sound, speed);
    assert.ok(Math.abs(out.length / (sound.length / speed) - 1) < 0.04, `${speed}: ${out.length}`);
    const middle = out.subarray(1000, out.length - 1500);
    assert.ok(Math.abs(pitch(middle) - 200) < 8, `${speed}: ${pitch(middle)} Hz`);
    const loud = Math.max(...middle);
    assert.ok(loud > 0.45 && loud < 0.55, `${speed}: ${loud}`);
  }
});

test("normal speed leaves the sound as it is", () => {
  const sound = Float32Array.from({ length: 30_000 }, () => Math.random() - 0.5);
  const out = play(sound, 1);
  for (let i = 400; i < 29_000; i++) assert.ok(Math.abs(out[i] - sound[i]) < 1e-6, `${i}`);
});

test("sound that arrives late goes on without a loss, and clearing starts afresh", () => {
  const sound = tone(150, 200_000), stretch = new Stretch(), out = new Float32Array(128);
  let heard = 0;
  for (let i = 0; i < sound.length; i += 5000) {
    stretch.push(sound.subarray(i, i + 5000));
    for (let n; (n = stretch.read(out)) > 0;) { heard += n; if (n < 128) break; }
    assert.ok(!stretch.finished);
  }
  stretch.end();
  for (let n; (n = stretch.read(out)) > 0;) heard += n;
  assert.ok(Math.abs(heard - 200_000) < 800, `${heard}`);
  assert.equal(stretch.position, 200_000);
  stretch.clear();
  assert.equal(stretch.position, 0);
  assert.equal(stretch.read(out), 0);
});

/** A reader whose voice answers when the test says so. */
function desk(count) {
  const orders = [], silenced = [], played = [];
  const round = { now: 0 };
  let clock = 0;
  const reader = new Reader({
    audio: { push() {}, end() {}, clear(r) { round.now = r; }, speed() {}, play(p) { played.push(p); } }, tell() {}, now: () => clock, measured() {},
    say: (s) => new Promise((done, fail) => { orders.push({ ...s, done, fail }); }),
    silence: async (tickets) => { silenced.push(...tickets); },
  }, { speed: 1, quality: "good", power: 2, russian: "eugene", english: "ryan" });
  const answer = async (length) => {
    for (const o of orders.splice(0)) { clock += 1000; reader.sound(o.ticket, new Float32Array(length * 24_000)); o.done(); }
    await new Promise((r) => setImmediate(r));
  };
  const text = Array.from({ length: count }, (_, i) => `This is the sentence number ${i} of the text.`).join(" ");
  return { reader, orders, silenced, played, round, answer, text, settings: reader.settings };
}

test("going back to a sentence whose sound is gone makes it again", async () => {
  const { reader, orders, answer, text, settings } = desk(40);
  await reader.start(text, settings);
  while (orders.length) await answer(10);
  for (let i = 0; i < 12; i++) { reader.move(1); while (orders.length) await answer(10); }
  assert.equal(reader.state.index, 12);
  for (let i = 0; i < 6; i++) reader.move(-1);
  const made = [];
  while (orders.length) { made.push(...orders.map((o) => o.text)); await answer(10); }
  assert.ok(made.some((t) => t.includes("number 6 ")), made.join());
});

test("a new text ends exactly the old sentences", async () => {
  const { reader, orders, silenced, text, settings } = desk(10);
  await reader.start(text, settings);
  const old = orders.map((o) => o.ticket);
  await Promise.all([reader.start(text, settings), reader.start(text, settings)]);
  assert.deepEqual(silenced, old);
  assert.equal(orders.length, 2, "only the last of two quick starts speaks");
});

const PHRASES = (from, count) => Array.from({ length: count }, (_, i) => ({ text: `This is phrase number ${from + i} of a whole book.`, lang: "english", rest: 0.4 }));
const settle = () => new Promise((r) => setImmediate(r));

test("a long text goes on with the next phrases, and tells which were heard", async () => {
  const { reader, orders, answer, round, settings } = desk(0);
  const passed = [];
  let left = 2, asked = 0;
  await reader.start(PHRASES(0, 3), settings, { at: 1, passed: (i) => passed.push(i), more: async () => { asked++; return left-- > 0 ? PHRASES(3 * (3 - left - 1), 3) : null; } });
  await settle();
  assert.equal(reader.state.index, 1);
  const made = [];
  while (orders.length) { made.push(...orders.map((o) => /\d+/.exec(o.text)[0])); await answer(3); }
  assert.deepEqual(made, ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assert.equal(asked, 3);
  assert.equal(reader.state.count, 9);
  const step = 3.4 * 24_000;
  reader.heard({ round: round.now, position: step * 2.5, starved: false, over: false });
  assert.deepEqual([passed, reader.state.index], [[1, 2], 3]);
  reader.move(3);
  reader.heard({ round: round.now, position: 1000, starved: false, over: false });
  assert.deepEqual(passed, [1, 2], "what was jumped over was not heard");
  reader.heard({ round: round.now, position: 1e9, starved: false, over: true });
  assert.deepEqual([passed, reader.state.over, reader.state.status], [[1, 2, 6, 7, 8], true, "idle"]);
});

test("a phrase of a book that comes out wrong is made once more and then left out", async () => {
  const { reader, orders, silenced, answer, settings } = desk(0);
  await reader.start(PHRASES(0, 4), settings);
  const tries = [];
  for (let i = 0; i < 20 && orders.length; i++) {
    const [first] = orders.splice(0, 1);
    const number = Number(/\d+/.exec(first.text)[0]);
    tries.push(number);
    // The first one is almost silent, the second never ends, the third fails.
    if (number === 0) { reader.sound(first.ticket, new Float32Array(2000)); first.done(); }
    if (number === 1) reader.sound(first.ticket, new Float32Array(60 * 24_000));
    if (number === 2) first.fail(Object.assign(new Error("no"), { code: "voice_failed" }));
    if (number === 3) { reader.sound(first.ticket, new Float32Array(3 * 24_000)); first.done(); }
    await settle();
  }
  assert.deepEqual([0, 1, 2, 3].map((n) => tries.filter((t) => t === n).length), [2, 2, 2, 1], tries.join());
  assert.equal(silenced.length, 2);
  assert.equal(reader.error, null);
  await reader.start(PHRASES(0, 40), settings);
  for (let i = 0; i < 40 && orders.length; i++) { orders.splice(0, 1)[0].fail(Object.assign(new Error("no"), { code: "voice_failed" })); await settle(); }
  assert.equal(reader.error, "voice_failed", "a voice that never works is no fault of the phrases");
});

/** Sentences of ten seconds and a rest of 0.4, all made. */
async function ready(count = 20) {
  const d = desk(0);
  await d.reader.start(PHRASES(0, count), d.settings);
  while (d.orders.length) await d.answer(10);
  const at = (seconds) => d.reader.heard({ round: d.round.now, position: seconds * 24_000, starved: false, over: false });
  /** Sentences that the voice is asked for again. Those further on are only made ahead. */
  const again = () => d.orders.map((o) => Number(/\d+/.exec(o.text)[0])).filter((n) => n < 8);
  return { ...d, at, again };
}

test("fifteen seconds lead into the middle of a sentence, back and forward", async () => {
  const { reader, at, again } = await ready();
  at(10.4 * 2 + 3); // three seconds into the third sentence
  assert.equal(reader.state.index, 2);
  reader.jump(-15); // 8.8 seconds into the first one
  assert.equal(reader.state.index, 0);
  assert.deepEqual(again(), [], "its sound is still there");
  at(1); // nine point eight
  assert.equal(reader.state.index, 0);
  at(1.7);
  assert.equal(reader.state.index, 1, "it goes on with the next sentence at the right moment");
  reader.jump(15); // 0.1 + 15 seconds after the beginning of the second one
  assert.equal(reader.state.index, 2);
  at(5.6);
  assert.equal(reader.state.index, 2);
  at(5.8);
  assert.equal(reader.state.index, 3);
});

test("several jumps back in a row need no new sound, and a pause stays a pause", async () => {
  const { reader, at, again } = await ready();
  for (let i = 1; i <= 6; i++) at(10.4 * i + 1);
  reader.pause();
  for (let i = 0; i < 3; i++) reader.jump(-15);
  assert.deepEqual([reader.state.index, reader.status, again()], [1, "paused", []]);
  assert.equal(reader.lacks(-15), 0);
  assert.ok(Math.abs(reader.lacks(-60) - (60 - (10.4 * 6 + 1 - 45))) < 0.01, `${reader.lacks(-60)}`);
  reader.jump(-60);
  assert.equal(reader.state.index, 0, "it stops at the beginning");
});

test("forward never leads back, also where the sound is not made yet", async () => {
  const { reader, orders, round, settings } = desk(0);
  const [long] = PHRASES(0, 1);
  await reader.start([{ ...long, text: long.text.repeat(6) }, ...PHRASES(1, 1)], settings); // about twenty seconds each
  reader.sound(orders[0].ticket, new Float32Array(4 * 24_000));
  reader.heard({ round: round.now, position: 2 * 24_000, starved: false, over: false });
  reader.jump(15);
  assert.equal(reader.state.index, 1);
  const before = round.now;
  reader.jump(15);
  assert.deepEqual([reader.state.index, round.now], [1, before], "nothing comes after the last sentence");
});

/**
 * The reader with a voice that is as quick as measured on an M3: one sentence alone grows by `alone` seconds in a
 * second, each of two by `both`. That voice is Qwen, so the texts are English. Time is simulated. Every sample of a sentence is 1, and every pause is 0.
 */
async function listen(text, { speed = 1, power = 2.2, quality = "good", alone = 1.15, both = 0.88, load = 5, until = 200, slow = () => 1, pace = 12 } = {}) {
  let now = 0, round = 0, playing = false, fed = [], heard = 0, ended = false;
  const making = [], holes = [], pieces = [];
  const reader = new Reader({
    audio: { push(s) { fed.push({ length: s.length, loud: s[0] !== 0 }); pieces.push(fed.at(-1)); }, end() { ended = true; }, clear(r) { round = r; fed = []; heard = 0; playing = false; ended = false; }, speed() {}, play(p) { playing = p; } },
    tell() {}, now: () => now * 1000, measured() {}, silence: async () => {},
    say: (s) => new Promise((done) => { making.push({ ...s, done, left: s.text.length / pace, made: 0, piece: 0.08 }); }),
  }, { speed, quality, power, russian: "eugene", english: "ryan" });
  const total = () => fed.reduce((n, p) => n + p.length, 0);
  await reader.start(text, reader.settings);
  let quiet = null, began = null, sentence = false;
  for (; now < until && reader.status !== "idle"; now += 0.02) {
    if (now > load) for (const m of making.slice(0, 2)) {
      m.made += 0.02 * slow(now) * (typeof alone === "function" ? alone(now) * (making.length > 1 ? both / 1.15 : 1) : making.length > 1 ? both : alone);
      const whole = m.made >= m.left;
      if (!whole && m.made < m.piece) continue;
      const length = whole ? m.left : m.piece;
      reader.sound(m.ticket, new Float32Array(Math.round(length * 24_000)).fill(1));
      m.left -= length; m.made -= length; m.piece = Math.min(0.64, m.piece * 2);
      if (whole) { making.splice(making.indexOf(m), 1); m.done(); await new Promise((r) => setImmediate(r)); }
    }
    if (playing) {
      if (quiet !== null) { holes.push({ at: quiet, length: now - quiet, inside: sentence }); quiet = null; }
      began ??= now;
      heard = Math.min(total(), heard + 480 * speed);
      const out = heard >= total();
      if (out && !ended) { sentence = fed.at(-1).loud; playing = false; quiet = now; }
      reader.heard({ round, position: heard, starved: out && !ended, over: out && ended });
    }
  }
  return { began, holes, pieces, status: reader.status };
}
const ARTICLE = `How sleep works
Sleep takes about a third of a person's life, and yet scientists still argue about what it is really for. During sleep the brain does not switch off: it goes through the impressions of the day, makes some links stronger and others weaker.
Why does it matter?
A lack of sleep changes memory, attention and mood. For example, after a day without sleep a person reacts to events as slowly as after a glass of wine, and does not even notice it.
Doctors answer: it is almost impossible to make up for the loss in two days, because the body lives by the clock and not by the calendar. It is better to sleep half an hour longer every day than to stay in bed until noon on Sunday.`;

test("no sentence breaks off in the middle, at any speed that the voice can keep", async () => {
  for (const speed of [0.75, 1, 1.25, 1.5]) {
    const { holes, began, status } = await listen(ARTICLE, { speed });
    assert.equal(status, "idle", `${speed}: it comes to the end`);
    assert.deepEqual(holes.filter((h) => h.inside), [], `${speed}`);
    assert.ok(began < 12, `${speed}: it begins after ${began.toFixed(1)} s, of which the voice needs 5 to wake up`);
  }
  const { holes, began } = await listen(ARTICLE);
  assert.deepEqual(holes, [], "at normal speed it never waits");
  assert.ok(began < 7.5, `it begins after ${began}`);
});

test("a voice that is too slow rests between sentences and not inside them", async () => {
  const slow = await listen(ARTICLE, { alone: 0.6, both: 0.45, power: 1.3 });
  assert.equal(slow.status, "idle");
  assert.ok(slow.holes.length > 0);
  assert.deepEqual(slow.holes.filter((h) => h.inside), []);
});

test("a Mac that suddenly gets busy causes one stumble at most", async () => {
  const { holes, status } = await listen(ARTICLE.repeat(2), { alone: (t) => (t > 15 && t < 40 ? 0.5 : 1.15), until: 400 });
  assert.equal(status, "idle");
  assert.ok(holes.filter((h) => h.inside).length <= 1, JSON.stringify(holes));
});

test("a voice that slows down a little does not break off, whenever that happens", async () => {
  for (const from of [5, 7, 9, 14]) for (const pace of [11, 12, 13, 14]) for (const load of [1, 5]) {
    const { holes } = await listen(ARTICLE, { speed: 1.5, power: 3.03, alone: 1.477, both: 1.136, load, pace, slow: (t) => (t > from ? 0.85 : 1) });
    assert.deepEqual(holes.filter((h) => h.inside), [], `from ${from} s, ${pace} letters a second, ${load} s to load`);
  }
});

test("there is a breath between sentences, and a longer one between paragraphs", async () => {
  const { pieces } = await listen("This is the first sentence of the text. This is the second one of the text.\nThe third sentence stands alone.");
  const rests = pieces.filter((p) => !p.loud).map((p) => p.length / 24_000);
  assert.equal(rests.length, 2);
  assert.ok(rests[0] >= 0.3 && rests[0] <= 0.5, `${rests[0]}`);
  assert.ok(rests[1] >= 0.6 && rests[1] <= 0.9, `${rests[1]}`);
  const long = sentences(`${"слово и ещё одно слово, ".repeat(20)}конец.`);
  assert.ok(long.length > 1 && long[0].rest <= 0.15, "a sentence that had to be cut goes on almost at once");
});

test("after a stumble it waits for enough sound", async () => {
  const { reader, orders, played, round, text, settings } = desk(40);
  await reader.start(text, settings);
  const give = (length) => reader.sound(orders[0].ticket, new Float32Array(length * 24_000));
  give(1.5);
  assert.equal(played.length, 1, "a quick voice starts soon");
  reader.heard({ round: round.now, position: 36_000, starved: true, over: false });
  give(0.3);
  assert.equal(played.length, 1, "a little is not enough now");
  give(1.5);
  assert.equal(played.length, 2);
});

test("Russian goes to its own voice in words, and the rest to the other one", async () => {
  const { reader, orders, answer, settings } = desk(0);
  await reader.start("Он родился 5 мая в городе Apple Valley.\nThis is an English sentence with the number 5.\n这是一个中文句子。这是另一个很长的中文句子，没有别的语言。", settings);
  const made = [];
  while (orders.length) { made.push(...orders.map(({ model, text, lang, voice }) => [model, lang, voice, text])); await answer(3); }
  assert.deepEqual(made.map((m) => m.slice(0, 3)), [["russian", "russian", "eugene"], ["good", "english", "ryan"], ...made.slice(2).map(() => ["good", "auto", "ryan"])]);
  assert.ok(made.length > 2);
  assert.equal(made[0][3], "Он родился пятого мая в городе эпл вали.");
  assert.equal(made[1][3], "This is an English sentence with the number 5.");
});

test("the text on the screen keeps its numbers", async () => {
  const { reader, orders, settings } = desk(0);
  await reader.start("Скидка 25% действует до 21:00.", settings);
  assert.equal(orders[0].text, "Скидка двадцать пять процентов действует до двадцати одного ноль ноль.");
  assert.equal(reader.state.text, "Скидка 25% действует до 21:00.");
});

test("a sentence that is all numbers and signs is neither refused nor called too long", async () => {
  const { reader, orders, silenced, settings } = desk(0);
  const phrases = ["9".repeat(300), "±".repeat(290) + "½ 1", "²", "Конец этого странного текста."].map((text) => ({ text, lang: "russian", rest: 0.1 }));
  await reader.start(phrases, settings);
  const made = [];
  for (let i = 0; i < 12; i++) {
    // These are minutes long, and nothing more is made ahead of them until they are passed.
    if (!orders.length) reader.move(1);
    made.push(...orders.map((o) => o.text));
    for (const o of orders.splice(0)) { reader.sound(o.ticket, new Float32Array(Math.round(o.text.length / 14 * 24_000))); o.done(); }
    await settle();
  }
  assert.ok(made.every((text) => text.trim() && text.length <= 4000), made.map((t) => t.length).join());
  assert.equal(new Set(made).size, 4);
  assert.deepEqual(silenced, []);
  assert.equal(reader.error, null);
});

test("the quick Russian voice does not count as the speed of the other one", async () => {
  const powers = [];
  const orders = [];
  let clock = 0;
  const reader = new Reader({
    audio: { push() {}, end() {}, clear() {}, speed() {}, play() {} }, tell() {}, now: () => clock, measured: (p) => powers.push(p), silence: async () => {},
    say: (s) => new Promise((done) => { orders.push({ ...s, done }); }),
  }, { speed: 1, quality: "auto", power: 2, russian: "eugene", english: "ryan" });
  await reader.start(Array.from({ length: 12 }, (_, i) => `Это русское предложение под номером ${i}.`).join(" "), reader.settings);
  while (orders.length) {
    for (const o of orders.splice(0)) { for (let i = 0; i < 3; i++) { clock += 10; reader.sound(o.ticket, new Float32Array(24_000)); } o.done(); }
    await settle();
  }
  assert.deepEqual(powers, []);
});

test("a Russian name does not make an English sentence Russian, nor the other way round", () => {
  const lang = (text) => sentences(text)[0].lang;
  assert.equal(lang("Vladimir Nabokov (Владимир Набоков) was a novelist."), "english");
  assert.equal(lang('How to say "спокойной ночи" in Russian'), "english");
  assert.equal(lang("Купил MacBook Air."), "russian");
  assert.equal(lang("Я люблю Counter-Strike Global Offensive."), "russian");
});

test("without its files the Russian voice is replaced by the other one", async () => {
  const { reader, orders, settings } = desk(0);
  await reader.start("Это русское предложение с числом 5.", { ...settings, russian: null });
  assert.deepEqual(orders.map(({ model, voice, text }) => [model, voice, text]), [["good", "ryan", "Это русское предложение с числом 5."]]);
  reader.change(settings);
  await settle();
  assert.deepEqual([orders.at(-1).model, orders.at(-1).text], ["russian", "Это русское предложение с числом пять."]);
});
