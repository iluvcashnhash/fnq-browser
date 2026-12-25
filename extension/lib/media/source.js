/**
 * How a film gets into the player. The browser plays what it can from the file itself. For everything else fnq-media
 * takes the packets out and puts them into a box that the browser knows, piece by piece: as they are, or converted.
 */
import { host } from "../ui.js";
import { address, ready, who } from "./files.js";

const DIRECT = new Set(["MP4", "MKV", "WebM", "MP3", "OGG", "WAV", "FLAC", "AAC"]);
const HEARD = new Set(["aac", "mp3", "flac", "opus", "vorbis"]);
const AHEAD = 45; // seconds that are kept ready
const BEHIND = 25;

const plays = (kind, mime) => Boolean(mime) && (MediaSource.isTypeSupported(`${kind}/mp4; codecs="${mime}"`) || document.createElement(kind).canPlayType(`${kind}/webm; codecs="${mime}"`) !== "");
const problem = (code, words) => Object.assign(new Error(words ?? code), { code });

/**
 * Finds the way for the tracks that were chosen.
 * `{ way: "direct" }`, or `{ way: "repack", video, audio, decode }`. `lacks` names what cannot be played.
 */
export function plan(facts, { audio: wanted = null, only = false } = {}) {
  const video = only ? null : facts.video[0] ?? null;
  const audio = facts.audio.find((a) => a.id === wanted) ?? facts.audio.find((a) => a.default) ?? facts.audio[0] ?? null;
  const first = !audio || audio === facts.audio[0];
  const known = audio && HEARD.has(audio.codec) && plays("audio", audio.mime);
  const wav = facts.format === "WAV" && audio?.codec === "pcm_le";
  const shown = video && plays("video", video.mime);
  if (video) {
    if (DIRECT.has(facts.format) && shown && first && (!audio || known)) return { way: "direct", audio };
    if (!(shown && video.fits) && !video.decodes) return { way: "none", lacks: video.name, audio: audio?.decodes ? audio : null };
    return { way: "repack", video: video.id, audio, decode: !(shown && video.fits), lacks: audio && !audio.decodes ? audio.name : null };
  }
  if (!audio) return { way: "none", lacks: facts.video[0]?.name ?? facts.format };
  if (!audio.decodes && !known) return { way: "none", lacks: audio.name };
  // Decoded here, one song can follow another without a gap.
  if (audio.decodes) return { way: "repack", video: null, audio, decode: false };
  return DIRECT.has(facts.format) && (known || wav) ? { way: "direct", audio } : { way: "none", lacks: audio.name };
}

/** The file as it is. */
export class Direct {
  constructor(film, { id, file }) {
    this.film = film;
    this.id = id;
    this.file = file;
    this.base = 0;
  }
  async open(at) {
    await ready();
    this.film.src = this.address = address(this.id, null, this.file);
    this.film.currentTime = at;
  }
  close() { this.film.removeAttribute("src"); this.film.load(); }
}

/** A file that lies nowhere on the disk that can be found. It plays, but nothing is remembered. */
export class Loose {
  constructor(film, { blob }) {
    this.film = film;
    this.address = URL.createObjectURL(blob);
    this.base = 0;
  }
  open(at) { this.film.src = this.address; this.film.currentTime = at; }
  close() { this.film.removeAttribute("src"); this.film.load(); URL.revokeObjectURL(this.address); }
}

/** Bytes that fnq-media makes while the film plays. */
export class Repacked {
  /** `told` hears of mistakes, of silence, and of the song that begins by itself after this one. */
  constructor(film, { id, video, audio, decode, length }, told) {
    Object.assign(this, { film, told, tracks: { id, video, audio, decode }, length, base: 0, turn: 0, buffers: {}, ends: {}, next: null });
    this.name = `${who}/${crypto.randomUUID()}`;
    this.seeking = () => { this.moved(); };
    this.wake = () => { this.pull(); this.follow(); };
  }

  async open(at) {
    const box = this.box = new MediaSource();
    this.link = URL.createObjectURL(box);
    this.film.src = this.link;
    await new Promise((done) => { box.addEventListener("sourceopen", done, { once: true }); });
    if (this.length) box.duration = this.length;
    this.film.addEventListener("seeking", this.seeking);
    for (const event of ["timeupdate", "play"]) this.film.addEventListener(event, this.wake);
    await this.begin(at);
    if (at) this.film.currentTime = at;
  }

  /** Begins anew at another place. What was asked for before does not matter any more. */
  async begin(at) {
    const turn = ++this.turn;
    this.goal = at;
    this.ends = {};
    this.next = null;
    const answer = await this.ask("media_start", { ...this.tracks, at });
    if (turn !== this.turn) return;
    if (answer.silent) this.told({ silent: true });
    for (const kind of ["video", "audio"]) {
      const stream = answer[kind];
      if (!stream) continue;
      if (!stream.mime || !MediaSource.isTypeSupported(stream.mime)) throw problem("media_unplayable", stream.mime);
      const old = this.buffers[kind];
      if (old) {
        await this.free(old);
        if (turn !== this.turn) return;
        old.abort();
        old.changeType(stream.mime);
        old.timestampOffset = 0;
        old.remove(0, Infinity);
        await this.free(old);
      } else this.buffers[kind] = this.box.addSourceBuffer(stream.mime);
      if (turn !== this.turn) return;
    }
    this.pull();
  }

  ask(op, fields) { return host(op, { who: this.name, ...fields }); }
  free(buffer) { return buffer.updating ? new Promise((done) => { buffer.addEventListener("updateend", done, { once: true }); }) : Promise.resolve(); }

