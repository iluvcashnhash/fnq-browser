/**
 * Do real sites take the files that the "full" variant hands to them? Every file is made up and carries a mark.
 * The stand-in for the cleaning turns SECRETnn into CLEANDnn, which is as long, so photos and PDFs stay readable.
 * Looked at: what the scripts of the page get to see, and what the browser sends over the network (its own log).
 *
 *   FNQ_CHROMIUM=/path/to/chromium FNQ_PLAYWRIGHT=/path/to/tests/e2e/ node sites.mjs <folder for screenshots> [site or site:pick or site:drop …]
 *
 * This sends made-up files to the sites below. They need no account, and none of them publishes the files.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(process.env.FNQ_PLAYWRIGHT ?? import.meta.url)("playwright-core");
const [shots, ...only] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** site: [address, kind of file, what to click, where to drop] */
const SITES = {
  jimpl: ["https://jimpl.com/", "jpg", "input[type=file]", "text=Drag and drop an image here"],
  tinypng: ["https://tinypng.com/", "jpg", "input[type=file]", "text=Drop your images here"],
  squoosh: ["https://squoosh.app/", "jpg", "button[class*=load-img], [class*=load-blob] button, button:has(svg)", "text=Drop"],
  ilovepdf: ["https://www.ilovepdf.com/compress_pdf", "pdf", "text=Select PDF files", "text=Select PDF files"],
  smallpdf: ["https://smallpdf.com/compress-pdf", "pdf", "text=Choose Files", "text=or drop files here"],
};
const tmp = mkdtempSync(join(tmpdir(), "fnq-sites-"));

/** A real picture, drawn by the browser, with an EXIF part that names a maker. */
function photo(jpeg, mark) {
  const text = Buffer.from(mark + "\0\0\0\0"), tiff = Buffer.alloc(26 + text.length);
  tiff.write("MM\0*", 0, "latin1"); tiff.writeUInt32BE(8, 4); tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x010f, 10); tiff.writeUInt16BE(2, 12); tiff.writeUInt32BE(mark.length + 1, 14); tiff.writeUInt32BE(26, 18);
  text.copy(tiff, 26);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]), head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}
