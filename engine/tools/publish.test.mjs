// publish.sh against a GitHub made of a folder. Nothing leaves this computer.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { check, newKey, versionIn } from "./feed.mjs";

const engine = resolve(import.meta.dirname, "..");
const { secret, key } = newKey();

const GH = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const at = process.env.FAKE_GITHUB, a = process.argv.slice(2), opt = (n) => a[a.indexOf(n) + 1];
const log = (t) => fs.appendFileSync(path.join(at, "log"), t + "\\n");
if (process.env.FAKE_DOWN && a.join(" ").includes(process.env.FAKE_DOWN)) { console.error("gh: Bad gateway (HTTP 502)"); process.exit(1); }
if (a[0] === "api") {
  const m = a.join(" ").match(/releases\\/tags\\/(\\S+)/);
  if (!m) { for (const t of fs.readdirSync(path.join(at, "releases"))) console.log(t); process.exit(0); }
  const dir = path.join(at, "releases", m[1]);
  if (!fs.existsSync(dir)) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
  console.log(JSON.stringify({ assets: fs.readdirSync(dir).map((name) => ({ name })) }));
} else {
  const dir = path.join(at, "releases", a[2]);
  if (a[1] === "download") fs.copyFileSync(path.join(dir, opt("-p")), opt("-O"));
  if (a[1] === "create") { fs.mkdirSync(dir); if (fs.existsSync(a[3])) fs.copyFileSync(a[3], path.join(dir, path.basename(a[3]))); log("create " + a[2]); fs.writeFileSync(path.join(at, "target-" + a[2]), opt("--target")); }
  if (a[1] === "upload") { fs.copyFileSync(a[3], path.join(dir, path.basename(a[3]))); log("upload " + path.basename(a[3])); }
}
`;
const CURL = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), a = process.argv.slice(2);
const [tag, name] = a.at(-1).split("/").slice(-2);
let bytes = fs.readFileSync(path.join(process.env.FAKE_GITHUB, "releases", tag, name));
if (process.env.FAKE_CHANGED) bytes = Buffer.concat([bytes, Buffer.from("!")]);
fs.writeFileSync(a[a.indexOf("-o") + 1], bytes);
`;

function world(t) {
  const at = mkdtempSync(join(tmpdir(), "fnq-publish-"));
  t.after(() => rmSync(at, { recursive: true, force: true }));
  const repo = join(at, "repo"), bin = join(at, "bin"), github = join(at, "github");
  for (const dir of [join(repo, "engine/tools"), bin, join(github, "releases")]) mkdirSync(dir, { recursive: true });
  cpSync(join(engine, "publish.sh"), join(repo, "engine/publish.sh"));
  cpSync(join(engine, "tools/feed.mjs"), join(repo, "engine/tools/feed.mjs"));
  writeFileSync(join(repo, "engine/updates.pub"), key + "\n");
  for (const [name, text] of [["gh", GH], ["curl", CURL]]) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", join(at, "origin.git")]);
  git("init", "-q", "-b", "stable"); git("add", "-A"); git("commit", "-qm", "one"); git("remote", "add", "origin", join(at, "origin.git")); git("push", "-q", "origin", "stable");
  const feed = join(github, "releases/updates/appcast-mac-arm64.xml");
  return {
    git, github, feed,
    stable: () => git("ls-remote", "origin", "refs/heads/stable").split("\t")[0],
    commit(text) { writeFileSync(join(repo, "file"), text); git("add", "-A"); git("commit", "-qm", text); return git("rev-parse", "HEAD"); },
    log: () => existsSync(join(github, "log")) ? readFileSync(join(github, "log"), "utf8").trim().split("\n") : [],
    now: () => existsSync(feed) ? versionIn(readFileSync(feed, "utf8")) : null,
    target: (tag) => readFileSync(join(github, `target-${tag}`), "utf8"),
    publish(version, env = {}, ...built) {
      const result = mkdtempSync(join(at, "result-")), image = Buffer.from(`the image of ${version}`);
      writeFileSync(join(result, "FnQ-arm64.dmg"), image);
      writeFileSync(join(result, "sha256.txt"), `${createHash("sha256").update(image).digest("hex")}  FnQ-arm64.dmg\n`);
      writeFileSync(join(result, "version.txt"), version + "\n"); writeFileSync(join(result, "system.txt"), "13.0\n");
      const run = spawnSync("bash", [join(repo, "engine/publish.sh"), result, ...built], {
        encoding: "utf8", cwd: repo,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GITHUB: github, GITHUB_REF_NAME: "stable", GITHUB_REPOSITORY: "someone/fnq", FNQ_UPDATE_SECRET: secret, ...env },
      });
      return { ok: run.status === 0, said: run.stdout + run.stderr, image };
    },
  };
}

