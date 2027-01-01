/** Translating selected text. A made-up translator stands in for macOS, so no languages of this Mac are needed. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const PAGE = `<!doctype html><title>Garden</title><meta http-equiv="Content-Security-Policy" content="default-src 'self'; require-trusted-types-for 'script'"><body>
<p id="a">Gardens grow slowly.</p><p id="b">&lt;img src=x onerror=alert(1)&gt; <br>second line</p><p id="u">unsupported words</p><p id="s">slow words</p><p id="c">crash now</p>
<p id="l">${"Long words here. ".repeat(400)}</p>`;
/** Knows its languages once "prepare" has run, and writes down what it was asked. */
const FAKE = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const here = (name) => path.join(__dirname, name), mode = process.argv[2];
const asked = JSON.parse(fs.readFileSync(0, "utf8"));
fs.appendFileSync(here("asked.log"), JSON.stringify({ mode, ...asked }) + "\\n");
const say = (answer) => process.stdout.write(JSON.stringify({ from: "en", to: asked.to === "en" ? asked.other : asked.to, ...answer }));
if (asked.text.startsWith("crash")) process.exit(1);
if (asked.text.startsWith("unsupported")) say({ state: "unsupported", from: "he" });
else if (mode === "prepare") { fs.writeFileSync(here("languages"), ""); say({ state: "done", text: "[" + asked.text + "]" }); }
else if (!fs.existsSync(here("languages"))) say({ state: "missing" });
else setTimeout(() => say({ state: "done", text: "[" + asked.text + "]" }), asked.text.startsWith("slow") ? 1500 : 0);
`;
let b, home, page;
before(async () => {
  b = await start({
    answer: () => PAGE,
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      const file = `${ext}/helper-page.js`, code = readFileSync(file, "utf8");
      assert.match(code, /mode: "closed"/);
      writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"'));
    },
  });
  writeFileSync(join(b.tmp, "data/translate-helper"), FAKE);
  chmodSync(join(b.tmp, "data/translate-helper"), 0o755);
  home = await b.open(url("newtab.html"));
  await options(home, "helper", flip);
  await until(async () => (await b.send(home, { action: "helper" })).ok.on, "it is on");
  page = await b.open(`${b.base}/garden`);
});
after(() => b?.stop());

const asked = () => (existsSync(join(b.tmp, "data/asked.log")) ? readFileSync(join(b.tmp, "data/asked.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const bar = () => page.locator("fnq-helper");
const action = async (key) => bar().getByRole("button", { name: await text(key), exact: true });
const words = () => bar().locator(".words");
const shows = (what) => until(async () => (await words().textContent().catch(() => null)) === what, `it shows ${what}`);
async function translate(id) {
  await page.locator(id).click({ clickCount: 3, position: { x: 10, y: 8 } });
  await bar().getByRole("button", { name: "fnq", exact: true }).click();
  await (await action("helperTranslate")).click();
}
const shot = async (name) => { if (process.env.FNQ_SHOTS) await page.screenshot({ path: `${process.env.FNQ_SHOTS}/${name}.png`, clip: { x: 0, y: 0, width: 700, height: 420 } }); };

test("missing languages are offered once, and the translation follows by itself", async () => {
  await page.locator("#a").click({ clickCount: 3 });
  await bar().getByRole("button", { name: "fnq", exact: true }).click();
  assert.equal(asked().length, 0, "nothing is sent before the click");
  await (await action("helperTranslate")).click();
  await (await action("helperLanguagesGet")).waitFor();
  assert.match(await words().textContent(), /English.*Russian|английский.*русский|Russian.*English/i);
  await shot("translate-missing");
  await (await action("helperLanguagesGet")).click();
  await until(async () => /^\[Gardens grow slowly\.\s*\]$/.test(await words().textContent()), "the translation is there");
  await shot("translate-done");
  assert.deepEqual(asked().map((a) => a.mode), ["text", "prepare"]);
  assert.notEqual(asked()[0].to, asked()[0].other);
});

test("it stays with the selection, folds, and makes room for the other lists", async () => {
  const button = await action("helperTranslate");
  assert.equal(await button.getAttribute("aria-expanded"), "true");
  assert.equal(await page.evaluate(() => getSelection().toString().trim()), "Gardens grow slowly.");
  await (await action("more")).click();
  await words().waitFor({ state: "hidden" });
  await button.click();
  await words().waitFor();
  assert.equal(await (await action("helperFind")).isVisible(), false);
  await button.click();
  await words().waitFor({ state: "hidden" });
});

test("the translation can be copied, and is only text", async () => {
  await page.locator("#b").click({ clickCount: 3, position: { x: 10, y: 8 } });
  await page.evaluate(() => getSelection().selectAllChildren(document.querySelector("#b")));
  await bar().getByRole("button", { name: "fnq", exact: true }).click();
  await (await action("helperTranslate")).click();
  await until(async () => (await words().textContent()).startsWith("[<img src=x"), "the text is shown as text");
  assert.equal(await words().locator("*").count(), 0);
  assert.match(await words().textContent(), /\nsecond line/);
  await (await action("copyText")).click();
  await (await action("copiedText")).waitFor();
});

test("a long translation scrolls inside and stays on the screen", async () => {
  await translate("#l");
  await until(async () => (await words().textContent()).startsWith("[Long"), "it is there");
  const box = await words().boundingBox(), whole = await bar().locator(".box").boundingBox();
  assert.ok(box.height <= 241, `${box.height}`);
  assert.ok(whole.y >= 0 && whole.x >= 0 && whole.x + whole.width <= 1280, JSON.stringify(whole));
  assert.ok(await words().evaluate((e) => e.scrollHeight > e.clientHeight));
  await shot("translate-long");
});

test("what cannot be translated says why", async () => {
  await translate("#u");
  await until(async () => /Hebrew|иврит/i.test(await words().textContent()), "it names the language");
  await translate("#c");
  await shows(await text("error_translate_failed"));
});

test("an answer that comes late does not get into another selection", async () => {
  await translate("#s");
  await shows(await text("helperTranslating"));
  await page.locator("#a").click({ clickCount: 3 });
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await words().count(), 0);
  assert.equal(await bar().getByRole("button", { name: "fnq", exact: true }).isVisible(), true);
});
