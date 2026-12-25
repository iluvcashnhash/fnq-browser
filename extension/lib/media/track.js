/** The time line: where it is, what is loaded, chapters, marks, the loop, and a small picture of any other place. */
import { el } from "../ui.js";
import { clock } from "./files.js";
import { Previews } from "./previews.js";

export class Track {
  constructor(box, player) {
    this.box = box;
    this.player = player;
    this.wave = box.querySelector("#wave");
    this.peaks = null;
    this.chapters = [];
    this.marks = [];
    const [peek, picture, time, name] = ["#peek", "#peek canvas", "#peek b", "#peek small"].map((s) => box.querySelector(s));
    this.previews = new Previews(picture);
    let held = false;
    let last = 0;
    const at = (e) => { const { left, width } = box.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - left) / width)) * player.length; };
    const look = (e) => {
      if (!player.length) return;
      const second = at(e);
      peek.hidden = false;
      time.textContent = clock(second, player.length >= 3600);
      name.textContent = this.chapterAt(second)?.title ?? "";
      this.previews.ask(second);
      const { left, width } = box.getBoundingClientRect();
      const half = peek.offsetWidth / 2;
      peek.style.left = `${Math.min(width - half, Math.max(half, e.clientX - left)) - half}px`;
    };
    box.addEventListener("pointermove", (e) => {
      look(e);
      if (!held) return;
      const second = at(e);
      this.draw(second);
      // A film that is made on the way is too slow to follow the hand.
      if (player.way?.way !== "repack" && performance.now() - last > 90) { last = performance.now(); player.seek(second); }
    });
    box.addEventListener("pointerleave", () => { if (!held) peek.hidden = true; });
    box.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !player.length) return;
      held = this.held = true;
      box.classList.add("held");
      box.setPointerCapture(e.pointerId);
      look(e);
      this.draw(at(e));
    });
    const drop = (e) => {
      if (!held) return;
      held = this.held = false;
      box.classList.remove("held");
      if (e.type === "pointerup") player.seek(at(e));
      if (!box.matches(":hover")) peek.hidden = true;
    };
    box.addEventListener("pointerup", drop);
    box.addEventListener("pointercancel", drop);
    new ResizeObserver(() => this.paint()).observe(box);
  }

  chapterAt(second) { return this.chapters.findLast((c) => c.at <= second + 0.01) ?? null; }

  set({ chapters = this.chapters, marks = this.marks }) {
    Object.assign(this, { chapters, marks });
    const { length } = this.player;
    const place = (node, at) => { node.style.left = `${at / length * 100}%`; return node; };
    this.box.querySelector(".ticks").replaceChildren(...(length ? [
      ...chapters.filter((c) => c.at > 0.5 && c.at < length && chapters.length < 300).map((c) => place(el("i"), c.at)),
      ...marks.map((m) => place(el("i", { class: "mark" }), m.at)),
    ] : []));
    this.loop();
  }
  loop() {
    const { loop, length } = this.player;
    const line = this.box.querySelector(".loop");
    line.hidden = !loop;
    if (loop) Object.assign(line.style, { left: `${loop.a / length * 100}%`, width: `${(loop.b - loop.a) / length * 100}%` });
  }

  draw(second = this.player.time) {
    const { length, film, source } = this.player;
    const share = length ? Math.min(1, second / length) : 0;
    this.box.style.setProperty("--at", `${share * 100}%`);
    this.box.ariaValueNow = String(Math.round(second));
    this.box.ariaValueMin = "0";
    this.box.ariaValueMax = String(Math.round(length));
    this.box.ariaValueText = clock(second);
    const { buffered } = film;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) > film.currentTime || buffered.end(i) < film.currentTime) continue;
      const base = source?.base ?? 0;
      this.box.style.setProperty("--from", `${Math.max(0, buffered.start(i) - base) / length * 100}%`);
      this.box.style.setProperty("--to", `${Math.max(0, buffered.end(i) - base) / length * 100}%`);
    }
    if (this.peaks) this.paint(share);
  }

  setWave(peaks) {
    this.peaks = peaks;
    this.wave.hidden = !peaks;
    this.box.classList.toggle("waved", Boolean(peaks));
    this.paint();
  }
  paint(share = this.player.length ? this.player.time / this.player.length : 0) {
    if (!this.peaks) return;
    const { clientWidth: w, clientHeight: h } = this.wave;
    const ratio = devicePixelRatio;
    const wide = Math.round(w * ratio);
    const step = 3;
    const place = Math.round(share * w * 2);
    if (this.wave.width === wide && this.painted === place && this.paintedOf === this.peaks) return;
    [this.painted, this.paintedOf] = [place, this.peaks];
    this.wave.width = wide;
    this.wave.height = Math.round(h * ratio);
    const c = this.wave.getContext("2d");
    c.scale(ratio, ratio);
    const most = Math.max(24, ...this.peaks);
    const style = getComputedStyle(this.box);
    const [done, rest] = [style.getPropertyValue("--accent"), "rgb(155 162 198 / .38)"];
    const bars = Math.floor(w / step);
    for (let i = 0; i < bars; i++) {
      const [from, to] = [Math.floor(i / bars * this.peaks.length), Math.max(Math.floor(i / bars * this.peaks.length) + 1, Math.floor((i + 1) / bars * this.peaks.length))];
      let peak = 0;
      for (let k = from; k < to; k++) peak = Math.max(peak, this.peaks[k]);
      const tall = Math.max(2, (peak / most) ** 0.8 * (h - 6));
      c.fillStyle = i / bars < share ? done : rest;
      c.beginPath();
      c.roundRect(i * step, (h - tall) / 2, 2, tall, 1);
      c.fill();
    }
  }
}
