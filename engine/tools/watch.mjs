/**
 * Looks once a day whether Helium has a new version, and has FnQ built on it (.github/workflows/engine-watch.yml).
 * It decides by what is at GitHub alone and keeps nothing: the branch of a try is also the note that it was tried.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TRIES = 4;
const parts = (tag) => tag.split(".").map(Number);
const later = (a, b) => { const i = a.findIndex((n, at) => n !== b[at]); return i >= 0 && a[i] > b[i]; };

/** The newest finished version of Helium by its number. The page of releases is sorted by time, and an old line can get a fix. */
export function newest(releases) {
  return releases.filter((r) => !r.draft && !r.prerelease && /^\d+(\.\d+){3}$/.test(r.tag_name))
    .map((r) => r.tag_name).reduce((a, b) => (a && !later(parts(b), parts(a)) ? a : b), null);
}

/**
 * What to do. `has` and `wants` are commits of helium-macos, `ahead` tells whether the new one contains the old one,
 * `runs` are the builds of this try, the latest first; null if there has been no try.
 */
export function decide({ has, wants, ahead, runs }) {
  if (has === wants) return { do: "nothing", why: "people have the newest engine" };
  if (!ahead) return { do: "nothing", why: "the engine that people have is newer than the last release" };
  if (!runs) return { do: "build", why: "there is a new engine" };
  const [run] = runs;
  if (!run) return { do: "start", why: "the branch is there, but its build never began" };
  if (run.status !== "completed") return { do: "nothing", why: "the build is on its way" };
  if (run.conclusion === "success") return { do: "tell", why: "the build went well, but `stable` has not moved" };
  if (run.run_attempt < TRIES) return { do: "again", why: `try ${run.run_attempt} of ${TRIES} ended with ${run.conclusion}`, id: run.id };
  return { do: "tell", why: `${TRIES} tries failed: a person has to look` };
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY, helium = "repos/imputnet/helium-macos", ours = `repos/${repo}`;
  const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" });
  const ask = (path) => JSON.parse(gh("api", path));
  const orNull = (path) => { try { return ask(path); } catch (e) { if (String(e.stderr).includes("HTTP 404")) return null; throw e; } };

  const stable = ask(`${ours}/git/ref/heads/stable`).object.sha;
  const file = ask(`${ours}/contents/engine/helium.txt?ref=${stable}`);
  const has = Buffer.from(file.content, "base64").toString().trim();
  const tag = newest(ask(`${helium}/releases?per_page=30`));
  if (!tag) throw new Error("Helium's list of releases has nothing in it that looks like a version");
  const wants = ask(`${helium}/commits/${tag}`).sha;
  const ahead = has === wants || ask(`${helium}/compare/${has}...${wants}`).status === "ahead";
  // A new `stable` gets a new try, because the fix for a patch that did not fit comes from there.
  const branch = `engine/${tag}-${stable.slice(0, 8)}`;
  const runs = orNull(`${ours}/git/ref/heads/${branch}`) && ask(`${ours}/actions/workflows/fnq-engine.yml/runs?branch=${encodeURIComponent(branch)}&per_page=5`).workflow_runs;

  const what = decide({ has, wants, ahead, runs });
  console.log(`Helium ${tag}: ${what.why} -> ${what.do}`);
  const start = () => gh("workflow", "run", "fnq-engine.yml", "-R", repo, "--ref", branch, "-f", "publish=true");
  if (what.do === "build") {
    const parent = ask(`${ours}/git/commits/${stable}`);
    const post = (path, body) => {
      const input = join(mkdtempSync(join(tmpdir(), "watch-")), "body.json");
      writeFileSync(input, JSON.stringify(body));
      return JSON.parse(gh("api", "-X", "POST", path, "--input", input));
    };
    const tree = post(`${ours}/git/trees`, { base_tree: parent.tree.sha, tree: [{ path: "engine/helium.txt", mode: "100644", type: "blob", content: `${wants}\n` }] });
    const commit = post(`${ours}/git/commits`, { message: `Build on Helium ${tag}`, tree: tree.sha, parents: [stable] });
    post(`${ours}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
    start();
  } else if (what.do === "start") start();
  else if (what.do === "again") gh("run", "rerun", String(what.id), "--failed", "-R", repo);
  else if (what.do === "tell") {
    // A failed run is what GitHub writes a mail about.
    console.log(`::error::Helium ${tag} does not get to people: ${what.why}. See the branch ${branch}.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
