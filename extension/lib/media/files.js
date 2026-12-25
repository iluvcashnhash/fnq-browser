/** What the player, the shelf and the photos share: names of files, reading them through the host, and words for times. */
import { host, t } from "../ui.js";
import { mediaUrl } from "../web.js";

export const VIDEO = /\.(mp4|m4v|mov|qt|webm|mkv|mk3d|avi|divx|wmv|asf|flv|f4v|ts|m2ts|mts|mpe?g|mpe|m2v|vob|3gp|3g2|ogv|rm|rmvb|mxf)$/i;
export const AUDIO = /\.(mp3|m4a|m4b|m4r|aac|flac|wave?|aiff?|aifc|og[ga]|opus|wma|ape|wv|tta|mpc|e?ac3|dts|mka|caf|au|w64|amr|awb|mp[12]|dsf|dff|weba|ra)$/i;
export const PHOTO = /\.(jpe?g|jpe|jfif|png|gif|webp|avif|hei[cf]|hif|tiff?|bmp|ico|icns|jxl|jp2|j2k|psd|tga|exr|hdr|dng|cr[23]|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|raw|rwl|3fr|fff|iiq|mrw|erf|gpr|x3f)$/i;
export const SHEET = /\.(srt|vtt|ass|ssa|lrc)$/i;
export const isMedia = (name) => VIDEO.test(name) || AUDIO.test(name) || PHOTO.test(name);
/** What the browser itself shows as a picture. Everything else is read by macOS first. */
export const SHOWN = /\.(jpe?g|jpe|jfif|png|gif|webp|avif|bmp|ico)$/i;

const TYPES = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", qt: "video/mp4", "3gp": "video/mp4", "3g2": "video/mp4", webm: "video/webm", mkv: "video/webm", mk3d: "video/webm", mka: "audio/webm", weba: "audio/webm", ogv: "video/ogg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", m4b: "audio/mp4", m4r: "audio/mp4", aac: "audio/aac", flac: "audio/flac", wav: "audio/wav", wave: "audio/wav",
  jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg", jfif: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon" };
const typeOf = (name) => TYPES[name.split(".").pop().toLowerCase()] ?? "application/octet-stream";

/** This page. Its programs end with it. */
export const who = crypto.randomUUID();
addEventListener("pagehide", () => { host("media_close", { who }).catch(() => {}); });

export const compare = new Intl.Collator(chrome.i18n.getUILanguage(), { numeric: true, sensitivity: "base" }).compare;
export const stem = (name) => name.replace(/\.[^.]+$/, "");

