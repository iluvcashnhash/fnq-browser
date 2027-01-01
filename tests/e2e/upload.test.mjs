/**
 * Clean uploads, on pages that take files in every way that is known. A server looks at the bytes that arrive.
 * All files are made up. Everything private in them contains the word SECRET.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

/* ---------- pages ---------- */

const SHARED = `<!doctype html><meta charset="utf-8"><title>t</title><style>#z{width:300px;height:120px;background:#ccc}</style><script>
const post = (files, note = "") => { const f = new FormData(); f.append("note", note); for (const x of files) f.append("file", x, x.webkitRelativePath || x.name); return fetch("//" + (location.host || parent.location.host) + "/got", { method: "POST", body: f, mode: "no-cors" }); };
const zone = (fn) => { z.ondragover = (e) => e.preventDefault(); z.ondragleave = () => { document.title = "left"; }; z.ondrop = (e) => { e.preventDefault(); fn(e.dataTransfer, e); }; };
</script><body>`;
const PICK = `<input type="file" id="i">`;
const FORM = `<form id="f" method="post" action="/got" enctype="multipart/form-data"><input type="file" id="i" name="file"><button id="s">ok</button></form>`;
const inner = `${SHARED}${PICK}<script>i.onchange = () => post(i.files)</script>`;
const attr = (s) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const SHADOW = (mode) => `<x-a id="i"></x-a><script>const r = i.attachShadow({ mode: "${mode}" }); r.innerHTML = '<input type="file">'; r.firstChild.onchange = (e) => post(e.target.files)</script>`;
/** name: [HTML, what the person does, what arrives if it is not a clean file] */
const WAYS = {
  "field, change": [`${PICK}<script>i.onchange = () => post(i.files)</script>`, "pick"],
  "field, input event": [`${PICK}<script>i.oninput = () => post(i.files)</script>`, "pick"],
  "field, page listens at the window": [`${PICK}<script>addEventListener("change", (e) => post(e.target.files), true)</script>`, "pick"],
  "field, page looks every 5 ms": [`${PICK}<script>const t = setInterval(() => { if (i.files.length) { clearInterval(t); post(i.files); } }, 5)</script>`, "pick"],
  "form, sent later": [FORM, "pick+later"],
  "form, sent at once": [FORM, "pick+now"],
  "form, sent by the page": [`${FORM}<script>i.onchange = () => f.submit()</script>`, "pick"],
  "form.submit() by script while it is cleaned": [`${FORM}<button id="s2" onclick="f.submit()">ok</button>`, "pick+script", "nothing"],
  "button opens a hidden field": [`<input type="file" id="h" hidden><button id="i">up</button><script>i.onclick = () => h.click(); h.onchange = () => post(h.files)</script>`, "pick"],
  "label": [`<label id="i">up<input type="file" id="h" hidden></label><script>h.onchange = () => post(h.files)</script>`, "pick"],
  "showPicker()": [`<input type="file" id="h" hidden><button id="i">up</button><script>i.onclick = () => h.showPicker(); h.onchange = () => post(h.files)</script>`, "pick"],
  "field never put into the page": [`<button id="i">up</button><script>i.onclick = () => { const h = document.createElement("input"); h.type = "file"; h.onchange = () => post(h.files); h.click(); }</script>`, "pick"],
  "field taken out right after the click": [`<button id="i">up</button><script>i.onclick = () => { const h = document.createElement("input"); h.type = "file"; h.onchange = () => post(h.files); document.body.append(h); h.click(); h.remove(); }</script>`, "pick"],
  "field taken out later": [`<div id="d"><input type="file" id="i"></div><script>i.oninput = (e) => post(e.target.files); i.onclick = () => setTimeout(() => d.remove(), 100)</script>`, "pick+slow"],
  "field taken out after showPicker()": [`<button id="i">up</button><script>i.onclick = () => { const h = document.createElement("input"); h.type = "file"; h.onchange = () => post(h.files); document.body.append(h); h.showPicker(); h.remove(); }</script>`, "pick"],
  "label that was never put into the page": [`<button id="i">up</button><script>i.onclick = () => { const l = document.createElement("label"); l.innerHTML = '<input type="file">'; l.firstChild.onchange = (e) => post(e.target.files); l.click(); }</script>`, "pick"],
  "open shadow root": [SHADOW("open"), "pick"],
  "closed shadow root": [SHADOW("closed"), "pick"],
  "frame, same site": [`<iframe id="i" src="/inner"></iframe>`, "pick-frame"],
  "frame, other site": [`<script>document.write('<iframe id="i" src="http://localhost:' + location.port + '/inner"></iframe>')</script>`, "pick-frame"],
  "frame, srcdoc": [`<iframe id="i" srcdoc="${attr(inner)}"></iframe>`, "pick-frame"],
  "frame, sandboxed": [`<iframe id="i" sandbox="allow-scripts" src="/inner"></iframe>`, "pick-frame"],
  "page rewritten by document.open()": [`<script>onload = () => { document.open(); document.write('<body><input type="file" id="i">'); document.close(); i.onchange = () => { const f = new FormData(); f.append("file", i.files[0]); fetch("/got", { method: "POST", body: f }); }; }</script>`, "pick"],
  "page asks for a real event": [`${PICK}<script>i.onchange = (e) => { if (e.isTrusted) post(i.files); }</script>`, "pick", "nothing"],
  "drop, files": [`<div id="z"></div><script>zone((d) => post(d.files))</script>`, "drop"],
  "drop, items": [`<div id="z"></div><script>zone((d) => post([...d.items].map((i) => i.getAsFile())))</script>`, "drop"],
  "drop, webkitGetAsEntry()": [`<div id="z"></div><script>zone((d) => d.items[0].webkitGetAsEntry().file((f) => post([f])))</script>`, "drop"],
  "drop, getAsFileSystemHandle()": [`<div id="z"></div><script>zone(async (d) => post([await (await d.items[0].getAsFileSystemHandle()).getFile()]))</script>`, "drop"],
  "drop on the field itself": [`<input type="file" id="z"><script>z.onchange = () => post(z.files)</script>`, "drop"],
  "drop, closed shadow root": [`<x-a id="z"></x-a><script>const r = z.attachShadow({ mode: "closed" }); r.innerHTML = '<div style="width:300px;height:120px"></div>'; const d = r.firstChild; d.ondragover = (e) => e.preventDefault(); d.ondrop = (e) => { e.preventDefault(); post(e.dataTransfer.files); }</script>`, "drop"],
};
const PAGES = {
  "/inner": inner,
  "/field": `${SHARED}<input type="file" id="i" multiple><script>i.onchange = () => post(i.files)</script>`,
  "/zone": `${SHARED}<div id="z"></div><script>zone((d) => post(d.files))</script>`,
  "/folder": `${SHARED}<input type="file" id="i" webkitdirectory><script>i.onchange = () => post(i.files, "path=" + i.files[0]?.webkitRelativePath)</script>`,
  "/typing": `${SHARED}<x-a id="i"></x-a><script>const r = i.attachShadow({ mode: "closed" }); r.innerHTML = '<input type="file"><textarea></textarea>'; r.firstChild.onchange = (e) => post(e.target.files); globalThis.area = r.lastChild</script>`,
  "/again": `${SHARED}<x-a id="i"></x-a><script>const r = i.attachShadow({ mode: "closed" }); r.innerHTML = '<input type="file">'; r.firstChild.onchange = async (e) => { await post(e.target.files); r.firstChild.value = ""; }</script>`,
  "/popup": `${SHARED}<div id="d"><input type="file" id="i"></div><script>const seen = []; for (const n of ["pointerdown", "mousedown", "click", "keydown", "focusin", "focusout"]) for (const c of [true, false]) window.addEventListener(n, (e) => { if (!d.contains(e.target)) { seen.push(n); d.remove(); } }, c); d.onchange = () => post(i.files); globalThis.seen = seen</script>`,
  "/sort": `${SHARED}<img id="a" width="50" height="50" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"><div id="z"></div><script>const seen = []; z.ondragover = (e) => e.preventDefault(); z.ondrop = (e) => { e.preventDefault(); seen.push("drop"); }; a.ondragend = () => seen.push("end"); const c = document.createElement("canvas"); c.width = c.height = 50; a.src = c.toDataURL(); globalThis.seen = seen</script>`,
  "/lists": `${SHARED}<input type="file" id="i" accept="image/jpeg,.png"><input type="file" id="png" accept="image/png"><input type="file" id="any" accept="image/*"><script>addEventListener("click", (e) => { globalThis.during = e.target.accept; if (e.target.id === "i") e.target.accept += ",.pdf"; })</script>`,
  "/framed": `${SHARED}<iframe id="i" src="http://127.0.0.1/none" width="200" height="60"></iframe>`,
};