test("the first version: image, then feed; the image fits the feed", (t) => {
  const w = world(t), run = w.publish("0.23.4.57");
  assert(run.ok, run.said);
  assert.deepEqual(w.log(), ["create mac-0.23.4.57", "create updates", "upload appcast-mac-arm64.xml"]);
  assert(check({ feed: readFileSync(w.feed, "utf8"), image: run.image, key }));
  assert.match(readFileSync(w.feed, "utf8"), /releases\/download\/mac-0\.23\.4\.57\/FnQ-0\.23\.4\.57-arm64\.dmg/);
});

test("a build on a new engine moves `stable`, and only after the feed", (t) => {
  const w = world(t);
  w.git("checkout", "-qb", "engine/0.24.1.1-abc"); const made = w.commit("engine");
  const broken = w.publish("0.24.1.58", { GITHUB_REF_NAME: "engine/0.24.1.1-abc", FAKE_DOWN: "release upload" });
  assert(!broken.ok); assert.notEqual(w.stable(), made);
  const again = w.publish("0.24.1.58", { GITHUB_REF_NAME: "engine/0.24.1.1-abc" });
  assert(again.ok, again.said); assert.equal(w.stable(), made); assert.equal(w.now(), "0.24.1.58");
});

test("an older build that is finished later changes nothing", (t) => {
  const w = world(t); assert(w.publish("0.23.5.60").ok);
  const before = w.log(), late = w.publish("0.23.4.59");
  assert(!late.ok); assert.match(late.said, /not newer/); assert.deepEqual(w.log(), before);
});

test("a build without the newest of `stable` is not published", (t) => {
  const w = world(t);
  w.git("checkout", "-qb", "engine/x"); w.commit("engine");
  w.git("checkout", "-q", "stable"); w.commit("a fix"); w.git("push", "-q", "origin", "stable"); w.git("checkout", "-q", "engine/x");
  const run = w.publish("0.24.1.58", { GITHUB_REF_NAME: "engine/x" });
  assert(!run.ok); assert.match(run.said, /moved on/); assert.deepEqual(w.log(), []);
});

test("silence from GitHub is not taken for `nothing there yet`", (t) => {
  const w = world(t); assert(w.publish("0.23.5.60").ok);
  for (const down of ["tags/updates", "release download"]) assert(!w.publish("0.23.4.61", { FAKE_DOWN: down }).ok, down);
  rmSync(w.feed);
  assert(!w.publish("0.23.4.61", { FAKE_DOWN: "--paginate" }).ok);
  assert.equal(w.now(), null);
});

test("a lost feed comes back, but not with an older version", (t) => {
  const w = world(t); for (const v of ["0.23.5.9", "0.23.5.60"]) assert(w.publish(v).ok);
  rmSync(w.feed);
  assert(!w.publish("0.23.5.59").ok); assert.equal(w.now(), null);
  const same = w.publish("0.23.5.60"); assert(same.ok, same.said); assert.equal(w.now(), "0.23.5.60");
});

test("an image that changed on its way, a wrong secret and another branch leave the feed alone", (t) => {
  const w = world(t); assert(w.publish("0.23.5.60").ok);
  assert(!w.publish("0.23.5.61", { FAKE_CHANGED: "1" }).ok);
  assert(!w.publish("0.23.5.62", { FNQ_UPDATE_SECRET: newKey().secret }).ok);
  assert(!w.publish("0.23.5.63", { GITHUB_REF_NAME: "main" }).ok);
  assert.equal(w.now(), "0.23.5.60");
  assert.deepEqual(readdirSync(join(w.github, "releases")).sort(), ["mac-0.23.5.60", "mac-0.23.5.61", "updates"]);
});

test("the same version once more is no failure", (t) => {
  const w = world(t); assert(w.publish("0.23.5.60").ok); const before = w.log();
  assert(w.publish("0.23.5.60").ok); assert.deepEqual(w.log(), before);
});

test("a build from before the last words about it: the release stands at the commit that was built", (t) => {
  const w = world(t), built = w.git("rev-parse", "HEAD"), now = w.commit("notes"); w.git("push", "-q", "origin", "stable");
  const run = w.publish("0.23.4.8", {}, built);
  assert(run.ok, run.said); assert.notEqual(built, now); assert.equal(w.target("mac-0.23.4.8"), built);
  assert(w.publish("0.23.4.9").ok); assert.equal(w.target("mac-0.23.4.9"), now);
});

test("a commit that is not a part of `stable` is not published", (t) => {
  const w = world(t); w.git("checkout", "-qb", "aside"); const aside = w.commit("aside"); w.git("checkout", "-q", "stable");
  for (const built of [aside, "0".repeat(40), "nonsense"]) assert(!w.publish("0.23.4.8", {}, built).ok, built);
  assert.deepEqual(w.log(), []);
});
