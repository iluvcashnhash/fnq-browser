/** The gallery: one photo as large as it gets, the others of its folder below, and two side by side to compare. */
import { attempt, el, explain, host, icon, t, toast } from "../ui.js";
import { address, bytesOf, ready, SHOWN, whole } from "./files.js";

const MOST = 20_000;
const SMALL = 240;
const KEPT = 400;
const STEP = 1.25;
export const PAUSES = [3, 5, 10, 20];

/** Bytes of a photo that macOS has drawn, as something to show. */
async function drawnBy(id, name, most, { small = false, notes = false } = {}) {
  const answer = await host("media_picture", { id, name, most, small, notes });
  return { ...answer, blob: most ? new Blob([await whole(answer)], { type: answer.mime }) : null };
}
export const notesOf = (id, name) => host("media_picture", { id, name, most: 0, small: true, notes: true });

/** The whole photo, upright, for work on it. */
export async function original(id, name) {
  if (SHOWN.test(name)) {
    await ready();
    const answer = await fetchImage(address(id, name));
    if (answer) return createImageBitmap(answer);
  }
  return createImageBitmap((await drawnBy(id, name, MOST)).blob);
}
const fetchImage = async (src) => { const image = new Image(); image.src = src; return image.decode().then(() => image, () => null); };

/** One photo that can be moved and made larger. */
class Pane {
  constructor(gallery) {
    this.gallery = gallery;
    this.img = el("img", { alt: "", draggable: false });
    this.name = null;
    this.label = el("small", { class: "ellipsis" });
    this.box = el("div", { class: "pane" }, this.img, this.label);
  }
  async show(name) {
    if (this.name === name) return true;
    this.name = name;
    this.label.textContent = name;
    const mine = this.turn = (this.turn ?? 0) + 1;
    this.sharp = false;
    this.box.dataset.state = "loading";
    try {
      const { src, sharp } = await this.gallery.picture(name);
      const next = new Image();
      next.src = src;
      await next.decode();
      if (mine !== this.turn) return false;
      this.img.src = src;
      this.img.alt = name;
      this.sharp = sharp;
      [this.w, this.h] = [next.naturalWidth, next.naturalHeight];
      this.real = this.gallery.sizes.get(name) ?? [this.w, this.h];
      this.box.dataset.state = "ready";
      this.place();
      return true;
    } catch (e) {
      if (mine !== this.turn) return false;
      this.box.dataset.state = "wrong";
      this.img.removeAttribute("src");
      throw e;
    }
  }
  /** The size at which all of it can be seen. A small photo is not blown up. */
  get fit() {
    const { clientWidth: w, clientHeight: h } = this.box;
    const [rw, rh] = this.real ?? [1, 1];
    const lying = this.gallery.turned % 180 !== 0;
    return Math.min(1 / devicePixelRatio, w / (lying ? rh : rw), h / (lying ? rw : rh));
  }
  place() {
    if (!this.real) return;
    const { zoom, x, y, turned } = this.gallery;
    const scale = this.fit * zoom;
    const [w, h] = this.real;
    Object.assign(this.img.style, { width: `${w * scale}px`, height: `${h * scale}px`, transform: `translate(-50%, -50%) translate(${x * w * scale}px, ${y * h * scale}px) rotate(${turned}deg)` });
    this.img.style.imageRendering = scale * devicePixelRatio >= 4 ? "pixelated" : "auto";
    // Once it is larger than what was drawn, the rest of it is fetched.
    if (!this.sharp && scale * devicePixelRatio * w > this.w * 1.1) this.sharpen();
  }
  async sharpen() {
    this.sharp = true;
    const { name } = this;
    const { src } = await this.gallery.picture(name, true).catch(() => ({}));
    if (!src || name !== this.name) return;
    const next = new Image();
    next.src = src;
    await next.decode().catch(() => {});
    if (name === this.name && next.naturalWidth) { this.img.src = src; this.w = next.naturalWidth; }
  }
}