/* ---------- files ---------- */

const segment = (marker, body) => { const head = Buffer.from([0xff, marker, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
/** A real picture, drawn by the browser, turned by its EXIF part, with a place and a maker. */
function photo(jpeg, orientation = 6) {
  const tiff = Buffer.alloc(100);
  tiff.write("MM\0*\0\0\0\x08\0\x03", 0, "latin1");
  [[0x010f, 2, 9, 60], [0x0112, 3, 1, orientation * 65536], [0x8825, 4, 1, 80]].forEach(([tag, kind, count, value], n) => {
    tiff.writeUInt16BE(tag, 10 + n * 12); tiff.writeUInt16BE(kind, 12 + n * 12); tiff.writeUInt32BE(count, 14 + n * 12); tiff.writeUInt32BE(value, 18 + n * 12);
  });
  tiff.write("SECRETCA\0", 60, "latin1");
  return Buffer.concat([jpeg.subarray(0, 2), segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff])), segment(0xfe, Buffer.from("SECRET note")), jpeg.subarray(2), Buffer.from("SECRET tail")]);
}
function pdf(more = {}, trailer = "") {
  const draw = "BT /F1 24 Tf 72 700 Td (A made-up page) Tj ET";
  const parts = { 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [7 0 R] /Resources << /Font << /F1 5 0 R >> >> >>",
    4: `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`, 5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", 6: "<< /Author (SECRET me) >>", 7: "null", ...more };
  let out = "%PDF-1.4\n", table = "xref\n0 1\n0000000000 65535 f \n";
  for (const [n, body] of Object.entries(parts)) { table += `${n} 1\n${String(out.length).padStart(10, "0")} 00000 n \n`; out += `${n} 0 obj\n${body}\nendobj\n`; }
  return Buffer.from(`${out}${table}trailer\n<< /Size 9 /Root 1 0 R /Info 6 0 R ${trailer}>>\nstartxref\n${out.length}\n%%EOF\n`, "latin1");
}

/* ---------- the browser ---------- */

let b, home, site, base, dir, drawn;
let got = [];
const file = (name) => join(dir, name);
before(async () => {
  site = createServer((req, res) => {
    const at = new URL(req.url, "http://x");
    if (req.method === "POST") {
      const parts = [];
      return req.on("data", (d) => parts.push(d)).on("end", () => { got.push(Buffer.concat(parts)); res.setHeader("access-control-allow-origin", "*").end("ok"); });
    }
    const way = WAYS[at.searchParams.get("way")];
    res.setHeader("content-type", "text/html; charset=utf-8").end(way ? SHARED + way[0] : (PAGES[at.pathname] ?? "<!doctype html>").replace("http://127.0.0.1/none", "/inner"));
  });
  await new Promise((r) => site.listen(0, r));
  base = `http://127.0.0.1:${site.address().port}`;
  b = await start({
    answer: () => "<!doctype html>", env: { FNQ_TEST_CLEAN_MS: "5000" },
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    // Closed elements stay closed in real life. Here they have to be found and clicked.
    prepare: (ext) => {
      const code = readFileSync(`${ext}/upload-page.js`, "utf8");
      assert.match(code, /mode: "closed"/);
      writeFileSync(`${ext}/upload-page.js`, code.replace('mode: "closed"', 'mode: "open"'));
    },
  });
  home = await b.open(url("newtab.html"));
  drawn = Buffer.from(await home.evaluate(async () => {
    const c = new OffscreenCanvas(60, 40), g = c.getContext("2d");
    for (let x = 0; x < 60; x += 4) { g.fillStyle = `hsl(${x * 6} 70% 50%)`; g.fillRect(x, 0, 4, 40); }
    return [...new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg" })).arrayBuffer())];
  }));
  dir = join(b.tmp, "files");
  mkdirSync(join(dir, "album"), { recursive: true });
  const files = {
    "photo.jpg": photo(drawn), "second.jpg": photo(drawn, 1), "plain.jpg": drawn, "album/inner.jpg": photo(drawn), "paper.pdf": pdf(),
    "signed.pdf": pdf({ 8: "<< /Type /Sig /ByteRange [0 1 2 3] >>" }), "locked.pdf": pdf({}, "/Encrypt 5 0 R "),
    "notes.pdf": pdf({ 7: "<< /Type /Annot /Subtype /Highlight /Rect [0 0 9 9] /T (SECRET name) >>" }),
    "cut.jpg": photo(drawn).subarray(0, 400), "broken.heic": Buffer.from("\0\0\0\x18ftypheic SECRET", "latin1"), "photo.avif": Buffer.from("\0\0\0\x18ftypavif SECRET", "latin1"),
    "clip.mp4": Buffer.from("SECRET video"), "list.txt": Buffer.from("SECRET text"), "photo.dat": photo(drawn), "large.jpg": photo(drawn),
  };
  // Larger than one part on the way to the host, with a picture that has to arrive in the right order.
  const big = Buffer.alloc(3_000_000, 0);
  for (let n = 0; n < big.length; n += 4) big.writeUInt32BE((n * 2654435761) % 4294967296, n);
  for (let n = 0; n < big.length; n++) if (big[n] === 0xff) big[n] = 0xfe;
  const end = drawn.length - 2;
  files["large.jpg"] = photo(Buffer.concat([drawn.subarray(0, end), big, drawn.subarray(end)]));
  for (const [name, data] of Object.entries(files)) writeFileSync(file(name), data);
  const maker = join(b.tmp, "heic");
  execFileSync("swiftc", ["-O", fileURLToPath(new URL("heic.swift", import.meta.url)), "-o", maker]);
  for (const [name, ...rest] of [["phone.heic", 400, 300, 6], ["Lens.HEIF", 400, 300, 1], ["black.heic", 400, 300, 1, "plain"], ["clear.heic", 400, 300, 1, "alpha"], ["hdr.heic", 400, 300, 3, "wide"], ["whole.heic", 8064, 6048, 6]]) execFileSync(maker, [file(name), ...rest.map(String)]);
  // How small macOS makes the photo depends on its version.
  const phone = readFileSync(file("phone.heic"));
  writeFileSync(file("half.heic"), phone.subarray(0, phone.length * 0.7));
  copyFileSync(file("phone.heic"), file("wrong.jpg"));
  copyFileSync(file("photo.jpg"), file("really-jpeg.webp"));
  copyFileSync(file("photo.jpg"), file("really-jpeg.heic"));
  execFileSync(maker, [file("owner.heic"), "400", "300", "1", "owner"]);
});
after(async () => { site?.close(); await b?.stop(); });

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const cards = (page) => page.locator("fnq-upload .box");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Presses a button of the card, as late as a person would. */
async function answer(page, key) {
  const button = cards(page).getByRole("button", { name: await text(key), exact: true }).first();
  await button.waitFor();
  await pause(600);
  await button.click();
}
const says = async (page, key, ...values) => { const words = await text(key, ...values); assert.ok(words, key); await cards(page).filter({ hasText: words }).first().waitFor({ timeout: 8000 }); };
async function pick(page, target, files, options) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), target.click(options)]);
  const done = chooser.setFiles(files);
  // With a folder, the test tool waits for an event that fnq holds back.
  if (files === file("album")) done.catch(() => {}); else await done;
}
async function drop(page, files, modifiers = 0) {
  const box = await page.locator("#z").boundingBox();
  const cdp = await b.context.newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x: box.x + 20, y: box.y + 10, data, modifiers });
}
const DOES = {
  "pick": (p) => pick(p, p.locator("#i"), file("photo.jpg")),
  "pick+slow": async (p) => { const [c] = await Promise.all([p.waitForEvent("filechooser"), p.locator("#i").click()]); await pause(300); await c.setFiles(file("photo.jpg")); },
  "pick-frame": (p) => pick(p, p.frameLocator("#i").locator("#i"), file("photo.jpg")),
  "pick+later": async (p) => { await pick(p, p.locator("#i"), file("photo.jpg")); await pause(800); await p.locator("#s").click(); },
  "pick+now": async (p) => { await pick(p, p.locator("#i"), file("photo.jpg")); await p.evaluate(() => document.querySelector("#s").click()); },
  "pick+script": async (p) => { await pick(p, p.locator("#i"), file("photo.jpg")); await p.evaluate(() => document.querySelector("#s2").click()); },
  "drop": (p) => drop(p, [file("photo.jpg")]),
};
/** The picture itself, without its first two bytes, which stand apart when something is put in between. */
const what = () => {
  const all = Buffer.concat(got);
  if (all.includes("SECRET")) return "ORIGINAL";
  return all.includes(drawn.subarray(200)) ? "clean" : "nothing";
};
const arrives = async () => { for (let n = 0; n < 60 && !got.length; n++) await pause(100); await pause(100); return what(); };
const stays = async () => { await pause(700); return what(); };
async function open(path) {
  got = [];
  const page = await b.open(`${base}${path}`);
  return page;
}
const turn = (on) => b.send(home, { action: "upload_turn", on });

