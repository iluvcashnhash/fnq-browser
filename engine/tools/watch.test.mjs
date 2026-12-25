import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, newest } from "./watch.mjs";

const release = (tag_name, more) => ({ tag_name, draft: false, prerelease: false, ...more });
const run = (status, conclusion, run_attempt = 1) => ({ id: 7, status, conclusion, run_attempt });
const act = (more) => decide({ has: "a", wants: "b", ahead: true, runs: null, ...more }).do;

test("the newest version goes by its number, without trials and drafts", () => {
  assert.equal(newest([release("0.22.9.2"), release("0.23.4.1"), release("0.23.10.1"), release("0.24.0.1", { prerelease: true }), release("0.25.0.1", { draft: true }), release("nightly")]), "0.23.10.1");
  assert.equal(newest([]), null);
});
test("nothing to do with the newest engine, or with one that is newer than the last release", () => {
  assert.equal(act({ wants: "a" }), "nothing");
  assert.equal(act({ ahead: false }), "nothing");
});
test("a new engine is built once", () => {
  assert.equal(act(), "build");
  for (const status of ["queued", "in_progress", "waiting"]) assert.equal(act({ runs: [run(status, null)] }), "nothing");
});
test("a branch whose build never began gets one", () => assert.equal(act({ runs: [] }), "start"));
test("no free Mac: again the next day, but not for ever", () => {
  assert.deepEqual(decide({ has: "a", wants: "b", ahead: true, runs: [run("completed", "failure", 1)] }).id, 7);
  assert.equal(act({ runs: [run("completed", "cancelled", 3)] }), "again");
  assert.equal(act({ runs: [run("completed", "failure", 4)] }), "tell");
});
test("a build that went well and reached nobody is told", () => assert.equal(act({ runs: [run("completed", "success")] }), "tell"));
