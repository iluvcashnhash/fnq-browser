/** Plays one film or sound, whichever way it takes. It knows seconds of the film, tracks and speed, but no buttons. */
import { Direct, Loose, Repacked, plan } from "./source.js";

const problem = (code, name = "") => Object.assign(new Error(name || code), { code, name });

/** Events: `ready`, `began` (another song follows without a gap), `trouble` (`detail` is the error), `silent`. */
export class Player extends EventTarget {
  constructor(film) {
    super();
    this.film = film;
    film.preservesPitch = true;
    this.turn = 0;
    this.loop = null; // { a, b }
    this.speed = 1;
    this.source = null;
    this.facts = null;
    this.shown = 0; // the time of the picture that is seen
    const watch = (_, { mediaTime }) => { this.shown = mediaTime; film.requestVideoFrameCallback(watch); };
    film.requestVideoFrameCallback?.(watch);
    film.addEventListener("error", () => { if (this.source && this.good) this.trouble(problem("media_broken", film.error?.message)); });
    film.addEventListener("timeupdate", () => { this.turnBack(); });
    // Pressed while a loop is short, the ordinary events come too late.
    const quick = () => { this.turnBack(); if (this.loop && !film.paused) requestAnimationFrame(quick); };
    film.addEventListener("play", quick);
    this.quick = quick;
  }

  get time() { return Math.max(0, this.film.currentTime - (this.source?.base ?? 0)); }
  get length() {
    const known = this.facts?.length || this.entry?.length || 0;
    const { duration } = this.film;
    return this.source instanceof Repacked || !Number.isFinite(duration) ? known : duration || known;
  }
  get paused() { return this.film.paused; }
  get isVideo() { return Boolean(this.facts?.video.length); }
  /** Seconds that one picture stays. */
  get beat() { return this.facts?.video[0]?.step || 1 / 25; }

  /** Goes to a second of the film. Anything that knows a time can use it: marks, subtitles, a transcript. */
  seek(seconds) {
    const end = this.length || Infinity;
    const to = Math.min(Math.max(0, seconds), Math.max(0, end - 0.05));
    if (this.loop && (to < this.loop.a || to > this.loop.b)) this.setLoop(null);
    this.shown = this.stepping = null;
    this.film.currentTime = to + (this.source?.base ?? 0);
    this.dispatchEvent(new Event("moved"));
  }

  /** One picture on or back. In the middle of its time no rounding can lead to a neighbour. */
  step(by) {
    this.film.pause();
    // Pressed quickly, the picture that is seen is still an older one. The beginning of a picture is known, or found from the clock.
    const now = this.stepping ?? this.shown ?? Math.floor(this.film.currentTime / this.beat + 0.01) * this.beat;
    const to = Math.max(0, now + (by + 0.5) * this.beat);
    this.stepping = Math.max(0, now + by * this.beat);
    this.film.currentTime = to;
    this.dispatchEvent(new Event("moved"));
  }

  setSpeed(speed) {
    this.speed = this.film.defaultPlaybackRate = this.film.playbackRate = Math.min(4, Math.max(0.25, Math.round(speed * 100) / 100));
    this.dispatchEvent(new Event("speed"));
  }
  setLoop(loop) {
    this.loop = loop && loop.b - loop.a >= 0.1 ? loop : null;
    if (this.loop) this.quick();
    this.dispatchEvent(new Event("loop"));
  }
  turnBack() {
    const { loop, time } = this;
    if (loop && !this.film.paused && !this.film.seeking && time >= loop.b) this.film.currentTime = loop.a + this.source.base;
  }

  async play() { try { await this.film.play(); } catch (e) { if (e.name !== "AbortError" && e.name !== "NotAllowedError") throw e; } }
  toggle() { return this.film.paused ? this.play() : this.film.pause(); }

  close() {
    this.good = false;
    this.source?.close();
    this.source = null;
  }
  trouble(e) { this.dispatchEvent(new CustomEvent("trouble", { detail: e })); }

