/** Moves files to and from the host, which keeps them encrypted. */
import { host } from "../ui.js";

const PART = 512 * 1024; // the same as in the host
const MOST = 500 * 1024 * 1024;
const AT_ONCE = 4;
// Any other kind of file becomes plain bytes, so that nothing in it can run as a page.
const SHOWN = /^((image|video|audio)\/[\w.+-]+|application\/pdf)$/;

const urls = new Map(); // file id -> promise of an address inside this page

export const kindOf = ({ mime }) => (SHOWN.test(mime) ? mime.split("/")[0] : "file");

async function load({ file, mime, bytes }) {
  const parts = new Array(Math.ceil(bytes / PART));
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < parts.length) {
      const part = next++;
      parts[part] = Uint8Array.fromBase64((await host("file_get", { id: file, part })).data);
    }
  }));
  const blob = new Blob(parts, { type: SHOWN.test(mime) ? mime : "application/octet-stream" });
  if (blob.size !== bytes) throw Object.assign(new Error("the file is cut short"), { code: "decrypt" });
  return URL.createObjectURL(blob);
}
export function urlOf(art) {
  if (!urls.has(art.file)) {
    const url = load(art);
    urls.set(art.file, url);
    url.catch(() => urls.delete(art.file));
  }
  return urls.get(art.file);
}
/** Frees the memory of files that are not on the screen any more. */
export function release() {
  for (const url of urls.values()) url.then((u) => URL.revokeObjectURL(u), () => {});
  urls.clear();
}

/** How large a picture or video is, or null when this browser cannot show the file. */
function measure(mime, url) {
  const [kind] = mime.split("/");
  if (kind === "image") {
    const image = new Image();
    image.src = url;
    return image.decode().then(() => ({ w: image.naturalWidth || 300, h: image.naturalHeight || 200 }), () => null);
  }
  const player = document.createElement(kind);
  return new Promise((done) => {
    player.onloadedmetadata = () => done({ w: player.videoWidth ?? 0, h: player.videoHeight ?? 0 });
    player.onerror = () => done(null);
    player.preload = "metadata";
    player.src = url;
  });
}

/** Sends the bytes of a file to the host. Returns the id that it has there. */
export async function put(file, progress = () => {}) {
  if (file.size > MOST) throw Object.assign(new Error("too large"), { code: "too_large_file" });
  const { id } = await host("file_begin");
  for (let part = 0; part * PART < file.size; part++) {
    const bytes = new Uint8Array(await file.slice(part * PART, (part + 1) * PART).arrayBuffer());
    await host("file_put", { id, part, data: bytes.toBase64() });
    progress(Math.min(1, ((part + 1) * PART) / file.size));
  }
  return id;
}

/** The same, and returns the fields of a card that shows it. */
export async function upload(file, progress) {
  let mime = file.type.split(";")[0];
  const local = URL.createObjectURL(file);
  let size = null;
  if (/^(image|video|audio)\//.test(mime)) {
    size = await measure(mime, local);
    if (!size) mime = "";
    else if (mime.startsWith("video/") && !size.w) mime = mime.replace("video", "audio");
  }
  if (!SHOWN.test(mime)) mime = "application/octet-stream";
  const id = await put(file, progress);
  if (kindOf({ mime }) === "file" || mime === "application/pdf") URL.revokeObjectURL(local);
  else urls.set(id, Promise.resolve(local)); // already here, so it need not come back from the host
  const scale = size?.w ? Math.min(1, 440 / size.w, 440 / size.h) : 1;
  const box = size?.w ? { w: Math.max(40, Math.round(size.w * scale)), h: Math.max(24, Math.round(size.h * scale)) } : { w: 300, h: null };
  return { title: file.name.slice(0, 200), ...box, art: { kind: "media", file: id, name: file.name.slice(0, 200), mime, bytes: 0 } };
}
