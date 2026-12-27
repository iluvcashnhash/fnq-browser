/** Starts a browser with fnq in a temporary folder, for tests that need one of their own. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const root = resolve(import.meta.dirname, "../..");
/** What only a Mac has is tried only there. */
export const onlyMac = { skip: process.platform !== "darwin" && "only a Mac has this" };
/**
 * What a test plays must not turn up in "Now Playing" of this Mac and take its media keys. The browser hears only the
 * last list of this kind, so this one also has what Playwright turns off.
 */
export const APART = `--disable-features=${["HardwareMediaKeyHandling", "AvoidUnnecessaryBeforeUnloadCheckSync", "DestroyProfileOnBrowserClose", "HttpsUpgrades", "HttpsFirstBalancedModeAutoEnable", "LensOverlay", "MediaRouter", "PaintHolding", "SuppressFullscreenFromUnfocusedView", "ThirdPartyStoragePartitioning", "AvoidCorsURLLoaderRestartOnRedirect", "OptimizationHints", "NetworkTimeServiceQuerying", "AimEnabled", "PreconnectToSearch"].join()}`;
export const id = /EXTENSION_ID: &str = "(\w+)"/.exec(readFileSync(join(root, "crates/fnq-host/src/main.rs"), "utf8"))[1];
export const url = (page) => `chrome-extension://${id}/${page}`;

export async function until(check, what) {
  // Long enough for a busy computer. A test that passes does not wait this long.
  for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${what}`);
}

/**
 * FNQ_INSIDE=1 tests FnQ with the fnq that is built into it, and not a copy of the extension. Nothing in it can be
 * changed for a test then, so tests that need that do not suit. The app needs programs built for tests.
 */
export const loading = (folders) => process.env.FNQ_INSIDE ? [] : [`--disable-extensions-except=${folders}`, `--load-extension=${folders}`];
export const UNWANTED = ["--disable-extensions", ...process.env.FNQ_INSIDE ? ["--disable-component-extensions-with-background-pages"] : []];

/** Opens the settings of fnq on the new tab, does something with one of their parts, and closes them. */
export async function options(page, part, act) {
  await page.locator("#options-open").click();
  await act(page.locator(`#options [data-part=${part}]`));
  if (await page.locator("#options").evaluate((d) => d.open)) await page.locator("#options").evaluate((d) => d.close());
}
export const flip = (part) => part.locator(".switch").click();

/**
 * Starts the browser. On a very busy Mac it once hung before its first window, so it gets a second try, which is said
 * aloud. A browser that cannot start at all still fails the tests.
 */
export async function browser(profile, options) {
  const go = () => chromium.launchPersistentContext(profile, { timeout: 60_000, ...options });
  return go().catch((e) => { console.error(`THE BROWSER DID NOT START, SECOND TRY: ${e.message.split("\n")[0]}`); return go(); });
}

/** `answer(path)` gives the HTML of a page of the test site. `prepare(folder)` may change the copy of the extension. */
export async function start({ answer, prepare = () => {}, manifest: change = () => {}, args = [], ignore = [], extra = {}, env: more = {}, settings = null }) {
  const tmp = mkdtempSync(join(tmpdir(), "fnq-e2e-"));
  const env = { ...process.env, FNQ_TEST_DIR: join(tmp, "data"), ...more };
  cpSync(process.env.FNQ_EXTENSION ?? join(root, "extension"), join(tmp, "ext"), { recursive: true });
  const file = join(tmp, "ext/manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  // The browser's own permission prompt cannot be clicked here, so access to the test site is given up front.
  manifest.host_permissions = ["http://127.0.0.1/*"];
  change(manifest);
  writeFileSync(file, JSON.stringify(manifest));
  prepare(join(tmp, "ext"));
  // Other extensions, each a folder of files.
  const all = [join(tmp, "ext"), ...Object.entries(extra).map(([name, files]) => {
    mkdirSync(join(tmp, name));
    for (const [path, body] of Object.entries(files)) writeFileSync(join(tmp, name, path), typeof body === "string" ? body : JSON.stringify(body));
    return join(tmp, name);
  })].join(",");
  execFileSync(join(root, `target/e2e/debug/fnq-host${process.platform === "win32" ? ".exe" : ""}`), ["install", "--profile", join(tmp, "profile")], { env });
  // What the browser finds in its settings when it starts for the first time.
  if (settings) { mkdirSync(join(tmp, "profile/Default"), { recursive: true }); writeFileSync(join(tmp, "profile/Default/Preferences"), JSON.stringify(settings)); }
  const site = createServer((req, res) => res.setHeader("content-type", "text/html; charset=utf-8").end(answer(req.url)));
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${site.address().port}`;
  let context;
  const stop = async () => { await context?.close(); site.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); };
  try {
  context = await browser(join(tmp, "profile"), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, env, viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: [...UNWANTED, ...ignore],
    args: [...loading(all), APART, ...args],
  });
  context.setDefaultTimeout(Number(process.env.FNQ_WAIT ?? 30_000));
  // Nobody can answer the browser's own question about permissions, so it counts as answered.
  await context.addInitScript(() => { if (globalThis.chrome?.permissions) { globalThis.askBrowser = chrome.permissions.request.bind(chrome.permissions); chrome.permissions.request = async () => true; } });
  const ours = (w) => w.url().includes(id);
  const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", ours);
  const open = async (address) => { const p = await context.newPage(); await p.goto(address); return p; };
  // Helium aborts or delays page loads for a moment after launch. On a busy computer no load is quick, so later any load counts.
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
  const send = (from, message) => from.evaluate((m) => chrome.runtime.sendMessage(m), message);
  async function host(from, op, fields = {}) {
    const reply = await send(from, { action: "host", request: { op, ...fields } });
    assert.equal(reply.error, undefined, JSON.stringify(reply.error));
    return reply.ok;
  }
  return { tmp, env, base, context, worker, open, send, host, stop };
  } catch (e) { await stop(); throw e; } // or the test run would never end
}
