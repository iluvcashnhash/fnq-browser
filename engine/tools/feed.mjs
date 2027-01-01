/**
 * The feed from which FnQ learns of new versions, and the signatures in it.
 *   node engine/tools/feed.mjs new-key <file for the secret>          prints the public half for engine/updates.pub
 *   node engine/tools/feed.mjs add <image> <version> <address> <macOS> <notes.txt> <old feed or -> <new feed>
 *   node engine/tools/feed.mjs check <image> <feed>
 * `add` takes the secret from FNQ_UPDATE_SECRET. The keys look as Sparkle and WinSparkle want them: Ed25519, base64 of 32 bytes.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SECRET = Buffer.from("302e020100300506032b657004220420", "hex");
const PUBLIC = Buffer.from("302a300506032b6570032100", "hex");
const PUB = resolve(import.meta.dirname, "../updates.pub");

function raw(text, what) {
  const bytes = Buffer.from(String(text).trim(), "base64");
  if (bytes.length !== 32) throw new Error(`${what} is not a key of 32 bytes`);
  return bytes;
}
const secretKey = (text) => createPrivateKey({ key: Buffer.concat([SECRET, raw(text, "the secret")]), format: "der", type: "pkcs8" });
const publicKey = (text) => createPublicKey({ key: Buffer.concat([PUBLIC, raw(text, "the public key")]), format: "der", type: "spki" });
const publicOf = (secret) => createPublicKey(secretKey(secret)).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

export function newKey() {
  const secret = generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32).toString("base64");
  return { secret, key: publicOf(secret) };
}

export const sign = (bytes, secret) => edSign(null, bytes, secretKey(secret)).toString("base64");

function numbers(version) {
  if (!/^\d+(\.\d+){3}$/.test(version)) throw new Error(`${version} is not a version of four numbers`);
  return version.split(".").map(Number);
}

export function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  const i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const found = (feed, pattern, what) => feed.match(pattern)?.[1] ?? (() => { throw new Error(`the feed has no ${what}`); })();
export const versionIn = (feed) => found(feed, /<sparkle:version>([^<]+)<\/sparkle:version>/, "version");

/** The text as people read it. Comments are meant for our own tools, and the window of an update would show them. */
const said = (notes) => notes.replace(/<!--[\s\S]*?-->\n?/g, "").trim();

/** The new feed. It holds one version, the newest. */
export function add({ image, version, url, system, notes = "", before = "", secret, key, date = new Date() }) {
  if (publicOf(secret) !== raw(key, "the public key").toString("base64")) throw new Error("the secret does not belong to the key in the browser");
  if (!url.startsWith("https://") && !url.startsWith("http://127.0.0.1:")) throw new Error(`${url} is not a safe address`);
  numbers(version);
  if (before && !isNewer(version, versionIn(before))) throw new Error(`${version} is not newer than ${versionIn(before)} in the feed`);
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>FnQ</title>
    <item>
      <title>FnQ ${version}</title>
      <pubDate>${date.toUTCString()}</pubDate>
      <sparkle:version>${version}</sparkle:version>
      <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${escape(system)}</sparkle:minimumSystemVersion>
      <description sparkle:format="plain-text">${escape(said(notes))}</description>
      <enclosure url="${escape(url)}" length="${image.length}" type="application/octet-stream" sparkle:edSignature="${sign(image, secret)}"/>
    </item>
  </channel>
</rss>
`;
}

/** Whether the image is exactly the one that the feed promises. */
export function check({ feed, image, key }) {
  const signature = found(feed, /sparkle:edSignature="([^"]+)"/, "signature");
  return Number(found(feed, / length="(\d+)"/, "length")) === image.length && edVerify(null, image, publicKey(key), Buffer.from(signature, "base64"));
}

function main([what, ...rest]) {
  if (what === "new-key" && rest.length === 1) {
    const { secret, key } = newKey();
    writeFileSync(rest[0], secret + "\n", { mode: 0o600, flag: "wx" });
    console.log(key);
  } else if (what === "add" && rest.length === 7) {
    const [image, version, url, system, notes, old, fresh] = rest;
    if (old !== "-" && !existsSync(old)) throw new Error(`${old} is not there; write - if this is the first feed`);
    writeFileSync(fresh, add({
      image: readFileSync(image), version, url, system, notes: readFileSync(notes, "utf8"),
      before: old === "-" ? "" : readFileSync(old, "utf8"), secret: process.env.FNQ_UPDATE_SECRET ?? "", key: readFileSync(PUB, "utf8"),
    }));
    console.log(`${version} is in ${fresh}`);
  } else if (what === "check" && rest.length === 2) {
    const feed = readFileSync(rest[1], "utf8");
    if (!check({ image: readFileSync(rest[0]), feed, key: readFileSync(PUB, "utf8") })) throw new Error("the image is not the one that was signed");
    console.log(`${versionIn(feed)}: the signature is right`);
  } else throw new Error("see the head of engine/tools/feed.mjs for how to call it");
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
