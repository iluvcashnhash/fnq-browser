/**
 * Starts the finished browser without a window and with empty data, and looks at what is ours in it.
 *   node engine/tools/try-app.mjs <FnQ.app, or the folder of the browser on Linux and Windows> [folder for pictures]
 * The app must be a copy with the programs that `cargo build --features fnq-host/insecure-test-key` makes:
 * those of a real build would ask the Keychain and use the real data.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { browserOf } from "./app.mjs";

const { chromium } = createRequire(resolve(import.meta.dirname, "../../tests/e2e/browser.mjs"))("playwright-core");
const id = "ingainpadcimlnhjclcblcfhojochglh";
const app = resolve(process.argv[2]);
const pictures = process.argv[3];
const tmp = mkdtempSync(join(tmpdir(), "fnq-app-"));
let bad = 0;
const check = async (what, act) => {
  try { const said = await act(); console.log(`ok    ${what}${said ? `: ${said}` : ""}`); }
  catch (e) { bad++; console.log(`WRONG ${what}: ${String(e.message ?? e).split("\n").slice(0, 6).join(" | ")}`); }
};
const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
  executablePath: browserOf(app), headless: true, viewport: { width: 1280, height: 800 },
  env: { ...process.env, FNQ_TEST_DIR: join(tmp, "data") },
  ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"],
});
try {
  context.setDefaultTimeout(15_000);
  const shot = async (page, name) => { if (pictures) await page.screenshot({ path: join(pictures, `${name}.png`) }); };
  const go = async (address) => {
    const page = await context.newPage();
    // Helium breaks off page loads for a moment after launch.
    for (let i = 0; ; i++) try { await page.goto(address); return page; } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  };
  await check("fnq is inside", async () => {
    const ours = (w) => w.url().includes(id);
    const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", { predicate: ours });
    const m = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.deepEqual(m.optional_permissions ?? [], []);
    return `${m.name} ${m.version}`;
  });
  await check("the new tab is fnq's", async () => {
    const page = await go("chrome://newtab");
    await page.waitForTimeout(1500);
    await shot(page, "newtab");
    assert.equal(await page.evaluate(() => location.href), `chrome-extension://${id}/newtab.html`);
    return page.title();
  });
  await check("fnq's program answers", async () => {
    const page = await go(`chrome-extension://${id}/newtab.html`);
    const answer = await page.evaluate(() => chrome.runtime.sendMessage({ action: "host", request: { op: "app_test" } }));
    assert.equal(answer.error?.code, "invalid", JSON.stringify(answer));
  });
  await check("fnq:// opens the browser's own pages", async () => {
    // Playwright cannot go to such an address by itself, also not to helium:// in Helium.
    const page = await go(`chrome-extension://${id}/newtab.html`);
    const [opened] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => chrome.tabs.create({ url: "fnq://version" }))]);
    await opened.waitForLoadState();
    assert.equal(opened.url(), "chrome://version/");
  });
  for (const [address, name] of [["chrome://version", "version"], ["chrome://settings", "settings"], ["chrome://settings/help", "about"], ["chrome://extensions", "extensions"], ["chrome://setup", "setup"], ["chrome://settings/search", "search"]])
    await check(address, async () => {
      const page = await go(address);
      await page.waitForTimeout(1200);
      await shot(page, name);
      // The pages are made of elements with shadow roots, so the text is gathered through them.
      const text = await page.evaluate(() => { const walk = (n) => n.nodeType === 3 ? n.data : /^(STYLE|SCRIPT|TEMPLATE)$/.test(n.tagName) ? "" : [...(n.shadowRoot?.childNodes ?? []), ...n.childNodes].map(walk).join(" "); return walk(document.body).replace(/\s+/g, " "); });
      assert(text.length > 40, "the page is empty");
      const helium = [...text.matchAll(/.{0,40}Helium.{0,40}/g)].map((m) => m[0]);
      return `${await page.title()} | ${page.url()} | ${text.length} letters${helium.length ? ` | Helium: ${helium.slice(0, 6).join(" / ")}` : ""}`;
    });
} finally {
  await context.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exitCode = bad ? 1 : 0;
