import assert from "node:assert/strict";
import { test } from "node:test";
import { CUT, redact } from "../../extension/lib/redact.js";

// Put together from parts, so that this file does not set off secret scanners.
const x = (n, c = "a1B2") => c.repeat(Math.ceil(n / c.length)).slice(0, n);

test("known shapes of secrets are cut out", () => {
  for (const secret of [`sk-ant-api03-${x(40)}`, `sk_live_${x(24)}`, `ghp_${x(36)}`, `github_pat_${x(40)}`, `xoxb-${x(30)}`, `AKIA${x(16, "AB12")}`, `AIza${x(35)}`,
    `eyJ${x(20)}.eyJ${x(20)}.${x(20)}`, `-----BEGIN RSA PRIVATE KEY-----\n${x(80)}\n-----END RSA PRIVATE KEY-----`, "otpauth://totp/Me?secret=JBSWY3DPEHPK3PXP", "4111 1111 1111 1111", "378282246310005"]) {
    assert.equal(redact(`before ${secret} after`), `before ${CUT} after`, secret.slice(0, 12));
  }
  assert.equal(redact("https://a.example/cb?code=abc123&state=9"), `https://a.example/cb?code=${CUT}&state=9`);
  assert.equal(redact("https://a.example/#access_token=abc"), `https://a.example/#access_token=${CUT}`);
});

test("a filled password is cut out however the page writes it", () => {
  const known = ['p"a&b/c'];
  for (const text of ['p"a&b/c', JSON.stringify('p"a&b/c').slice(1, -1), encodeURIComponent('p"a&b/c')]) assert.equal(redact(`<${text}>`, known), `<${CUT}>`);
});

test("no text of a page takes long", () => {
  const n = 1_000_000;
  for (const piece of ["token", "?token", "eyJaaaaaaaa-", "eyJaaaaaaaa.", "1 ", "4111", "sk-", "-----BEGIN PRIVATE KEY-----", "-----BEGIN ", "ghp_", "xoxb-", "otpauth://"]) {
    const start = performance.now();
    redact(`?${piece.repeat(n / piece.length)}`);
    const took = performance.now() - start;
    assert.ok(took < 4000, `${piece}: ${Math.round(took)} ms`);
  }
});

test("ordinary text stays", () => {
  for (const text of ["Order 4111 1111 1111 1112", "+7 999 123-45-67", "2026-12-22 10:30:15", "task-list and sk-1", "https://a.example/?q=token+ring&page=2", "3.14159265358979323"]) assert.equal(redact(text), text);
});
