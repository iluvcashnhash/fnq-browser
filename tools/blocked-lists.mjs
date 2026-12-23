#!/usr/bin/env node
/**
 * Makes extension/lists/blocked.txt, which tells ads, trackers and dangerous
 * sites apart. It reads the public lists that Helium brings along for its
 * uBlock Origin, so nothing is downloaded.
 *
 *   node tools/blocked-lists.mjs [path to resources.pak]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const PAK = process.argv[2] ?? "/Applications/Helium.app/Contents/Frameworks/Helium Framework.framework/Versions/Current/Resources/resources.pak";
// The first list that names an address decides.
const LISTS = [
  ["danger", "uBlock filters – Badware risks", "GPL-3.0"], ["danger", "Online Malicious URL Blocklist (Vivaldi)", "CC0-1.0"],
  ["ads", "EasyList", "GPL-3.0-or-later"], ["trackers", "EasyPrivacy", "GPL-3.0-or-later"], ["trackers", "uBlock filters – Privacy", "GPL-3.0"],
];
const HOST = "([a-z0-9-]+(?:\\.[a-z0-9-]+)+)";

/** Version 5 of Chromium's data packs: a header, then id and offset of every resource. */
function* resources(pak) {
  if (pak.readUInt32LE(0) !== 5) throw new Error("this kind of pak file is not known");
  const count = pak.readUInt16LE(8);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 6;
    const body = pak.subarray(pak.readUInt32LE(at + 2), pak.readUInt32LE(at + 8));
    if (body[0] === 0x1f && body[1] === 0x8b) try { yield gunzipSync(body); } catch { /* only looks like gzip */ }
  }
}

const found = new Map();
for (const body of resources(readFileSync(PAK))) {
  const title = /^! Title: (.+)$/m.exec(body.subarray(0, 2000).toString())?.[1].trim();
  if (LISTS.some(([, name]) => name === title)) found.set(title, body.toString());
}

const kinds = new Map();
const anywhere = new Map(); // rules that name no site, only a piece of the address
for (const [kind, title] of LISTS) {
  const text = found.get(title);
  if (!text) throw new Error(`the list is missing: ${title}`);
  for (const line of text.split(/\r?\n/)) {
    const whole = new RegExp(`^\\|\\|${HOST}\\^?(?:\\$.*)?$`).exec(line);
    // The malware list names 150 000 single files on shared hosts. They would make up most of fnq.
    const part = !whole && !title.startsWith("Online") && new RegExp(`^\\|\\|${HOST}(?:\\^(?=\\*))?([/*][^^$|\\s]+)`).exec(line);
    // A star stands for anything, as in the lists themselves.
    const name = whole ? whole[1] : part ? part[1] + (part[2][0] === "*" ? "/" : "") + part[2].replace(/\*+$/, "") : null;
    if (name && !kinds.has(name)) kinds.set(name, kind);
    const piece = !name && /^[/_.&=-][^^$|\s#@]{4,}(?=\^?(?:\$|$))/.exec(line)?.[0].replace(/\*+$/, "");
    // A slash at both ends means a regular expression, or a folder. Without letters it is too little to go by.
    if (piece && /[a-z]{3}/i.test(piece) && !/[\\()[\]{}+?]/.test(piece) && !anywhere.has(piece)) anywhere.set(piece, kind);
  }
}
// A subdomain of a listed domain of the same kind says nothing new.
for (const [name, kind] of kinds) {
  const [host] = name.split("/");
  for (let up = name.includes("/") ? host : host.slice(host.indexOf(".") + 1); up.includes("."); up = up.slice(up.indexOf(".") + 1)) {
    if (kinds.get(up) === kind) { kinds.delete(name); break; }
  }
}

const updated = [...found.values()].map((text) => /^! (?:Last modified|Updated): (.+)$/m.exec(text)?.[1]).filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0];
const out = [
  "! What a blocked address is: ads, trackers or a dangerous site. Made by tools/blocked-lists.mjs, do not edit.",
  ...LISTS.map(([kind, title, license]) => `! ${kind}: ${title}, ${license}`),
  `! Lists of ${updated.toISOString().slice(0, 10)}`,
  ...["danger", "ads", "trackers"].flatMap((kind) => [`[${kind}]`, ...[...anywhere].filter(([, k]) => k === kind).map(([piece]) => `*${piece}`).sort(),
    ...[...kinds].filter(([, k]) => k === kind).map(([name]) => name).sort()]),
];
const file = resolve(import.meta.dirname, "../extension/lists/blocked.txt");
writeFileSync(file, `${out.join("\n")}\n`);
console.log(`${kinds.size} addresses, ${anywhere.size} pieces`);
