/**
 * Prints the licenses of everything by others that is compiled into the programs.
 *   node tools/package/notices.mjs aarch64-apple-darwin > THIRD-PARTY.txt
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const target = process.argv[2];
if (!target) { console.error("usage: notices.mjs <target>"); process.exit(1); }

const { packages, resolve: graph, workspace_members } = JSON.parse(execFileSync("cargo",
  ["metadata", "--format-version", "1", "--locked", "--features", "fnq-voice/qwen", "--filter-platform", target],
  { cwd: root, maxBuffer: 1 << 28, encoding: "utf8" }));
const nodes = new Map(graph.nodes.map((node) => [node.id, node]));

// Tools of the build and of the tests are not in the programs.
const inside = new Set();
const visit = (id) => {
  if (inside.has(id)) return;
  inside.add(id);
  for (const { pkg, dep_kinds } of nodes.get(id).deps) if (dep_kinds.some(({ kind }) => kind === null)) visit(pkg);
};
workspace_members.forEach(visit);

const texts = (folder) => readdirSync(folder, { withFileTypes: true })
  .filter((entry) => entry.isFile() && /^(licen[sc]e|copying|copyright|notice|unlicense)/i.test(entry.name))
  .map(({ name }) => readFileSync(join(folder, name), "utf8").trim());
const show = (title, lines, found) => console.log([`${"=".repeat(80)}\n${title}`, ...lines, "", found.join("\n\n") || "The package has no license text of its own.", ""].join("\n"));

console.log("fnq contains the work of others. Thank you.\n");
for (const { id, name, version, license, authors, repository, source, manifest_path } of packages.sort((a, b) => a.name.localeCompare(b.name))) {
  if (!inside.has(id) || !source) continue;
  show(`${name} ${version}`, [`License: ${license ?? "see below"}`, ...(authors.length ? [`Authors: ${authors.join(", ")}`] : []), `Source: ${repository ?? `https://crates.io/crates/${name}`}`], texts(dirname(manifest_path)));
}
const engine = join(root, "crates/fnq-voice/vendor/qwentts.cpp");
for (const [name, folder, source] of [["qwentts.cpp", engine, "https://github.com/ServeurpersoCom/qwentts.cpp"], ["ggml", join(engine, "ggml"), "https://github.com/ggml-org/ggml"]]) {
  if (!existsSync(folder) || !texts(folder).length) throw new Error(`no license of ${name}; run: git submodule update --init --recursive`);
  show(name, [`Source: ${source}`], texts(folder));
}
