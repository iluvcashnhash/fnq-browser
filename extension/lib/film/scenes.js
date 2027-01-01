/**
 * The scenes of the film that are played by hand, in order. `film` knows the time, the pointer and whether the scene
 * is done. A scene may have `start`, `down`, `up`, `key` for those without a pointer, and `draw(time, passed)`.
 */
import { PLACES } from "../mask/data.js";
import { MAC } from "../system.js";
import { el, t } from "../ui.js";
import { box, c, clamp, dot, ink, LILAC, mix, names, out, page, ring, shining, sky, smooth, star, STEP, TURN, words } from "./night.js";

const $ = (s) => document.querySelector(s);
const REACH = 190; // so far can the star be pulled

/** The dark goes away where the star lands. */
const dark = (film) => ({
  start() { this.does = "waits"; this.at = this.home(); this.angle = 0; },
  home: () => [page.width / 2, page.height * .4],
  down() { if (this.does === "waits" && Math.hypot(film.pointer[0] - this.at[0], film.pointer[1] - this.at[1]) < 130) this.does = "pulled"; },
  up() {
    if (this.does !== "pulled") return;
    const [x, y] = this.home();
    let way = [x - this.at[0], y - this.at[1]], far = Math.hypot(...way);
    // Only a click: it flies anyway.
    if (far < 14) [way, far] = [[1, -.75], 1.25];
    this.fly(way[0] / far, way[1] / far);
  },
  key() { if (this.does === "waits") this.fly(.8, -.6); },
  fly(x, y) {
    let far = Infinity;
    for (const [way, from, size] of [[x, this.at[0], page.width], [y, this.at[1], page.height]]) {
      if (way > 0) far = Math.min(far, (size * .88 - from) / way);
      if (way < 0) far = Math.min(far, (size * .12 - from) / way);
    }
    Object.assign(this, { does: "flies", since: film.now, from: this.at, to: [this.at[0] + x * far, this.at[1] + y * far] });
  },
  /** How much of the night is there already. */
  light() { return this.does === "lands" ? smooth(0, 1.1, film.now - this.since) : 0; },
  draw(time, passed) {
    const home = this.home(), { now } = film;
    if (this.does === "waits") { this.at = home; this.angle += passed * .25; }
    if (this.does === "pulled") {
      const x = film.pointer[0] - home[0], y = film.pointer[1] - home[1], far = Math.hypot(x, y) || 1, pull = REACH * (1 - Math.exp(-far / REACH));
      this.at = [home[0] + x / far * pull, home[1] + y / far * pull];
      this.angle += passed * pull * .03;
      for (let i = 1; i < 9; i++) dot(home[0] - x / far * i * 26, home[1] - y / far * i * 26, 2.2, ink(.5 * (1 - i / 9) * pull / REACH));
    }
    if (this.does === "flies") {
      const share = (now - this.since) / .5;
      this.angle += passed * 22;
      this.at = [mix(this.from[0], this.to[0], out(share, 2)), mix(this.from[1], this.to[1], out(share, 2))];
      if (share >= 1) Object.assign(this, { does: "lands", since: now });
    }
    const [x, y] = this.at;
    if (this.does !== "lands") {
      sky(now, { lit: (a, b) => .03 + .75 * Math.exp(-((Math.hypot(a - x, b - y) / 150) ** 2)) });
      if (this.does === "flies") { c.strokeStyle = ink(.4); c.lineWidth = 3; c.beginPath(); c.moveTo(...this.from); c.lineTo(x, y); c.stroke(); }
      return shining(x, y, this.does === "flies" ? 40 : 46 + 1.6 * Math.sin(time * 1.7), this.angle);
    }
    const since = now - this.since, wave = since * Math.max(page.width, page.height) * .75;
    sky(now, { lit: (a, b) => { const far = Math.hypot(a - x, b - y); return far < wave ? 1 + 1.4 * Math.exp(-(wave - far) / 90) : .03; } });
    if (since < 1.4) ring(x, y, wave, .6 * (1 - since / 1.4) ** 2);
    shining(x, y, mix(46, 3, out(since * 2)), this.angle);
    if (since > 1.2) film.finish();
  },
});

