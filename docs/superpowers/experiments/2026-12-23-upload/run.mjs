/**
 * Which ways of giving a site a file can an extension catch? Every page here sends what it got to a local server,
 * and the server looks whether the original or the cleaned bytes arrived.
 *
 *   FNQ_CHROMIUM=/path/to/chromium FNQ_PLAYWRIGHT=/path/to/tests/e2e/ node run.mjs [case …]
 *
 * Everything lives in a temporary folder with made-up files.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(process.env.FNQ_PLAYWRIGHT ?? import.meta.url)("playwright-core");
const only = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), "fnq-upload-"));
const photo = join(tmp, "photo.jpg"), second = join(tmp, "second.jpg"), folder = join(tmp, "album");
writeFileSync(photo, "SECRET one");
writeFileSync(second, "SECRET two");
mkdirSync(folder);
writeFileSync(join(folder, "inner.jpg"), "SECRET inner");

const SHARED = `<!doctype html><meta charset="utf-8"><title>t</title><style>#z{width:300px;height:120px;background:#ccc}</style><script>
const post = (how, files, note = "") => { const f = new FormData(); for (const x of files) f.append("file", x, x.webkitRelativePath || x.name); f.append("note", note); return fetch("//" + (location.host || parent.location.host) + "/got", { method: "POST", body: f, mode: "no-cors" }); };
const say = (note) => fetch("/got", { method: "POST", body: "NOTE " + note });
const zone = (fn) => { z.ondragover = (e) => e.preventDefault(); z.ondrop = (e) => { e.preventDefault(); fn(e.dataTransfer, e); }; };
</script><body>`;
const page = (body) => SHARED + body;
const PICK = `<input type="file" id="i">`;
const inner = page(`${PICK}<script>i.onchange = (e) => post("frame", i.files, e.isTrusted)</script>`);
const attr = (s) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
/** name: [HTML, how the person acts] */
const CASES = {
  "field, change": [page(`${PICK}<script>i.onchange = (e) => post("", i.files, "trusted=" + e.isTrusted)</script>`), "pick"],
  "field, input event": [page(`${PICK}<script>i.oninput = () => post("", i.files)</script>`), "pick"],
  "field, page listens at the window first": [SHARED.replace("<script>", `<script>addEventListener("change", (e) => post("", e.target.files), true);`) + PICK, "pick"],
  "field, page looks every 5 ms": [page(`${PICK}<script>const t = setInterval(() => { if (i.files.length) { clearInterval(t); post("", i.files); } }, 5)</script>`), "pick"],
  "several files": [page(`<input type="file" id="i" multiple><script>i.onchange = () => post("", i.files)</script>`), "pick2"],
  "plain form, sent later": [page(`<form method="post" action="/got" enctype="multipart/form-data"><input type="file" id="i" name="file"><button id="s">ok</button></form>`), "pick+submit-later"],
  "plain form, sent at once": [page(`<form method="post" action="/got" enctype="multipart/form-data"><input type="file" id="i" name="file"><button id="s">ok</button></form>`), "pick+submit-now"],
  "plain form, sent by the page": [page(`<form id="f" method="post" action="/got" enctype="multipart/form-data"><input type="file" id="i" name="file"></form><script>i.onchange = () => f.submit()</script>`), "pick"],
  "button opens a hidden field": [page(`<input type="file" id="h" hidden><button id="i">up</button><script>i.onclick = () => h.click(); h.onchange = () => post("", h.files)</script>`), "pick"],
  "label": [page(`<label id="i">up<input type="file" id="h" hidden></label><script>h.onchange = () => post("", h.files)</script>`), "pick"],
  "showPicker()": [page(`<input type="file" id="h" hidden><button id="i">up</button><script>i.onclick = () => h.showPicker(); h.onchange = () => post("", h.files)</script>`), "pick"],
  "field never put into the page": [page(`<button id="i">up</button><script>i.onclick = () => { const h = document.createElement("input"); h.type = "file"; h.onchange = () => post("", h.files); h.click(); }</script>`), "pick"],
  "open shadow root": [page(`<x-a id="i"></x-a><script>const r = i.attachShadow({ mode: "open" }); r.innerHTML = '<input type="file">'; r.firstChild.onchange = (e) => post("", e.target.files)</script>`), "pick"],
  "closed shadow root": [page(`<x-a id="i"></x-a><script>const r = i.attachShadow({ mode: "closed" }); r.innerHTML = '<input type="file">'; r.firstChild.onchange = (e) => post("", e.target.files)</script>`), "pick"],
  "frame, same site": [page(`<iframe id="i" src="/inner"></iframe>`), "pick-frame"],
  "frame, other site": [page(`<script>document.write('<iframe id="i" src="http://localhost:' + location.port + '/inner"></iframe>')</script>`), "pick-frame"],
  "frame, srcdoc": [page(`<iframe id="i" srcdoc="${attr(inner)}"></iframe>`), "pick-frame"],
  "frame, sandboxed": [page(`<iframe id="i" sandbox="allow-scripts" src="/inner"></iframe>`), "pick-frame"],
  "whole folder in a field": [page(`<input type="file" id="i" webkitdirectory><script>i.onchange = () => post("", i.files, "path=" + i.files[0]?.webkitRelativePath)</script>`), "pick-folder"],
  "page asks for a real event": [page(`${PICK}<script>i.onchange = (e) => { if (e.isTrusted) post("", i.files); else say("refused"); }</script>`), "pick"],
  "page rewritten by document.open()": [page(`<script>onload = () => { document.open(); document.write('<body><input type="file" id="i">'); document.close(); i.onchange = () => { const f = new FormData(); f.append("file", i.files[0]); fetch("/got", { method: "POST", body: f }); }; }</script>`), "pick"],
  "open before fnq was turned on": [page(`${PICK}<script>i.onchange = () => post("", i.files)</script>`), "late"],
  "open before, page listens at the window": [page(`${PICK}<script>addEventListener("change", (e) => post("", e.target.files), true)</script>`), "late"],
  "open before, page listens for input at the window": [page(`${PICK}<script>addEventListener("input", (e) => { if (e.target.files.length) post("", e.target.files); }, true)</script>`), "late"],
  "form.submit() by script while it is cleaned": [page(`<form id="f" method="post" action="/got" enctype="multipart/form-data"><input type="file" id="i" name="file"></form><button id="s" onclick="f.submit()">ok</button>`), "pick+submit-now"],
  "showOpenFilePicker()": [page(`<button id="i">up</button><script>i.onclick = async () => { try { const [h] = await showOpenFilePicker(); post("", [await h.getFile()]); } catch (e) { say(e.name + ": " + e.message); } }</script>`), "pick"],
  "drop, files": [page(`<div id="z"></div><script>zone((d) => post("", d.files))</script>`), "drop"],
  "drop, items": [page(`<div id="z"></div><script>zone((d) => post("", [...d.items].map((i) => i.getAsFile())))</script>`), "drop"],
  "drop, webkitGetAsEntry()": [page(`<div id="z"></div><script>zone((d) => { const e = d.items[0].webkitGetAsEntry(); if (!e) return say("entry is null"); e.file((f) => post("", [f])); })</script>`), "drop"],
  "drop, getAsFileSystemHandle()": [page(`<div id="z"></div><script>zone(async (d) => { const h = await d.items[0].getAsFileSystemHandle(); if (!h) return say("handle is null"); post("", [await h.getFile()]); })</script>`), "drop"],
  "drop on the field itself": [page(`<input type="file" id="z"><script>z.onchange = () => post("", z.files)</script>`), "drop"],
  "drop, closed shadow root": [page(`<x-a id="z"></x-a><script>const r = z.attachShadow({ mode: "closed" }); r.innerHTML = '<div style="width:300px;height:120px"></div>'; const d = r.firstChild; d.ondragover = (e) => e.preventDefault(); d.ondrop = (e) => { e.preventDefault(); post("", e.dataTransfer.files); }</script>`), "drop"],
  "drop, whole folder": [page(`<div id="z"></div><script>zone((d) => { const e = d.items[0].webkitGetAsEntry(); if (!e) return say("entry is null, files=" + d.files.length); if (!e.isDirectory) return say("no folder"); e.createReader().readEntries(([x]) => x.file((f) => post("", [f]))); })</script>`), "drop-folder"],
  "drop, was the Option key seen": [page(`<div id="z"></div><script>zone((d, e) => say("alt=" + e.altKey))</script>`), "drop-alt"],
};

