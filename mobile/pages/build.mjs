#!/usr/bin/env node
/**
 * Makes the board's page for the apps out of the extension's one, without a change there:
 *   node mobile/pages/build.mjs [out] [--first script.js]... [--from extension]
 * `--first` puts a script of the app in front of all others, for an app that cannot put `fnqTransport` there itself.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { parseArgs } from "node:util";

const here = import.meta.dirname;
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { first: { type: "string", multiple: true, default: [] }, from: { type: "string", default: join(here, "../../extension") } } });
const out = resolve(positionals[0] ?? join(here, "out"));
const from = resolve(options.from);
const OWN = ["messages.js", "phone.js", "touch.js"];
const MARK = "<!-- made by mobile/pages/build.mjs -->";
// The same as in the manifest of the extension, but a page of an app asks no network for anything.
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' blob:; base-uri 'none'; form-action 'none'";

const read = (path) => readFileSync(join(from, path), "utf8");
function must(good, what) { if (!good) throw new Error(`board.html is not as mobile/pages expects: ${what}`); }

/** A script with all that it imports, at once or later, and the styles that it loads by itself. */
function withImports(path, found = new Set()) {
  if (found.has(path)) return found;
  found.add(path);
  if (!path.endsWith(".js")) return found;
  const text = read(path).replace(/^\s*(\/\*\*?|\*|\/\/).*$/gm, ""); // types in comments are imported as well
  for (const [, a, b, c, d] of text.matchAll(/(?:\bfrom|^\s*import)\s*"(\.[^"]+)"|\bimport\("(\.[^"]+)"\)|\bnew URL\("([^":]+)", import\.meta\.url\)|\bimport\(([^")])/gm)) {
    must(!d, `${path} imports something whose name is only known later`);
    withImports(posix.join(posix.dirname(path), a ?? b ?? c), found);
  }
  return found;
}

function messages() {
  const more = JSON.parse(readFileSync(join(here, "words.json"), "utf8"));
  const all = Object.fromEntries(["ru", "en"].map((language) => {
    const words = Object.entries(JSON.parse(read(`_locales/${language}/messages.json`))).map(([name, { message, placeholders }]) => {
      // `$name$` stands for a value that the entry describes.
      return [name, message.replace(/\$(\w+)\$/g, (whole, key) => placeholders?.[key.toLowerCase()]?.content ?? whole)];
    });
    return [language, { ...Object.fromEntries(words), ...more[language] }];
  }));
  return `globalThis.fnqMessages = ${JSON.stringify(all)};\n`;
}

let html = read("board.html");
const swap = (old, fresh) => { must(html.split(old).length === 2, old); html = html.replace(old, () => fresh); };
const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
const scripts = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)].map((m) => m[1]);
must(sheets.length > 0 && scripts.join() === "board.js,mini.js", `its scripts are ${scripts}`);
swap('<script src="mini.js" defer></script>', ""); // the small player is a thing of the computer
swap('<meta charset="utf-8">', `<meta charset="utf-8">${MARK}<meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">`);
const tags = [...options.first.map((f) => basename(f)), ...OWN].map((f) => `<script src="${f}"></script>`).join("");
swap('<script type="module" src="board.js">', `<link rel="stylesheet" href="phone.css">${tags}<script type="module" src="board.js">`);

const files = new Set([...sheets, ...withImports("board.js"), "lib/math/LICENSE", ...readdirSync(join(from, "icons")).filter((f) => f.endsWith(".svg")).map((f) => `icons/${f}`)]);
const text = [html, ...[...files].filter((f) => /\.(js|css)$/.test(f)).map(read)].join("\n");
for (const [, icon] of text.matchAll(/["'(](icons\/[\w-]+\.svg)/g)) files.add(icon);

if (existsSync(out) && !(existsSync(join(out, "board.html")) && readFileSync(join(out, "board.html"), "utf8").includes(MARK)) && readdirSync(out).length) throw new Error(`${out} is not empty, and was not made by this`);
mkdirSync(dirname(out), { recursive: true });
// Everything is made next to its place first, so that a mistake leaves the old pages whole.
const fresh = mkdtempSync(`${out}-`);
try {
  for (const file of files) { mkdirSync(join(fresh, dirname(file)), { recursive: true }); copyFileSync(join(from, file), join(fresh, file)); }
  writeFileSync(join(fresh, "board.html"), html);
  writeFileSync(join(fresh, "messages.js"), messages());
  for (const file of ["phone.js", "touch.js", "phone.css"]) copyFileSync(join(here, file), join(fresh, file));
  for (const file of options.first) copyFileSync(file, join(fresh, basename(file)));
  rmSync(out, { recursive: true, force: true });
  renameSync(fresh, out);
} catch (e) { rmSync(fresh, { recursive: true, force: true }); throw e; }
console.log(`${files.size + 5 + options.first.length} files in ${out}`);
