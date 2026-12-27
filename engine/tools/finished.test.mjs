import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, outside } from "./finished.mjs";

const repository = "someone/fnq";
const good = (change = {}) => ({
  run: { path: ".github/workflows/fnq-engine.yml", status: "completed", conclusion: "success", repository: { full_name: repository }, head_repository: { full_name: repository }, ...change.run },
  jobs: change.jobs ?? [{ name: "Package", conclusion: "success" }, { name: "Try the finished browser", conclusion: "success" }],
  repository, contained: change.contained ?? true, changed: change.changed ?? [],
});

test("a finished and tried build may come out", () => {
  assert.equal(judge(good()), null);
  assert.equal(judge(good({ changed: ["README.md", "docs/releases/browser/1.md", ".github/workflows/fnq-publish.yml", "engine/publish.sh", "engine/tools/finished.mjs", "tests/e2e/home.test.mjs"] })), null);
});

test("a build that failed, still runs or was not tried stays here", () => {
  assert.match(judge(good({ run: { conclusion: "failure" } })), /failure/);
  assert.match(judge(good({ run: { status: "in_progress", conclusion: null } })), /not finished/);
  assert.match(judge(good({ jobs: [{ name: "Package", conclusion: "success" }] })), /not tried/);
  assert.match(judge(good({ jobs: [{ name: "Try the finished browser", conclusion: "skipped" }] })), /not tried/);
});

test("a run of another workflow or of a copy of the repository stays here", () => {
  assert.match(judge(good({ run: { path: ".github/workflows/build.yml" } })), /build\.yml/);
  assert.match(judge(good({ run: { head_repository: { full_name: "stranger/fnq" } } })), /another repository/);
  assert.match(judge(good({ run: { head_repository: null } })), /another repository/);
});

test("a build that is not a part of `stable` stays here", () => {
  assert.match(judge(good({ contained: false })), /not a part/);
});

test("a build stays here if something in the app has changed since, and the file is named", () => {
  for (const file of ["extension/home.js", "crates/fnq-host/src/main.rs", "engine/patches/series", "engine/helium.txt", "engine/updates.pub", "engine/tools/layer.py", "engine/package.sh", "Cargo.lock", "LICENSE", "something/new"]) {
    assert(!outside(file), file);
    const said = judge(good({ changed: ["README.md", file] }));
    assert(said.includes(file), said); assert(!said.includes("README.md"));
  }
});
