/** The list of recent checks, with a small stand-in for the browser's storage. */
import assert from "node:assert/strict";
import { test } from "node:test";

const area = () => {
  let data = {};
  return {
    get: async (key) => structuredClone(key in data ? { [key]: data[key] } : {}),
    set: async (more) => { data = { ...data, ...structuredClone(more) }; },
    onChanged: { addListener() {} },
  };
};
globalThis.chrome = { storage: { session: area(), local: area() } };
const checks = await import("../../extension/lib/checks.js");

test("old entries go, but not unseen warnings or running checks", async () => {
  await checks.add({ id: "warning", verdict: "match" });
  await checks.add({ id: "running" });
  await Promise.all(Array.from({ length: 50 }, (_, i) => checks.add({ id: `ok${i}`, verdict: "clean" })));
  const ids = (await checks.recent()).map((c) => c.id);
  assert.equal(ids.length, 32);
  assert.deepEqual(ids.slice(-2), ["running", "warning"]);
  await checks.markSeen(["warning"]);
  assert.equal((await checks.recent()).some((c) => c.id === "warning"), false);
});

test("a check that is cut short is taken up again, but not for ever", async () => {
  await checks.begin({ id: "a", path: "/a" });
  await checks.begin({ id: "b", path: "/b" });
  await checks.finish("b");
  const starts = [];
  for (let i = 0; i < 4; i++) starts.push((await checks.unfinished()).map((c) => [c.id, c.giveUp]));
  assert.deepEqual(starts, [[["a", false]], [["a", false]], [["a", true]], []]);
});
