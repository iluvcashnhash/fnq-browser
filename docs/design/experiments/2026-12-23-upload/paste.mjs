/**
 * Paste, in a headless shell whose clipboard lives in memory, so the clipboard of the Mac stays as it is.
 * That browser takes no extensions, so the script of the "full" variant runs in the page instead.
 *
 *   FNQ_SHELL=/path/to/chrome-headless-shell FNQ_PLAYWRIGHT=/path/to/tests/e2e/ node paste.mjs
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(process.env.FNQ_PLAYWRIGHT ?? import.meta.url)("playwright-core");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const POST = `const post = (f) => fetch("/got", { method: "POST", body: f });`;
const CASES = {
  "paste, the page reads the files": `<textarea id="t"></textarea><script>${POST} t.onpaste = (e) => { e.preventDefault(); post(e.clipboardData.files[0]); }</script>`,
  "paste into rich text, the browser inserts": `<div id="t" contenteditable style="height:50px"></div><script>${POST} new MutationObserver(async () => { const i = t.querySelector("img"); if (i) post(await (await fetch(i.src)).blob()); }).observe(t, { childList: true, subtree: true })</script>`,
  "navigator.clipboard.read()": `<textarea id="t"></textarea><script>${POST} t.onkeydown = async (e) => { if (e.key !== "v") return; e.preventDefault(); const [c] = await navigator.clipboard.read(); post(await c.getType("image/png")); }</script>`,
};
let got = [];
const site = createServer((req, res) => {
  if (req.method === "POST") { const p = []; req.on("data", (d) => p.push(d)).on("end", () => { got.push(Buffer.concat(p).toString("latin1")); res.end(); }); return; }
  res.setHeader("content-type", "text/html").end("<!doctype html><title>t</title><body>" + (CASES[new URL(req.url, "http://x").searchParams.get("case")] ?? ""));
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${site.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.FNQ_SHELL });
console.log("browser", browser.version(), "\n\n| way | without | full |\n|---|---|---|");
for (const name of Object.keys(CASES)) {
  const row = [];
  for (const variant of ["none", "full"]) {
    const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
    if (variant === "full") await context.addInitScript({ content: `globalThis.chrome = { dom: { openOrClosedShadowRoot: (n) => n.shadowRoot } };\n${readFileSync(join(import.meta.dirname, "extension/full.js"), "utf8")}` });
    const p = await context.newPage();
    await p.goto(`${base}/?case=${encodeURIComponent(name)}`);
    await p.evaluate(async () => {
      const c = new OffscreenCanvas(8, 8); c.getContext("2d").fillRect(0, 0, 4, 4);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": await c.convertToBlob() })]);
    });
    got = [];
    await p.locator("#t").click();
    await p.keyboard.press("Meta+v");
    for (let n = 0; n < 15 && !got.length; n++) await wait(100);
    const all = got.join("");
    row.push(all.includes("PNG") ? "ORIGINAL" : all.includes("CLEANED") ? "cleaned" : "nothing");
    await context.close();
  }
  console.log(`| ${name} | ${row.join(" | ")} |`);
}
await browser.close();
site.close();