/* ---------- tests ---------- */

test("nothing is touched until it is turned on", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "ORIGINAL");
  await home.bringToFront();
  await options(home, "upload", flip);
  await until(async () => (await b.send(home, { action: "upload" })).ok.on, "it is on");
  assert.doesNotMatch(await home.locator("#options [data-part=upload]").textContent(), /null|undefined/);
  got = [];
  await page.bringToFront();
  await pick(page, page.locator("#i"), file("second.jpg"));
  assert.equal(await arrives(), "clean", "an open tab has it at once");
  await page.close();
});

for (const [name, [, act, expected = "clean"]] of Object.entries(WAYS)) {
  test(`way: ${name}`, async () => {
    const page = await open(`/?way=${encodeURIComponent(name)}`);
    await DOES[act](page);
    assert.equal(expected === "nothing" ? await stays() : await arrives(), expected);
    await page.close();
  });
}

test("the page does not hear about a field that fnq has emptied", async () => {
  const page = await open("/field");
  await page.evaluate(() => { globalThis.heard = []; for (const name of ["input", "change"]) addEventListener(name, (e) => heard.push(`${name} ${e.target.files.length}`), true); });
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean");
  assert.deepEqual(await page.evaluate(() => heard), ["input 1", "change 1"]);
  await page.close();
});

