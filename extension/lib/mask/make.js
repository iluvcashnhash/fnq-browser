/** Makes masks and says what is wrong with one. The engine checks every field again and trusts nothing of this. */
import { COLORS, MACHINES, PLACES, READY } from "./data.js";

export const OSES = ["windows", "macos", "linux"];
const GPU = { windows: /Direct3D11/, macos: /Metal/, linux: /OpenGL/ };
const MEMORY = [4, 8, 16, 32];

const pick = (all, random) => all[Math.floor(random() * all.length)];
function weighed(all, random) {
  let left = random() * all.reduce((sum, one) => sum + one.often, 0);
  return all.find((one) => (left -= one.often) < 0) ?? all.at(-1);
}

/**
 * The pictures and sizes of a page show how fine the screen is, so only screens as fine as the real one are believable.
 * Among these, one that the window fits into is taken if there is any.
 */
function screenOf(machine, { dpr, width, height }, random) {
  const fine = machine.screens.filter(([, , d]) => d === dpr);
  const wide = fine.filter(([w, h]) => w >= width && h >= height);
  const from = wide.length ? wide : fine.length ? fine : machine.screens;
  const [w, h] = pick(from, random);
  return { width: w, height: h, taskbar: machine.taskbar };
}

/** `real` is what this computer has: `{ chrome, dpr, width, height }`, where the last two are the size of the window. */
function build({ place, machine, real, random, far = 0 }) {
  // A few kilometres aside: nobody stands exactly in the middle of a city, and not everybody in the same spot.
  const aside = () => (random() - .5) * far;
  const round = (n) => Math.round(n * 1e5) / 1e5;
  return {
    v: 1, timezone: place.timezone, languages: [...place.languages], os: machine.os, osVersion: pick(machine.versions, random), chrome: real.chrome,
    screen: screenOf(machine, real, random), cores: pick(machine.cores, random), memory: pick(machine.memory, random), gpu: { ...machine.gpu },
    location: { latitude: round(place.latitude + aside()), longitude: round(place.longitude + aside()), accuracy: 20 + Math.floor(random() * 60) }, proxy: null,
  };
}
const id = () => `m-${crypto.randomUUID()}`;
const nameOf = (place, language) => place.name[language?.startsWith("ru") ? 1 : 0];

/** A new believable person. `country` keeps them where the network comes out. */
export function makeRandom(real, { language, country = null, random = Math.random } = {}) {
  const near = PLACES.filter((p) => p.country === country);
  const place = pick(near.length ? near : PLACES, random);
  const able = MACHINES.filter((m) => m.screens.some(([, , d]) => d === real.dpr));
  const machine = weighed(able.length ? able : MACHINES, random);
  return { ...build({ place, machine, real, random, far: .08 }), id: id(), temporary: true, name: nameOf(place, language), color: pick(COLORS, random) };
}

export const ready = (real, { language, random = Math.random } = {}) => READY.map(([city, machine], n) => {
  const place = PLACES.find((p) => p.id === city);
  return { ...build({ place, machine: MACHINES[machine], real, random }), id: id(), temporary: false, name: nameOf(place, language), color: COLORS[n % COLORS.length] };
});

const among = (low, high) => (n) => typeof n === "number" && n >= low && n <= high;
const whole = (low, high) => (n) => Number.isInteger(n) && n >= low && n <= high;
const zone = (name) => { try { return typeof name === "string" && name.includes("/") && Boolean(new Intl.DateTimeFormat("en", { timeZone: name })); } catch { return false; } };
const language = (tag) => { try { return typeof tag === "string" && Intl.getCanonicalLocales(tag)[0] === tag; } catch { return false; } };
const plain = (text, most) => typeof text === "string" && text.length > 0 && text.length <= most && /^[\x20-\x7e]+$/.test(text);

/** The names of the fields that are wrong. Empty if the mask can be worn. */
export function wrong(mask) {
  const { screen: s, location: at, gpu } = mask;
  const good = {
    v: mask.v === 1, id: /^m-[0-9a-f-]{8,40}$/.test(mask.id), name: typeof mask.name === "string" && mask.name.trim().length > 0 && mask.name.length <= 60,
    color: /^#[0-9a-f]{6}$/.test(mask.color), timezone: zone(mask.timezone),
    languages: Array.isArray(mask.languages) && whole(1, 8)(mask.languages.length) && mask.languages.every(language),
    os: OSES.includes(mask.os), osVersion: /^\d{1,3}(\.\d{1,3}){2}$/.test(mask.osVersion), chrome: whole(100, 999)(mask.chrome),
    screen: Boolean(s) && whole(800, 7680)(s.width) && whole(600, 4320)(s.height) && whole(0, 200)(s.taskbar),
    cores: whole(1, 128)(mask.cores), memory: MEMORY.includes(mask.memory), gpu: Boolean(gpu) && plain(gpu.vendor, 100) && plain(gpu.renderer, 200),
    location: at === null || (Boolean(at) && among(-90, 90)(at.latitude) && among(-180, 180)(at.longitude) && among(1, 100_000)(at.accuracy)),
    proxy: mask.proxy === null || /^(socks5|http|https):\/\/[A-Za-z0-9.-]{1,253}:\d{1,5}$/.test(mask.proxy),
  };
  return Object.keys(good).filter((field) => !good[field]);
}

/** What a site could find odd in a mask that somebody has changed by hand. Each word is a hint, not a ban. */
export function odd(mask, { chrome, dpr } = {}) {
  const hints = [];
  const machine = MACHINES.find((m) => m.gpu.renderer === mask.gpu.renderer);
  if (!GPU[mask.os].test(mask.gpu.renderer)) hints.push("gpu");
  if (machine && !machine.cores.includes(mask.cores)) hints.push("cores");
  if (machine && dpr && !machine.screens.some(([w, h, d]) => w === mask.screen.width && h === mask.screen.height && d === dpr)) hints.push("screen");
  // Sites try what a browser can do, and a newer or older one can do other things.
  if (chrome && mask.chrome !== chrome) hints.push("chrome");
  const same = PLACES.filter((p) => p.timezone === mask.timezone);
  if (same.length && !same.some((p) => p.languages[0].split("-")[0] === mask.languages[0].split("-")[0])) hints.push("languages");
  // The sun crosses fifteen degrees in an hour. Borders make zones crooked, so only what is far off counts.
  if (mask.location) {
    const hours = offset(mask.timezone) - mask.location.longitude / 15;
    if (Math.abs(hours) > 3.5) hints.push("location");
  }
  return hints;
}
/** Hours from UTC in January, without summer time north of the equator. */
function offset(timeZone) {
  const at = new Date(Date.UTC(2027, 0, 15, 12));
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  return (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - at) / 3_600_000;
}