function pdf(mark) {
  const draw = "BT /F1 24 Tf 72 700 Td (A made-up page) Tj ET";
  const parts = [`<< /Author (${mark}) >>`, "<< /Type /Catalog /Pages 3 0 R >>", "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 3 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const at = [];
  parts.forEach((p, n) => { at.push(out.length); out += `${n + 1} 0 obj\n${p}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, "0") + " 00000 n \n").join("")}`;
  return Buffer.from(out + `trailer\n<< /Size ${parts.length + 1} /Root 2 0 R /Info 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

// The extension of the experiment, allowed on the five sites, with a stand-in that keeps the length.
const ext = join(tmp, "ext");
cpSync(join(import.meta.dirname, "extension"), ext, { recursive: true });
const edit = (name, from, to) => {
  const old = readFileSync(join(ext, name), "utf8"), now = old.replace(from, to);
  if (old === now) throw new Error("nothing to replace in " + name);
  writeFileSync(join(ext, name), now);
};
edit("manifest.json", /"host_permissions": \[.*\]/, `"host_permissions": ["https://*/*"]`);
edit("worker.js", /matches: \[.*?\]/, `matches: ["https://*/*"]`);
edit("full.js", /const clean = async[\s\S]*?\n};/, `const clean = async (file) => {
  await new Promise((r) => setTimeout(r, 60));
  const text = new TextDecoder("latin1").decode(await file.arrayBuffer());
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (const m of text.matchAll(/SECRET/g)) bytes.set(new TextEncoder().encode("CLEAND"), m.index);
  return new File([bytes], file.name, { type: file.type });
};`);

/** In the page: note what its own scripts could read. fnq listens one step earlier, at the window. */
const watcher = () => {
  globalThis.seen = [];
  const note = async (how, files) => { for (const f of files ?? []) seen.push(how + ":" + (/(SECRET|CLEAND)\d\d/.exec(new TextDecoder("latin1").decode(await f.arrayBuffer()))?.[0] ?? "no mark")); };
  for (const type of ["input", "change"]) document.addEventListener(type, (e) => { const t = e.composedPath()[0]; if (t?.type === "file") note(type, t.files); }, true);
  document.addEventListener("drop", (e) => note("drop", [...e.dataTransfer.files]), true);
};

const plan = Object.keys(SITES).flatMap((n) => ["pick", "drop"].map((act) => [n, act])).filter(([n, act]) => !only.length || only.includes(n) || only.includes(`${n}:${act}`));
const rows = [];
let number = 10;
for (const variant of ["none", "full"]) {
  const log = join(tmp, `${variant}.json`);
  const context = await chromium.launchPersistentContext(join(tmp, "profile-" + variant), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, viewport: { width: 1100, height: 800 }, locale: "en-US",
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--disable-quic", `--log-net-log=${log}`, "--net-log-capture-mode=Everything"],
  });
  const ours = (w) => w.url().endsWith("/worker.js");
  const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", ours);
  if (variant === "none") console.log("browser", context.browser()?.version() ?? "", "\n");
  await worker.evaluate((v) => use(v), variant);
  await context.addInitScript(watcher);
  const first = await context.newPage();
  const drawn = Buffer.from(await first.evaluate(async () => {
    const c = new OffscreenCanvas(640, 480), g = c.getContext("2d");
    for (let x = 0; x < 640; x += 16) { g.fillStyle = `hsl(${x / 2} 70% 55%)`; g.fillRect(x, 0, 16, 480); }
    return [...new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg" })).arrayBuffer())];
  }));
  await wait(3000); // Helium aborts page loads for a moment after launch
  await Promise.all(plan.map(async ([name, act]) => {
    const [address, kind, button, zone] = SITES[name];
    const id = String(number++), file = join(tmp, `made-up-${id}.${kind}`), row = { name, act, variant, id, trouble: "" };
    writeFileSync(file, kind === "jpg" ? photo(drawn, "SECRET" + id) : pdf("SECRET" + id));
    rows.push(row);
    const p = await context.newPage();
    try {
      await p.goto(address, { waitUntil: "domcontentloaded", timeout: 40000 });
      await wait(7000);
      if (act === "pick") {
        const [chooser] = await Promise.all([p.waitForEvent("filechooser", { timeout: 8000 }), p.locator(button).first().click({ timeout: 8000 })]);
        await chooser.setFiles(file);
      } else {
        const box = await p.locator(zone).first().boundingBox({ timeout: 8000 });
        const cdp = await context.newCDPSession(p);
        const data = { items: [], files: [file], dragOperationsMask: 1 };
        for (const type of ["dragEnter", "dragOver", "drop"]) { await cdp.send("Input.dispatchDragEvent", { type, x: box.x + box.width / 2, y: box.y + box.height / 2, data }); await wait(150); }
      }
      await wait(15000);
      row.seen = await p.evaluate(() => [...new Set(globalThis.seen)].join(" ")).catch(() => "page changed");
    } catch (e) { row.trouble = e.message.split("\n")[0]; }
    await p.screenshot({ path: join(shots, `${name}-${act}-${variant}.png`), timeout: 8000 }).catch(() => {});
    row.end = p.url();
    await p.close();
  }));
  await context.close();
  // The log has the bytes as they were before encryption, in base64.
  const sent = [];
  for (const m of readFileSync(log, "utf8").matchAll(/"bytes":"([^"]+)"/g)) sent.push(Buffer.from(m[1], "base64").toString("latin1"));
  const all = sent.join("");
  for (const row of rows.filter((r) => r.variant === variant)) {
    const has = (word) => [word + row.id, Buffer.from(word + row.id).toString("hex")].some((w) => all.includes(w));
    row.sent = [has("SECRET") && "ORIGINAL", has("CLEAND") && "cleaned"].filter(Boolean).join(" + ") || "no mark";
  }
}
console.log("| site | way | variant | scripts of the page saw | sent over the network | trouble | address at the end |\n|---|---|---|---|---|---|---|");
for (const r of rows.sort((a, b) => a.name.localeCompare(b.name) || a.act.localeCompare(b.act))) console.log(`| ${r.name} | ${r.act} | ${r.variant} | ${r.seen ?? ""} | ${r.sent} | ${r.trouble} | ${r.end} |`);
rmSync(tmp, { recursive: true, force: true });