export class Gallery {
  /** `told(name)` hears which photo is shown now. */
  constructor({ view, strip, told, say }) {
    Object.assign(this, { view, strip, told, say, files: [], now: -1, zoom: 1, x: 0, y: 0, turned: 0, sizes: new Map(), pictures: new Map(), small: new Map(), playing: null, pause: 5 });
    this.panes = [new Pane(this)];
    view.replaceChildren(this.panes[0].box);
    this.seen = new IntersectionObserver((rows) => { for (const { target, isIntersecting } of rows) if (isIntersecting) { this.seen.unobserve(target); this.thumb(target); } }, { root: strip, rootMargin: "0px 600px" });
    this.hands();
    new ResizeObserver(() => { this.place(); }).observe(view);
  }

  get name() { return this.files[this.now]?.[0] ?? null; }
  get comparing() { return this.panes.length > 1; }

  async open(entry, files, name) {
    this.stop();
    this.entry = entry;
    this.files = files.filter(([, kind]) => kind === "photos");
    for (const url of [...this.pictures.values(), ...this.small.values()]) Promise.resolve(url).then((u) => { if (u?.src?.startsWith("blob:")) URL.revokeObjectURL(u.src); }, () => {});
    this.pictures.clear();
    this.small.clear();
    this.sizes.clear();
    if (!this.files.length) throw Object.assign(new Error("empty"), { code: "media_empty" });
    this.strip.replaceChildren(...this.files.map(([file], i) => {
      const b = el("button", { title: file, "aria-label": file, data: { index: i }, onclick: attempt(() => this.to(i)) });
      this.seen.observe(b);
      return b;
    }));
    this.now = -1;
    await this.to(Math.max(0, this.files.findIndex(([n]) => n === name)));
  }

  async thumb(button) {
    const [name] = this.files[button.dataset.index] ?? [];
    if (!name) return;
    try {
      if (!this.small.has(name)) this.small.set(name, drawnBy(this.entry.id, name, SMALL, { small: true }).then((a) => { this.sizes.set(name, [a.width, a.height]); return { src: URL.createObjectURL(a.blob) }; }));
      const { src } = await this.small.get(name);
      button.replaceChildren(el("img", { src, alt: "", draggable: false }));
    } catch { button.replaceChildren(icon("picture")); button.classList.add("wrong"); }
  }

  /** Something that an image element can show. `all` asks for every dot of it. */
  picture(name, all = false) {
    const own = SHOWN.test(name);
    const key = own || !all ? name : `${name}\n`;
    if (!this.pictures.has(key)) {
      const most = all ? MOST : Math.ceil(Math.max(this.view.clientWidth, this.view.clientHeight, 800) * devicePixelRatio);
      const work = own ? ready().then(() => ({ src: address(this.entry.id, name), sharp: true }))
        : drawnBy(this.entry.id, name, most).then((a) => { this.sizes.set(name, [a.width, a.height]); return { src: URL.createObjectURL(a.blob), sharp: a.w >= a.width }; });
      this.pictures.set(key, work);
      work.catch(() => this.pictures.delete(key));
      if (this.pictures.size > 12) {
        const old = this.pictures.keys().next().value;
        this.pictures.get(old).then(({ src }) => { if (src.startsWith("blob:") && !this.panes.some((p) => p.img.src === src)) URL.revokeObjectURL(src); }, () => {});
        this.pictures.delete(old);
      }
    }
    return this.pictures.get(key);
  }

  async to(index) {
    if (index < 0 || index >= this.files.length) return;
    this.now = index;
    this.reset();
    for (const old of this.strip.querySelectorAll("[aria-current]")) old.removeAttribute("aria-current");
    const row = this.strip.children[index];
    row?.setAttribute("aria-current", "true");
    row?.scrollIntoView({ block: "nearest", inline: "center", behavior: this.playing ? "smooth" : "instant" });
    this.told(this.name);
    const [first, second] = this.panes;
    const other = this.files[(index + 1) % this.files.length][0];
    try { await Promise.all([first.show(this.name), second?.show(other)]); } catch (e) {
      this.say(explain(e));
      return;
    }
    // The next one is ready before it is wanted.
    for (const by of [1, -1]) { const next = this.files[index + by]; if (next && !this.comparing) this.picture(next[0]).then(({ src }) => { new Image().src = src; }, () => {}); }
  }
  async step(by, round = false) {
    const n = this.files.length;
    const to = this.now + by;
    if (to < 0 || to >= n) { if (!round && !this.playing) return this.say(t(to < 0 ? "mediaFirst" : "mediaLast")); return this.to((to + n) % n); }
    return this.to(to);
  }

