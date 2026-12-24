/** A tab that never finishes loading holds up neither the new tab nor the switches. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, site, stuck;
before(async () => {
  // The page waits for a script that never comes, so the browser does not run anything of fnq's in it either.
  site = createServer((req, res) => { if (req.url === "/page") res.setHeader("content-type", "text/html").end("<title>stuck</title><script src=\"/never\"></script>"); });
  await new Promise((done) => site.listen(0, "127.0.0.1", done));
  b = await start({ answer: () => "plain", manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; } });
  stuck = await b.context.newPage();
  await stuck.goto(`http://127.0.0.1:${site.address().port}/page`, { waitUntil: "commit" });
});
after(async () => { site?.closeAllConnections(); site?.close(); await b?.stop(); });

const within = (work, what) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error(`${what} waits for the other tab`)), 4000))]);

for (const key of ["helper", "video", "upload"]) test(`${key} is turned on and off although a tab never finishes loading`, async () => {
  const page = await b.open(url("board.html"));
  const send = (message) => within(b.send(page, message), message.action);
  assert.equal((await send({ action: `${key}_turn`, on: true })).error, undefined);
  assert.equal((await send({ action: key })).ok.on, true);
  assert.equal((await send({ action: `${key}_turn`, on: false })).error, undefined);
  assert.equal((await send({ action: key })).ok.on, false);
  await page.close();
});

test("the new tab has its texts and folders although the worker does not answer about the switches", async () => {
  const p = await b.context.newPage();
  await p.addInitScript(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message, ...rest) => (["helper", "video", "mini", "upload"].includes(message?.action) ? new Promise(() => {}) : send(message, ...rest));
  });
  await p.goto(url("newtab.html"));
  await until(async () => await p.locator("#tasks h2").innerText() !== "" && await p.locator("#go textarea").getAttribute("placeholder"), "the texts are there");
  await p.locator("#spaces .add").waitFor();
  await p.close();
});