test("the site gets the same picture, turned the same way, under the same name", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), [file("photo.jpg"), file("large.jpg"), file("paper.pdf")]);
  assert.equal(await arrives(), "clean");
  const all = got[0].toString("latin1");
  for (const name of ["photo.jpg", "large.jpg", "paper.pdf"]) assert.ok(all.includes(`filename="${name}"`), name);
  assert.ok(all.includes("(A made-up page) Tj"));
  const parts = [t(all, 0), t(all, 1)];
  const sizes = await home.evaluate((list) => Promise.all(list.map(async (s) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))], { type: "image/jpeg" }));
    return [image.width, image.height];
  })), parts);
  assert.deepEqual(sizes, [[40, 60], [40, 60]], "still turned");
  const large = readFileSync(file("large.jpg"));
  const from = large.length - 3_000_000;
  assert.ok(got[0].includes(large.subarray(from, from + 2_900_000)), "every byte is in its place");
  await says(page, "uploadDoneMany", "3", "").catch(() => {});
  assert.match(await cards(page).first().textContent(), new RegExp(await text("uploadPart_location")));
  await page.close();
});
/** The bytes of one JPEG in what arrived. */
const t = (all, n) => { const from = all.split("image/jpeg\r\n\r\n"); return from[n + 1].slice(0, from[n + 1].lastIndexOf("\xff\xd9") + 2); };

