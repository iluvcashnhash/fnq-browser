/**
 * fnq on a computer that is no Mac: what is missing is not drawn, and a password stands in for Touch ID. On a Mac the
 * pages and the vault are told that they are elsewhere, so that this can be tried there too.
 */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const mac = process.platform === "darwin";
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const problems = [];
let b, home, vault, code;
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `pc-${name}.png`) }); } };
const t = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(`${k}_pc`, v) || chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const status = () => b.host(home, "vault_status");
const button = async (key) => vault.getByRole("button", { name: await t(key), exact: true });
const type = async (name, value) => vault.locator(`input[name=${name}]`).fill(value);
const told = async (key) => { const text = await t(key); await until(async () => (await vault.locator(".toast.show").textContent().catch(() => "")) === text, key); };
const OWN = "four words nobody says together";

before(async () => {
  b = await start({
    answer: () => "<!doctype html><title>Site</title><form><input name=user><input name=pass type=password><button>Log in</button></form>",
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    env: { FNQ_TEST_WAY: "password" },
    prepare(folder) {
      const file = join(folder, "lib/system.js"), text = readFileSync(file, "utf8");
      const changed = text.replace(/export const MAC = .*;/, "export const MAC = false;");
      assert.notEqual(changed, text);
      if (mac) writeFileSync(file, changed);
      const star = join(folder, "login-page.js");
      writeFileSync(star, readFileSync(star, "utf8").replace('mode: "closed"', 'mode: "open"'));
      // Without a toolbar the window at the star is an ordinary page, which a test can click in.
      appendFileSync(join(folder, "background.js"), '\nchrome.action.openPopup = async () => { throw new Error("Browser window has no toolbar."); };');
    },
  });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));
  home = await b.open(url("newtab.html"));
});
afterEach(async (x) => { if (!x.passed && shots) for (const [i, p] of b.context.pages().entries()) await p.screenshot({ path: join(shots, `pc-failed-${i}.png`) }).catch(() => {}); });
after(() => b?.stop());

test("the browser tells fnq which system this is", { skip: mac }, async () => {
  assert.equal(await home.evaluate(async () => (await import("/lib/system.js")).MAC), false);
});

test("nothing that is missing here is drawn", async () => {
  await home.locator(".tile.add, .space-card.add").first().waitFor();
  for (const there of ["#vault", "#books", "#archive", "#stats", "#board"]) assert.ok(await home.locator(there).isVisible(), there);
  for (const gone of ["#shield", "#calendar", "#agents", "#media"]) assert.equal(await home.locator(gone).isVisible(), false, gone);
  await shot(home, "home");
  await home.locator("#go textarea").fill(await t("antivirus"));
  await home.waitForTimeout(600);
  assert.equal(await home.locator("#hits .hit", { hasText: await t("action") }).count(), 0, "no action for the antivirus");
  await home.locator("#go textarea").fill(await t("passwords"));
  await home.locator("#hits .hit").first().waitFor();
  await home.locator("#go textarea").fill("");
  await home.locator("#options-open").click();
  await home.locator("#options [data-part=login] h3").waitFor();
  for (const gone of ["mini", "upload"]) assert.equal(await home.locator(`#options [data-part=${gone}]`).count(), 0, gone);
  await home.locator("#options").evaluate((d) => d.close());
  const panel = await b.open(url("panel.html"));
  await panel.locator("#vault").waitFor();
  for (const gone of ["#shield", "#calendar"]) assert.equal(await panel.locator(gone).isVisible(), false, gone);
  const board = await b.open(url("board.html"));
  await board.locator("#keys").waitFor({ state: "attached" });
  assert.equal(await board.locator("#flash").isVisible(), false);
  await shot(board, "board");
  // Neither the name of the other system nor its keys.
  for (const page of [home, panel, board]) {
    const words = await page.evaluate(() => [document.body.textContent, ...[...document.querySelectorAll("[title]")].map((e) => e.title)].join("\n"));
    assert.doesNotMatch(words, /\bMac\b|macOS|Touch ID|⌘|iCloud/, page.url());
  }
  await board.close();
  await panel.close();
});

test("a request for something that is missing gets a clear answer", { skip: mac }, async () => {
  for (const op of ["av_status", "voice_status", "clean_ready", "agent_apps", "mac_calendars", "translate_text", "media_pick", "flash_apps", "backup_drive_client"]) {
    const answer = await b.send(home, { action: "host", request: { op } });
    assert.equal(answer.error?.code, "not_here", op);
  }
});