  /* ---------- size and place ---------- */

  reset() { [this.zoom, this.x, this.y, this.turned] = [1, 0, 0, 0]; this.place(); }
  place() {
    const lies = this.zoom > 1.001;
    this.view.classList.toggle("large", lies);
    for (const pane of this.panes) pane.place();
  }
  /** `at` is the point that stays where it is. */
  scale(zoom, at = null) {
    const [pane] = this.panes;
    if (!pane.real) return;
    const real = 1 / devicePixelRatio / pane.fit;
    zoom = Math.min(Math.max(8, real * 8), Math.max(Math.min(1, real), zoom));
    if (Math.abs(zoom - 1) < 0.03) zoom = 1;
    if (at) {
      const target = this.panes.find((p) => p.box === at.target?.closest?.(".pane")) ?? pane;
      const box = target.box.getBoundingClientRect();
      const [w, h] = pane.real.map((n) => n * pane.fit);
      const [dx, dy] = [at.clientX - box.left - box.width / 2, at.clientY - box.top - box.height / 2];
      this.x += dx / w * (1 / zoom - 1 / this.zoom);
      this.y += dy / h * (1 / zoom - 1 / this.zoom);
    }
    this.zoom = zoom;
    if (zoom <= 1) [this.x, this.y] = [0, 0];
    this.hold();
    this.say(`${Math.round(zoom / real * 100)} %`);
  }
  /** Not further than its edge. */
  hold() {
    const [pane] = this.panes;
    const { clientWidth, clientHeight } = pane.box;
    const [w, h] = pane.real.map((n) => n * pane.fit * this.zoom);
    const lying = this.turned % 180 !== 0;
    const [aw, ah] = lying ? [h, w] : [w, h];
    const [mx, my] = [Math.max(0, (aw - clientWidth) / 2), Math.max(0, (ah - clientHeight) / 2)];
    this.x = Math.min(mx, Math.max(-mx, this.x * w)) / w;
    this.y = Math.min(my, Math.max(-my, this.y * h)) / h;
    this.place();
  }
  move(dx, dy) {
    const [pane] = this.panes;
    if (!pane.real) return;
    const [w, h] = pane.real.map((n) => n * pane.fit * this.zoom);
    this.x += dx / w;
    this.y += dy / h;
    this.hold();
  }
  larger(by, at) { this.scale(this.zoom * STEP ** by, at); }
  /** All of it, or one dot of the photo for one dot of the screen. */
  real(at) { const [pane] = this.panes; if (pane.real) this.scale(this.zoom === 1 ? 1 / devicePixelRatio / pane.fit === 1 ? 2 : 1 / devicePixelRatio / pane.fit : 1, at); }
  rotate(by) { this.turned = (this.turned + by + 360) % 360; [this.zoom, this.x, this.y] = [1, 0, 0]; this.place(); }

