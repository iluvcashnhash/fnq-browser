/** Subtitles over the film: from the film itself, from files beside it, or from any other file. */
import { el, host } from "../ui.js";
import { whole } from "./files.js";

const SIZE = 0.052; // of the height of the picture
const FACES = { serif: "ui-serif, Georgia, serif", mono: "ui-monospace, monospace" };
const face = (name) => (/courier|mono|consol|menlo/i.test(name ?? "") ? FACES.mono : /times|georgia|serif|garamond|book|minion/i.test(name ?? "") && !/sans/i.test(name) ? FACES.serif : null);
export const plain = (cue) => cue.runs.map((r) => r.t).join("");

/** All lines of a file of subtitles or lyrics. */
export async function readSheet(fields) {
  const answer = fields.data !== undefined && fields.pieces ? fields : await host("media_sheet", fields);
  return { kind: answer.kind, title: answer.title, cues: JSON.parse(new TextDecoder().decode(await whole(answer))) };
}

/** Lines of a track inside the film, as they are found. Those after `at` come first. `stop()` ends the reading. */
export function readTrack(who, id, track, at, more) {
  let over = false;
  (async () => {
    for (let next = null; !over;) {
      const page = await host("media_text", { who, id, track, at, ...(next == null ? {} : { next }) });
      if (over) return;
      ({ next } = page);
      more({ cues: page.cues, over: next == null });
      if (next == null) return;
    }
  })().catch((e) => { if (!over) more({ cues: [], over: true, error: e }); });
  return () => { over = true; };
}

/** fnq-media writes colors as six or eight digits. */
const isColor = (text) => /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(text ?? "");

export class Subtitles {
  /** `box` lies over the film, `frame()` tells where the picture is in it. */
  constructor(box, frame) {
    Object.assign(this, { box, frame, cues: [], delay: 0, size: 1, raise: 0, lift: 0, back: false, seen: "", longest: 0 });
  }
  set(cues) {
    this.cues = [...cues].sort((a, b) => a.from - b.from);
    this.longest = this.cues.reduce((n, c) => Math.max(n, c.to - c.from), 0);
    this.seen = "";
  }
  add(cues) { if (cues.length) this.set([...this.cues, ...cues]); }

  /** The lines of a second. */
  at(time) {
    const { cues } = this;
    let [low, high] = [0, cues.length];
    while (low < high) { const mid = (low + high) >> 1; if (cues[mid].from <= time) low = mid + 1; else high = mid; }
    const out = [];
    for (let i = low - 1; i >= 0 && cues[i].from > time - this.longest - 0.001; i--) if (cues[i].to > time) out.push(cues[i]);
    return out.reverse();
  }

  draw(time) {
    const now = this.at(time - this.delay);
    const { left, top, width, height } = this.frame();
    const key = `${now.map((c) => this.cues.indexOf(c)).join()} ${left} ${top} ${width} ${height} ${this.size} ${this.raise} ${this.lift} ${this.back}`;
    if (key === this.seen) return;
    this.seen = key;
    if (!now.length) return void this.box.replaceChildren();
    Object.assign(this.box.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    this.box.style.setProperty("--unit", `${height * SIZE * this.size}px`);
    this.box.classList.toggle("back", this.back);
    const stacks = new Map();
    const out = [];
    // Signs that are drawn lie below what is said.
    for (const cue of [...now].sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0))) {
      const line = this.line(cue, time - this.delay, height);
      if (cue.pos) { out.push(line); continue; }
      const at = cue.at ?? 2;
      if (!stacks.has(at)) {
        const stack = el("div", { class: "stack-at", data: { row: at > 6 ? "top" : at > 3 ? "middle" : "bottom", side: ["right", "left", "center"][at % 3] } });
        if (at <= 3) stack.style.paddingBottom = `${Math.max(height * (0.045 + this.raise), this.lift)}px`;
        stacks.set(at, stack);
        out.push(stack);
      }
      stacks.get(at).append(line);
    }
    this.box.replaceChildren(...out);
  }

  line(cue, time, height) {
    const line = el("p", { dir: "auto" }, ...cue.runs.map((run) => {
      const part = el("span", {}, run.t);
      const s = part.style;
      if (run.b) s.fontWeight = "700";
      if (run.i) s.fontStyle = "italic";
      if (run.u || run.s) s.textDecoration = [run.u && "underline", run.s && "line-through"].filter(Boolean).join(" ");
      if (isColor(run.c)) s.color = `#${run.c}`;
      const family = face(run.font);
      if (family) s.fontFamily = family;
      if (run.size) s.fontSize = `${Math.min(0.5, Math.max(0.012, run.size)) * height * this.size}px`;
      return part;
    }));
    if (cue.edge && isColor(cue.edge[0])) {
      line.style.setProperty("--edge", `#${cue.edge[0]}`);
      line.style.setProperty("--thick", `${Math.min(0.02, cue.edge[1]) * height * 2}px`);
    }
    if (cue.margin && !cue.pos) [line.style.marginLeft, line.style.marginRight] = cue.margin.map((m) => `${m * 100}%`);
    const x = ["100%", "0%", "50%"][(cue.at ?? 2) % 3];
    if (cue.pos) {
      const at = cue.at ?? 2;
      line.classList.add("placed");
      Object.assign(line.style, { left: `${cue.pos[0] * 100}%`, top: `${cue.pos[1] * 100}%`, translate: `-${x} ${at > 6 ? "0" : at > 3 ? "-50%" : "-100%"}`, textAlign: ["right", "left", "center"][at % 3] });
      if (cue.to_pos) {
        const [toX, toY, from, to] = cue.to_pos;
        line.animate([{ left: line.style.left, top: line.style.top }, { left: `${toX * 100}%`, top: `${toY * 100}%` }], { duration: Math.max(1, (to - from) * 1000), delay: (cue.from + from - time) * 1000, fill: "both" });
      }
    }
    if (cue.fade) {
      const [come, go] = cue.fade;
      const lasts = cue.to - cue.from;
      if (come + go < lasts) line.animate([{ opacity: 0 }, { opacity: 1, offset: come / lasts }, { opacity: 1, offset: 1 - go / lasts }, { opacity: 0 }], { duration: lasts * 1000, delay: (cue.from - time) * 1000, fill: "both" });
    }
    return line;
  }
}
