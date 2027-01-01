// The cases are also for the C++ function that does the same in the browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { order } from "../../extension/lib/address/order.js";

const cases = JSON.parse(readFileSync(new URL("./address-order.json", import.meta.url)));
for (const { name, text, rows, sum, address, fix, want } of cases) test(name, () => {
  const given = rows.map(([kind, title, score, more]) => ({ kind, title, score, ...more }));
  const before = structuredClone(given);
  const got = order({ text, rows: given, sum: sum && { text: sum, copy: sum }, address, fix });
  assert.deepEqual(got.map((r) => `${r.kind} ${r.query ?? r.title}`), want);
  assert.deepEqual(given, before);
});
