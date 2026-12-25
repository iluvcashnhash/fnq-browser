/**
 * Changes the sound: equalizer, evenly loud songs, quiet words louder at night, and more than full volume. The browser's
 * plain way is left alone until one of these is wanted, because there is no way back from it.
 */
export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  voice: [-6, -4, -2, 0, 2, 4, 4, 3, 0, -2],
  bright: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  small: [-8, -4, 2, 4, 2, 0, 1, 2, 3, 2], // little speakers
  warm: [3, 3, 2, 1, 0, 0, -1, -2, -3, -4],
};
const GOAL = -16; // LUFS, as music services and phones agree on
export const MOST = 12; // decibels

export class Desk {
  constructor(film) {
    this.film = film;
    this.now = { bands: PRESETS.flat, night: false, even: false, volume: 1, loudness: null };
  }
  set(part) {
    Object.assign(this.now, part);
    const { bands, night, volume } = this.now;
    this.film.volume = Math.min(1, volume);
    if (!this.context && (bands.some(Boolean) || night || volume > 1 || this.level() !== 1)) this.build();
    if (this.context) this.turn();
  }
  /** How much louder or quieter this one has to be. Never so much that it only makes noise louder. */
  level() {
    const { even, loudness } = this.now;
    return even && Number.isFinite(loudness) ? 10 ** (Math.min(9, Math.max(-15, GOAL - loudness)) / 20) : 1;
  }

  build() {
    const c = this.context = new AudioContext({ latencyHint: "playback" });
    this.film.addEventListener("play", () => c.resume());
    if (!this.film.paused) c.resume();
    this.first = new GainNode(c);
    this.filters = BANDS.map((frequency, i) => new BiquadFilterNode(c, { frequency, Q: 1.41, type: i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking" }));
    this.night = new DynamicsCompressorNode(c, { threshold: -38, knee: 18, ratio: 6, attack: 0.01, release: 0.3 });
    this.after = new GainNode(c);
    // Whatever the rest adds up to, it must not crackle.
    this.limit = new DynamicsCompressorNode(c, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    const chain = [new MediaElementAudioSourceNode(c, { mediaElement: this.film }), this.first, ...this.filters, this.after];
    chain.reduce((a, b) => a.connect(b));
    this.after.connect(this.limit).connect(c.destination);
  }
  turn() {
    const { bands, night, volume } = this.now;
    const at = this.context.currentTime;
    const to = (param, value) => param.setTargetAtTime(value, at, 0.03);
    to(this.first.gain, this.level());
    this.filters.forEach((f, i) => to(f.gain, bands[i] ?? 0));
    to(this.after.gain, Math.max(1, volume));
    if (night === this.isNight) return;
    this.isNight = night;
    const last = this.filters.at(-1);
    last.disconnect();
    if (night) last.connect(this.night).connect(this.after); else { this.night.disconnect(); last.connect(this.after); }
  }
}