  /** How far the film can go from where it is. */
  ahead(ranges, at = this.film.currentTime) {
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= at + 0.3 && ranges.end(i) > at) return ranges.end(i) - at;
    return 0;
  }

  moved() {
    const at = this.film.currentTime;
    if (this.ahead(this.film.buffered, at) > 0.05 || this.box?.readyState === "closed") return this.pull();
    // Just begun there, and the first pieces are on their way.
    if (Math.abs(at - this.goal) < 0.05) return;
    const old = this.parts?.findLast((p) => p.base <= at);
    if (old && old !== this.parts[0]) {
      // Back in a song before this one, or in this one after it had followed another.
      return this.told({ back: old, at: at - old.base });
    }
    this.begin(at).catch((e) => { this.told({ error: e }); });
  }

  pull() { for (const kind of ["video", "audio"]) if (this.buffers[kind]) this.fill(kind); }

  async fill(kind) {
    this.busy ??= {};
    const turn = this.turn;
    if (this.busy[kind] === turn) return;
    this.busy[kind] = turn;
    const buffer = this.buffers[kind];
    try {
      while (turn === this.turn && !this.ends[kind]) {
        const from = this.film.seeking || !this.film.buffered.length ? this.goalNow() : this.film.currentTime;
        if (this.ahead(buffer.buffered, from) > AHEAD) break;
        const { data, end } = await this.ask("media_more", { what: kind });
        if (turn !== this.turn) return;
        const bytes = Uint8Array.fromBase64(data);
        if (bytes.length) await this.put(buffer, bytes, turn);
        if (turn !== this.turn) return;
        if (end) this.ends[kind] = true;
      }
      if (turn === this.turn) await this.end();
    } catch (e) {
      if (turn !== this.turn || this.closed) return;
      // The program was tidied away while nobody watched. It begins again where the film is.
      if (e.code === "media_gone") return void this.begin(this.film.currentTime).catch((error) => { this.told({ error }); });
      this.told({ error: e });
    } finally { if (this.busy[kind] === turn) this.busy[kind] = null; }
  }
  goalNow() { return this.film.currentTime || this.goal || 0; }

  async put(buffer, bytes, turn) {
    for (let tries = 0; ; tries++) {
      await this.free(buffer);
      if (turn !== this.turn) return;
      try { buffer.appendBuffer(bytes); break; } catch (e) {
        if (e.name !== "QuotaExceededError" || tries > 40) throw e;
        const old = Math.max(0, this.film.currentTime - (tries ? 3 : BEHIND));
        if (old > 0 && buffer.buffered.length && buffer.buffered.start(0) < old) { buffer.remove(0, old); continue; }
        // Full of what is still to come. There is room again once some of it has been seen.
        await new Promise((done) => { setTimeout(done, 1000); });
      }
    }
    await this.free(buffer);
    this.nudge();
  }

  /** The first picture may lie a little after the wanted second. Without this the film would wait for one that does not exist. */
  nudge() {
    const { film } = this;
    if (film.readyState >= 3 || !film.buffered.length) return;
    const at = film.currentTime;
    for (let i = 0; i < film.buffered.length; i++) {
      const start = film.buffered.start(i);
      if (start > at && start - at < 1) return void (this.goal = film.currentTime = start + 0.001);
      if (film.buffered.end(i) > at) return;
    }
  }

  async end() {
    if (["video", "audio"].some((k) => this.buffers[k] && !this.ends[k]) || this.box.readyState !== "open") return;
    if (this.following) return this.follow();
    for (const b of Object.values(this.buffers)) await this.free(b);
    if (this.box.readyState === "open" && Object.values(this.ends).length) this.box.endOfStream();
  }

  /** Lets another song begin at the very end of this one. Only for sounds. */
  queue(next) { this.following = next; if (next && this.ends.audio) this.follow(); }

  async follow() {
    if (this.parts?.length > 1) {
      const now = this.parts.findLast((p) => p.base <= this.film.currentTime + 0.01);
      if (now !== this.part) { this.part = now; this.base = now.base; this.told({ began: now }); }
    }
    const next = this.following;
    const buffer = this.buffers.audio;
    if (!next || !this.ends.audio || this.buffers.video || !buffer || !buffer.buffered.length) return;
    const end = buffer.buffered.end(buffer.buffered.length - 1);
    if (end - this.film.currentTime > 20) return;
    this.following = null;
    const turn = this.turn;
    try {
      const answer = await this.ask("media_start", { id: next.id, video: null, audio: next.audio, decode: false, at: 0 });
      if (turn !== this.turn || !answer.audio?.mime) return;
      await this.free(buffer);
      if (this.box.readyState === "ended") buffer.timestampOffset = end; // opens the box again
      buffer.changeType(answer.audio.mime);
      buffer.timestampOffset = end;
      this.box.duration = end + (next.length || 3600);
      this.parts ??= [this.part = { base: this.base, id: this.tracks.id }];
      this.parts.push({ base: end, id: next.id, entry: next });
      this.ends.audio = false;
      this.fill("audio");
    } catch (e) { console.warn("fnq:", e.code, e.message); }
  }

  close() {
    this.turn++;
    this.closed = true;
    this.film.removeEventListener("seeking", this.seeking);
    for (const event of ["timeupdate", "play"]) this.film.removeEventListener(event, this.wake);
    this.film.removeAttribute("src");
    this.film.load();
    URL.revokeObjectURL(this.link);
    this.ask("media_close", {}).catch(() => {});
  }
}
