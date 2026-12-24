/**
 * Makes the pictures of the planetarium, `extension/lib/sky/planets/`, from the maps of Solar System Scope.
 * Run it with `node tools/planets.mjs`, or with a folder that holds the files already. They have to be the very same ones.
 * It needs `cwebp` (`brew install webp`).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const FROM = "https://www.solarsystemscope.com/textures/download/";
const FILES = {
  "2k_sun.jpg": ["ff0f076ba65e03b5ab518451bc96699325be38e3ccbdd5869ee1c00f3a0c8816", "Sun"],
  "2k_mercury.jpg": ["5a5c80607f643496bac9a631e71957def35ed788895f18b678ac849c2b38e48a", "Mercury"],
  "2k_venus_atmosphere.jpg": ["225012ad4911730605c4e189ca2a3bf674fce50cc48aab4102b936b47d6991ac", "Venus"],
  "2k_earth_daymap.jpg": ["767ee1dc6eb3802699bfccf6f264880f8acd0b80de3191cd24984fe279b07b7c", "Earth"],
  "2k_earth_nightmap.jpg": ["c16fd1bc096ab91a5c5265c6ff9847c43f489f2e2ee790ccdbcbd03251cf3a5a", "Earth-night"],
  "2k_earth_clouds.jpg": ["fffd7f68d41b37274822150e54a6ef605af1d3ec35624d9f628c3b896bfa42ed", "Earth-clouds"],
  "2k_moon.jpg": ["2764ba6535ea0481a062846ee033cc7a909dae05b31a8fd13f3e98f3a7fd92bd", "Moon"],
  "2k_mars.jpg": ["2d187f3e77a98eaa8cea5f4cc722f633c122ef170b9e94ace6b5fb6cbc3f8e01", "Mars"],
  "2k_jupiter.jpg": ["b0f04d005350252636b0e3396fc592548cbd9e9126b269d32d5c6abd4b0e4f2b", "Jupiter"],
  "2k_saturn.jpg": ["54a900ca9bf7ab62e70f862852759abdf342e6d6436a95a2fe9ebdb6bcd3bbac", "Saturn"],
  "2k_uranus.jpg": ["d15239d46f82d3ea13d2b260b5b29b2a382f42f2916dae0694d0387b1204a09d", "Uranus"],
  "2k_neptune.jpg": ["cb42ea82709741d28b0af44d8b283cbc6dbd0c521a7f0e1e1e010ade00977df6", "Neptune"],
  "2k_saturn_ring_alpha.png": ["4b0644b2f3ef259fd0bfaedd9dc52f9e7d9738f65f50363e8c4dd19f650d7334", "Saturn-rings"],
};
const folder = process.argv[2];
const out = resolve(import.meta.dirname, "../extension/lib/sky/planets");
const work = mkdtempSync(join(tmpdir(), "planets-"));
mkdirSync(out, { recursive: true });
try {
  for (const [name, [sum, body]] of Object.entries(FILES)) {
    const bytes = folder ? readFileSync(join(folder, name)) : Buffer.from(await (await fetch(FROM + name)).arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== sum) throw new Error(`${name} is not the file that was checked`);
    const file = join(work, name);
    writeFileSync(file, bytes);
    if (name.endsWith(".png")) copyFileSync(file, join(out, `${body}.png`)); // small already
    else execFileSync("cwebp", ["-quiet", "-q", "80", "-m", "6", "-sharp_yuv", "-metadata", "none", file, "-o", join(out, `${body}.webp`)]);
  }
} finally { rmSync(work, { recursive: true }); }
writeFileSync(join(out, "LICENSE.txt"), `Maps of the sun, the planets, the moon and Saturn's rings by Solar System Scope (INOVE),
https://www.solarsystemscope.com/textures/, based on elevation and imagery data of NASA.

Distributed under Creative Commons Attribution 4.0 International, https://creativecommons.org/licenses/by/4.0/.
Changed for fnq: the maps were made smaller as WebP and renamed. The picture of the rings is as it was.
`);