  /** Opens an entry of the shelf, or a `blob` that has none. `audio` is the number of a sound track. */
  async load({ entry = null, facts, blob = null }, { at = 0, play = true, audio = null } = {}) {
    const turn = ++this.turn;
    this.close();
    Object.assign(this, { entry, facts, blob, shown: 0, stepping: null });
    this.setLoop(null);
    let last = null;
    for (const way of this.ways(audio)) {
      if (way.way === "none") { last ??= Object.assign(problem("media_unplayable", way.lacks), { audio: way.audio }); break; }
      try {
        await this.take(way, at);
        if (turn !== this.turn) return false;
        [this.way, this.track, this.good] = [way, way.audio ?? null, true];
        this.film.playbackRate = this.speed;
        this.dispatchEvent(new Event("ready"));
        if (way.lacks) this.dispatchEvent(new CustomEvent("silent", { detail: way.lacks }));
        if (play) await this.play();
        return true;
      } catch (e) {
        if (turn !== this.turn) return false;
        console.warn("fnq:", way.way, e.code, e.message);
        last = e;
        this.close();
      }
    }
    throw last ?? problem("media_broken");
  }

  /** The ways to try, the best one first. */
  *ways(audio) {
    if (this.blob) return void (yield { way: "loose" });
    const best = plan(this.facts, { audio });
    yield best;
    if (best.way !== "direct") return;
    // What the browser promised and did not keep.
    const [video] = this.facts.video;
    if (video?.fits) yield { way: "repack", video: video.id, audio: best.audio, decode: false };
    if (video?.decodes) yield { way: "repack", video: video.id, audio: best.audio, decode: true };
    if (!video && best.audio?.decodes) yield { way: "repack", video: null, audio: best.audio, decode: false };
  }

  take(way, at) {
    const { film, entry } = this;
    return new Promise((done, fail) => {
      const end = (work) => (value) => {
        film.removeEventListener("loadeddata", good);
        film.removeEventListener("error", bad);
        clearTimeout(late);
        work(value);
      };
      const good = end(() => {
        // The browser plays the sound of a film whose picture it does not know, and says nothing.
        if (this.facts?.video.length && way.way !== "loose" && !film.videoWidth) fail(problem("media_broken", "no picture"));
        else done();
      });
      const bad = end(() => fail(problem("media_broken", film.error?.message)));
      const late = setTimeout(end(() => fail(problem("media_broken", "nothing came"))), 60_000);
      film.addEventListener("loadeddata", good);
      film.addEventListener("error", bad);
      const told = (news) => {
        if (news.error) { if (this.good) this.trouble(news.error); else end(fail)(news.error); }
        if (news.silent) this.dispatchEvent(new CustomEvent("silent", { detail: way.audio?.name }));
        if (news.began) this.dispatchEvent(new CustomEvent("began", { detail: news.began }));
        if (news.back) this.dispatchEvent(new CustomEvent("back", { detail: news }));
      };
      this.source = way.way === "loose" ? new Loose(film, { blob: this.blob })
        : way.way === "direct" ? new Direct(film, { id: entry.id, file: entry.name })
          : new Repacked(film, { id: entry.id, video: way.video, audio: way.audio?.id ?? null, decode: way.decode, length: this.facts.length }, told);
      Promise.resolve(this.source.open(at)).catch(end(fail));
    });
  }

  /** What is seen now, as large as it is in the film. */
  picture({ turn = 0, flip = false, filter = "none" } = {}) {
    const { videoWidth: w, videoHeight: h } = this.film;
    if (!w) return null;
    const lying = turn % 180 !== 0;
    const canvas = Object.assign(document.createElement("canvas"), { width: lying ? h : w, height: lying ? w : h });
    const c = canvas.getContext("2d");
    c.filter = filter;
    c.translate(canvas.width / 2, canvas.height / 2);
    c.rotate((turn * Math.PI) / 180);
    c.scale(flip ? -1 : 1, 1);
    c.drawImage(this.film, -w / 2, -h / 2, w, h);
    return canvas;
  }
}
