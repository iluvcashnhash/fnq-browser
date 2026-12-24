/**
 * Makes the catalog of the planetarium, `extension/lib/sky/stars.json` and `milky-way.png`, from the data of d3-celestial.
 * Run it with `node tools/stars.mjs`, or with a folder that holds the files already. They have to be the very same ones.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";

const FROM = "https://raw.githubusercontent.com/ofrohn/d3-celestial/7e720a3de062059d4c5400a379146a601d9010e0/";
const FILES = {
  "data/stars.6.json": "0297b8fa3adfbce1dc26566f61c4abcc1df4f29c6a28729ca06b56d1c6d25602",
  "data/starnames.json": "19c84bc885f8a97c3b8e1f6a380084c575a9758dedfe35256e911a823ec3a695",
  "data/constellations.json": "ab4ae692027cbc042c0d6791a84456a65eb7c55656107fd00c58ff6e55d4d8b2",
  "data/constellations.lines.json": "294f66bef5d5cf50b1e17f16d2efa1d97a15131612c68dd935adef6e7373e13c",
  "data/mw.json": "aee221a7a0e879418e685de00c3e68fbdfac5667c0a8aab74929ef9cf4aab4fb",
  LICENSE: "a8c79239001ad4bea243d1796b85084e1fc39309c5c5a663930a1b46320254c6",
};
const folder = process.argv[2];
const out = resolve(import.meta.dirname, "../extension/lib/sky");
const [stars, names, constellations, lines, glow, license] = await Promise.all(Object.entries(FILES).map(async ([path, sum]) => {
  const body = folder ? readFileSync(join(folder, path.split("/").at(-1))) : Buffer.from(await (await fetch(FROM + path)).arrayBuffer());
  if (createHash("sha256").update(body).digest("hex") !== sum) throw new Error(`${path} is not the file that was checked`);
  return path.endsWith(".json") ? JSON.parse(body) : body;
}));

const angle = (degrees) => Number(((degrees + 360) % 360).toFixed(3));
const text = (s) => s.replace(/\s+/g, " ").trim();
const point = ([ra, dec]) => [angle(ra), Number(dec.toFixed(3))];

/* ---------- stars and constellations ---------- */

/** Names that the data has wrong: it gives this star the name of another one. */
const RIGHT = { Chertan: "Чертан" };

const bright = stars.features.toSorted((a, b) => a.properties.mag - b.properties.mag);
const catalog = {
  // Right ascension and declination of the year 2000 in degrees, magnitude, color B−V. The brightest come first.
  stars: bright.flatMap(({ geometry, properties: p }) => [...point(geometry.coordinates), Number(p.mag), Number(p.bv) || 0]),
  // Number of the star: name in English, name in Russian.
  names: Object.fromEntries(bright.flatMap(({ id }, i) => { const n = names[id]; return n?.name && n.ru ? [[i, [text(n.name), RIGHT[n.name] ?? text(n.ru)]]] : []; })),
  constellations: constellations.features.filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i).map(({ id, geometry, properties: p }) => ({
    id, en: text(p.name), ru: text(p.ru), rank: Number(p.rank), at: point(geometry.coordinates),
    lines: lines.features.filter((l) => l.id === id).flatMap((l) => l.geometry.coordinates.map((line) => line.flatMap(point))),
  })),
};
if (catalog.constellations.length !== 88 || catalog.constellations.some((c) => !c.lines.length)) throw new Error("not 88 constellations with lines");
writeFileSync(join(out, "stars.json"), `${JSON.stringify(catalog)}\n`);

/* ---------- the Milky Way ---------- */

// A picture of the whole sky: from left to right the right ascension from 0° to 360°, the north pole on top.
const [WIDTH, HEIGHT] = [1024, 512];
const light = new Float32Array(WIDTH * HEIGHT);
for (const { geometry } of glow.features) {
  // Going down from the north pole, which is outside, every edge that is crossed leads in or out.
  const crossings = Array.from({ length: WIDTH }, () => []);
  for (const ring of geometry.coordinates.flat()) {
    for (let i = 1; i < ring.length; i++) {
      const [[a, from], [b, to]] = [ring[i - 1], ring[i]];
      const wide = ((b - a + 540) % 360) - 180;
      if (!wide) continue;
      const [left, right] = wide > 0 ? [a, a + wide] : [a + wide, a];
      const column = (ra) => (ra / 360) * WIDTH - 0.5;
      for (let x = Math.ceil(column(left)); x < column(right); x++) {
        const share = ((x + 0.5) / WIDTH * 360 - a) / wide;
        crossings[((x % WIDTH) + WIDTH) % WIDTH].push(from + (to - from) * share);
      }
    }
  }
  for (const [x, list] of crossings.entries()) {
    if (list.length % 2) throw new Error("an outline is open");
    for (let y = 0; y < HEIGHT; y++) {
      const dec = 90 - (y + 0.5) / HEIGHT * 180;
      if (list.filter((at) => at > dec).length % 2) light[y * WIDTH + x] += 1 / glow.features.length;
    }
  }
}
/** Five hard steps become a soft glow. Close to the poles a degree of right ascension is short, so the blur is wider there. */
function soft(from, across) {
  const to = new Float32Array(from.length);
  for (let y = 0; y < HEIGHT; y++) {
    const reach = across ? Math.min(WIDTH / 4, Math.round(5 / Math.max(0.02, Math.sin((y + 0.5) / HEIGHT * Math.PI)))) : 5;
    for (let x = 0; x < WIDTH; x++) {
      let sum = 0;
      for (let d = -reach; d <= reach; d++) sum += across ? from[y * WIDTH + ((x + d + WIDTH) % WIDTH)] : from[Math.min(HEIGHT - 1, Math.max(0, y + d)) * WIDTH + x];
      to[y * WIDTH + x] = sum / (2 * reach + 1);
    }
  }
  return to;
}
let picture = light;
for (let i = 0; i < 2; i++) picture = soft(soft(picture, true), false);

function png(width, height, gray) {
  const chunk = (kind, body) => {
    const all = Buffer.concat([Buffer.from(kind), body]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(all));
    return Buffer.concat([size, all, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  // Each row says how much it differs from the one above it. That packs a soft picture well.
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (width + 1)] = 2;
    for (let x = 0; x < width; x++) rows[y * (width + 1) + x + 1] = gray[y * width + x] - (y ? gray[(y - 1) * width + x] : 0);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
writeFileSync(join(out, "milky-way.png"), png(WIDTH, HEIGHT, Uint8Array.from(picture, (v) => Math.round(v * 255))));
writeFileSync(join(out, "LICENSE-stars.txt"), `stars.json and milky-way.png are made by tools/stars.mjs from the data of d3-celestial, https://github.com/ofrohn/d3-celestial\n\n${license}`);
console.log(`${bright.length} stars, ${Object.keys(catalog.names).length} names, ${catalog.constellations.length} constellations`);
