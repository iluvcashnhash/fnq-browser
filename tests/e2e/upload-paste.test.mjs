/**
 * Pasted pictures. A browser with extensions would use the clipboard of this computer, which stays untouched. So this
 * takes a headless shell, whose clipboard is its own, and gives the script a stand-in for the rest of fnq.
 * FNQ_SHELL names that shell. Without it these tests are skipped.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const skip = !process.env.FNQ_SHELL && "FNQ_SHELL is not set";
const POST = `const post = (f) => fetch("/got", { method: "POST", body: f });`;
const PAGES = {
  "/reads": `<textarea id="t"></textarea><script>${POST} t.onpaste = (e) => { e.preventDefault(); post(e.clipboardData.files[0]); }</script>`,
  "/rich": `<div id="t" contenteditable style="height:50px"></div><script>${POST} new MutationObserver(async () => { const i = t.querySelector("img"); if (i) post(await (await fetch(i.src)).blob()); }).observe(t, { childList: true, subtree: true })</script>`,
  "/table": `<div id="t" contenteditable style="height:50px"></div>`,
};
/** Everything that comes back from here says CLEANED. */
function standIn() {
  const texts = (k, v = []) => [k, ...v].join(" ");
  const answers = { put: () => ({}), run: () => ({ state: "clean", size: 7, removed: ["other"], stays: [] }), get: () => ({ data: btoa("CLEANED") }) };
  const event = { addListener() {}, removeListener() {} };
  globalThis.chrome = {
    dom: { openOrClosedShadowRoot: (n) => n.shadowRoot },
    i18n: { getMessage: texts, getUILanguage: () => "en" },
    storage: { local: { get: async () => ({ upload: { on: true } }), onChanged: event } },
    runtime: {
      id: "test", onMessage: event, sendMessage: async () => null,
      connect: () => { let tell; return { onMessage: { addListener: (fn) => { tell = fn; } }, onDisconnect: event, disconnect() {}, postMessage: (m) => setTimeout(() => tell({ ok: answers[Object.keys(m)[0]]() })) }; },
    },
  };
}
let browser, site, base, got = [];
before(async () => {
  if (skip) return;
  site = createServer((req, res) => {
    if (req.method === "POST") { const p = []; req.on("data", (d) => p.push(d)).on("end", () => { got.push(Buffer.concat(p).toString("latin1")); res.end(); }); return; }
    res.setHeader("content-type", "text/html").end(`<!doctype html><title>t</title><body>${PAGES[req.url] ?? ""}`);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${site.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.FNQ_SHELL });
});
after(async () => { await browser?.close(); site?.close(); });

async function paste(path, html) {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  await context.addInitScript({ content: `(${standIn})();\n${readFileSync(new URL("../../extension/upload-page.js", import.meta.url), "utf8")}` });
  const page = await context.newPage();
  await page.goto(base + path);
  await page.evaluate(async (text) => {
    const c = new OffscreenCanvas(8, 8); c.getContext("2d").fillRect(0, 0, 4, 4);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": await c.convertToBlob(), ...(text ? { "text/html": new Blob([text], { type: "text/html" }) } : {}) })]);
  }, html);
  got = [];
  await page.locator("#t").click();
  await page.keyboard.press("Meta+v");
  await new Promise((r) => setTimeout(r, 800));
  const inside = await page.locator("#t").evaluate((n) => n.innerHTML ?? "");
  await context.close();
  return { all: got.join(""), inside };
}

test("a page that reads a pasted picture gets the clean one", { skip }, async () => {
  assert.equal((await paste("/reads")).all, "CLEANED");
});
test("a picture that the browser itself puts into a text is clean", { skip }, async () => {
  assert.equal((await paste("/rich")).all, "CLEANED");
});
test("a picture that was copied from a page is clean as well", { skip }, async () => {
  assert.equal((await paste("/reads", '<meta charset="utf-8"><img src="https://example.org/a.png">')).all, "CLEANED");
});
test("a pasted piece of a table stays a table", { skip }, async () => {
  const { inside } = await paste("/table", "<table><tr><td>cell</td></tr></table>");
  assert.match(inside, /<td[^>]*>cell/);
  assert.doesNotMatch(inside, /<img/);
});
