/**
 * Leads a book that is read aloud: gets part after part, hands the phrases to the reader, and keeps the place where
 * the voice is. It works in the hidden page, so the tab of the book may be closed. Nothing here touches the browser.
 */
import { seconds } from "../speech.js";
import { spoken } from "./spoken.js";
import { after, chapterAt } from "./text.js";

const SAVE_EVERY = 5000;
const BODIES = 8; // parts that are kept, because pages look at their neighbours
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

export class Aloud {
  #deps;
  #reader;
  #book = null;
  #phrases = [];
  #bodies = new Map();
  #next = 0; // the part that comes after the last phrase
  #carry = {};
  #turn = 0;
  #loading = false;
  #index = -1;
  #status = "idle";
  #place = null;
  #chapter = -1;
  #done = 0;
  #heard = [];
  #flowed = false; // the voice went on by itself, nobody jumped
  #saved = { place: null, done: 0, when: 0 };
  #last = null; // what was shown before another book is there
  #held = false; // a pause that came before there was a sound
  #saving = Promise.resolve();
  #sleep = null;
  #due = false;
  #timer;

  /** `deps`: `reader`, `ask(request)` for the host, `now()`, `tell()`, `later(work, ms)` that returns a way to stop it. */
  constructor(deps) {
    this.#deps = deps;
    this.#reader = deps.reader;
  }