const night = (film) => ({ draw(time, passed) { sky(film.now); names(film.now, passed, film.pointer); } });

/** Tabs run about until somebody gathers them. */
const FOLDERS = [["filmFolderStudy", "#8ea2ff"], ["filmFolderWork", "#5fd0a8"], ["filmFolderTrip", "#ffb36b"]];
const gather = (film) => ({
  start() {
    this.share = 0;
    this.tabs = Array.from({ length: 15 }, (_, i) => ({ folder: i % 3, row: Math.floor(i / 3), x: .36 + .6 * Math.random(), y: .08 + .78 * Math.random(), own: Math.random() * 9, tilt: (Math.random() - .5) * .5, wide: 86 + Math.random() * 44 }));
  },
  draw(time, passed) {
    sky(film.now, { dim: .45 });
    this.share = clamp(this.share + (film.done ? 1 : film.held ? .8 : -1.4) * passed);
    const come = smooth(0, 1, this.share), wide = Math.min(176, page.width * .16), top = page.height * .3;
    const left = (i) => page.width * .5 + i * (wide + 18), shake = film.held && !film.done && !film.still ? this.share * 2.4 : 0;
    c.globalAlpha = come;
    for (const [i, [name, color]] of FOLDERS.entries()) {
      box(left(i), top, wide, 212, 20, "#151930", `${color}88`, 1.2);
      words(t(name), left(i) + 16, top + 29, color, "600 15px system-ui");
    }
    c.globalAlpha = 1;
    for (const tab of this.tabs) {
      const x = tab.x * page.width + Math.sin(time * .5 + tab.own) * 42, y = tab.y * page.height + Math.cos(time * .43 + tab.own * 2) * 34;
      const wider = mix(tab.wide, wide - 24, come), jump = () => (Math.random() - .5) * shake;
      c.save();
      c.translate(mix(x, left(tab.folder) + wide / 2, come) + jump(), mix(y, top + 58 + tab.row * 30, come) + jump());
      c.rotate((tab.tilt + Math.sin(time * .6 + tab.own) * .12) * (1 - come));
      box(-wider / 2, -12.5, wider, 25, 8, "#1c2140", "#39417088");
      box(-wider / 2 + 7, -5, 10, 10, 3, FOLDERS[tab.folder][1]);
      box(-wider / 2 + 24, -3, wider - 38, 6, 3, "#9ba2c655");
      c.restore();
    }
    if (film.pointer && !film.done) {
      ring(...film.pointer, 26, .25, 2);
      if (this.share > 0) ring(...film.pointer, 26, .95, 2, -TURN / 4, -TURN / 4 + TURN * this.share);
    }
    if (this.share >= 1) film.finish();
  },
});

/** A sentence of a page flies to the board. */
const thought = (film) => ({
  start() {
    $("#board .new")?.remove();
    $("#wire").replaceChildren();
    $("#quote").onclick = () => this.keep();
  },
  key() { this.keep(); },
  keep() {
    if (film.done || $("#board .new")) return;
    const board = $("#board"), from = $("#quote").getBoundingClientRect();
    const note = el("div", { class: "note new" }, t("filmArticleQuote"), el("small", {}, t("filmArticle")));
    board.append(note);
    const to = note.getBoundingClientRect(), x = from.left - to.left, y = from.top - to.top;
    const lands = () => { this.tie(board); film.finish(); };
    if (film.still) return lands();
    note.animate([{ transform: `translate(${x}px, ${y}px)`, opacity: .2 }, { transform: `translate(${x * .55}px, ${y * .55 - 70}px) rotate(-5deg) scale(1.06)`, opacity: 1, offset: .45 }, { transform: "none" }],
      { duration: 900, easing: "cubic-bezier(.4, 0, .15, 1)" }).onfinish = lands;
  },
  tie(board) {
    const [one, two, mine] = [...board.querySelectorAll(".note")].map((n) => n.getBoundingClientRect());
    const end = (r, low) => [r.left + r.width / 2, low ? r.bottom : r.top];
    for (const [a, b] of [[end(one, true), end(mine)], [end(mine, true), end(two)]]) {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      line.setAttribute("pathLength", "1");
      line.setAttribute("d", `M${a} C${a[0]} ${mix(a[1], b[1], .6)} ${b[0]} ${mix(a[1], b[1], .4)} ${b}`);
      $("#wire").append(line);
    }
  },
  draw() { sky(film.now, { dim: .3 }); },
});

