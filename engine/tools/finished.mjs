/**
 * Whether a finished build may be given to people as it is (.github/workflows/fnq-publish.yml).
 *   node engine/tools/finished.mjs <number of the run>          prints the commit that was built
 * Runs in a checkout of `stable` with its whole history. Needs gh with GH_TOKEN.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BUILD = ".github/workflows/fnq-engine.yml";
const TRIAL = "Try the finished browser";

// Only what is known to stay out of the app is named here. Everything else counts as a part of it, also a new folder.
const OUTSIDE = [
  /^(docs|tests|\.github)\//, /^README\.md$/, /^engine\/(README\.md|publish\.sh)$/,
  /^engine\/tools\/((feed|finished|publish|watch)(\.test)?|try-(app|masks|programs|update))\.mjs$/,
];
export const outside = (path) => OUTSIDE.some((known) => known.test(path));

/**
 * The reason against it, or null. `jobs` are those of the last attempt, `contained` tells whether `stable` has the
 * commit that was built, and `changed` are the files that differ between the two.
 */
export function judge({ run, jobs, repository, contained, changed }) {
  if (run.path !== BUILD) return `it is a run of ${run.path}`;
  if (run.repository?.full_name !== repository || run.head_repository?.full_name !== repository) return "it was built from another repository";
  if (run.status !== "completed") return "it is not finished";
  if (run.conclusion !== "success") return `it ended with ${run.conclusion}`;
  if (!jobs.some((job) => job.name === TRIAL && job.conclusion === "success")) return "it was not tried";
  if (!contained) return "what was built is not a part of `stable`";
  const inside = changed.filter((path) => !outside(path));
  return inside.length ? `\`stable\` has other files in the app: ${inside.join(", ")}` : null;
}

function main([id]) {
  if (!/^\d+$/.test(id ?? "")) throw new Error("say which run: a number");
  const repository = process.env.GITHUB_REPOSITORY;
  const ask = (path) => JSON.parse(execFileSync("gh", ["api", `repos/${repository}/actions/runs/${id}${path}`], { encoding: "utf8", maxBuffer: 1 << 26 }));
  const run = ask(""), { jobs } = ask("/jobs?filter=latest&per_page=100");
  const contained = spawnSync("git", ["merge-base", "--is-ancestor", run.head_sha, "HEAD"]).status === 0;
  // Without looking for renames, or a file that left the app would show only its new name.
  const changed = contained ? execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", run.head_sha, "HEAD"], { encoding: "utf8" }).split("\0").filter(Boolean) : [];
  const reason = judge({ run, jobs, repository, contained, changed });
  if (reason) throw new Error(`run ${id} does not get to people: ${reason}`);
  console.log(run.head_sha);
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
