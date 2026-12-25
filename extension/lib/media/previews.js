/** Small pictures over the time line. They come from fnq-media one by one, so the film itself does not move. */
import { host } from "../ui.js";
import { who, whole } from "./files.js";

const WIDTH = 208;
const KEEP = 200;

export class Previews {
  constructor(canvas) {
    this.canvas = canvas;
    this.set(null);
  }
  /** `video` is the track, `decode` whether the browser does not know its pictures. Without an entry a second film helps. */
  set(what) {
    this.what = what;
    this.kept = new Map(); // rounded second -> picture
    this.wanted = null;
    this.spare?.remove();
    this.spare = null;
    this.good = Boolean(what);
    this.canvas.hidden = !what;
  }

  /** Shows the picture nearest to a second. Only the last question counts. */
  ask(at) {
    if (!this.what || !this.good) return;
    this.wanted = at;
    const near = this.kept.get(this.round(at));
    if (near) return this.show(near);
    if (!this.busy) this.work();
  }
  /** A long film gives fewer different pictures than it has seconds. */
  round(at) { return Math.round(at / Math.max(1, this.what.length / 300)); }

  async work() {
    this.busy = true;
    const { what } = this;
    try {
      while (this.wanted != null && what === this.what) {
        const at = this.wanted;
        this.wanted = null;
        const picture = this.kept.get(this.round(at)) ?? await this.fetch(at, what);
        if (what !== this.what) break;
        this.kept.set(this.round(at), picture);
        if (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value);
        if (this.wanted == null || this.round(this.wanted) === this.round(at)) this.show(picture);
      }
    } catch (e) {
      console.warn("fnq: preview:", e.code, e.message);
      if (what === this.what) { this.good = false; this.canvas.hidden = true; }
    } finally { this.busy = false; if (this.what && this.what !== what && this.wanted != null) this.work(); }
  }

  show(picture) {
    this.canvas.width = picture.width;
    this.canvas.height = picture.height;
    this.canvas.getContext("2d").drawImage(picture, 0, 0);
    this.canvas.dataset.drawn = String(Number(this.canvas.dataset.drawn ?? 0) + 1);
  }

  async fetch(at, { id, video, decode, address }) {
    if (!id) return this.fromSpare(at, address);
    const answer = await host("media_key", { who, id, track: video.id, at, decode });
    const bytes = await whole(answer);
    const config = bytes.slice(0, answer.config);
    const frame = await decodeOne({ codec: answer.codec, codedWidth: answer.width, codedHeight: answer.height, ...(answer.config && !/^(vp|av01)/.test(answer.codec) ? { description: config } : {}) }, bytes.slice(answer.config));
    const picture = drawn(frame, answer.width, answer.height, answer.turned);
    frame.close();
    return picture;
  }

  async fromSpare(at, address) {
    const film = this.spare ??= Object.assign(document.createElement("video"), { src: address, muted: true, preload: "auto" });
    if (film.readyState < 1) await new Promise((ok, no) => { film.onloadedmetadata = ok; film.onerror = no; });
    film.currentTime = at;
    await new Promise((ok, no) => { film.onseeked = ok; film.onerror = no; });
    return drawn(film, film.videoWidth, film.videoHeight, 0);
  }
}

function decodeOne(config, data) {
  return new Promise((ok, no) => {
    const late = setTimeout(() => no(new Error("no picture")), 5000);
    const decoder = new VideoDecoder({ output: (frame) => { clearTimeout(late); ok(frame); }, error: (e) => { clearTimeout(late); no(e); } });
    decoder.configure({ ...config, optimizeForLatency: true });
    decoder.decode(new EncodedVideoChunk({ type: "key", timestamp: 0, data }));
    decoder.flush().then(() => decoder.close(), () => {});
  });
}

function drawn(source, width, height, turned) {
  const lying = turned % 180 !== 0;
  const scale = WIDTH / (lying ? height : width);
  const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
  const out = new OffscreenCanvas(lying ? h : w, lying ? w : h);
  const c = out.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.translate(out.width / 2, out.height / 2);
  c.rotate((turned * Math.PI) / 180);
  c.drawImage(source, -w / 2, -h / 2, w, h);
  return out;
}
