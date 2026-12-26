import assert from "node:assert/strict";
import { test } from "node:test";

const shown = new Map();
let moved;
globalThis.chrome = {
  action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async ({ tabId, text }) => { if (tabId === 9) throw new Error("no tab"); shown.set(tabId, text); } },
  tabs: { onRemoved: { addListener() {} }, onUpdated: { addListener: (fn) => { moved = fn; } } },
};
const { say } = await import("../../extension/lib/tab-badge.js");

test("one part of fnq does not wipe what another says on the button", async () => {
  await say(1, "login", "?", "#fff");
  await say(1, "memory", "3", "#fff");
  assert.equal(shown.get(1), "?", "an offer to save a login waits for an answer");
  await say(1, "memory", null);
  assert.equal(shown.get(1), "?");
  await say(1, "memory", "3", "#fff");
  await say(1, "login", null);
  assert.equal(shown.get(1), "3");
  await say(1, "replay", "REC", "#fff");
  assert.equal(shown.get(1), "REC");
  await say(1, "replay", "");
  await say(1, "memory", "");
  assert.equal(shown.get(1), null, "then the words for all tabs show again");
});

test("the number of changes goes with its page, and other tabs keep theirs", async () => {
  await say(2, "memory", "5", "#fff");
  await say(3, "memory", "7", "#fff");
  moved(2, { status: "loading" });
  await say(2, "login", "?", "#fff");
  await say(2, "login", null);
  assert.equal(shown.get(2), null);
  assert.equal(shown.get(3), "7");
  await say(9, "login", "?", "#fff"); // the tab is gone, and nobody minds
});