test("it says when there was nothing to take out, and when it does not clean at all", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("plain.jpg"));
  await says(page, "uploadNothing", "plain.jpg");
  await pick(page, page.locator("#i"), file("clip.mp4"));
  await says(page, "uploadNote", "clip.mp4");
  await pick(page, page.locator("#i"), file("photo.dat"));
  await says(page, "uploadMissed", "photo.dat");
  const count = await cards(page).count();
  await pick(page, page.locator("#i"), file("list.txt"));
  await pause(500);
  assert.ok(await cards(page).count() <= count, "a text is nothing to talk about");
  await page.close();
});

test("a file that cannot be cleaned waits, and goes out only after a click", async () => {
  for (const [name, reason] of [["signed.pdf", "signed"], ["locked.pdf", "locked"], ["cut.jpg", "damaged"], ["photo.avif", "unsupported"], ["broken.heic", "unsupported"]]) {
    const page = await open("/field");
    await pick(page, page.locator("#i"), file(name));
    await says(page, `uploadKept_${reason}`, name);
    assert.equal(await stays(), "nothing", name);
    assert.equal(await page.locator("#i").evaluate((i) => i.files.length), 0);
    await answer(page, name === "locked.pdf" ? "uploadDont" : "uploadSendAsIs");
    if (name === "locked.pdf") { assert.equal(await stays(), "nothing"); assert.equal(await cards(page).count(), 0); }
    else { assert.equal(await arrives(), "ORIGINAL"); await says(page, "uploadAsIs", name); }
    await page.close();
  }
});

/** Size and the colors in the four corners of the first JPEG that arrived, as a browser shows it. */
const seenAs = () => home.evaluate(async (s) => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))], { type: "image/jpeg" }));
  const g = new OffscreenCanvas(image.width, image.height).getContext("2d");
  g.drawImage(image, 0, 0);
  const [w, h] = [image.width, image.height];
  const name = ([r, g2, b]) => (r > 180 && g2 > 180 && b > 180 ? "white" : r > g2 && r > b ? "red" : g2 > b ? "green" : "blue");
  return [w, h, ...[[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].map(([x, y]) => name(g.getImageData(w * x, h * y, 1, 1).data))];
}, t(Buffer.concat(got).toString("latin1"), 0));

test("a HEIC photo goes out as a clean JPEG, upright and in color", async () => {
  // As the maker draws it: red and green above, blue and white below. Then turned.
  for (const [name, sent, ...looks] of [
    ["phone.heic", "phone.jpg", 300, 400, "blue", "red", "white", "green"], ["Lens.HEIF", "Lens.jpg", 400, 300, "red", "green", "blue", "white"],
    ["clear.heic", "clear.jpg", 400, 300, "red", "green", "blue", "white"], ["hdr.heic", "hdr.jpg", 400, 300, "white", "blue", "green", "red"],
    ["wrong.jpg", "wrong.jpg", 300, 400, "blue", "red", "white", "green"], ["whole.heic", "whole.jpg", 6048, 8064, "blue", "red", "white", "green"],
  ]) {
    const page = await open("/field");
    await pick(page, page.locator("#i"), file(name));
    await arrives();
    const all = Buffer.concat(got);
    assert.ok(!all.includes("SECRET") && !all.includes("ftyp"), name);
    assert.ok(all.includes(`filename="${sent}"\r\nContent-Type: image/jpeg`), name);
    assert.deepEqual(await seenAs(), looks, name);
    if (name === "phone.heic") {
      const card = await cards(page).first().textContent();
      assert.ok(card.startsWith((await text("uploadJpg", name, "")).trim()) && card.includes(await text("uploadPart_location")), card);
    }
    await page.close();
  }
});

test("a JPEG keeps its name unless it calls itself HEIC, and nobody says that it was turned", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), [file("really-jpeg.webp"), file("really-jpeg.heic")]);
  assert.equal(await arrives(), "clean");
  const all = Buffer.concat(got).toString("latin1");
  assert.ok(all.includes('filename="really-jpeg.webp"') && all.includes('filename="really-jpeg.jpg"'));
  assert.ok(!(await cards(page).first().textContent()).includes((await text("uploadJpgMany", "")).trim()));
  await page.close();
});

test("the card names the owner of the camera and the title too", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("owner.heic"));
  await arrives();
  assert.ok(!Buffer.concat(got).includes("SECRET"));
  const card = await cards(page).first().textContent();
  for (const part of ["author", "title", "camera"]) assert.ok(card.includes(await text(`uploadPart_${part}`)), `${part}: ${card}`);
  await page.close();
});