let got = [];
const site = createServer((req, res) => {
  const at = new URL(req.url, "http://x");
  if (req.method === "POST") {
    const parts = [];
    req.on("data", (d) => parts.push(d)).on("end", () => { got.push(Buffer.concat(parts).toString("latin1")); res.setHeader("access-control-allow-origin", "*").end("ok"); });
    return;
  }
  res.setHeader("content-type", "text/html; charset=utf-8").end(at.pathname === "/inner" ? inner : CASES[at.searchParams.get("case")]?.[0] ?? "<!doctype html>");
});
await new Promise((r) => site.listen(0, r));
const base = `http://127.0.0.1:${site.address().port}`;

cpSync(join(import.meta.dirname, "extension"), join(tmp, "ext"), { recursive: true });
const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
  executablePath: process.env.FNQ_CHROMIUM, headless: true, viewport: { width: 900, height: 600 },
  ignoreDefaultArgs: ["--disable-extensions"], args: [`--disable-extensions-except=${join(tmp, "ext")}`, `--load-extension=${join(tmp, "ext")}`],
});
const ours = (w) => w.url().endsWith("/worker.js");
const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", ours);
console.log("browser", context.browser()?.version() ?? "", "\n");

async function pick(p, target, files) {
  const [chooser] = await Promise.all([p.waitForEvent("filechooser", { timeout: 4000 }), target.click()]);
  await chooser.setFiles(files);
}
async function drop(p, files, modifiers = 0) {
  const box = await p.locator("#z").boundingBox();
  const cdp = await context.newCDPSession(p);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x: box.x + 20, y: box.y + 10, data, modifiers });
}
const ACTS = {
  "pick": (p) => pick(p, p.locator("#i"), photo),
  "pick2": (p) => pick(p, p.locator("#i"), [photo, second]),
  "pick-folder": (p) => pick(p, p.locator("#i"), folder),
  "pick-frame": (p) => pick(p, p.frameLocator("#i").locator("#i"), photo),
  "pick+submit-later": async (p) => { await pick(p, p.locator("#i"), photo); await wait(400); await p.locator("#s").click(); },
  "pick+submit-now": async (p) => { await pick(p, p.locator("#i"), photo); await p.evaluate(() => document.querySelector("#s").click()); },
  "late": async (p) => {
    await p.bringToFront();
    await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await late(tab.id); });
    await pick(p, p.locator("#i"), photo);
  },
  "drop": (p) => drop(p, [photo]),
  "drop-folder": (p) => drop(p, [folder]),
  "drop-alt": (p) => drop(p, [photo], 1),
};

