/**
 * Plays speech faster or slower at the same pitch (WSOLA): short overlapping pieces are taken
 * from the sound at a different pace, each at the place where it continues the last one best.
 */
const HOP = 360; // 15 ms at 24 kHz, half a piece
const SEARCH = 240; // 10 ms, enough for one period of a deep voice
const FADE = Float32Array.from({ length: HOP }, (_, i) => Math.sin((Math.PI / 2) * ((i + 0.5) / HOP)) ** 2);

export class Stretch {
  speed = 1;
  #sound = new Float32Array(1 << 16);
  #length = 0;
  #dropped = 0; // samples from the start that are no longer kept
  #next = 0; // where the next piece should begin
  #last = -HOP; // where the last one began
  #tail = new Float32Array(HOP);
  #ready = new Float32Array(HOP);
  #used = HOP;
  #ended = false;

  push(samples) {
    if (this.#length + samples.length > this.#sound.length) this.#makeRoom(samples.length);
    this.#sound.set(samples, this.#length);
    this.#length += samples.length;
  }

  /** No more sound will come, so the rest may be played to the last sample. */
  end() { this.#ended = true; }

  clear() {
    this.#length = this.#dropped = this.#next = 0;
    this.#last = -HOP;
    this.#tail.fill(0);
    this.#used = HOP;
    this.#ended = false;
  }

  /** How much of the original sound has been played, in samples. */
  get position() { return this.#dropped + Math.min(this.#length, Math.max(0, this.#last + this.#used)); }
  get finished() { return this.#ended && this.#used === HOP && this.#last + HOP >= this.#length; }

  /** Fills `out` and returns how many samples there were. Fewer means that more sound is needed. */
  read(out) {
    let done = 0;
    while (done < out.length) {
      if (this.#used === HOP && !this.#step()) break;
      const n = Math.min(out.length - done, HOP - this.#used);
      out.set(this.#ready.subarray(this.#used, this.#used + n), done);
      this.#used += n;
      done += n;
    }
    return done;
  }

  #step() {
    const follow = this.#last + HOP; // where the sound would simply go on
    const plain = Math.abs(this.speed - 1) < 0.001;
    const target = plain ? follow : Math.round(this.#next);
    const reach = Math.max(follow + HOP, target + SEARCH + 2 * HOP);
    if (reach > this.#length) {
      if (!this.#ended || follow >= this.#length) return false;
      // The last pieces run into silence.
      const missing = reach - this.#length;
      if (reach > this.#sound.length) return this.#makeRoom(missing), this.#step();
      this.#sound.fill(0, this.#length, reach);
    }
    const at = plain ? follow : this.#best(target, follow);
    for (let i = 0; i < HOP; i++) {
      this.#ready[i] = this.#tail[i] * (1 - FADE[i]) + this.#sound[at + i] * FADE[i];
      this.#tail[i] = this.#sound[at + HOP + i];
    }
    this.#last = at;
    this.#next = (plain ? at : this.#next) + HOP * this.speed;
    this.#used = 0;
    return true;
  }

  /** The place near `target` whose sound is most like what would follow. */
  #best(target, follow) {
    const s = this.#sound;
    const alike = (at, step) => {
      let product = 0, energy = 1e-9;
      for (let i = 0; i < HOP; i += step) { product += s[at + i] * s[follow + i]; energy += s[at + i] ** 2; }
      return product / Math.sqrt(energy);
    };
    const search = (from, to, step, skip) => {
      let best = from, most = -Infinity;
      for (let at = Math.max(0, from); at <= to; at += step) {
        const value = alike(at, skip);
        if (value > most) { most = value; best = at; }
      }
      return best;
    };
    const rough = search(Math.max(0, target - SEARCH), target + SEARCH, 4, 4);
    return search(Math.max(0, rough - 3), rough + 3, 1, 1);
  }

  /** Forgets what has been played, and grows if that is not enough. */
  #makeRoom(more) {
    const drop = Math.max(0, Math.min(this.#last, Math.floor(this.#next) - SEARCH));
    const kept = this.#sound.subarray(drop, this.#length);
    const size = kept.length + more + 4 * HOP > this.#sound.length ? 2 * (kept.length + more + 4 * HOP) : this.#sound.length;
    const fresh = new Float32Array(size);
    fresh.set(kept);
    this.#sound = fresh;
    this.#length -= drop;
    this.#last -= drop;
    this.#next -= drop;
    this.#dropped += drop;
  }
}