  hands() {
    let last = null;
    this.view.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, .crop, .editor")) return;
      last = [e.clientX, e.clientY];
      if (this.zoom > 1) this.view.setPointerCapture(e.pointerId);
    });
    this.view.addEventListener("pointermove", (e) => {
      if (!last || !(e.buttons & 1) || this.zoom <= 1) return;
      this.view.classList.add("moving");
      this.move(e.clientX - last[0], e.clientY - last[1]);
      last = [e.clientX, e.clientY];
    });
    for (const event of ["pointerup", "pointercancel"]) this.view.addEventListener(event, () => { last = null; this.view.classList.remove("moving"); });
    this.view.addEventListener("dblclick", (e) => { if (!e.target.closest("button, .editor")) this.real(e); });
    let rolled = 0;
    let rest;
    this.view.addEventListener("wheel", (e) => {
      if (this.editing) return;
      e.preventDefault();
      // Two fingers that spread arrive as a wheel with Control.
      if (e.ctrlKey || e.metaKey) return this.scale(this.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.003)), e);
      if (this.zoom > 1) return this.move(-e.deltaX, -e.deltaY);
      clearTimeout(rest);
      rest = setTimeout(() => { rolled = 0; }, 160);
      if (rolled === Infinity) return;
      rolled += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(rolled) < 40) return;
      const by = Math.sign(rolled);
      rolled = Infinity;
      this.step(by);
    }, { passive: false });
  }

  /* ---------- slides and pairs ---------- */

  play() {
    this.compare(false);
    this.playing = setInterval(() => { if (this.panes[0].box.dataset.state !== "loading") this.step(1, true); }, this.pause * 1000);
    this.view.classList.add("slides");
  }
  stop() { clearInterval(this.playing); this.playing = null; this.view.classList.remove("slides"); }
  toggle() { if (this.playing) this.stop(); else this.play(); return Boolean(this.playing); }

  compare(on = !this.comparing) {
    if (on === this.comparing || on && this.files.length < 2) return this.comparing;
    this.stop();
    if (on) { const pane = new Pane(this); this.panes.push(pane); this.view.append(pane.box); } else this.panes.pop().box.remove();
    this.view.classList.toggle("two", on);
    this.reset();
    this.to(this.now);
    return on;
  }
}

/* ---------- what the camera wrote ---------- */

const locale = chrome.i18n.getUILanguage();
const n = (x, digits = 1) => x.toLocaleString(locale, { maximumFractionDigits: digits });
/** "2024:05:01 12:30:00", as cameras write it. */
function dateOf(text) {
  const m = /^(\d{4}):(\d\d):(\d\d)[ T](\d\d):(\d\d)/.exec(text ?? "");
  return m && new Date(m[1], m[2] - 1, m[3], m[4], m[5]).toLocaleString(locale, { dateStyle: "long", timeStyle: "short" });
}
export function drawNotes(box, [name, , size, changed], { type, width, height, count, notes = {} }) {
  const camera = [notes.maker && !notes.camera?.toLowerCase().startsWith(notes.maker.split(" ")[0].toLowerCase()) ? notes.maker : null, notes.camera].filter(Boolean).join(" ");
  const time = notes.exposure ? (notes.exposure < 0.4 ? `1/${Math.round(1 / notes.exposure)}` : n(notes.exposure)) : null;
  const shot = [notes.aperture && `ƒ/${n(notes.aperture)}`, time && t("mediaSeconds", time), notes.iso && `ISO ${notes.iso}`, notes.focal && t("mediaMillimeters", n(notes.focal, 0))].filter(Boolean).join("   ");
  const place = Number.isFinite(notes.lat) && Number.isFinite(notes.lon) ? `${notes.lat.toFixed(5)}, ${notes.lon.toFixed(5)}` : null;
  const rows = [
    ["mediaDate", dateOf(notes.date) ?? new Date(changed).toLocaleString(locale, { dateStyle: "long", timeStyle: "short" })],
    ["mediaCamera", camera], ["mediaLens", notes.lens], ["mediaShot", shot], ["mediaBias", notes.bias && `${notes.bias > 0 ? "+" : ""}${n(notes.bias)} EV`],
    ["mediaSize", `${width} × ${height}${width * height > 1e6 ? `, ${t("mediaMegapixels", n(width * height / 1e6))}` : ""}`],
    ["mediaFile", `${name.split(".").pop().toUpperCase()}, ${bytesOf(size)}${notes.depth ? `, ${t("mediaBits", notes.depth)}` : ""}`],
    ["mediaColors", notes.space], ["mediaPictures", count > 1 && String(count)], ["mediaAuthor", notes.author], ["mediaWords", notes.words], ["mediaProgram", notes.program],
  ];
  box.replaceChildren(el("h2", { class: "ellipsis", title: name }, name), el("dl", {}, ...rows.filter(([, value]) => value).flatMap(([label, value]) => [el("dt", {}, t(label)), el("dd", {}, value)]),
    ...(place ? [el("dt", {}, t("mediaWhere")), el("dd", {}, el("button", { class: "link", title: t("copyText"), onclick: attempt(async () => { await navigator.clipboard.writeText(place); toast(t("copiedText")); }) }, place))] : [])));
  box.dataset.type = type;
}