/** "7:05", "1:07:05". */
export function clock(seconds, long = false) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return `${h || long ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}
/** Down to the thousandth, for steps of single pictures. */
export const exact = (seconds) => `${clock(seconds)}.${String(Math.floor((seconds % 1) * 1000)).padStart(3, "0")}`;
export const bytesOf = (n) => {
  const locale = chrome.i18n.getUILanguage();
  const [value, unit] = n >= 1e9 ? [n / 1e9, "gigabyte"] : n >= 1e6 ? [n / 1e6, "megabyte"] : [n / 1e3, "kilobyte"];
  return value.toLocaleString(locale, { style: "unit", unit, maximumFractionDigits: value < 10 ? 1 : 0 });
};

/* ---------- reading ---------- */

/** All of an answer that the host cuts into pieces. */
export async function whole(answer) {
  const parts = [Uint8Array.fromBase64(answer.data)];
  for (let { next } = answer; next != null;) {
    const more = await host("media_rest", { key: next });
    parts.push(Uint8Array.fromBase64(more.data));
    next = more.next;
  }
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}

let worker; // promise: the address at which files can be had
/** Answers the worker with bytes of the files that this page has asked for itself. */
const given = new Map(); // key -> { id, name }
export function address(id, name, file) {
  const key = `${id}/${encodeURIComponent(name ?? "")}`;
  given.set(key, { id, name: name ?? null, type: typeOf(file ?? name ?? "") });
  return `/media/${key}`;
}
export function ready() {
  worker ??= (async () => {
    navigator.serviceWorker.addEventListener("message", async ({ data, ports: [port] }) => {
      const file = given.get(data.file);
      try {
        if (!file) throw new Error("not asked for");
        const { size, data: text } = await host("media_read", { id: file.id, ...(file.name ? { name: file.name } : {}), from: data.from, size: data.size });
        const { buffer } = Uint8Array.fromBase64(text);
        port.postMessage({ size, type: file.type, bytes: buffer }, [buffer]);
      } catch (e) { port.postMessage({ error: e.code ?? e.message }); }
    });
    navigator.serviceWorker.startMessages();
    const known = await navigator.serviceWorker.register("/media-worker.js", { scope: "/media" });
    // The very first time the worker has to start, which takes a while on a busy computer. A page that was loaded past it
    // is taken over only when the worker is told to, so it is told until it has done it.
    const end = Date.now() + 20_000;
    while (!navigator.serviceWorker.controller && Date.now() < end) {
      known.active?.postMessage("claim");
      await new Promise((done) => {
        navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
        setTimeout(done, 250);
      });
    }
    // For a moment after that, requests may still go past it.
    while (!await fetch("/media/").then((r) => r.status === 204, () => false) && Date.now() < end) await new Promise((done) => { setTimeout(done, 30); });
    if (!navigator.serviceWorker.controller) throw Object.assign(new Error("no worker"), { code: "media_worker" });
  })();
  return worker;
}

/* ---------- finding, picking, opening ---------- */

const EDGE = 64 * 1024;
async function hashOf(file) {
  const edge = Math.min(file.size, EDGE);
  const parts = await Promise.all([file.slice(0, edge).arrayBuffer(), file.slice(file.size - edge).arrayBuffer()]);
  const both = new Uint8Array(edge * 2);
  both.set(new Uint8Array(parts[0]));
  both.set(new Uint8Array(parts[1]), edge);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", both)).toBase64();
}
/** The entry of a file that was dropped, or null when it cannot be found on the disk. */
export async function find(file) {
  try {
    const { added } = await host("media_find", { name: file.name, size: file.size, modified: file.lastModified, hash: await hashOf(file) });
    return added[0] ?? null;
  } catch (e) {
    if (e.code !== "media_missing") throw e;
    return null;
  }
}
/** Every file in what was dropped, also in folders. The list has to be taken before the event is over. */
export async function dropped(transfer, most = 2000) {
  const out = [];
  const walk = async (entry, deep) => {
    if (out.length >= most) return;
    if (entry.isFile) return void out.push(await new Promise((ok, no) => { entry.file(ok, no); }).catch(() => null));
    if (deep > 4) return;
    const reader = entry.createReader();
    for (;;) {
      const some = await new Promise((ok, no) => { reader.readEntries(ok, no); }).catch(() => []);
      if (!some.length) break;
      for (const e of some) await walk(e, deep + 1);
    }
  };
  const entries = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) for (const e of entries) await walk(e, 0);
  else out.push(...transfer.files);
  return out.filter((f) => f && !f.name.startsWith(".")).sort((a, b) => compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
}

async function pages(op, key) {
  const all = [];
  for (let offset = 0; offset !== null;) {
    const page = await host(op, { offset });
    all.push(...page[key]);
    offset = page.next;
  }
  return all;
}
export const allMedia = () => pages("media_list", "media");
export const allLists = () => pages("media_playlists", "lists");
/** Where an entry of the shelf leads. */
export const addressOf = (m, at) => mediaUrl(m.id, m.kind === "photos" ? { name: m.seen || undefined } : { at });

/** Shows the system's picker. Returns the entry to open, or null. */
export async function pick(what) {
  const { added, failed = [] } = await host("media_pick", { what });
  if (!added.length && failed.length) throw Object.assign(new Error(failed[0].name), { code: failed[0].code });
  return added;
}

/* ---------- covers ---------- */

const covers = new Map();
export function coverUrl({ id, cover }) {
  if (!cover) return Promise.resolve(null);
  const key = `${id} ${cover}`;
  if (!covers.has(key)) covers.set(key, host("media_cover", { id }).then(({ mime, data }) => URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: mime })), () => null));
  return covers.get(key);
}
export const hue = (text) => [...text].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 7);

/** What an entry is about, in one line. */
export function about(m) {
  if (m.kind === "photos") return m.folder;
  const parts = [];
  if (m.artist) parts.push(m.artist);
  if (m.done) parts.push(t(m.kind === "video" ? "mediaSeen" : "mediaHeard"));
  else if (m.place > 5 && m.length) parts.push(t("mediaLeft", clock(m.length - m.place)));
  else if (m.length) parts.push(clock(m.length));
  return parts.join(" · ");
}
