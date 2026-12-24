/**
 * Shows what is read aloud where the system shows what plays: in "Now Playing" of macOS and for the media keys.
 * The voice sounds through Web Audio, which the browser shows there only while it is heard, so a pause would take it
 * away together with the button to go on. A silent sound next to the voice keeps the place: it plays while the voice
 * plays and is paused while the voice is paused.
 */
const RATE = 8000, SECONDS = 10; // the browser gives no buttons to sounds shorter than five seconds

/** Silence as a WAV file: one channel, eight bits, where 128 is the middle. */
export function silence() {
  const size = RATE * SECONDS;
  const bytes = new Uint8Array(44 + size).fill(128);
  const view = new DataView(bytes.buffer);
  const text = (at, words) => { for (let i = 0; i < words.length; i++) bytes[at + i] = words.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, 36 + size, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, RATE, true); view.setUint32(28, RATE, true);
  view.setUint16(32, 1, true); view.setUint16(34, 8, true); text(36, "data"); view.setUint32(40, size, true);
  return bytes;
}

/** What the buttons of the system mean here. They do the same as the buttons of the small player. */
const BUTTONS = { play: "resume", pause: "pause", stop: "pause", previoustrack: "back", nexttrack: "next" };

/** What is shown of a state. A book has no length in minutes, so its place stands in words and no time is made up. */
export function words({ book }, { reading }) {
  if (!book) return { title: reading, artist: "", album: "" };
  return { title: book.title, artist: [book.chapter, `${Math.floor(book.done * 100)} %`].filter(Boolean).join(" · "), album: book.author ?? "" };
}

export class NowPlaying {
  #deps;
  #carrier = null;
  #shown = "";
  #cover = { id: null, url: null };

  /** `press(order)` does what a button asks for, `cover(id)` gets the picture of a book, `reading()` names a text that is no book. */
  constructor(deps) { this.#deps = deps; }

  show(state) {
    const sounds = ["playing", "preparing"].includes(state.status);
    if (!sounds && state.status !== "paused") return this.#leave();
    if (!this.#carrier) this.#come();
    this.#describe(state);
    const session = navigator.mediaSession;
    session.playbackState = sounds ? "playing" : "paused";
    // A pause that comes before the sound has begun ends the wait for it, which is no error.
    if (sounds && this.#carrier.paused) this.#carrier.play().catch((e) => { if (e.name !== "AbortError") console.warn("fnq:", e.message); });
    if (!sounds) this.#carrier.pause();
  }

  #come() {
    this.#carrier = new Audio(URL.createObjectURL(new Blob([silence()], { type: "audio/wav" })));
    this.#carrier.loop = true;
    for (const [action, order] of Object.entries(BUTTONS)) navigator.mediaSession.setActionHandler(action, () => this.#deps.press(order));
    // Or the ten seconds of silence would be shown as the length.
    navigator.mediaSession.setPositionState({ duration: Infinity });
  }

  #leave() {
    if (!this.#carrier) return;
    const { src } = this.#carrier;
    // An element that still has its sound stays in the list of the system, without a name.
    this.#carrier.pause();
    this.#carrier.removeAttribute("src");
    this.#carrier.load();
    URL.revokeObjectURL(src);
    this.#carrier = null;
    this.#shown = "";
    const session = navigator.mediaSession;
    for (const action of Object.keys(BUTTONS)) session.setActionHandler(action, null);
    session.setPositionState();
    session.metadata = null;
    session.playbackState = "none";
    this.#picture(null);
  }

  #describe(state) {
    const now = words(state, { reading: this.#deps.reading() });
    const id = state.book?.cover ? state.book.id : null;
    if (id !== this.#cover.id) {
      this.#picture(id);
      if (id) this.#fetch(id, state);
    }
    const { url, type } = this.#cover;
    const key = JSON.stringify([now, url]);
    if (key === this.#shown) return;
    this.#shown = key;
    navigator.mediaSession.metadata = new MediaMetadata({ ...now, artwork: url ? [{ src: url, type, sizes: this.#cover.sizes }] : [] });
  }

  #picture(id, more = {}) {
    if (this.#cover.url) URL.revokeObjectURL(this.#cover.url);
    this.#cover = { id, url: null, ...more };
  }

  async #fetch(id, state) {
    try {
      const { data, mime } = await this.#deps.cover(id);
      const picture = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: mime });
      const { width, height } = await createImageBitmap(picture);
      if (this.#cover.id !== id || !this.#carrier) return;
      this.#picture(id, { url: URL.createObjectURL(picture), type: mime, sizes: `${width}x${height}` });
      this.#describe({ ...state, book: this.#deps.book() ?? state.book });
    } catch (e) { console.warn("fnq:", e.message); }
  }
}
