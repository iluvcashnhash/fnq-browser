/**
 * How long does a file take from a page through the extension to a local program and back? And can the browser itself read HEIC?
 *
 *   FNQ_CHROMIUM=… FNQ_PLAYWRIGHT=… node transfer.mjs [picture.heic]
 */
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(process.env.FNQ_PLAYWRIGHT ?? import.meta.url)("playwright-core");
const tmp = mkdtempSync(join(tmpdir(), "fnq-transfer-"));
cpSync(join(import.meta.dirname, "extension"), join(tmp, "ext"), { recursive: true });
const file = join(tmp, "ext/manifest.json");
const manifest = JSON.parse(readFileSync(file, "utf8"));
manifest.content_scripts = [{ matches: ["http://127.0.0.1/*"], js: ["probe.js"], run_at: "document_start" }];
writeFileSync(file, JSON.stringify(manifest));
// Parts of 512 KB as base64, the way fnq already sends files of the board. The answer has to stay under 1 MB.
writeFileSync(join(tmp, "ext/probe.js"), `addEventListener("message", ({ data }) => {
  if (!data.go) return;
  const bytes = crypto.getRandomValues(new Uint8Array(65536)), all = new Uint8Array(data.go).map((_, i) => bytes[i % 65536]);
  const port = chrome.runtime.connect(), part = 512 * 1024, back = [], start = performance.now();
  let at = 0, open = 0;
  const more = () => { while (open < 4 && at < all.length) { port.postMessage({ data: all.subarray(at, at += part).toBase64() }); open++; } };
  port.onMessage.addListener((m) => {
    if ("gone" in m) return document.documentElement.setAttribute("took", "no program: " + m.gone);
    back.push(Uint8Array.fromBase64(m.data)); open--; more();
    if (!open) { const f = new Blob(back); document.documentElement.setAttribute("took", f.size === all.length ? Math.round(performance.now() - start) : "wrong size"); port.disconnect(); }
  });
  more();
});`);
const echo = join(tmp, "echo.mjs");
writeFileSync(echo, `#!${process.execPath}
let b = Buffer.alloc(0);
process.stdin.on("data", (d) => { b = Buffer.concat([b, d]); while (b.length >= 4 && b.length >= 4 + b.readUInt32LE()) { const n = 4 + b.readUInt32LE(); process.stdout.write(b.subarray(0, n)); b = b.subarray(n); } }).on("end", () => process.exit());`);
chmodSync(echo, 0o755);
const site = createServer((req, res) => (req.url === "/heic" ? res.setHeader("content-type", "image/heic").end(readFileSync(process.argv[2])) : res.setHeader("content-type", "text/html").end("<!doctype html>")));
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
  executablePath: process.env.FNQ_CHROMIUM, headless: true, ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${join(tmp, "ext")}`, `--load-extension=${join(tmp, "ext")}`],
});
const ours = (w) => w.url().endsWith("/worker.js");
const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", ours);
mkdirSync(join(tmp, "profile/NativeMessagingHosts"), { recursive: true });
writeFileSync(join(tmp, "profile/NativeMessagingHosts/fnq.upload.experiment.json"), JSON.stringify({
  name: "fnq.upload.experiment", description: "experiment", path: echo, type: "stdio", allowed_origins: [`chrome-extension://${new URL(worker.url()).host}/`],
}));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${site.address().port}/`);
for (const mb of [5, 5, 25, 100]) {
  const took = await page.evaluate(async (n) => {
    document.documentElement.removeAttribute("took");
    postMessage({ go: n });
    for (let i = 0; i < 1200; i++) { await new Promise((r) => setTimeout(r, 25)); const t = document.documentElement.getAttribute("took"); if (t) return t; }
    return "too long";
  }, mb * 1024 * 1024);
  console.log(`${mb} MB there and back: ${took} ms`);
}
if (process.argv[2]) console.log("HEIC in the browser:", await page.evaluate(async () => { const b = await (await fetch("/heic")).blob(); try { const i = await createImageBitmap(b); return `${i.width}x${i.height}`; } catch (e) { return `${e.name}: ${e.message}`; } }));
await context.close();
site.close();
rmSync(tmp, { recursive: true, force: true });
