/** PDF files in FnQ: the offer, the switch, and a download that is shown at once. A folder plays the Mac and its programs. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const PDF = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n";
const PREVIEW = "/System/Applications/Preview.app";
let b, home, site, base, page;
const data = (name) => join(b.tmp, "data", name);
const note = (name) => (existsSync(data(name)) ? readFileSync(data(name), "utf8") : "");
const opened = () => note("pdf-opened").split("\n").filter(Boolean);
const text = (key) => home.evaluate((k) => chrome.i18n.getMessage(k), key);
const state = async (sure) => (await b.send(home, { action: "pdf", sure })).ok;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  site = createServer((req, res) => {
    const file = { "/paper.pdf": ["application/pdf", PDF], "/false.pdf": ["application/pdf", "#!/bin/sh\n"], "/notes.txt": ["text/plain", "notes"] }[req.url.split("?")[0]];
    if (file) return res.writeHead(200, { "content-type": file[0], "content-disposition": "attachment" }).end(file[1]);
    res.setHeader("content-type", "text/html").end("<!doctype html><title>t</title>");
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${site.address().port}`;
  b = await start({ answer: () => "<!doctype html>" });
  mkdirSync(data(""), { recursive: true });
  home = await b.open(url("newtab.html"));
  page = await b.open(`${base}/`);
});
after(async () => { site?.close(); await b?.stop(); });

/** Saves a file as a click on a link would. Returns when the browser has finished it. */
async function save(path) {
  const seen = () => home.evaluate((u) => chrome.downloads.search({ url: u }).then((all) => all.filter((d) => d.state === "complete").length), base + path);
  const before = await seen();
  await page.evaluate((u) => { const a = document.createElement("a"); a.href = u; a.download = ""; document.body.append(a); a.click(); a.remove(); }, base + path);
  await until(async () => await seen() > before, `${path} is saved`);
}

test("without the app around it there is neither a switch nor an offer", async () => {
  assert.deepEqual(await state(), { on: false, absent: true });
  await home.reload();
  await home.locator("#options [data-part=login] h3").waitFor({ state: "attached" });
  assert.equal(await home.locator("#options [data-part=pdf]").evaluate((e) => e.hidden), true);
});

test("the new tab offers it, and one click makes FnQ the program for PDFs", async () => {
  mkdirSync(data("Test.app"));
  writeFileSync(data("pdf-viewer"), PREVIEW);
  await home.evaluate(() => chrome.storage.local.set({ answered: { login: true } }));
  await home.reload();
  await home.locator("#ask").getByText(await text("pdfTitle"), { exact: true }).waitFor();
  await home.locator("#ask .yes").click();
  await until(async () => (await state(true)).on, "it is on");
  assert.equal(note("pdf-viewer"), data("Test.app"));
  await until(async () => !(await home.locator("#ask").textContent()).includes(await text("pdfTitle")), "the offer is gone");
});

test("a downloaded PDF is shown, and nothing else is", async () => {
  await save("/paper.pdf");
  await until(() => opened().length === 1, "it opens");
  assert.equal(readFileSync(opened()[0], "latin1"), PDF);
  await save("/notes.txt");
  await save("/false.pdf");
  await pause(1500);
  assert.equal(opened().length, 1, "a text is no PDF, and neither is a script that calls itself one");
});

test("whoever saves a PDF that is open already does not get it twice", async () => {
  await page.evaluate((u) => history.replaceState(null, "", u), `${base}/paper.pdf?open`);
  await save("/paper.pdf?open");
  await pause(1500);
  assert.equal(opened().length, 1);
});

test("turned off, the program from before gets the files back", async () => {
  await home.bringToFront();
  await options(home, "pdf", flip);
  await until(async () => !(await state()).on, "it is off");
  assert.equal(note("pdf-viewer"), PREVIEW);
  await save("/paper.pdf?off");
  await pause(1500);
  assert.equal(opened().length, 1);
});

test("the switch tells the truth when the person says no, or chooses another program later", async () => {
  writeFileSync(data("pdf-no"), "");
  assert.equal((await b.send(home, { action: "pdf_turn", on: true })).error.code, "pdf_refused");
  assert.equal((await state()).on, false);
  rmSync(data("pdf-no"));
  await b.send(home, { action: "pdf_turn", on: true });
  writeFileSync(data("pdf-viewer"), "/Applications/Other.app");
  assert.equal((await state()).on, true, "nobody has looked");
  await options(home, "pdf", async (part) => until(async () => await part.locator(".switch").getAttribute("aria-checked") === "false", "the switch has looked"));
  assert.equal(note("pdf-viewer"), "/Applications/Other.app");
});