  /** What the players and the page of the book show, or null when no book sounds. */
  get about() {
    if (!this.#book) return this.#loading ? this.#last : null;
    const { id, title, author, cover, toc } = this.#book;
    const phrase = this.#phrases[this.#index];
    return {
      id, title, author, cover, chapter: toc[this.#chapter]?.[0] ?? "", next: Boolean(this.#nextChapter()),
      from: phrase?.from ?? this.#place, to: phrase?.to ?? this.#place, done: this.#done, sleep: this.#sleep,
    };
  }
  /** While parts are fetched the reader has nothing to say yet, but the book sounds already. */
  get loading() { return this.#loading; }
  get held() { return this.#held; }

  /** Reads from a place, or from where the book was left. `back` is the place to go back from, to the phrase before `at`, and `lacks` how many seconds further. */
  async start(id, at, settings, { back = null, lacks = 0 } = {}) {
    const turn = ++this.#turn;
    this.#last = this.about;
    this.#loading = true;
    this.#held = false;
    try {
      this.#flowed = false;
      const old = this.#book;
      this.#note();
      if (old) await this.save();
      const sleep = old?.id === id ? this.#sleep : null;
      if (!sleep) this.sleep(null);
      this.#book = null;
      await this.#reader.stop();
      const book = await this.#deps.ask({ op: "book_get", id });
      if (turn !== this.#turn) return;
      const before = [0];
      for (const [units] of book.sizes) before.push(before.at(-1) + units);
      if (old?.id !== id) this.#bodies.clear();
      this.#book = { ...book, before, chapters: book.toc.map(([, , to]) => to).filter(Boolean).sort((a, b) => (after(a, b) ? 1 : -1)) };
      this.#index = -1;
      // Nothing of the book before may get into this one.
      if (old?.id !== id) this.#heard = [];
      const from = at ?? (book.done >= 0.995 ? [0, 0] : book.place);
      this.#at(back ?? from);
      // Until the voice is there, the place that is saved stays as it is.
      this.#saved = { ...this.#saved, place: this.#place, done: this.#done };
      let index = await this.#open(from, Boolean(at), Boolean(back));
      for (let part = from[0]; back && index < 0;) {
        part = this.#partBefore(part);
        index = await (part < 0 ? this.#open(back) : this.#open([part, book.sizes[part][0]], false, true));
        if (part < 0) break;
      }
      for (let left = lacks; back && index > 0 && (left -= seconds(this.#phrases[index].text) + this.#phrases[index].rest) > 0;) index--;
      // A book that was left at its very end begins again.
      if (index < 0 && !at) index = await this.#open([0, 0]);
      if (turn !== this.#turn) return;
      if (index < 0) throw Object.assign(new Error("no words"), { code: "book_silent" });
      this.#loading = false;
      this.#status = "preparing";
      this.#saved = { place: null, done: 0, when: this.#deps.now() };
      await this.#reader.start(this.#phrases, settings, { source: id, at: index, more: () => this.#further(), passed: (i) => this.#passed(i) });
      if (turn === this.#turn && this.#held) this.pause();
    } catch (e) {
      if (turn !== this.#turn) return;
      this.#book = null;
      this.#loading = false;
      await this.#reader.stop(e.code ?? "unknown");
    }
  }

  /** Prepares phrases around a place. Returns the number of the first one to say, or -1. */
  async #open(place, wanted = false, back = false) {
    const first = Math.min(place[0], this.#book.parts - 1);
    const begin = async (all) => {
      this.#next = first;
      this.#carry = {};
      this.#phrases = [];
      for (let from = 0; await this.#further(all);) {
        const found = this.#phrases.findIndex((p, i) => i >= from && after(p.to, place));
        if (back && (found < 0 || this.#phrases[found].from[0] > first)) return (found < 0 ? this.#phrases.length : found) - 1;
        if (found >= 0) return found;
        from = this.#phrases.length;
      }
      return -1;
    };
    const index = await begin(false);
    if (!wanted || back || (index >= 0 && !after(this.#phrases[index].from, place))) return index;
    // The voice leaves out notes and contents, but not for a person who has asked for exactly this place.
    const [phrases, next, carry] = [this.#phrases, this.#next, this.#carry];
    const again = await begin(true);
    if (again >= 0 && !after(this.#phrases[again].from, place)) return again;
    [this.#phrases, this.#next, this.#carry] = [phrases, next, carry];
    return index;
  }

  /** The phrases of the next part that has some, or null at the end of the book. */
  async #further(all = false) {
    const book = this.#book;
    while (book === this.#book && this.#next < book.parts) {
      const part = this.#next++;
      const last = this.#next === book.parts;
      if (!book.sizes[part][0] && !last) continue; // a picture, or a page of a scan
      const { body } = await this.#body(book, part);
      const near = book.paged ? [part - 2, part - 1, part + 1, part + 2].filter((n) => book.sizes[n]?.[0]) : [];
      const around = (await Promise.all(near.map((n) => this.#body(book, n)))).map((p) => p.body);
      const { phrases, carry } = spoken(body, { part, paged: book.paged, lang: book.lang, around, carry: this.#carry, last, all });
      this.#carry = carry;
      if (!phrases.length) continue;
      this.#phrases.push(...phrases);
      return phrases;
    }
    return null;
  }

  #body(book, part) {
    const old = this.#bodies.get(part);
    const body = old ?? this.#deps.ask({ op: "book_part", id: book.id, part });
    this.#bodies.delete(part);
    this.#bodies.set(part, body);
    if (!old) body.catch(() => this.#bodies.delete(part));
    if (this.#bodies.size > BODIES) this.#bodies.delete(this.#bodies.keys().next().value);
    return body;
  }

  /* ---------- while it sounds ---------- */

  /** The reader calls this whenever its state has changed. */
  changed() {
    const { source, status, index, over } = this.#reader.state;
    if (!this.#book || this.#loading || source !== this.#book.id) return;
    if (status === "idle") {
      if (over) [this.#place, this.#done] = [this.#phrases.at(-1).from, 1];
      this.save();
      this.sleep(null);
      this.#book = null;
      return;
    }
    if (index !== this.#index) {
      this.#index = index;
      const chapter = this.#chapter;
      this.#note();
      const flowed = this.#flowed;
      this.#flowed = false;
      if (flowed && (this.#due || (this.#sleep?.chapter && chapter !== this.#chapter))) {
        this.sleep(null);
        this.#reader.pause(); // calls this again
        return;
      }
      if (!this.#saved.place || chapter !== this.#chapter || this.#deps.now() - this.#saved.when >= SAVE_EVERY) this.save();
    }
    if (status !== this.#status) {
      this.#status = status;
      if (status === "paused") this.save();
    }
  }

  /** Remembers where the voice is now. */
  #note() {
    const phrase = this.#book && this.#phrases[this.#index];
    if (phrase) this.#at(phrase.from);
  }
  #at(place) {
    const { before, paged, parts, toc } = this.#book;
    this.#place = place;
    this.#chapter = chapterAt(toc, this.#place);
    const total = before.at(-1);
    this.#done = Math.min(1, paged ? this.#place[0] / parts : total ? (before[this.#place[0]] + this.#place[1]) / total : 0);
  }

  /** A phrase was heard to its end. What is left out on the way to the next one counts as heard too. */
  #passed(index) {
    this.#flowed = true;
    const [before, phrase, next] = [this.#phrases[index - 1], this.#phrases[index], this.#phrases[index + 1]];
    const size = (part) => this.#book.sizes[part][0];
    let start = phrase.from;
    if (!before || before.to[0] < start[0]) start = [start[0], 0];
    const end = next?.from[0] === phrase.to[0] ? next.from : [phrase.to[0], size(phrase.to[0])];
    for (let part = start[0]; part <= end[0]; part++) {
      const [from, to] = [part === start[0] ? start[1] : 0, part === end[0] ? end[1] : size(part)];
      const last = this.#heard.at(-1);
      if (last?.[0] === part && last[2] === from) last[2] = Math.max(to, last[2]);
      else if (to > from) this.#heard.push([part, from, to]);
    }
  }

  save() {
    if (!this.#book || !this.#place) return this.#saving;
    const { id } = this.#book;
    const [place, done, heard] = [this.#place, this.#done, this.#heard];
    const old = this.#saved;
    // The person may have read on since, and a voice that has said nothing new must not take that back.
    if (old.place && same(old.place, place) && old.done === done && !heard.length) return this.#saving;
    this.#heard = [];
    const saved = this.#saved = { place, done, when: this.#deps.now() };
    const ask = (spans) => this.#deps.ask({ op: "book_place", id, place, done, heard: spans });
    const work = async () => {
      try {
        // The place is worth more than the marks at the chapters.
        await ask(heard).catch((e) => { if (e.code !== "invalid" || !heard.length) throw e; return ask([]); });
      } catch (e) {
        console.warn("fnq:", e.code, e.message);
        if (this.#book?.id !== id) return;
        this.#heard.unshift(...heard);
        if (this.#saved === saved) this.#saved = { ...saved, place: null };
      }
    };
    return this.#saving = this.#saving.then(work);
  }

  /** Another text takes the voice. The place is kept. */
  async leave() {
    this.#turn++;
    this.#loading = this.#held = false;
    if (!this.#book) return;
    await this.save();
    this.sleep(null);
    this.#book = null;
  }

  /* ---------- what a person asks for ---------- */

  pause() {
    if (this.#loading) { this.#held = true; return this.#deps.tell(); }
    this.#held = false;
    this.#reader.pause();
  }

  /** Goes on where the voice stopped, or where the person has read on since. */
  async resume(settings) {
    if (this.#loading) { this.#held = false; return this.#deps.tell(); }
    if (!this.#book || this.#reader.status !== "paused") return this.#reader.resume();
    const { id } = this.#book;
    const turn = this.#turn;
    await this.#saving;
    const now = await this.#deps.ask({ op: "book_get", id }).catch((e) => { if (e.code === "not_found") throw e; return null; });
    if (turn !== this.#turn) return;
    if (now && !same(now.place, this.#saved.place)) return this.start(id, now.place, settings);
    this.#reader.resume();
  }

  /** A phrase back, also over the beginning of what is prepared. */
  async back(settings) {
    if (!this.#book || this.#index > 0 || this.#loading) return this.#reader.move(-1);
    const { id, sizes } = this.#book;
    const here = this.#phrases[0].from;
    const part = this.#partBefore(here[0]);
    if (part >= 0) await this.start(id, [part, sizes[part][0]], settings, { back: here });
  }
  /** Seconds of speech forward or back, also over the beginning of what is prepared. */
  async jump(by, settings) {
    if (this.#loading) return;
    const lacks = this.#book ? this.#reader.lacks(by) : 0;
    const here = this.#phrases[0]?.from;
    const part = lacks > 1 && here ? this.#partBefore(here[0]) : -1;
    if (part < 0) return this.#reader.jump(by);
    const paused = this.#reader.status === "paused";
    const work = this.start(this.#book.id, [part, this.#book.sizes[part][0]], settings, { back: here, lacks });
    if (paused) this.pause();
    await work;
  }
  #partBefore(part) { return this.#book.sizes.findLastIndex(([units], n) => units && n < part); }

  #nextChapter() { return this.#place && this.#book.chapters.find((to) => after(to, this.#phrases[this.#index]?.from ?? this.#place)); }
  async nextChapter(settings) {
    const to = this.#book && this.#nextChapter();
    if (to) await this.start(this.#book.id, to, settings);
  }

  /** `what` is a number of minutes, "chapter" for its end, or null. The voice always ends its sentence. */
  sleep(what) {
    this.#timer?.();
    this.#timer = undefined;
    this.#due = false;
    this.#sleep = what === "chapter" ? { chapter: true } : what ? { until: this.#deps.now() + what * 60_000 } : null;
    if (this.#sleep?.until) this.#timer = this.#deps.later(() => {
      // The voice also prepares now and then in the middle of a book.
      if (this.#held || (!this.#loading && ["paused", "idle"].includes(this.#reader.status))) { this.sleep(null); this.#deps.tell(); } else this.#due = true;
    }, what * 60_000);
  }
}
