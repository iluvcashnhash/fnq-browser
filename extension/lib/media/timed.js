/**
 * Text that belongs to seconds, beside the film: subtitles, lyrics, and whatever else comes later, such as a transcript.
 *
 * To show one more text, call `timed.add({ id, title, lines })` with lines `{ from, to, text }` in seconds. The same
 * `id` replaces a text, and `timed.remove(id)` takes it away. Texts that grow while they are made may be added again
 * and again. The panel finds words, follows the sound and jumps on a click, and all of it is drawn as plain text.
 * `seek(seconds)` moves the film. A film that is not open is opened at a second by `media.html?id=…&at=…`.
 */
import { el, icon, t } from "../ui.js";
import { clock } from "./files.js";

const MOST = 400; // lines that are drawn around the one that is said

export class Timed {
  constructor(box, seek) {
    this.box = box;
    this.seek = seek;
    this.texts = new Map();
    this.shown = null;
    this.words = "";
    this.now = -1;
    this.time = 0;
    this.follows = true;
    this.pick = el("select", { "aria-label": t("mediaTexts"), onchange: () => { this.show(this.pick.value); } });
    this.field = el("input", { type: "search", autocomplete: "off", spellcheck: false, placeholder: t("mediaFindText"), "aria-label": t("mediaFindText"),
      oninput: () => { this.words = this.field.value.normalize("NFKC").toLocaleLowerCase().trim(); this.draw(); },
      onkeydown: (e) => { if (e.key === "Enter") this.list.querySelector("button")?.click(); } });
    this.list = el("ol", { class: "lines", onwheel: () => { this.follows = false; this.back.hidden = this.now < 0; } });
    this.back = el("button", { class: "button", hidden: true, onclick: () => { this.follows = true; this.back.hidden = true; this.draw(); } }, t("mediaFollow"));
    this.empty = el("p", { class: "muted" }, t("mediaNoText"));
    box.append(this.pick, el("label", { class: "field" }, icon("search"), this.field), this.empty, this.list, this.back);
    this.draw();
  }

  add({ id, title, lines }) {
    this.texts.set(id, { title, lines: lines.filter((l) => l.text.trim()).sort((a, b) => a.from - b.from) });
    this.shown ??= id;
    this.options();
    if (this.shown === id) this.draw();
  }
  remove(id) {
    if (!this.texts.delete(id)) return;
    if (this.shown === id) this.shown = this.texts.keys().next().value ?? null;
    this.options();
    this.draw();
  }
  clear() { this.texts.clear(); this.shown = null; this.fresh(); }
  show(id) { if (this.texts.has(id) && id !== this.shown) { this.shown = id; this.fresh(); } }
  /** Another text begins without the search of the one before. */
  fresh() { this.words = this.field.value = ""; this.options(); this.draw(); }
  has(id) { return this.texts.has(id); }

  options() {
    this.pick.replaceChildren(...[...this.texts].map(([id, { title }]) => el("option", { value: id }, title)));
    this.pick.value = this.shown ?? "";
    this.pick.hidden = this.texts.size < 2;
  }

  get lines() { return this.texts.get(this.shown)?.lines ?? []; }

  /** The line that is said at a second, or -1 before the first. */
  at(time) {
    const { lines } = this;
    let [low, high] = [0, lines.length];
    while (low < high) { const mid = (low + high) >> 1; if (lines[mid].from <= time + 0.05) low = mid + 1; else high = mid; }
    return low - 1;
  }
  /** Called while the film plays. */
  follow(time) {
    this.time = time;
    const now = this.at(time);
    if (now === this.now) return;
    this.now = now;
    if (this.box.checkVisibility()) this.mark();
  }
  /** The panel has come to the front. */
  look() { this.draw(); }

  mark() {
    const row = this.current();
    if (this.words) return;
    // Only a part of a long text is drawn.
    if (!row && this.now >= 0 && this.follows) return this.draw();
    if (row && this.follows) this.list.scrollTo({ top: row.offsetTop - this.list.clientHeight / 2 + row.offsetHeight / 2, behavior: "smooth" });
  }
  current() {
    this.list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const row = this.list.querySelector(`[data-line="${this.now}"]`);
    row?.setAttribute("aria-current", "true");
    return row;
  }

  draw() {
    const { lines, words } = this;
    this.now = this.at(this.time); // the text may be another one
    this.empty.hidden = lines.length > 0;
    this.field.parentElement.hidden = !lines.length;
    const all = lines.map((l, i) => [l, i]);
    const from = Math.max(0, this.now - MOST / 2);
    const some = words ? all.filter(([l]) => l.text.normalize("NFKC").toLocaleLowerCase().includes(words)).slice(0, MOST) : all.slice(from, from + MOST);
    this.list.replaceChildren(...some.map(([line, i]) => el("li", {}, el("button", { data: { line: i }, onclick: () => { this.follows = true; this.back.hidden = true; this.seek(line.from); } },
      el("small", {}, clock(line.from)), el("span", { dir: "auto" }, ...this.marked(line.text.trim()))))));
    if (words && !some.length) this.list.replaceChildren(el("li", { class: "muted" }, t("nothingFound")));
    if (this.now < 0 || this.list.querySelector(`[data-line="${this.now}"]`)) this.mark();
  }
  marked(text) {
    const at = this.words ? text.toLocaleLowerCase().indexOf(this.words) : -1;
    return at < 0 ? [text] : [text.slice(0, at), el("mark", {}, text.slice(at, at + this.words.length)), text.slice(at + this.words.length)];
  }
}