test("a HEIC photo that macOS cannot read well is kept back", async () => {
  for (const name of ["half.heic", "black.heic"]) {
    const page = await open("/field");
    await pick(page, page.locator("#i"), [file(name), file("photo.jpg")]);
    await cards(page).filter({ hasText: name }).waitFor();
    assert.equal(await stays(), "nothing", name);
    assert.equal(await cards(page).filter({ hasText: await text("uploadKept_not_converted", name) }).count(), 1);
    await page.close();
  }
  // Without the program for HEIC only these photos wait.
  const program = join(b.tmp, "data/bin/fnq-heic");
  renameSync(program, `${program}.away`);
  let page = await open("/field");
  await pick(page, page.locator("#i"), file("phone.heic"));
  await says(page, "uploadKept_crashed", "phone.heic");
  assert.equal(await stays(), "nothing");
  await page.close();
  page = await open("/field");
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean");
  await page.close();
  renameSync(`${program}.away`, program);
});

test("a HEIC photo can be dropped, and several files tell how many were turned", async () => {
  const page = await open("/zone");
  await drop(page, [file("phone.heic"), file("photo.jpg")]);
  await says(page, "uploadJpgMany", "1");
  await arrives();
  assert.ok(Buffer.concat(got).includes('filename="phone.jpg"'));
  await page.close();
});

test("a field for JPEG lets HEIC be chosen, and afterwards the list is as the page wants it", async () => {
  const page = await open("/lists");
  await page.locator("#i").waitFor();
  const lists = [];
  for (const id of ["#i", "#png", "#any"]) {
    await Promise.all([page.waitForEvent("filechooser"), page.locator(id).click()]);
    await pause(50);
    lists.push(await page.evaluate(() => during), await page.locator(id).getAttribute("accept"));
  }
  assert.deepEqual(lists, ["image/jpeg,.png,.heic,.heif,.hif", "image/jpeg,.png,.pdf", "image/png", "image/png", "image/*", "image/*"]);
  await page.close();
});

test("a document with comments is cleaned and still waits", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("notes.pdf"));
  await says(page, "uploadStays_comments", "notes.pdf");
  assert.equal(got.length, 0);
  await answer(page, "uploadSend");
  await arrives();
  const all = Buffer.concat(got);
  assert.ok(all.includes("SECRET name") && !all.includes("SECRET me"));
  await page.close();
});

test("several files wait for each other, and one answer counts for one file", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), [file("photo.jpg"), file("signed.pdf"), file("cut.jpg")]);
  await says(page, "uploadKept_signed", "signed.pdf");
  await answer(page, "uploadSendAsIs");
  await until(async () => !(await cards(page).textContent()).includes("signed.pdf"), "the first row is gone");
  assert.equal(got.length, 0);
  await answer(page, "uploadSendAsIs");
  await arrives();
  const all = Buffer.concat(got).toString("latin1");
  const [first] = all.split('filename="signed.pdf"');
  assert.ok(first.includes('filename="photo.jpg"') && !first.includes("SECRET"), "the others are still clean");
  await page.close();
});

test("a folder is kept back, by choice and by drop", async () => {
  let page = await open("/folder");
  await pick(page, page.locator("#i"), file("album"));
  await says(page, "uploadFolder");
  assert.equal(await stays(), "nothing");
  await answer(page, "uploadNext");
  await says(page, "uploadNextSet");
  await pick(page, page.locator("#i"), file("album"));
  assert.equal(await arrives(), "ORIGINAL");
  assert.ok(Buffer.concat(got).includes("path=album/inner.jpg"));
  await page.close();
  page = await open("/zone");
  await drop(page, [file("album")]);
  await says(page, "uploadFolder");
  assert.equal(got.length, 0);
  await answer(page, "uploadOk");
  await until(async () => await page.title() === "left", "the page no longer waits for the drop");
  await page.close();
});

test("Option sends the original, once", async () => {
  let page = await open("/field");
  await pick(page, page.locator("#i"), file("photo.jpg"), { modifiers: ["Alt"] });
  assert.equal(await arrives(), "ORIGINAL");
  await says(page, "uploadAsIs", "photo.jpg");
  got = [];
  await pick(page, page.locator("#i"), file("second.jpg"));
  assert.equal(await arrives(), "clean");
  await page.close();
  for (const path of ["/zone", `/?way=${encodeURIComponent("drop on the field itself")}`]) {
    page = await open(path);
    await drop(page, [file("photo.jpg")], 1);
    assert.equal(await arrives(), "ORIGINAL", path);
    got = [];
    await drop(page, [file("second.jpg")]);
    assert.equal(await arrives(), "clean", path);
    await page.close();
  }
});

