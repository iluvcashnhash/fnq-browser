/** A book whose text flows: as pages of the window's size, or as one long page. */
import { boxOf, first, leavesOf, lengthOf, numberOf, rangeOf, setLeaf, setPart, startOf } from "./letters.js";

const TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "figcaption", "blockquote", "ul", "ol", "li", "table", "tr", "td", "th", "dd", "aside",
  "em", "strong", "u", "s", "sub", "sup", "code", "a", "br", "img", "hr"]);
const LOOKS = new Set(["center", "right", "poem", "epigraph", "subtitle", "picture", "gap"]);
const GAP = 64; // between two pages that lie next to each other
const WIDE = 1080; // from here on two pages fit side by side
const KEEP = 7; // parts that stay on a long page

export class FlowView {
  #box; #flow; #deps; #count;
  #look = {};
  #page = 0;
  #turn = 0;
  #orders = 0;
  #busy = null;
  #size = "";
  /** The place that stays in view when the window or the letters change their size. */
  #held = [0, 0];

  /** `deps`: `part(n)`, `picture(n)`, `follow(to, note, link)`, `moved()`, `drawn()`. */
  constructor(box, book, deps) {
    this.#box = box;
    this.#deps = deps;
    this.#count = book.sizes.length;
    this.#flow = document.createElement("div");
    this.#flow.className = "flow";
    this.#flow.lang = book.lang || (/[а-яё]/i.test(book.title) ? "ru" : "en");
    box.replaceChildren(this.#flow);
    box.classList.add("text");
    this.watch = new ResizeObserver(() => this.#resized());
    this.watch.observe(box);
    box.addEventListener("scroll", () => this.#scrolled(), { passive: true });
    this.#flow.addEventListener("scroll", () => { if (this.#look.paged && this.#flow.scrollLeft !== this.#page * this.#step) this.#flow.scrollLeft = this.#page * this.#step; });
    this.#flow.addEventListener("load", () => { if (this.#look.paged) this.#turnTo(this.#page); }, true);
  }

  get parts() { return [...this.#flow.children]; }
  get #step() { return this.#flow.clientWidth + GAP; }
  get #pages() { return Math.max(1, Math.round((this.#flow.scrollWidth + GAP) / this.#step)); }

  async look(look) {
    this.#look = look;
    const [box, style] = [this.#box, this.#flow.style];
    box.classList.toggle("paged", look.paged);
    box.classList.toggle("even", look.even);
    style.setProperty("--size", `${look.size}px`);
    style.setProperty("--weight", look.weight);
    style.setProperty("--lead", look.lead);
    style.setProperty("--measure", `${look.measure}em`);
    style.setProperty("--face", look.face);
    this.#arrange();
    if (!this.parts.length) return;
    // Pages show one part at a time, and a long page may have left several.
    if (look.paged) for (const node of this.parts) if (numberOf(node) !== this.#held[0]) node.remove();
    await this.go(this.#held, { still: true });
  }

  #arrange() {
    this.#size = `${this.#box.clientWidth} ${this.#box.clientHeight}`;
    this.#flow.classList.toggle("two", this.#look.paged && this.#look.two && this.#box.clientWidth >= WIDE);
  }

  /* ---------- drawing ---------- */

  async #draw(number) {
    const { body, pictures } = await this.#deps.part(number);
    const node = document.createElement("section");
    const leaves = [];
    const build = (one) => {
      if (typeof one === "string") return document.createTextNode(one);
      const [tag, attrs, ...kids] = one;
      if (!TAGS.has(tag)) return document.createTextNode("");
      const made = document.createElement(tag);
      if (LOOKS.has(attrs.c)) made.className = attrs.c;
      if (attrs.cs) made.colSpan = attrs.cs;
      if (attrs.rs) made.rowSpan = attrs.rs;
      if (attrs.o !== undefined) { setLeaf(made, attrs.o); leaves.push(made); }
      if (tag === "a") this.#link(made, attrs);
      if (tag === "img") this.#picture(made, attrs, pictures[attrs.src]);
      made.append(...kids.map(build));
      return made;
    };
    node.append(...body.map(build));
    setPart(node, number, leaves);
    return node;
  }

  #link(node, { to, n }) {
    const web = typeof to === "string";
    if (web && !/^(https?|mailto):/i.test(to)) return;
    node.href = web ? to : "#";
    if (web) { node.target = "_blank"; node.rel = "noreferrer noopener"; return; }
    if (n) node.className = "note";
    node.addEventListener("click", (e) => { e.preventDefault(); this.#deps.follow(to, Boolean(n), node); });
  }

  #picture(node, { src, alt }, size) {
    node.alt = alt ?? "";
    if (!size) return;
    // The size is known before the picture comes, so the text does not jump.
    [node.width, node.height] = size;
    node.draggable = false;
    this.#deps.picture(src).then((url) => { node.src = url; }, () => {});
  }

  /** Only the last of several orders that come quickly one after another is carried out. */
  async #show(number) {
    const turn = ++this.#turn;
    const orders = this.#orders;
    const node = await this.#draw(number);
    if (turn !== this.#turn || orders !== this.#orders) return false;
    this.#flow.replaceChildren(node);
    this.#page = 0;
    this.#deps.drawn();
    return true;
  }

  /* ---------- places ---------- */

  #node(number) { return this.parts.find((n) => numberOf(n) === number); }

  /** `still`: nobody has gone anywhere, only the look has changed. */
  async go([part, letter], { near = false, still = false } = {}) {
    this.#orders++;
    part = Math.min(part, this.#count - 1);
    this.#held = [part, letter];
    if (!this.#node(part) && !await this.#show(part)) return;
    const node = this.#node(part);
    const box = letter > 0 || !this.#look.paged ? boxOf(node, letter) : null;
    if (this.#look.paged) {
      const left = box ? box.left - this.#flow.getBoundingClientRect().left + this.#flow.scrollLeft : 0;
      this.#turnTo(Math.floor((left + 2) / this.#step));
    } else {
      const top = (letter > 0 && box ? box.top : node.getBoundingClientRect().top) - this.#box.getBoundingClientRect().top;
      this.#box.scrollTop += top - (near ? this.#box.clientHeight / 3 : letter > 0 ? 24 : 0);
      this.#fill();
    }
    this.#deps.moved(still);
  }

  #turnTo(page) {
    this.#page = Math.max(0, Math.min(this.#pages - 1, page));
    this.#flow.scrollLeft = this.#page * this.#step;
  }

  /** The first letter that can be seen. */
  place() {
    const { paged } = this.#look;
    const edge = paged ? this.#flow.getBoundingClientRect().left + 2 : this.#box.getBoundingClientRect().top + 6;
    const seen = (box) => box && (paged ? box.right > edge : box.bottom > edge);
    const node = paged ? this.parts[0] : this.parts.find((n) => n.getBoundingClientRect().bottom > edge) ?? this.parts.at(-1);
    if (!node) return this.#held;
    const leaves = leavesOf(node);
    const leaf = leaves[first(leaves.length, (i) => seen([...leaves[i].getClientRects()].at(-1)))];
    if (!leaf) return [numberOf(node), leaves.length ? startOf(leaves.at(-1)) : 0];
    const start = startOf(leaf);
    const length = lengthOf(leaf);
    if (seen(leaf.getClientRects()[0]) && (paged || leaf.getBoundingClientRect().top >= edge - 6)) return [numberOf(node), start];
    const at = first(length, (i) => seen(rangeOf(node, start + i, start + i + 1)?.getClientRects()[0]));
    return [numberOf(node), start + Math.min(at, Math.max(0, length - 1))];
  }

  /** Whether nothing comes after what can be seen. */
  atEnd() {
    const last = this.parts.at(-1);
    if (!last || numberOf(last) < this.#count - 1) return false;
    return this.#look.paged ? this.#page >= this.#pages - 1 : this.#box.scrollTop + this.#box.clientHeight >= this.#box.scrollHeight - 4;
  }

  /** Goes a page forward, or back when `by` is negative. */
  async turn(by) {
    if (this.#busy) return;
    if (!this.#look.paged) return void this.#box.scrollBy({ top: by * (this.#box.clientHeight - 60), behavior: "smooth" });
    if (this.#page + by >= 0 && this.#page + by < this.#pages) {
      this.#turnTo(this.#page + by);
    } else {
      const next = numberOf(this.parts[0]) + by;
      if (next < 0 || next >= this.#count) return;
      this.#busy = this.#show(next);
      try { if (!await this.#busy) return; } finally { this.#busy = null; }
      this.#turnTo(by < 0 ? this.#pages - 1 : 0);
    }
    this.#held = this.place();
    this.#deps.moved();
  }

  /* ---------- the long page ---------- */

  #scrolled() {
    if (this.#look.paged || !this.parts.length) return;
    this.#fill();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (this.#look.paged || !this.parts.length) return;
      this.#held = this.place();
      this.#deps.moved();
    });
  }

  /** Adds what comes before and after, and takes away what is far. */
  async #fill() {
    if (this.#busy || this.#look.paged) return;
    const box = this.#box;
    const turn = this.#turn;
    const work = async () => {
      for (;;) {
        const nodes = this.parts;
        const below = box.scrollHeight - box.scrollTop - box.clientHeight;
        const [start, end] = [numberOf(nodes[0]), numberOf(nodes.at(-1))];
        const down = below < 1.5 * box.clientHeight && end + 1 < this.#count;
        if (!down && !(box.scrollTop < box.clientHeight && start > 0)) return;
        const node = await this.#draw(down ? end + 1 : start - 1);
        if (turn !== this.#turn || this.#look.paged) return;
        // What the person looks at must not move, whatever changes above it.
        const fixed = down ? nodes.at(-1) : nodes[0];
        const top = fixed.getBoundingClientRect().top;
        if (down) this.#flow.append(node); else this.#flow.prepend(node);
        if (nodes.length >= KEEP) (down ? nodes[0] : nodes.at(-1)).remove();
        box.scrollTop += fixed.getBoundingClientRect().top - top;
        this.#deps.drawn();
      }
    };
    this.#busy = work();
    try { await this.#busy; } finally { this.#busy = null; }
  }

  #resized() {
    const size = `${this.#box.clientWidth} ${this.#box.clientHeight}`;
    if (size === this.#size || !this.#box.clientWidth) return;
    this.#arrange();
    if (this.parts.length) this.go(this.#held, { still: true });
  }

  sees(place) {
    const node = this.#node(place[0]);
    const box = node && boxOf(node, place[1]);
    const view = this.#box.getBoundingClientRect();
    return Boolean(box) && (this.#look.paged ? box.left >= view.left && box.left < view.right : box.top >= view.top && box.bottom < view.bottom - 40);
  }

  shows(place) { return this.sees(place); }

  /** Puts a place into view if it is not there already, as the voice goes on. */
  async follow(place) { if (!this.sees(place)) await this.go(place, { near: true }); }
}