test("a new vault asks for a password after its code", async () => {
  vault = await b.open(url("vault.html"));
  await (await button("vaultCreate")).click();
  code = await vault.locator(".code").getAttribute("aria-label");
  await (await button("codeWritten")).click();
  await type("code", code);
  await (await button("done")).click();
  await vault.locator("input[name=again]").waitFor();
  await shot(vault, "password-new");
  assert.deepEqual([(await status()).way, (await status()).password], ["password", false]);
  await type("password", OWN);
  await type("again", `${OWN}!`);
  await (await button("save")).click();
  await told("error_password_differs");
  await type("password", "qwerty");
  await type("again", "qwerty");
  await (await button("save")).click();
  await told("error_weak_password");
  assert.equal((await status()).password, false);
  await type("password", OWN);
  await type("again", OWN);
  await (await button("save")).click();
  await vault.getByText(await t("vaultEmpty")).waitFor();
  assert.equal((await status()).password, true);
  await b.host(home, "vault_save", { id: null, title: "Kept login", note: "", data: { kind: "login", sites: ["https://kept.test"], username: "ann", password: "KEPTSECRET" } });
});

test("the password opens it, a wrong one does not, and the code always does", async () => {
  await vault.locator("#lock").click();
  await vault.locator("input[name=password]").waitFor();
  await shot(vault, "password-ask");
  await type("password", "something else entirely");
  await (await button("unlock")).click();
  await told("error_wrong_password");
  assert.equal((await status()).unlocked, false);
  await type("password", OWN);
  await vault.keyboard.press("Enter");
  await vault.getByRole("button", { name: "Kept login ann" }).waitFor();
  await vault.locator("#lock").click();
  await (await button("useCode")).click();
  await type("code", code);
  await vault.keyboard.press("Enter");
  await vault.getByRole("button", { name: "Kept login ann" }).waitFor();
});

test("the password can be changed, and the old one opens nothing any more", async () => {
  const next = "another four words of mine";
  await vault.locator("#more").click();
  await (await button("vaultPasswordChange")).click();
  await vault.locator("input[name=again]").waitFor();
  await type("password", next);
  await type("again", next);
  await (await button("save")).click();
  await told("vaultPasswordSaved");
  await vault.locator("#lock").click();
  await type("password", OWN);
  await (await button("unlock")).click();
  await told("error_wrong_password");
  await type("password", next);
  await (await button("unlock")).click();
  await vault.getByRole("button", { name: "Kept login ann" }).waitFor();
  for (const file of ["vault.fnq", "vault.fnq-wal", "data.fnq"]) {
    const path = join(b.tmp, "data", file);
    if (existsSync(path)) for (const word of [OWN, next, "KEPTSECRET"]) assert.equal(readFileSync(path).includes(word), false, `${file} has ${word}`);
  }
});

test("signing in from a field asks for the password, and then fills in the login", async () => {
  await b.host(home, "vault_save", { id: null, title: "Here", note: "", data: { kind: "login", sites: [b.base], username: "eve", password: "PW-EVE" } });
  await home.bringToFront();
  await options(home, "login", flip);
  await b.host(home, "vault_lock");
  const page = await b.open(`${b.base}/signin`);
  await page.locator("fnq-login").getByRole("button").click();
  const windows = () => b.context.pages().filter((p) => p.url().startsWith(url("login.html")));
  await until(() => windows().length === 1, "the window opens");
  const [w] = windows();
  await w.locator("input[name=password]").fill("another four words of mine");
  await shot(w, "login");
  await w.locator(".button.main:enabled").waitFor(); // for half a second the window takes no answer
  await w.keyboard.press("Enter");
  await w.locator("button.login", { hasText: "eve" }).click();
  await until(() => windows().length === 0, "the window closes");
  assert.deepEqual(await page.evaluate(() => [document.querySelector("[name=user]").value, document.querySelector("[name=pass]").value]), ["eve", "PW-EVE"]);
  await page.close();
});

test("copies go into a folder, and no other place is offered", async () => {
  await home.bringToFront();
  await home.locator("#options-open").click();
  await home.locator("#options [data-part=backup] .switch").click();
  await home.locator("#backup-step input[name=code]").fill(code);
  await home.locator("#backup-step .button.main").click();
  await home.locator("#options [data-place=folder]").waitFor();
  assert.equal(await home.locator("#options [data-place]").count(), 1);
  await shot(home, "backup");
  await home.locator("#options").evaluate((d) => d.close());
});

test("no page failed", () => assert.deepEqual(problems, []));
