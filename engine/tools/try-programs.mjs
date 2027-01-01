/**
 * Talks to fnq's program inside an app, as the browser would, with an empty home folder.
 *   node engine/tools/try-programs.mjs FnQ.app
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const resources = join(resolve(process.argv[2]), "Contents/Resources/fnq");
const home = mkdtempSync(join(tmpdir(), "fnq-app-"));
try {
  const { path, allowed_origins: [origin] } = JSON.parse(readFileSync(join(resources, "browser.fnq.host.json"), "utf8"));
  const host = resolve(resources, path);
  for (const name of ["fnq-host", "fnq-scan", "fnq-clean", "fnq-book", "fnq-media", "fnq-russian", "fnq-voice", "fnq-mac", "fnq-heic", "fnq-translate", "fnq-apple", "fnq-tunnel"]) assert(existsSync(join(host, "..", name)), name);

  // Shut in as in real life, it still has to start and to listen.
  const tunnel = spawnSync(host, ["check-tunnel"], { env: { ...process.env, HOME: home }, timeout: 60_000, encoding: "utf8" });
  assert.equal(tunnel.status, 0, tunnel.stderr);

  // An unknown request gets an answer without touching the Keychain.
  const body = Buffer.from(JSON.stringify({ id: 7, request: { op: "app_test" } }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  const { stdout, status } = spawnSync(host, [origin], { env: { ...process.env, HOME: home }, input: Buffer.concat([size, body]), timeout: 30_000 });
  assert.equal(status, 0);
  const answer = JSON.parse(stdout.subarray(4, 4 + stdout.readUInt32LE(0)));
  assert.equal(answer.id, 7);
  assert.equal(answer.error.code, "invalid");
  // Only what macOS ties a permission to goes to the data folder.
  assert.deepEqual(readdirSync(join(home, "Library/Application Support/fnq/bin")).sort(), ["fnq Calendar.app", "fnq-icloud", "fnq-icloud.build"]);
  console.log("The programs inside the app answer.");
} finally {
  rmSync(home, { recursive: true, force: true });
}