/** What every site sees without asking, and what it sees of a mask. Nothing of this leaves the page. */
function faces() {
  const language = chrome.i18n.getUILanguage(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const spoken = (tag) => new Intl.DisplayNames(language, { type: "language" }).of(tag.split("-")[0]);
  const other = PLACES.find((p) => p.id === (zone === "Europe/Berlin" ? "new-york" : "berlin"));
  // "Germany", where the browser has such a name, and not the English city of the zone.
  const where = (timeZone) => new Intl.DateTimeFormat(language, { timeZone, timeZoneName: "shortGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value;
  return [
    ["maskTime", where(zone), where(other.timezone)],
    ["maskLanguage", spoken(navigator.language), spoken(other.languages[0])],
    ["maskSystem", MAC ? "macOS" : navigator.userAgentData?.platform ?? "", MAC ? "Windows" : "macOS"],
    ["maskAddress", t("maskReal"), t("filmByVpn")],
  ];
}

/** Red dots come for the page, and the star puts them out. Where the browser has masks, somebody then puts one on. */
const ENOUGH = 12;
const watchers = (film) => ({
  start() {
    Object.assign(this, { dots: [], sparks: [], gone: 0, next: 0, alone: false, clean: null, worn: false });
    $("#face").hidden = true;
  },
  key() { if (this.clean === null) this.alone = true; else this.wear(); },
  /** The page is clean, and turns into what its owner knows all the same. */
  face() {
    const rows = faces();
    $("#face dl").replaceChildren(...rows.flatMap(([name, mine]) => [el("dt", {}, t(name)), el("dd", {}, mine)]));
    $("#face").hidden = $("#wear").disabled = false;
    $("#wear").onclick = () => this.wear(rows);
    film.say("filmFace", "filmFaceText");
  },
  wear(rows = faces()) {
    if (this.worn) return;
    this.worn = true;
    $("#wear").disabled = true;
    const values = [...$("#face").querySelectorAll("dd")];
    const turn = (node, i) => { node.textContent = rows[i][2]; node.classList.add("new"); };
    if (film.still) values.forEach(turn);
    else for (const [i, node] of values.entries()) {
      const way = { duration: 220, delay: i * 160, easing: "ease-in", fill: "both" };
      node.animate([{ transform: "none" }, { transform: "rotateX(90deg)" }], way).onfinish = ({ target }) => { target.cancel(); turn(node, i); node.animate([{ transform: "rotateX(-90deg)" }, { transform: "none" }], { duration: 260, easing: "ease-out" }); };
    }
    setTimeout(() => { if (film.scene === 4) film.finish(["filmWorn", "filmWornText"]); }, film.still ? 0 : 900);
  },
  draw(time, passed) {
    const { now } = film, { width, height } = page;
    sky(now, { dim: .4 });
    const wide = Math.min(330, width * .3), high = Math.min(400, height * .56), x = width * .7, y = height * .44, left = x - wide / 2, top = y - high / 2;
    box(left, top, wide, high, 20, "#151930", "#39417099");
    box(left + 24, top + 30, wide * .62, 15, 5, "#e8eaf7");
    for (let i = 0; i < 8; i++) box(left + 24, top + 72 + i * 30, wide * (.62 + .22 * Math.sin(i * 2.3)), 8, 4, "#9ba2c640");
    if (this.clean === null && time > this.next && this.dots.length < 16) {
      this.next = time + .16;
      const from = Math.random() * TURN;
      this.dots.push({ x: x + Math.cos(from) * width * .42, y: y + Math.sin(from) * height * .62, own: .7 + Math.random() * .6 });
    }
    const guard = film.pointer ?? [x + Math.cos(time * 2) * wide, y + Math.sin(time * 2) * high * .6];
    const wave = this.clean === null ? 0 : (now - this.clean) * width * .7;
    this.dots = this.dots.filter((d) => {
      const far = Math.hypot(x - d.x, y - d.y), speed = (far < wide * .62 ? 14 : 92) * d.own;
      d.x += (x - d.x) / far * speed * passed + Math.sin(time * 3 + d.own * 20) * .5;
      d.y += (y - d.y) / far * speed * passed;
      if (Math.hypot(d.x - guard[0], d.y - guard[1]) < 48 || this.alone || (this.clean !== null && far < wave)) {
        this.gone++;
        for (let i = 0; i < 7; i++) this.sparks.push({ x: d.x, y: d.y, way: Math.random() * TURN, since: now });
        return false;
      }
      dot(d.x, d.y, 5, "#ff8f86");
      c.strokeStyle = "#ff8f8640"; c.lineWidth = 1;
      c.beginPath(); c.arc(d.x, d.y, 10 + 2 * Math.sin(time * 5 + d.own * 9), 0, TURN); c.stroke();
      return true;
    });
    this.sparks = this.sparks.filter((s) => {
      const share = (now - s.since) / .5;
      if (share < 1) dot(s.x + Math.cos(s.way) * 46 * out(share), s.y + Math.sin(s.way) * 46 * out(share), 2.2 * (1 - share), ink((1 - share) ** 2));
      return share < 1;
    });
    if (this.clean !== null && wave < width * 1.4) ring(x, y, wave, .6 * (1 - wave / width / 1.4), 2);
    shining(...guard, 22, time * 2.4);
    if (this.gone >= ENOUGH && this.clean === null) {
      Object.assign(this, { alone: false, clean: now });
      if (film.masks) this.face(); else film.finish();
    }
  },
});

export const byHand = (film) => [dark, night, gather, thought, watchers].map((make) => make(film));

/** The star at the bottom: each scene lights one of its rays, and at the end it comes to the middle. */
export function gauge(film) {
  const rays = Array(6).fill(0);
  return (passed) => {
    const { width, height } = page, last = film.scene === 6 ? out((film.now - film.since) / 1.1) : 0;
    const at = { x: width / 2, y: mix(height - 46, height * .4, last), radius: mix(17, Math.min(width, height) * .15, last) };
    for (let i = 0; i < 6; i++) rays[i] += ((film.scene > i || (film.scene === i && film.done) ? 1 : 0) - rays[i]) * (1 - Math.exp(-passed * 5));
    c.fillStyle = ink(.16); star(at.x, at.y, at.radius, last * STEP * 2);
    c.fillStyle = "#fff"; star(at.x, at.y, at.radius, last * STEP * 2, rays);
    const share = (film.now - film.since - 1.05) / 1.2;
    if (last > .98 && share > 0 && share < 1) ring(at.x, at.y, at.radius * (1 + 4 * out(share)), .7 * (1 - share) ** 2);
    return at;
  };
}

/** The star flies up to its place in the strip of tabs, and the sky after it. `share` goes from 0 to 1. */
export function away(film, share, from) {
  const go = share < .5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;
  const x = mix(from.x, 90, go), y = mix(from.y, -30, go) - Math.sin(go * Math.PI) * page.height * .05;
  sky(film.now, { dim: 1 - share ** 2, zoom: 1 + share ** 2 * 1.5, streak: Math.sin(share * Math.PI) * .16, x, y });
  c.fillStyle = "#fff";
  star(x, y, mix(from.radius, 8.6, go), go * STEP * 3 + STEP * 2);
}

/** What moves in flies as sparks from the list to the star. */
export function sparks(since, from) {
  const { width, height } = page;
  for (let i = 0; i < 70; i++) {
    const share = (since - i * .018) / .8;
    if (share <= 0 || share >= 1) continue;
    const go = smooth(0, 1, share), x = from.left + from.width * ((i * .618) % 1), y = from.top + from.height * ((i * .37) % .8);
    dot(mix(x, width / 2, go) + Math.sin(share * 6 + i) * 26 * (1 - share), mix(y, height - 46, go), 2.4, ink(Math.sin(share * Math.PI), i % 3 ? undefined : LILAC));
  }
}
