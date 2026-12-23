/** A book whose pages keep their look: pictures of the pages with the text lying invisibly on top. */
import { first, leavesOf, numberOf, setLeaf, setPart, startOf } from "./letters.js";

const GAP = 16;
const WIDEST = 980; // wider pages are hard to read
const AROUND = 1.2; // windows above and below that are drawn ahead
const AT_ONCE = 2;
const PICTURES = 14; // that stay in memory
const STEP = 100; // pictures come in these widths, so that a small change needs no new one
export const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

const pen = new OffscreenCanvas(1, 1).getContext("2d");
pen.font = "100px sans-serif";

export class PagesView {
  #box; #sheet; #deps; #sizes;
  #look = {};
  #tops = [0];
  #width = 0;
  #nodes = new Map(); // page -> element
  #pictures = new Map(); // page -> { url, width }, the last used one at the end
  #loading = new Set();
  #failed = new Map(); // page -> the width that it could not be drawn in
  #orders = 0;
  #held = [0, 0];
  #hold = 0;

  /** `deps`: `part(n)`, `page(n, width)`, `follow(to)`, `moved()`, `drawn()`. */
  constructor(box, book, deps) {
    this.#box = box;
    this.#deps = deps;
    this.#sizes = book.sizes.map(([, w, h]) => (w > 0 && h > 0 ? h / w : 1.414));
    this.#sheet = document.createElement("div");
    this.#sheet.className = "sheet";
    box.replaceChildren(this.#sheet);
    box.classList.add("pages");
    this.watch = new ResizeObserver(() => this.#resized());
    this.watch.observe(box);
    box.addEventListener("scroll", () => {
      this.#fill();
      if (performance.now() < this.#hold) return;
      this.#held = this.place();
      deps.moved();
    }, { passive: true });
  }

  get parts() { return [...this.#nodes.values()]; }

  async look(look) {
    this.#look = look;
    this.#box.classList.toggle("dim", look.dim);
    this.#measure();
    await this.go(this.#held, { still: true });
  }

  #resized() {
    if (!this.#box.clientWidth || this.#width === this.#wanted()) return;
    this.#measure();
    this.go(this.#held, { still: true });
  }

  #wanted() {
    const [room, height] = [this.#box.clientWidth - 2 * GAP, this.#box.clientHeight - 2 * GAP];
    const { zoom } = this.#look;
    if (zoom === "page") return Math.floor(Math.min(room, height / this.#sizes[Math.min(this.#held[0], this.#sizes.length - 1)]));
    return Math.max(120, Math.floor(Math.min(room, WIDEST) * (zoom ?? 1)));
  }

  #measure() {
    this.#width = this.#wanted();
    let top = GAP;
    this.#tops = this.#sizes.map((ratio) => { const here = top; top += Math.round(this.#width * ratio) + GAP; return here; });
    this.#tops.push(top);
    this.#sheet.style.height = `${top}px`;
    this.#sheet.style.width = `${this.#width}px`;
    for (const [page, node] of this.#nodes) this.#put(node, page);
  }

  #put(node, page) {
    node.style.top = `${this.#tops[page]}px`;
    node.style.height = `${this.#tops[page + 1] - this.#tops[page] - GAP}px`;
  }

  /** The first page whose end lies below this line. */
  #pageAt(y) { return Math.min(this.#sizes.length - 1, first(this.#sizes.length, (i) => this.#tops[i + 1] - GAP > y)); }

  /* ---------- drawing ---------- */

  #fill() {
    const { scrollTop, clientHeight } = this.#box;
    const [from, to] = [this.#pageAt(scrollTop - AROUND * clientHeight), this.#pageAt(scrollTop + (1 + AROUND) * clientHeight)];
    for (const [page, node] of this.#nodes) if (page < from || page > to) { node.remove(); this.#nodes.delete(page); this.#failed.delete(page); }
    for (let page = from; page <= to; page++) if (!this.#nodes.has(page)) this.#make(page);
    this.#load();
  }

  #make(page) {
    const node = document.createElement("section");
    node.className = "page";
    node.ariaLabel = String(page + 1);
    setPart(node, page, []);
    this.#put(node, page);
    this.#nodes.set(page, node);
    const next = [...this.#sheet.children].find((n) => numberOf(n) > page);
    this.#sheet.insertBefore(node, next ?? null);
    const old = this.#pictures.get(page);
    if (old) this.#picture(node, old.url);
    this.#deps.part(page).then(({ body }) => { if (this.#nodes.get(page) === node) this.#text(node, page, body); }, () => {});
  }

  #picture(node, url) {
    let img = node.querySelector("img");
    if (!img) { img = document.createElement("img"); img.alt = ""; img.draggable = false; node.prepend(img); }
    img.src = url;
    node.classList.remove("wrong");
    node.querySelector(".again")?.remove();
  }

  #text(node, page, { spans, links }) {
    const leaves = spans.map(([at, x, y, width, height, text, turn]) => {
      const span = document.createElement("span");
      setLeaf(span, at);
      span.textContent = text;
      const size = height * 0.86;
      const natural = (pen.measureText(text).width / 100) * size;
      span.style.cssText = `left:${x * 100}cqw;top:${y * 100}cqw;font-size:${size * 100}cqw;transform:${turn ? `rotate(${turn}deg) ` : ""}scaleX(${natural > 0 && width > 0 ? width / natural : 1})`;
      return span;
    });
    const layer = document.createElement("div");
    layer.className = "words";
    layer.append(...leaves);
    node.append(layer, ...links.map(([[x, y, width, height], to]) => {
      const link = document.createElement("a");
      const web = typeof to === "string";
      if (web && !/^(https?|mailto):/i.test(to)) return "";
      link.href = web ? to : "#";
      if (web) { link.target = "_blank"; link.rel = "noreferrer noopener"; link.title = to; }
      else link.addEventListener("click", (e) => { e.preventDefault(); this.#deps.follow(to, false, link); });
      link.style.cssText = `left:${x * 100}cqw;top:${y * 100}cqw;width:${width * 100}cqw;height:${height * 100}cqw`;
      return link;
    }));
    setPart(node, page, leaves);
    this.#deps.drawn();
  }

  /** Asks for the pictures that are missing, the ones in view first. */
  #load() {
    const wanted = Math.min(4000, Math.ceil((this.#width * devicePixelRatio) / STEP) * STEP);
    const middle = this.#box.scrollTop + this.#box.clientHeight / 2;
    const far = (page) => Math.abs((this.#tops[page] + this.#tops[page + 1]) / 2 - middle);
    const missing = [...this.#nodes.keys()].filter((p) => !this.#loading.has(p) && this.#pictures.get(p)?.width !== wanted && this.#failed.get(p) !== wanted).sort((a, b) => far(a) - far(b));
    for (const page of missing.slice(0, AT_ONCE - this.#loading.size)) {
      this.#loading.add(page);
      this.#deps.page(page, wanted).then((url) => {
        const old = this.#pictures.get(page);
        this.#pictures.delete(page);
        this.#pictures.set(page, { url, width: wanted });
        if (this.#nodes.has(page)) this.#picture(this.#nodes.get(page), url);
        if (old) URL.revokeObjectURL(old.url);
        for (const [p, { url: gone }] of this.#pictures) {
          if (this.#pictures.size <= PICTURES) break;
          if (this.#nodes.has(p)) continue;
          URL.revokeObjectURL(gone);
          this.#pictures.delete(p);
        }
      }, (e) => { this.#failed.set(page, wanted); this.#wrong(page, e); }).finally(() => { this.#loading.delete(page); this.#load(); });
    }
  }

  /** One page that cannot be drawn must not take the others along. */
  #wrong(page, e) {
    const node = this.#nodes.get(page);
    // An older picture in another size is better than none.
    if (!node || this.#pictures.has(page) || node.classList.contains("wrong")) return;
    node.classList.add("wrong");
    const button = document.createElement("button");
    button.className = "button again";
    button.textContent = this.#deps.sorry(e);
    button.addEventListener("click", () => { button.remove(); node.classList.remove("wrong"); this.#failed.delete(page); this.#load(); });
    node.append(button);
  }

  /* ---------- places ---------- */

  /** `still`: nobody has gone anywhere, only the look has changed. */
  async go([page, letter], { near = false, still = false } = {}) {
    const order = ++this.#orders;
    page = Math.min(page, this.#sizes.length - 1);
    this.#held = [page, letter];
    let top = this.#tops[page] - GAP / 2;
    if (letter > 0) {
      const { body } = await this.#deps.part(page);
      if (order !== this.#orders) return; // somebody went elsewhere meanwhile
      const span = body.spans.findLast(([at]) => at <= letter);
      if (span) top = this.#tops[page] + span[2] * this.#width - (near ? this.#box.clientHeight / 3 : 24);
    }
    // The first letter in view is not always the one that was asked for, and the latter is the one to keep.
    this.#hold = performance.now() + 150;
    this.#box.scrollTop = top;
    this.#fill();
    this.#deps.moved(still);
  }

  /** The very end, not the top of the last page. */
  end() {
    this.#orders++;
    this.#hold = 0;
    this.#box.scrollTop = this.#box.scrollHeight;
    this.#held = this.place();
    this.#fill();
    this.#deps.moved();
  }

  place() {
    const { scrollTop, clientHeight } = this.#box;
    if (performance.now() < this.#hold) return this.#held;
    // A strip of the page before does not count.
    const page = this.#pageAt(scrollTop + Math.min(80, clientHeight / 6));
    const node = this.#nodes.get(page);
    if (!node || scrollTop <= this.#tops[page]) return [page, 0];
    const line = (scrollTop - this.#tops[page]) / this.#width;
    const span = leavesOf(node).find((s) => parseFloat(s.style.top) / 100 >= line);
    return [page, span ? startOf(span) : 0];
  }

  atEnd() { return this.#box.scrollTop + this.#box.clientHeight >= this.#box.scrollHeight - GAP - 4; }

  async turn(by) {
    const [page] = this.place();
    if (this.#look.zoom === "page") return this.go([Math.max(0, Math.min(this.#sizes.length - 1, page + by)), 0]);
    this.#box.scrollBy({ top: by * (this.#box.clientHeight - 60), behavior: "smooth" });
  }

  sees([page]) { return page === this.place()[0]; }

  /** Whether the line itself is in view, not only its page. */
  shows([page, letter]) {
    const node = this.#nodes.get(page);
    const span = node && leavesOf(node).findLast((s) => startOf(s) <= letter);
    if (!span) return false;
    const y = this.#tops[page] + (parseFloat(span.style.top) / 100) * this.#width - this.#box.scrollTop;
    return y >= 0 && y <= this.#box.clientHeight - 80;
  }
  async follow(place) { if (!this.shows(place)) await this.go(place, { near: true }); }
}
