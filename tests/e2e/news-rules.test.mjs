/** When the page with the news comes, with a stand-in for the browser, and that no feature is listed half-finished. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, test } from "node:test";

const root = resolve(import.meta.dirname, "../..");
let data, opened, tabs;
globalThis.chrome = {
  runtime: { getURL: (path) => `fnq/${path}` },
  storage: { local: {
    get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))),
    set: async (more) => { Object.assign(data, structuredClone(more)); },
  } },
  tabs: {
    query: async () => tabs,
    create: async ({ url }) => { opened.push({ url, seen: data.news?.seen }); },
  },
};
const { LIST } = await import("../../extension/lib/news/list.js");
const { arrive, fresh, settle } = await import("../../extension/lib/news/keep.js");
const old = { homeSeen: 1 }; // somebody has used the new tab before
const list = [{ id: "b", kind: "main", ready: true }, { id: "waits", kind: "main", ready: false }, { id: "mac", kind: "main", ready: true, needs: "mac" }, { id: "a", kind: "small", ready: true }];
const can = async ({ needs }) => needs !== "mac";
beforeEach(() => { data = {}; opened = []; tabs = [{ id: 1, status: "complete", url: "https://a.example/" }]; });

test("a new person gets no news, also not at the next start", async () => {
  await arrive({ list, can });
  Object.assign(data, old);
  await arrive({ list, can });
  assert.deepEqual(opened, []);
  assert.deepEqual(data.news.seen.sort(), ["a", "b", "mac"]);
});

test("the film alone is enough to be new, and seeing it again changes nothing", async () => {
  await settle(list);
  assert.deepEqual(data.news.seen.sort(), ["a", "b", "mac"]);
  data = { ...old };
  await settle(list);
  assert.equal(data.news, undefined, "who has used fnq before still gets the news");
});

test("after an update it comes once, and is noted before the tab opens", async () => {
  Object.assign(data, old);
  await arrive({ list, can });
  assert.deepEqual(opened, [{ url: "fnq/news.html", seen: ["b", "a"] }]);
  assert.deepEqual(data.news.last, ["b", "a"]);
  await arrive({ list, can });
  assert.equal(opened.length, 1);
});

test("what was not ready or not possible comes later, and alone", async () => {
  Object.assign(data, old);
  await arrive({ list, can });
  await arrive({ list: list.map((one) => ({ ...one, ready: true })), can: async () => true });
  assert.equal(opened.length, 2);
  assert.deepEqual(data.news.last, ["waits", "mac"]);
});

test("while the film is open it waits for the next start", async () => {
  Object.assign(data, old);
  tabs.push({ id: 2, status: "loading", pendingUrl: "fnq/welcome.html" });
  await arrive({ list, can });
  assert.deepEqual(opened, []);
  tabs.pop();
  await arrive({ list, can });
  assert.equal(opened.length, 1);
});

test("an update of the engine alone opens nothing, and keeps the last news", async () => {
  data = { ...old, news: { seen: ["a", "b", "mac"], last: ["b"] } };
  await arrive({ list, can });
  assert.deepEqual(opened, []);
  assert.deepEqual(data.news.last, ["b"]);
});

test("a feature that cannot be asked about, and a broken record, do no harm", async () => {
  assert.deepEqual(await fresh(list, [], async () => { throw new Error("no"); }), []);
  data = { ...old, news: "?" };
  await arrive({ list, can });
  assert.equal(opened.length, 1);
});

test("each feature has its texts in both languages, and a scene that exists", async () => {
  const scenes = readFileSync(join(root, "extension/lib/news/scenes.js"), "utf8");
  assert.equal(new Set(LIST.map(({ id }) => id)).size, LIST.length, "an id is used twice");
  for (const language of ["en", "ru"]) {
    const words = JSON.parse(readFileSync(join(root, `extension/_locales/${language}/messages.json`), "utf8"));
    for (const { id, kind, leads, act } of LIST) {
      const keys = [`news_${id}`, `news_${id}_text`];
      if (kind === "main") keys.push(`news_${id}_where`);
      if (leads || act) keys.push(`news_${id}_try`);
      for (const key of keys) assert.ok(words[key]?.message, `${language}: ${key} is missing`);
    }
  }
  for (const { id, kind, scene } of LIST) {
    assert.ok(["main", "small", "changed"].includes(kind), id);
    if (kind === "main") assert.match(scenes, new RegExp(`export (async )?function ${scene}\\(`), `the scene of ${id}`);
  }
});

test("the text of each release says which features are new in it", () => {
  const folder = join(root, "docs/releases/browser");
  for (const file of readdirSync(folder)) {
    const line = /^<!-- news: (.+) -->$/m.exec(readFileSync(join(folder, file), "utf8"))?.[1];
    assert.ok(line, `${file} needs a line <!-- news: none --> or the ids from extension/lib/news/list.js`);
    if (line === "none") continue;
    for (const id of line.split(/,\s*/)) assert.ok(LIST.find((one) => one.id === id)?.ready, `${file}: ${id} is not in the list, or not ready`);
  }
});