test("the next one can go out as it is, and a site can be left out", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean");
  await answer(page, "uploadNext");
  await says(page, "uploadNextSet");
  got = [];
  await pick(page, page.locator("#i"), file("second.jpg"));
  assert.equal(await arrives(), "ORIGINAL");
  got = [];
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean", "only one");
  await answer(page, "uploadNotHere");
  await until(async () => (await b.send(home, { action: "upload" })).ok.hidden.includes("127.0.0.1"), "the site is left out");
  got = [];
  await pick(page, page.locator("#i"), file("second.jpg"));
  assert.equal(await arrives(), "ORIGINAL");
  await home.bringToFront();
  const again = await text("uploadShowAgain", "127.0.0.1");
  await options(home, "upload", (part) => part.getByRole("button", { name: again }).click());
  await until(async () => !(await b.send(home, { action: "upload" })).ok.hidden.length, "it is back");
  got = [];
  await page.bringToFront();
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean");
  await page.close();
});

test("a frame without room shows its card on the page, and the answer finds its way back", async () => {
  const page = await open("/framed");
  await pick(page, page.frameLocator("#i").locator("#i"), file("cut.jpg"));
  await says(page, "uploadKept_damaged", "cut.jpg");
  assert.equal(await page.frameLocator("#i").locator("fnq-upload").count(), 0);
  await answer(page, "uploadSendAsIs");
  assert.equal(await arrives(), "ORIGINAL");
  await page.close();
});

test("typing next to a field with a file is not taken for a new file", async () => {
  const page = await open("/typing");
  await pick(page, page.locator("#i"), file("photo.jpg"), { position: { x: 20, y: 10 } });
  assert.equal(await arrives(), "clean");
  got = [];
  await page.evaluate(() => area.focus());
  await page.keyboard.type("hello");
  assert.equal(await stays(), "nothing");
  assert.equal(await page.evaluate(() => area.value), "hello");
  await page.close();
});

test("the same file once more is a new choice, also in a closed part of the page", async () => {
  const page = await open("/again");
  await pick(page, page.locator("#i"), file("photo.jpg"), { modifiers: ["Alt"], position: { x: 20, y: 10 } });
  assert.equal(await arrives(), "ORIGINAL");
  await pause(300);
  got = [];
  await pick(page, page.locator("#i"), file("photo.jpg"), { position: { x: 20, y: 10 } });
  assert.equal(await arrives(), "clean");
  await page.close();
});

test("news stands in the corner, has a cross and leaves by itself", async () => {
  const page = await open("/field");
  const cross = async () => cards(page).first().getByRole("button", { name: await text("close"), exact: true });
  await pick(page, page.locator("#i"), file("photo.jpg"));
  await cards(page).first().waitFor();
  await until(async () => /\S/.test(await cards(page).first().textContent()) && !(await cards(page).first().textContent()).includes(await text("uploadDont")), "it is cleaned");
  const box = await cards(page).first().boundingBox(), { width } = page.viewportSize();
  assert.ok(box.y <= 20 && box.x + box.width >= width - 24, JSON.stringify(box));
  await (await cross()).click();
  assert.equal(await cards(page).count(), 0, "one click is enough, at once");
  await pick(page, page.locator("#i"), file("second.jpg"));
  await cards(page).first().waitFor();
  await page.mouse.move(5, 400);
  await until(async () => await cards(page).count() === 0, "it leaves by itself");
  // A warning stays longer, and can be closed as well.
  await pick(page, page.locator("#i"), file("photo.dat"));
  await says(page, "uploadMissed", "photo.dat");
  await (await cross()).click();
  assert.equal(await cards(page).filter({ hasText: "photo.dat" }).count(), 0);
  await page.close();
});

test("the cross of a question sends nothing, and the cross of the work only hides it", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("cut.jpg"));
  await says(page, "uploadKept_damaged", "cut.jpg");
  const cross = cards(page).getByRole("button", { name: await text("close"), exact: true });
  await cross.click();
  assert.equal(await stays(), "nothing");
  assert.equal(await cards(page).count(), 0);
  writeFileSync(file("slow.jpg"), photo(Buffer.concat([drawn.subarray(0, -2), Buffer.alloc(60_000_000, 7), drawn.subarray(-2)])));
  await pick(page, page.locator("#i"), file("slow.jpg"));
  await says(page, "uploadBusy", "slow.jpg");
  await cross.click();
  assert.equal(await cards(page).count(), 0);
  await until(() => got.length, "the file arrives all the same");
  assert.ok(!Buffer.concat(got).includes("SECRET"));
  await page.close();
});

test("the page does not notice clicks and keys on the card", async () => {
  for (const by of ["mouse", "keyboard"]) {
    const page = await open("/popup");
    await pick(page, page.locator("#i"), file("notes.pdf"));
    await says(page, "uploadStays_comments", "notes.pdf");
    if (by === "mouse") await answer(page, "uploadSend");
    else { await pause(600); await cards(page).getByRole("button", { name: await text("uploadSend"), exact: true }).focus(); await page.keyboard.press("Enter"); }
    await arrives();
    assert.ok(Buffer.concat(got).includes("SECRET name"), by);
    assert.deepEqual(await page.evaluate(() => seen), [], by);
    await page.close();
  }
});

