/**
 * Drives the extension and the native host in a real Chromium.
 * Everything lives in a temporary folder. FNQ_CHROMIUM names the browser to use;
 * branded Google Chrome does not load unpacked extensions from the command line.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before } from "node:test";
import { APART, browser, loading, UNWANTED } from "./browser.mjs";

export const root = resolve(import.meta.dirname, "../..");
export const hostBin = join(root, `target/e2e/debug/fnq-host${process.platform === "win32" ? ".exe" : ""}`);
const id = /EXTENSION_ID: &str = "(\w+)"/.exec(readFileSync(join(root, "crates/fnq-host/src/main.rs"), "utf8"))[1];
export const url = (page) => `chrome-extension://${id}/${page}`;
export const tmp = mkdtempSync(join(tmpdir(), "fnq-e2e-"));
export const env = { ...process.env, FNQ_TEST_DIR: join(tmp, "data") };

export let context, site, base, worker;

const PAGE = `<!doctype html><title>Тестовая страница</title><nav>MENU</nav><main><h1>Заголовок</h1>
<p>Первый <b>важный</b> абзац со <a href="/next">ссылкой</a>.</p><ul><li>раз<li>два</ul>
<pre>let a = 1;\n  let b = 2;</pre><table><tr><th>A<th>B<tr><td>1<td>2</table>
<p style="display:none">HIDDEN</p>
<form><input type="password" value="TYPEDPASSWORD"><textarea>TYPEDDRAFT</textarea></form></main>`;

/** Elements with display: contents have no box of their own, but their content is on screen. */
const BOXLESS = `<!doctype html><title>Boxless</title><div role="main" style="display:contents">direct
<p>inside</p><p style="display:none">HIDDEN1</p>
<div style="display:contents;visibility:hidden">HIDDEN2</div>
<div style="display:none"><div style="display:contents">HIDDEN3</div></div>
<x-card><p>slotted</p></x-card><x-shut><p>HIDDEN4</p></x-shut></div>
<script>for (const [name, html] of [["x-card", "<slot></slot><slot name=none>fallback</slot>"], ["x-shut", "<div style=display:none><slot></slot></div>"]])
document.querySelector(name).attachShadow({ mode: "open" }).innerHTML = html;</script>`;

const LOGIN = `<!doctype html><title>Login</title><form onsubmit="return false">
<input name="trap" type="password" style="opacity:0"><input name="trap" type="password" style="opacity:.01"><input name="trap" type="password" style="position:absolute;left:-9999px"><input name="trap" type="password" style="clip-path:inset(50%)"><input name="who" type="text"><input name="secret" type="password"></form>
<iframe srcdoc="<input type=password name=framed>"></iframe>
<script>window.events = []; document.addEventListener("input", (e) => events.push(e.target.name));</script>`;

/** Pages with several views often keep the inactive ones in hidden articles. */
const VIEWS = `<!doctype html><title>Views</title><article style="display:none">${"HIDDENVIEW ".repeat(200)}</article><p>on screen</p>`;

/** The harmless standard test file, put together from parts so that this file does not set off scanners. */
export const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join("");
const FILES = {
  "/d/notes.bin": () => "nothing to see here",
  "/d/bad.bin": () => EICAR,
  "/d/tool.rar": () => Buffer.from("Rar!\x1a\x07\x01\x00", "latin1"),
};

export async function launch() {
  context = await browser(join(tmp, "profile"), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, env, viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: UNWANTED,
    args: [...loading(join(tmp, "ext")), APART],
  });
  context.setDefaultTimeout(30_000);
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  // Helium aborts or delays page loads for a moment after launch, with or without fnq folders.
  // Several quick loads in a row mean that it is done. On a busy computer no load is quick, so later any load counts.
  const page = await context.newPage();
  const launched = Date.now();
  let quick = 0;
  await until(async () => {
    const started = Date.now();
    const loaded = await page.goto(`${base}/warm-up`).then(() => true, () => false);
    quick = loaded && (Date.now() - started < 150 || started - launched > 15_000) ? quick + 1 : 0;
    return quick >= 8;
  }, "the browser settles after launch");
  await page.close();
}

/** Starts the test site and the browser before the tests of a file, and cleans up after them. */
export function setUp() {
before(async () => {
  cpSync(process.env.FNQ_EXTENSION ?? join(root, "extension"), join(tmp, "ext"), { recursive: true });
  const file = join(tmp, "ext/manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  // The browser's own permission prompt cannot be clicked here, so access to the test site is given up front.
  manifest.host_permissions = ["http://127.0.0.1/*"];
  writeFileSync(file, JSON.stringify(manifest));
  // The machine's real clipboard stays untouched: the copied text is reported instead.
  writeFileSync(join(tmp, "ext/offscreen.js"), `chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m.copy !== "string") return; respond(true); chrome.runtime.sendMessage({ event: "test-copy", text: m.copy }); });`);
  site = createServer((req, res) => FILES[req.url] ? res.setHeader("content-type", "application/octet-stream")
    .setHeader("content-disposition", `attachment; filename="${req.url.slice(3)}"`).end(FILES[req.url]()) : res.setHeader("content-type", "text/html; charset=utf-8").end(req.url.startsWith("/login") ? LOGIN : ({ "/boxless": BOXLESS, "/views": VIEWS })[req.url] ?? PAGE));
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${site.address().port}`;
  await launch();
});
after(async () => { await context?.close(); site?.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); });
}

/** Makes the host known to the browser, as a person does once. */
export const install = () => execFileSync(hostBin, ["install", "--profile", join(tmp, "profile")], { env });

/** The interface follows the system language, so expected text comes from the same place. */
export const msg = (page, key) => page.evaluate(([k, pc]) => (pc && chrome.i18n.getMessage(`${k}_pc`)) || chrome.i18n.getMessage(k), [key, process.platform !== "darwin"]);
export const send = (page, message) => page.evaluate((m) => chrome.runtime.sendMessage(m), message);
export async function host(page, op, fields = {}) {
  const answer = await send(page, { action: "host", request: { op, ...fields } });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  return answer.ok;
}
export async function until(check, what) {
  // Long enough for a busy computer. A test that passes does not wait this long.
  for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${what}`);
}
export const open = async (address) => { const p = await context.newPage(); await p.goto(address); return p; };
/** Runs something that opens one of fnq's own pages and returns that page, whatever else opens meanwhile. */
export async function opens(name, act) {
  const before = new Set(context.pages());
  await act();
  let page;
  await until(() => (page = context.pages().find((p) => !before.has(p) && p.url().startsWith(url(name)))), `${name} opens`);
  return page;
}
export const groups = (page) => page.evaluate(async () => (await chrome.tabGroups.query({})).map(({ id, title, color, collapsed }) => ({ id, title, color, collapsed })));
export const winId = (page) => page.evaluate(async () => (await chrome.windows.getCurrent()).id);

/** Clicks a row of the open menu by the name of its text. */
export const choose = async (page, key) => page.locator(".menu").getByRole("menuitem", { name: await msg(page, key), exact: true }).click();
export const drag = async (page, from, to, options = {}) => {
  if (options.key) await page.keyboard.down(options.key);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  if (options.key) await page.keyboard.up(options.key);
};
