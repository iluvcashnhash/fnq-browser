/**
 * Trial for the window of fnq at the toolbar. It uses a profile of its own and neither fnq-host nor the vault.
 *   FNQ_CHROMIUM=/path/to/Helium FNQ_PLAYWRIGHT=/path/to/tests/e2e/ [FNQ_HELPER=/path/to/fnq-mac] node run.mjs
 * With FNQ_HELPER it also asks for Touch ID once, which needs a person. The key it makes is used for nothing else.
 */
import { spawn, execFileSync } from "node:child_process";
import { createECDH } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { chromium } = createRequire(process.env.FNQ_PLAYWRIGHT)("playwright-core");
const tmp = mkdtempSync(join(tmpdir(), "fnq-window-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (what, value) => console.log(what.padEnd(52), JSON.stringify(value));
const PAGE = `<!doctype html><title>t</title><button id=star>star</button><form method=post action=/after><input type=password><button id=go>go</button></form>`;
const JUMP = `<!doctype html><title>t</title><input type=password><button id=go onclick="location.href='/after'">go</button>`;
const site = createServer((q, r) => {
  if (q.url === "/redirect") return r.writeHead(302, { location: `http://127.0.0.1:${port}/after` }).end();
  r.setHeader("content-type", "text/html").end({ "/form": PAGE, "/jump": JUMP }[q.url] ?? "<!doctype html><title>after</title>after");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const { port } = site.address();
const base = `http://127.0.0.1:${port}`;
const ext = join(import.meta.dirname, "ext");
const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
  executablePath: process.env.FNQ_CHROMIUM, headless: false, viewport: null, ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--mute-audio", "--window-size=1100,760"],
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const run = (f, a) => worker.evaluate(f, a);
  await wait(4000); // Helium delays page loads right after its start
  const page = context.pages()[0] ?? await context.newPage();
  const at = async (p) => { for (let i = 0; i < 20; i++) { try { await page.goto(base + p); break; } catch { await wait(300); } } await page.bringToFront(); return run(async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { tab: t.id, win: t.windowId }; }); };
  const shut = async () => { await page.mouse.click(400, 500); await wait(500); };
  let { tab, win } = await at("/form");
  say("pinned", await run(async () => (await chrome.action.getUserSettings()).isOnToolbar));
  say("1. opens without a click (error)", await run(([t, w]) => show(t, w), [tab, win]));
  await wait(700);
  say("1. popups shown", await run(() => shown()));
  await page.goto(`${base}/redirect`); await wait(700);
  say("5. popups shown after the page moved on", await run(() => shown()));
  say("5. popup still set for the tab", await run((t) => chrome.action.getPopup({ tabId: t }), tab));
  await shut();
  say("   popups shown after a click elsewhere", await run(() => shown()));
  await at("/form");
  await page.click("#star"); await wait(900);
  say("1. star: answers", await run(() => clicked));
  say("1. star: popups shown", await run(() => shown()));
  await shut();
  await at("/form"); await page.fill("input", "one"); await page.click("#go"); await wait(700);
  await at("/jump"); await page.fill("input", "two"); await page.click("#go"); await wait(700);
  say("3. what arrived", await run(() => got.filter((g) => g.typed)));
  const small = await run(async (u) => { const w = await chrome.windows.create({ type: "popup", url: u, width: 500, height: 500 }); return { win: w.id, tab: w.tabs[0].id }; }, `${base}/form`);
  await wait(1500);
  say("4. window without a toolbar (error)", await run(([t, w]) => show(t, w), [small.tab, small.win])); await wait(600);
  say("4. popups shown", await run(() => shown()));
  say("4. a small window of its own", await run(async () => { const w = await chrome.windows.create({ type: "popup", url: "popup.html", width: 340, height: 240, focused: true }); const ok = w.focused; await chrome.windows.remove(w.id); return { focused: ok }; }));
  await run((w) => chrome.windows.remove(w), small.win); await wait(800);
  if (process.env.FNQ_HELPER) {
    ({ tab, win } = await at("/form"));
    await run(([t, w]) => show(t, w), [tab, win]); await wait(800);
    say("2. popups before Touch ID", await run(() => shown()));
    const [blob] = execFileSync(process.env.FNQ_HELPER, ["create"], { encoding: "utf8" }).split("\n");
    const theirs = createECDH("prime256v1"); theirs.generateKeys();
    const helper = spawn(process.env.FNQ_HELPER, ["agree"], { stdio: ["pipe", "ignore", "inherit"] });
    helper.stdin.end(`${blob}\n${theirs.getPublicKey("hex")}\n`);
    const done = new Promise((r) => helper.on("exit", r));
    await wait(1500);
    say("2. popups while Touch ID asks", await run(() => shown()));
    const late = setTimeout(() => helper.kill(), 90_000);
    say("2. helper ended with (0 agreed, 2 cancelled)", await done); clearTimeout(late);
    await wait(500);
    say("2. popups after Touch ID", await run(() => shown()));
    say("2. opens again (error)", await run(([t, w]) => show(t, w), [tab, win])); await wait(700);
    say("2. popups shown", await run(() => shown()));
  }
} finally { await context.close(); site.close(); rmSync(tmp, { recursive: true, force: true }); }
