/**
 * Reads a text aloud, sentence by sentence. It asks for sound ahead of time, puts it in order
 * and follows what is heard. Sound comes from `say`, goes to `audio`, and `tell` reports changes.
 * A long text, such as a book, comes as phrases that are ready, and `more` brings the next ones.
 */
import { russian } from "./russian.js";
import { Router, seconds, sentences } from "./speech.js";

const RATE = 24_000;
/**
 * The voice can make two sentences at once. Together they are done sooner, but each of them grows more slowly, often
 * more slowly than it is heard. So the second one begins only when the first can afford it.
 */
const WIDTH = 2;
/** How fast one sentence grows alone, and as one of two, compared with two together. */
const ALONE = 0.65, SHARED = 0.5;
/** Sentences last longer than expected now and then, and the voice is slower. */
const LONGER = 1.2, SLOWER = 1.3;
/** Seconds of listening that wait before the first start. */
const START = 1;
/** Seconds of speech made ahead, so that a pause of the Mac is not heard. */
const AHEAD = 90;
/** Sentences behind the current one whose sound is kept for going back, and seconds of it, whichever is more. */
const BEHIND = 3, KEPT = 45;
/** After a stumble the voice counts as this much slower, so that the next one is unlikely. */
const DOUBT = 1.6;
/** Seconds of text that wait, so that the end of a part of a long text is not heard as a gap. */
const STOCK = 120;
/** A sound this much shorter or longer than its text is no speech. Short texts and numbers may take their time. */
const SHORT = 0.25, LONG = 4;
/** The host takes no longer sentence. Only strange ones grow this long when their signs are written as words. */
const MOST = 4000;
/** So many sentences in a row may fail before it is not their fault any more. */
const PATIENCE = 6;

export class Reader {
  #deps;
  #list = [];
  #sounds = new Map(); // sentence -> { pieces, samples, done, model }
  #flying = new Map(); // ticket -> { index, sound }
  #ticket = Math.floor(Math.random() * 2 ** 30);
  #session = 0;
  #turn = 0;
  #current = 0;
  #feed = { index: 0, piece: 0, open: false, skip: 0 }; // the next piece for the player, whether its sentence has begun, and samples to leave out
  #starts = []; // where each sentence begins in the sound that is playing
  #fed = 0;
  #heard = 0;
  #round = 0;
  #audible = false;
  #starved = false; // the sound ran out inside a sentence, so the voice is slower than it seemed
  #paused = false;
  #work = null; // { model, since, samples }: what has been made since the last measurement
  #more = null; // gets the next phrases, or null when there are none
  #asking = false;
  #passed = () => {};
  #patient = false; // a sentence that cannot be said is left out, and the rest goes on
  #strikes = new Map(); // sentence -> how many times it went wrong
  #failures = 0; // in a row
  #router;
  settings;
  status = "idle";
  error = null;
  source = null; // whose text it is
  over = false; // the text was heard to its end

  constructor(deps, settings) {
    this.#deps = deps;
    this.settings = settings;
    this.#router = new Router(settings.quality, settings.power);
  }

  get state() {
    const sentence = this.#list[this.#current];
    return {
      status: this.status, error: this.error, source: this.source, over: this.over, index: this.#current, count: this.#list.length,
      text: sentence?.text ?? "", lang: sentence?.lang ?? null, model: this.#sounds.get(this.#current)?.model ?? null,
    };
  }

