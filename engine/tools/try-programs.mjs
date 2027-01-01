/**
 * Talks to fnq's program inside an app, as the browser would, with an empty home folder.
 *   node engine/tools/try-programs.mjs <FnQ.app, or the folder of the browser on Linux and Windows>
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { manifestsOf, PROGRAMS } from "./app.mjs";

const resources = manifestsOf(process.argv[2]);
const home = mkdtempSync(join(tmpdir(), "fnq-app-"));
try {
  const { path, allowed_origins: [origin] } = JSON.parse(readFileSync(join(resources, "browser.fnq.host.json"), "utf8"));
  const host = resolve(resources, path);
  for (const name of PROGRAMS) assert(existsSync(join(host, "..", name)), name);

  // An unknown request gets an answer without touching the store of keys.
  const body = Buffer.from(JSON.stringify({ id: 7, request: { op: "app_test" } }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  const { stdout, status } = spawnSync(host, [origin], { env: { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "data"), LOCALAPPDATA: join(home, "data") }, input: Buffer.concat([size, body]), timeout: 30_000 });
  assert.equal(status, 0);
  const answer = JSON.parse(stdout.subarray(4, 4 + stdout.readUInt32LE(0)));
  assert.equal(answer.id, 7);
  assert.equal(answer.error.code, "invalid");
  // Only what macOS ties a permission to goes to the data folder.
  if (process.platform === "darwin") assert.deepEqual(readdirSync(join(home, "Library/Application Support/fnq/bin")).sort(), ["fnq Calendar.app", "fnq-icloud", "fnq-icloud.build"]);
  console.log("The programs inside the app answer.");
} finally {
  rmSync(home, { recursive: true, force: true });
}