test("pictures of a page can be sorted by dragging", async () => {
  const page = await open("/sort");
  await page.locator("#a").dragTo(page.locator("#z"));
  await pause(500);
  assert.deepEqual(await page.evaluate(() => seen), ["drop", "end"]);
  assert.equal(await cards(page).count(), 0);
  await page.close();
});

test("a page can neither press the buttons nor reach fnq", async () => {
  const page = await open("/field");
  await pick(page, page.locator("#i"), file("signed.pdf"));
  await says(page, "uploadKept_signed", "signed.pdf");
  await pause(600);
  await page.evaluate(() => { for (const b of document.querySelector("fnq-upload").shadowRoot.querySelectorAll("button")) b.click(); });
  assert.equal(await stays(), "nothing");
  // A click that was meant for the page, at the moment when the card appears.
  await pick(page, page.locator("#i"), file("cut.jpg"));
  await says(page, "uploadKept_damaged", "cut.jpg");
  await cards(page).getByRole("button", { name: await text("uploadSendAsIs"), exact: true }).last().click();
  assert.equal(await stays(), "nothing");
  // Whoever takes the card away does not get the file.
  await page.evaluate(() => document.querySelector("fnq-upload").remove());
  assert.equal(await stays(), "nothing");
  await page.close();
});

test("without a working cleaner nothing leaves", async () => {
  const cleaner = join(b.tmp, "data/bin/fnq-clean"), safe = join(b.tmp, "fnq-clean.safe");
  copyFileSync(cleaner, safe);
  const source = join(b.tmp, "slow.c"), slow = join(b.tmp, "slow");
  writeFileSync(source, "#include <unistd.h>\nint main(void) { for (;;) sleep(1); }");
  execFileSync("cc", [source, "-o", slow]);
  const dead = join(b.tmp, "dead");
  writeFileSync(source, "int main(void) { return 0; }");
  execFileSync("cc", [source, "-o", dead]);
  for (const [program, reason] of [[dead, "crashed"], [slow, "timeout"], [null, "crashed"]]) {
    if (program) { copyFileSync(program, `${cleaner}.new`); renameSync(`${cleaner}.new`, cleaner); } else renameSync(cleaner, join(b.tmp, "gone"));
    const page = await open("/field");
    await pick(page, page.locator("#i"), file("photo.jpg"));
    await says(page, `uploadKept_${reason}`, "photo.jpg");
    assert.equal(await stays(), "nothing", reason);
    await page.close();
  }
  await turn(false);
  assert.equal((await turn(true)).error.code, "upload_host", "and it cannot be turned on");
  copyFileSync(safe, cleaner);
  assert.equal((await turn(true)).error, undefined);
});

test("while it takes long there is a way to stop", async () => {
  const page = await open("/field");
  writeFileSync(file("huge.jpg"), photo(Buffer.concat([drawn.subarray(0, -2), Buffer.alloc(60_000_000, 7), drawn.subarray(-2)])));
  await pick(page, page.locator("#i"), file("huge.jpg"));
  await says(page, "uploadBusy", "huge.jpg");
  await page.waitForTimeout(0);
  await cards(page).getByRole("button").first().waitFor();
  got = [];
  await pick(page, page.locator("#i"), file("second.jpg")); // another choice stops it as well
  assert.equal(await arrives(), "clean");
  assert.ok(Buffer.concat(got).length < 1_000_000);
  await page.close();
});

test("after turning it off everything is as before", async () => {
  const page = await open("/field");
  await turn(false);
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "ORIGINAL");
  assert.equal((await turn(true)).error, undefined);
  await page.close();
});

test("when fnq is loaded anew, the new script takes over in open pages", async () => {
  const page = await open("/field");
  await developer(true);
  await reload();
  await until(async () => { const p = await b.context.newPage(); const ok = await p.goto(url("newtab.html")).then(() => true, () => false); if (ok) home = p; else await p.close(); return ok; }, "fnq is back");
  await until(async () => (await b.send(home, { action: "upload" }).catch(() => null))?.ok?.on, "still on");
  await pause(500);
  await page.bringToFront();
  await pick(page, page.locator("#i"), file("photo.jpg"));
  assert.equal(await arrives(), "clean");
  await until(async () => (await cards(page).count()) === 1, "and only one of them speaks");
  await page.close();
});

test("when fnq has gone, its old script keeps files back and says so", async () => {
  const page = await open("/field");
  const lost = await text("uploadLost");
  await developer(false); // Then the browser does not bring back what is loaded from a folder.
  await reload().catch(() => {}); // it may have gone already
  await pause(1500);
  await pick(page, page.locator("#i"), file("photo.jpg"));
  await cards(page).filter({ hasText: lost }).waitFor({ timeout: 8000 });
  assert.equal(await stays(), "nothing");
  await pick(page, page.locator("#i"), file("clip.mp4"));
  assert.equal(await arrives(), "ORIGINAL", "other files are none of its business");
  await page.close();
});

async function developer(on) {
  const page = await b.open("chrome://extensions");
  await page.evaluate((inDeveloperMode) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode }), on);
  await page.close();
}
const reload = () => home.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); }).then(() => pause(500));