  /**
   * `text` is a text or a list of phrases. For a list, `at` is the first one to say, `more()` brings further ones or
   * null, and `passed(index)` tells that one was heard to its end.
   */
  async start(text, settings, { source = null, at = 0, more = null, passed = () => {} } = {}) {
    const turn = ++this.#turn;
    await this.#reset();
    if (turn !== this.#turn) return; // another text or a stop came in between
    this.source = source;
    this.over = false;
    this.settings = settings;
    this.#router = new Router(settings.quality, settings.power);
    this.#patient = Array.isArray(text);
    this.#list = this.#patient ? [...text] : sentences(text);
    [this.#more, this.#passed] = [more, passed];
    if (!this.#list.length) return this.#fail("nothing_to_read");
    this.#paused = false;
    this.#deps.audio.speed(settings.speed);
    this.#seek(at);
  }

  stop(error = null) {
    this.#turn++;
    if (error) this.over = false;
    return this.#reset(error);
  }

  async #reset(error = null) {
    this.#session++;
    const old = [...this.#flying.keys()];
    this.#flying.clear();
    this.#sounds.clear();
    this.#strikes.clear();
    this.#failures = 0;
    this.#list = [];
    this.#more = null;
    this.#asking = false;
    this.#passed = () => {};
    this.#current = 0;
    this.#work = null;
    this.#audible = false;
    this.#deps.audio.clear(++this.#round);
    this.#set("idle", error);
    // The voice should drop the old sentences before it gets new ones.
    if (old.length) await this.#deps.silence(old).catch(() => {});
  }

  pause() {
    if (this.status !== "playing" && this.status !== "preparing") return;
    this.#paused = true;
    this.#audible = false;
    this.#deps.audio.play(false);
    this.#set("paused");
  }

  resume() {
    if (this.status !== "paused") return;
    this.#paused = false;
    this.#set("preparing");
    this.#pump();
  }

  /** Goes a number of sentences forward, or back when it is negative. */
  move(by) {
    if (!this.#list.length) return;
    this.#seek(Math.min(this.#list.length - 1, Math.max(0, this.#current + by)));
  }

  /** How long a sentence takes with the rest after it. Its length is known once it was made, and estimated before. */
  #lasts(index) {
    const sound = this.#sounds.get(index);
    const have = (sound?.samples ?? 0) / RATE;
    return (sound?.done ? have : Math.max(have, this.#list[index].made ?? this.#seconds(index))) + this.#list[index].rest;
  }

  /** The place that lies `by` seconds of speech from here: a sentence and seconds in it. Before the first one they are negative. */
  #away(by) {
    let index = this.#current;
    let into = (this.#heard - (this.#starts[index] ?? 0)) / RATE + by;
    while (into < 0 && index > 0) into += this.#lasts(--index);
    while (index + 1 < this.#list.length && into >= this.#lasts(index)) into -= this.#lasts(index++);
    return { index, into };
  }

  /** Seconds that are missing before the first sentence for going back so far. */
  lacks(by) { return this.#list.length ? Math.max(0, -this.#away(by).into) : 0; }

  /**
   * Goes seconds of speech forward, or back when they are negative, also into the middle of a sentence. In one whose
   * sound is not there yet it begins at the beginning, because everything before the place would have to be waited for.
   */
  jump(by) {
    if (!this.#list.length) return;
    let { index, into } = this.#away(by);
    const made = this.#sounds.get(index)?.samples ?? 0;
    let skip = Math.max(0, Math.round(into * RATE));
    if (skip >= made) {
      skip = 0;
      // Forward must never lead back to the beginning of the same sentence.
      if (by > 0 && index === this.#current && ++index >= this.#list.length) return;
    }
    this.#seek(index, skip);
  }

  change(settings) {
    const before = this.settings;
    this.settings = settings;
    this.#deps.audio.speed(settings.speed);
    if (before.speed !== settings.speed || before.quality !== settings.quality) this.#router.reset();
    this.#router.quality = settings.quality;
    if (!this.#list.length) return;
    const lang = this.#list[this.#current].lang;
    if (this.#voice(lang, before) !== this.#voice(lang, settings) || before.russian !== settings.russian || before.english !== settings.english) {
      // What was made with the old voice is of no use.
      this.#session++;
      const old = [...this.#flying.keys()];
      const session = this.#session;
      this.#flying.clear();
      this.#sounds.clear();
      this.#work = null;
      this.#deps.audio.clear(++this.#round);
      Promise.resolve(old.length && this.#deps.silence(old).catch(() => {})).then(() => { if (session === this.#session) this.#seek(this.#current); });
    } else this.#pump();
  }

  /** A piece of sound from the voice. */
  sound(ticket, samples) {
    const flight = this.#flying.get(ticket);
    if (!flight) return; // of a text that nobody listens to any more
    const now = this.#deps.now();
    // Loading a model takes time too, but says nothing about its speed. The Russian voice has one model and nothing to choose.
    if (flight.sound.model === "russian") { /* not measured */ }
    else if (this.#work?.model !== flight.sound.model) this.#work = { model: flight.sound.model, since: now, samples: 0 };
    else this.#work.samples += samples.length * (this.#measured() > 1 ? 1 : 1 / ALONE);
    flight.sound.pieces.push(samples);
    flight.sound.samples += samples.length;
    if (this.#patient && flight.sound.samples / RATE > this.#longest(flight.index)) {
      // It has lost its way and may go on like this for minutes.
      this.#flying.delete(ticket);
      this.#deps.silence([ticket]).catch(() => {});
      return this.#strike(flight.index, flight.sound);
    }
    this.#pump();
  }

  /** What the player reports: how far it is, and whether it ran out of sound. */
  heard({ round, position, starved, over }) {
    if (round !== this.#round) return;
    this.#heard = position;
    let index = this.#current;
    while (index + 1 < this.#list.length && this.#starts[index + 1] !== undefined && position >= this.#starts[index + 1]) index++;
    if (index !== this.#current) {
      for (let i = this.#current; i < index; i++) this.#passed(i);
      this.#current = index;
      this.#forget();
      this.#deps.tell();
    }
    if (over) { this.over = true; this.#passed(index); return void this.stop(); }
    if (starved) { this.#audible = false; this.#starved ||= this.#feed.open; }
    this.#pump();
  }

  /** Without its files the Russian voice is null, and the other one says everything. */
  #russian(index) { return this.#list[index].lang === "russian" && Boolean(this.settings.russian); }

  #voice(lang, settings) { return (lang === "russian" && settings.russian) || settings.english; }

  /** What the voice gets. The Russian one knows no digits and no English letters, so its words differ from the text on the screen. */
  #said(index) {
    const sentence = this.#list[index];
    if (!this.#russian(index)) return sentence.text;
    if (sentence.said === undefined) {
      const said = russian(sentence.text).slice(0, MOST);
      sentence.said = /[а-яё]/iu.test(said) ? said : sentence.text;
    }
    return sentence.said;
  }

  #seconds(index) { return seconds(this.#said(index)); }

  /** Sentences that are being made by the voice whose speed is measured. */
  #measured() { return [...this.#flying.values()].filter((f) => f.sound.model !== "russian").length; }

  #set(status, error = null) {
    if (this.status === status && this.error === error) return;
    this.status = status;
    this.error = error;
    this.#deps.tell();
  }

  #fail(code) { return this.stop(code); }

  /** Lets go of the sound that lies far behind. */
  #forget() {
    let seconds = 0;
    for (let i = this.#current - 1; i >= 0; i--) {
      if (i < this.#current - BEHIND && seconds >= KEPT) this.#sounds.delete(i);
      seconds += (this.#sounds.get(i)?.samples ?? 0) / RATE;
    }
  }

  #seek(index, skip = 0) {
    this.#current = index;
    this.#feed = { index, piece: 0, open: false, skip };
    this.#starts = [];
    this.#starts[index] = -skip;
    this.#fed = this.#heard = 0;
    this.#starved = false;
    this.#audible = false;
    this.#forget();
    this.#deps.audio.clear(++this.#round);
    this.#set(this.#paused ? "paused" : "preparing");
    this.#deps.tell();
    this.#pump();
  }

  #pump() {
    if (!this.#list.length) return;
    this.#supply();
    this.#order();
    this.#pass();
    this.#play();
  }

  /** Asks for the next phrases before the last ones are needed. */
  #supply() {
    if (!this.#more || this.#asking) return;
    let left = 0;
    for (let i = this.#list.length - 1; i >= this.#current && left < STOCK; i--) left += this.#seconds(i);
    if (left >= STOCK) return;
    this.#asking = true;
    const more = this.#more;
    const done = (list) => {
      if (more !== this.#more) return; // another text
      this.#asking = false;
      if (list) this.#list.push(...list);
      else {
        this.#more = null;
        if (this.#feed.index === this.#list.length) this.#deps.audio.end();
      }
      this.#pump();
    };
    more().then(done, (e) => { if (more === this.#more) this.#fail(e.code ?? "unknown"); });
  }

  /** Seconds of speech that are not made yet, and that can be heard from here without a gap. */
  #amounts() {
    let left = 0, made = 0, gap = false;
    for (let i = this.#current; i < this.#list.length; i++) {
      const sound = this.#sounds.get(i);
      const have = (sound?.samples ?? 0) / RATE;
      gap ||= !sound;
      if (!gap) made += have;
      if (!sound?.done) left += Math.max(0, this.#seconds(i) - have);
    }
    return { left, made: Math.max(0, made - (this.#heard - (this.#starts[this.#current] ?? 0)) / RATE) };
  }

  /** Whether a sentence will be made to its end before it is heard to its end. `share` is its part of the voice. */
  #keeps(index, share) {
    const sound = this.#sounds.get(index);
    if (sound.done) return true;
    const have = sound.samples / RATE;
    const rest = Math.max(0.5, this.#seconds(index) * LONGER - have);
    // What the player has already, and what waits for it up to this sentence.
    let ahead = (this.#fed - this.#heard - this.#feed.skip) / RATE;
    for (let i = this.#feed.index; i <= index; i++) {
      const other = this.#sounds.get(i);
      if (!other) return false;
      for (let k = i === this.#feed.index ? this.#feed.piece : 0; k < other.pieces.length; k++) ahead += other.pieces[k].length / RATE;
    }
    const rate = (this.#router.rate(sound.model) * share) / (this.#starved ? DOUBT : SLOWER);
    return rest / rate <= (ahead + rest) / this.settings.speed;
  }

  /** Whether the voice can take another sentence without a gap in the one that is being made. */
  #free() {
    if (!this.#flying.size) return true;
    const [{ index, sound }] = this.#flying.values();
    // When one alone can never keep up, a sentence that has not begun is waited for anyway, and two at once are quicker.
    const late = this.settings.speed > this.#router.rate(sound.model) * ALONE * SLOWER;
    return this.#keeps(index, SHARED) || late && !(this.#feed.open && this.#feed.index === index);
  }

  #longest(index) { return this.#seconds(index) * LONG + 5; }

  /** A sentence went wrong. The first time it is made again, then it is left out. */
  #strike(index, sound) {
    const before = this.#strikes.get(index) ?? 0;
    this.#strikes.set(index, before + 1);
    const heard = this.#feed.index > index || (this.#feed.index === index && this.#feed.open);
    if (heard || before) {
      sound.done = true;
      if (!heard) { sound.pieces = []; sound.samples = 0; }
    } else if (this.#sounds.get(index) === sound) this.#sounds.delete(index);
    this.#pump();
  }

  #order() {
    for (let i = this.#current; i < this.#list.length && this.#flying.size < WIDTH; i++) {
      if (this.#sounds.has(i)) continue;
      // A sentence that ends the voice program must not take another one along.
      if (this.#flying.size && (this.#strikes.has(i) || [...this.#flying.values()].some((f) => this.#strikes.has(f.index)))) return;
      const { left, made } = this.#amounts();
      if (made > AHEAD || !this.#free()) return;
      const { lang } = this.#list[i];
      const model = this.#russian(i) ? "russian" : this.#router.choose({ need: this.settings.speed, remaining: left, buffered: made, now: this.#deps.now() });
      const sound = { pieces: [], samples: 0, done: false, model };
      const ticket = this.#ticket = (this.#ticket + 1) % 2 ** 32;
      const session = this.#session;
      this.#sounds.set(i, sound);
      this.#flying.set(ticket, { index: i, sound });
      this.#deps.say({ ticket, model, text: this.#said(i), lang, voice: this.#voice(lang, this.settings) }).then(
        () => { if (session === this.#session) this.#finished(ticket, sound); },
        (e) => {
          if (session !== this.#session) return;
          // One that was stopped for being too long has been dealt with.
          if (this.#patient && !this.#flying.delete(ticket)) return;
          if (this.#patient && /^voice_(failed|crashed)$/.test(e.code) && ++this.#failures < PATIENCE) return this.#strike(i, sound);
          this.#fail(e.code ?? "unknown");
        },
      );
    }
  }

  #finished(ticket, sound) {
    const index = this.#flying.get(ticket)?.index;
    if (!this.#flying.delete(ticket)) return;
    const wanted = this.#seconds(index);
    if (this.#patient && wanted > 1.5 && sound.samples / RATE < wanted * SHORT) return this.#strike(index, sound);
    this.#failures = 0;
    sound.done = true;
    this.#list[index].made = sound.samples / RATE;
    const now = this.#deps.now();
    const work = this.#work;
    if (work?.model === sound.model && work.samples) {
      this.#router.measured(work.model, work.samples / RATE, (now - work.since) / 1000);
      this.#deps.measured(this.#router.power);
      this.#work = { ...work, since: now, samples: 0 };
    }
    this.#pump();
    // An idle voice would look like a slow one.
    if (!this.#measured()) this.#work = null;
  }

  /**
   * Hands sound to the player in the order of the text, although two sentences grow at once. A sentence begins only
   * when it is likely to go on to its end: a longer rest between two sentences is hardly noticed, a gap in one is.
   */
  #pass() {
    for (;;) {
      const { index } = this.#feed;
      const sound = this.#sounds.get(index);
      if (!sound?.pieces.length && !sound?.done) return;
      if (!this.#feed.open && !this.#keeps(index, this.#flying.size > 1 ? SHARED : ALONE)) return;
      this.#feed.open = true;
      for (; this.#feed.piece < sound.pieces.length; this.#feed.piece++) {
        const piece = sound.pieces[this.#feed.piece];
        const left = Math.min(this.#feed.skip, piece.length);
        this.#feed.skip -= left;
        if (left < piece.length) this.#push(left ? piece.slice(left) : piece);
      }
      if (!sound.done) return;
      const last = index + 1 === this.#list.length && !this.#more;
      if (!last) this.#push(new Float32Array(Math.round(this.#list[index].rest * RATE)));
      this.#feed = { index: index + 1, piece: 0, open: false, skip: 0 };
      this.#starts[index + 1] = this.#fed;
      if (last) return this.#deps.audio.end();
    }
  }

  #push(samples) {
    this.#deps.audio.push(samples);
    this.#fed += samples.length;
  }

  /** Starts to play once it is unlikely to stop again soon. */
  #play() {
    if (this.#audible || this.#paused) return;
    const ready = (this.#fed - this.#heard) / RATE;
    const whole = this.#feed.index >= this.#list.length && !this.#more;
    const { index, open } = this.#feed;
    if (!whole && (ready < START * this.settings.speed || open && !this.#keeps(index, this.#flying.size > 1 ? SHARED : ALONE))) return this.#set("preparing");
    this.#starved = false;
    this.#audible = true;
    this.#deps.audio.play(true);
    this.#set("playing");
  }
}
