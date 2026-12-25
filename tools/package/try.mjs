/**
 * Installs a package into an empty home folder and talks to the installed program, as the browser would.
 *   node tools/package/try.mjs fnq-0.1.0-macos-arm64.zip
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const zip = resolve(process.argv[2]);
const tmp = mkdtempSync(join(tmpdir(), "fnq-package-"));
try {
  execFileSync("unzip", ["-q", zip, "-d", tmp]);
  const [name] = readdirSync(tmp);
  const folder = join(tmp, name);
  for (const file of ["INSTALL.md", "LICENSE", "THIRD-PARTY.txt", "extension/manifest.json", "theme/manifest.json"]) assert(existsSync(join(folder, file)), file);

  const env = { ...process.env, HOME: tmp };
  const profile = join(tmp, "profile");
  execFileSync(join(folder, "fnq-host"), ["install", "--profile", profile], { env, stdio: "inherit" });
  const { path, allowed_origins: [origin] } = JSON.parse(readFileSync(join(profile, "NativeMessagingHosts/browser.fnq.host.json"), "utf8"));
  assert.deepEqual(readdirSync(join(path, "..")).sort(), ["fnq Calendar.app", "fnq-apple", "fnq-book", "fnq-clean", "fnq-heic", "fnq-host", "fnq-icloud", "fnq-icloud.build", "fnq-mac", "fnq-media", "fnq-russian", "fnq-scan", "fnq-translate", "fnq-voice"]);
  execFileSync(join(path, "../fnq-voice"), ["check"]);

  // An unknown request gets an answer without touching the Keychain.
  const body = Buffer.from(JSON.stringify({ id: 7, request: { op: "package_test" } }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  const { stdout, status } = spawnSync(path, [origin], { env, input: Buffer.concat([size, body]), timeout: 30_000 });
  assert.equal(status, 0);
  const answer = JSON.parse(stdout.subarray(4, 4 + stdout.readUInt32LE(0)));
  assert.equal(answer.id, 7);
  assert.equal(answer.error.code, "invalid");
  console.log("The package installs and answers.");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