const verdict = () => {
  const all = got.join("\n");
  const note = /NOTE (.*)/.exec(all)?.[1] ?? /name="note"\r\n\r\n(.*)\r\n/.exec(all)?.[1] ?? "";
  const what = /SECRET/.test(all) ? "ORIGINAL" : /CLEANED/.test(all) ? `cleaned${(all.match(/CLEANED/g).length > 1) ? " ×" + all.match(/CLEANED/g).length : ""}` : "nothing";
  return what + (note ? ` (${note})` : "");
};
// Helium aborts page loads for a moment after launch.
const first = await context.newPage();
for (let quick = 0, n = 0; quick < 8 && n < 100; n++) {
  const started = Date.now();
  quick = await first.goto(`${base}/warm-up`).then(() => Date.now() - started < 150, () => false) ? quick + 1 : 0;
  await wait(50);
}
await first.close();
const table = {};
for (const variant of ["none", "simple", "full"]) {
  await worker.evaluate((v) => use(v), variant);
  for (const [name, [, act]] of Object.entries(CASES)) {
    if (only.length && !only.includes(name)) continue;
    got = [];
    const p = await context.newPage();
    let trouble = "";
    try {
      if (act === "late") await worker.evaluate(() => use("none"));
      await p.goto(`${base}/?case=${encodeURIComponent(name)}`);
      if (act === "late" && variant !== "full") { await pick(p, p.locator("#i"), photo); } else await ACTS[act](p);
    } catch (e) { trouble = ` [${e.message.split("\n")[0]}]`; }
    for (let n = 0; n < 15 && !got.length; n++) await wait(100);
    await wait(150);
    (table[name] ??= {})[variant] = verdict() + trouble;
    if (act === "late") await worker.evaluate((v) => use(v), variant);
    await p.close();
  }
}
const short = Object.entries(table).map(([name, r]) => `| ${name} | ${r.none} | ${r.simple} | ${r.full} |`);
console.log(["| way | without | simple | full |", "|---|---|---|---|", ...short].join("\n"));

await context.close();
site.close();
rmSync(tmp, { recursive: true, force: true });
