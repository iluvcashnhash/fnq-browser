/**
 * Lets copies of the finished browser update themselves, without anything of the real one: own ids, own data, own key.
 *   node engine/tools/try-update.mjs FnQ.app [--whole]
 * Three copies start at the same time. One is offered a signed new version and must become it. One gets a wrong signature and
 * one a broken feed; both must stay what they were. The new version is a tiny program, or with --whole the browser itself.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { add, newKey } from "./feed.mjs";

const { chromium } = createRequire(resolve(import.meta.dirname, "../../tests/e2e/browser.mjs"))("playwright-core");
const app = resolve(process.argv[2] ?? (() => { throw new Error("usage: try-update.mjs FnQ.app [--whole]"); })());
const whole = process.argv.includes("--whole");
const OLD = "0.0.0.1", NEW = "9.9.9.9";
const tmp = mkdtempSync(join(tmpdir(), "fnq-update-"));
const { secret, key } = newKey();
const run = async (program, ...args) => (await promisify(execFile)(program, args)).stdout.trim();
const plist = (bundle, name, value) => {
  const path = join(bundle, "Contents/Info.plist");
  return value === undefined ? run("/usr/libexec/PlistBuddy", "-c", `Print :${name}`, path) : run("/usr/bin/plutil", "-replace", name, "-string", value, path);
};
const seal = (bundle) => run("/usr/bin/codesign", "--force", "--deep", "--sign", "-", bundle);
const program = await plist(app, "CFBundleExecutable");

/** A copy that shares nothing with the installed browser, not even if it is started by accident. */
async function copy(id) {
  const folder = join(tmp, id), bundle = join(folder, basename(app));
  mkdirSync(folder);
  await run("/bin/cp", "-Rc", app, bundle);
  for (const [name, value] of Object.entries({ CFBundleIdentifier: id, CrProductDirName: id, CFBundleVersion: OLD, CFBundleShortVersionString: OLD, SUPublicEDKey: key })) await plist(bundle, name, value);
  await seal(bundle);
  return bundle;
}

async function image(id, bundle) {
  const folder = join(tmp, `${id}-new`), fresh = join(folder, basename(app));
  mkdirSync(folder);
  if (whole) await run("/bin/cp", "-Rc", bundle, fresh);
  else {
    mkdirSync(join(fresh, "Contents/MacOS"), { recursive: true });
    await run("/bin/cp", join(bundle, "Contents/Info.plist"), join(fresh, "Contents/Info.plist"));
    writeFileSync(join(folder, "main.c"), "int main(void) { return 0; }\n");
    await run("/usr/bin/cc", "-o", join(fresh, "Contents/MacOS", program), join(folder, "main.c"));
    rmSync(join(folder, "main.c"));
  }
  for (const name of ["CFBundleVersion", "CFBundleShortVersionString"]) await plist(fresh, name, NEW);
  await seal(fresh);
  const file = join(tmp, `${id}.dmg`);
  await run("/usr/bin/hdiutil", "create", "-quiet", "-fs", "APFS", "-format", "ULFO", "-volname", "FnQ", "-srcfolder", folder, file);
  return readFileSync(file);
}

async function until(what, test, seconds = 40) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) if (await test()) return;
  throw new Error(`waited ${seconds} seconds for: ${what}`);
}

async function attempt(kind) {
  const id = `browser.fnq.try-update.${kind}.${process.pid}`;
  const bundle = await copy(id), dmg = await image(id, bundle);
  const asked = [];
  const server = createServer((request, answer) => {
    asked.push(request.url);
    const address = `http://127.0.0.1:${server.address().port}`;
    if (request.url.endsWith(".dmg")) return answer.end(dmg);
    const feed = add({ image: dmg, version: NEW, url: `${address}/new.dmg`, system: "13.0", notes: "A test", secret, key });
    answer.setHeader("content-type", "application/xml");
    if (kind === "broken") return answer.end(feed.slice(0, 300));
    // The signature of another image: right in its form, made with the right key.
    answer.end(kind === "forged" ? feed.replace(/edSignature="[^"]+"/, `edSignature="${add({ image: Buffer.from("other"), version: NEW, url: address, system: "13.0", secret, key }).match(/edSignature="([^"]+)"/)[1]}"`) : feed);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const profile = join(tmp, `${id}-profile`);
  mkdirSync(join(profile, "Default"), { recursive: true });
  // Only Helium itself needs its services for updates. FnQ must do without them.
  if (basename(app) === "Helium.app") writeFileSync(join(profile, "Default/Preferences"), JSON.stringify({ helium: { completed_onboarding: true, services: { enabled: true, user_consented: true } } }));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: join(bundle, "Contents/MacOS", program), headless: true,
      args: [`--custom-update-server-url=http://127.0.0.1:${server.address().port}/`],
      ignoreDefaultArgs: ["--disable-background-networking", "--disable-extensions", "--disable-component-extensions-with-background-pages"],
      env: { ...process.env, FNQ_TEST_DIR: join(tmp, `${id}-data`) },
    });
    const page = await context.newPage();
    for (let i = 0; ; i++) try { await page.goto("chrome://settings/help"); break; } catch (e) { if (i === 5) throw e; await sleep(500); }
    const ready = () => page.evaluate(() => {
      const all = (n) => [n, ...(n.shadowRoot ? all(n.shadowRoot) : []), ...[...n.children ?? []].flatMap(all)];
      const button = all(document.documentElement).find((n) => n.id === "relaunch");
      return !!button && !button.hidden && button.getClientRects().length > 0;
    });
    await until("a look at the feed", () => asked.some((url) => url.endsWith(".xml")));
    if (kind === "good") await until("the button for the restart", ready);
    else {
      if (kind === "forged") await until("the download", () => asked.includes("/new.dmg"));
      await sleep(8000);
      assert(!await ready(), "a restart is offered");
    }
    await context.close();
    context = undefined;
    if (kind === "good") await until("the new version", async () => existsSync(join(bundle, "Contents/Info.plist")) && await plist(bundle, "CFBundleVersion").catch(() => "") === NEW);
    else { await sleep(5000); assert.equal(await plist(bundle, "CFBundleVersion"), OLD); }
    await run("/usr/bin/codesign", "--verify", "--deep", "--strict", bundle);
    return `${await plist(bundle, "CFBundleVersion")}; asked for ${asked.join(", ")}`;
  } finally {
    await context?.close().catch(() => {});
    server.close();
    server.closeAllConnections();
    for (const path of [`Caches/${id}`, `HTTPStorages/${id}`, `Preferences/${id}.plist`, `Application Support/${id}`, `Saved Application State/${id}.savedState`]) rmSync(join(homedir(), "Library", path), { recursive: true, force: true });
    try { await run("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", "-u", bundle); } catch {}
  }
}

const kinds = ["good", "forged", "broken"];
try {
  for (const [i, done] of (await Promise.allSettled(kinds.map(attempt))).entries()) {
    if (done.status === "rejected") process.exitCode = 1;
    console.log(done.status === "fulfilled" ? `ok    ${kinds[i]}: ${done.value}` : `WRONG ${kinds[i]}: ${done.reason.message}`);
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
