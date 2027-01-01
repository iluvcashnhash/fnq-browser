/** Backups, from the first click to data that is back: a folder, iCloud Drive (a folder here), and a stand-in for Google. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { APART, browser, onlyMac, start, until, url } from "./browser.mjs";
import { CLIENT, google } from "./drive.mjs";

let b, g, context, page, code;
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const shot = async (name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `backup-${name}.png`) }); } };
const problems = [];
const data = (...path) => join(b.tmp, "data", ...path);
const disk = (...path) => join(b.tmp, "disk", ...path);
const cloud = (...path) => data("home/Library/Mobile Documents/com~apple~CloudDocs", ...path);
/** What the system's window for choosing would answer. */
const pick = (to) => { rmSync(data("pick"), { force: true }); symlinkSync(to, data("pick")); };
const mac = process.platform === "darwin";
const t = (key, ...values) => page.evaluate(([k, v, pc]) => (pc && chrome.i18n.getMessage(`${k}_pc`, v)) || chrome.i18n.getMessage(k, v), [key, values.map(String), !mac]);
const state = () => b.host(page, "backup_state");
const part = () => page.locator("#options [data-part=backup]");
const step = () => page.locator("#backup-step");
const place = (key) => part().locator(`[data-place=${key}]`);
const snapshots = (names) => names.filter((n) => n.endsWith(".fnqbackup"));
const parts = (names) => names.filter((n) => n.endsWith(".fnqpart"));
const click = async (where, key) => where.getByRole("button", { name: await t(key), exact: true }).click();
const settled = () => until(async () => !(await state()).work, "nothing is being copied");
async function copyNow() {
  const before = await state();
  await click(part(), "backupNow");
  await until(async () => {
    const now = await state();
    return !now.work && ["folder", "icloud", "drive"].every((key) => !now[key].on || now[key].tried > before[key].tried);
  }, "every place had its turn");
}
async function settings() {
  if (!await page.locator("#options").evaluate((d) => d.open)) await page.locator("#options-open").click();
  await part().locator("h3").waitFor();
}
const watch = (c) => c.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));

before(async () => {
  g = await google();
  b = await start({ answer: () => "<!doctype html><title>Site</title>", env: { FNQ_TEST_GOOGLE: g.base } });
  context = b.context;
  watch(context);
  mkdirSync(disk(), { recursive: true });
  mkdirSync(cloud(), { recursive: true });
  // A reload of the extension needs developer mode, which everyone with an unpacked fnq has on.
  const extensions = await b.open("chrome://extensions");
  await extensions.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await extensions.close();
  page = await b.open(url("newtab.html"));
  await b.host(page, "folder_create", { name: "KEPTFOLDER" });
  const { id } = await b.host(page, "file_begin");
  await b.host(page, "file_put", { id, part: 0, data: randomBytes(300_000).toString("base64") });
  await b.host(page, "card_create", { folder: null, parent: null, title: "KEPTCARD", body: "", source: null, x: 0, y: 0, art: { kind: "media", file: id, name: "a.bin", mime: "application/octet-stream", bytes: 0 } });
  await page.evaluate(() => chrome.storage.local.set({ keptSetting: "KEPTSETTING", agentGrants: { secret: "STAYSHERE" } }));
});
afterEach(async (x) => { if (!x.passed) await page?.screenshot({ path: join(shots ?? b.tmp, "backup-failed.png") }).catch(() => {}); });
after(async () => { await context?.close().catch(() => {}); await b?.stop(); g?.stop(); });

test("nothing is copied before the owner has the code on paper", async () => {
  await settings();
  await shot("off");
  await part().locator(".switch").click();
  code = await step().locator(".code").getAttribute("aria-label");
  assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{4})+$/);
  await shot("code");
  await click(step(), "codeWritten");
  await step().locator("input").fill(code.replace(/^./, (c) => (c === "2" ? "3" : "2")));
  await click(step(), "done");
  await page.locator(".toast.show").waitFor();
  assert.equal((await state()).on, false);
  await step().locator("input").fill(code.toLowerCase());
  await click(step(), "done");
  await place("folder").waitFor();
  assert.equal(await step().evaluate((d) => d.open), false);
  await until(async () => await step().textContent() === "", "the code does not stay in the page");
  assert.equal((await state()).on, true);
  assert.equal(await part().locator(".button.main").isDisabled(), true, "nowhere to copy to yet");
});

test("a folder gets a whole sealed copy, and next time only what is new", async () => {
  pick(data());
  await place("folder").locator("input").click();
  await until(async () => (await page.locator(".toast.show").textContent().catch(() => "")).includes(await t("error_backup_inside")), "not into fnq's own data");
  if (mac) {
    pick(cloud());
    await click(place("folder"), "backupChoose");
    await until(async () => (await page.locator(".toast.show").textContent()).includes(await t("error_backup_use_icloud")), "iCloud has its own switch");
  }
  pick(disk());
  await place("folder").locator("input").click();
  await place("folder").locator(".path").waitFor();
  await copyNow();
  assert.equal((await state()).folder.error, null);
  const first = readdirSync(disk("fnq Backups"));
  assert.equal(snapshots(first).length, 1);
  assert.equal(parts(first).length, 1);
  for (const name of first) {
    const bytes = readFileSync(disk("fnq Backups", name));
    for (const word of ["KEPTFOLDER", "KEPTCARD", "KEPTSETTING", "STAYSHERE", "SQLite"]) assert.equal(bytes.includes(word), false, `${word} is readable in ${name}`);
  }
  await new Promise((r) => setTimeout(r, 1100)); // names count in seconds
  await copyNow();
  const second = readdirSync(disk("fnq Backups"));
  assert.deepEqual(parts(second), parts(first));
  assert.equal(existsSync(data("backup-work")), false, "nothing is left lying about");
  await until(async () => (await part().locator("p[role=status]").first().textContent()).includes(await t("backupToday", "").then((s) => s.trim().replace(/,$/, ""))), "the time of the last copy");
});

test("a disk that is away is told, and does no harm", async () => {
  rmSync(data("pick"));
  symlinkSync(join(b.tmp, "gone"), data("pick"), "dir");
  await copyNow();
  assert.equal((await state()).folder.error, "backup_missing");
  await place("folder").locator(".problem").waitFor();
  assert.equal(existsSync(join(b.tmp, "gone")), false, "no folder in the place of the disk");
  pick(disk());
  await copyNow();
  assert.equal((await state()).folder.error, null);
});

test("iCloud Drive", onlyMac, async () => {
  await place("icloud").locator("input").click();
  await until(async () => (await state()).icloud.on, "turned on");
  await copyNow();
  assert.equal((await state()).icloud.error, null);
  const names = readdirSync(cloud("fnq Backups"));
  assert.deepEqual([snapshots(names).length, parts(names).length], [1, 1]);
});

test("Google Drive: the key, the sign-in, a line that breaks", onlyMac, async () => {
  writeFileSync(join(b.tmp, "web.json"), JSON.stringify({ web: { client_id: CLIENT.id, client_secret: CLIENT.secret } }));
  writeFileSync(join(b.tmp, "key.json"), JSON.stringify({ installed: { client_id: CLIENT.id, client_secret: CLIENT.secret, redirect_uris: ["http://localhost"] } }));
  // The folder is not looked at meanwhile: here one name stands for both choices.
  await place("folder").locator("input").click();
  await until(async () => !(await state()).folder.on, "the folder is off");
  await place("drive").locator("input").click();
  await step().locator("ol a").first().waitFor();
  await shot("drive");
  pick(join(b.tmp, "web.json"));
  await click(step(), "backupDriveFile");
  await until(async () => (await page.locator(".toast.show").textContent().catch(() => "")).includes(await t("error_backup_client")), "a key for a site is refused");
  pick(join(b.tmp, "key.json"));
  g.trouble.scope = "openid";
  await click(step(), "backupDriveFile");
  await until(async () => (await page.locator(".toast").textContent()).includes(await t("error_backup_scope")), "the tick was taken off");
  assert.equal((await state()).drive.signed, false);
  g.trouble.scope = "https://www.googleapis.com/auth/drive.file";
  await click(place("drive"), "backupConnect");
  await until(async () => (await state()).drive.signed, "signed in");
  assert.equal((await state()).drive.account, "ann@example.com");
  for (const p of context.pages()) if (p.url().startsWith("http://127.0.0.1")) await p.close();
  await page.bringToFront();

  g.trouble.breaks = 1;
  await copyNow();
  assert.equal((await state()).drive.error, null);
  assert.ok(g.seen.resumed >= 1, "it went on where it had stopped");
  assert.deepEqual([snapshots(g.names()).length, parts(g.names()).length], [1, 1]);
  assert.ok(g.seen.uploads.at(-1).endsWith(".fnqbackup"), "the backup itself comes last");
  await shot("on");
  await page.setViewportSize({ width: 420, height: 800 });
  await shot("narrow");
  assert.ok(await page.locator("#options").evaluate((d) => d.scrollWidth <= d.clientWidth), "nothing sticks out of a narrow window");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("what Google does wrong or refuses is told in words", onlyMac, async () => {
  const fails = async (error) => { await copyNow(); assert.equal((await state()).drive.error, error); const words = await t(`error_${error}`); await until(async () => await place("drive").locator(".problem").textContent() === words, `told about ${error}`); };
  const good = g.names();
  g.trouble.alters = 1;
  await fails("backup_altered");
  assert.deepEqual(g.names(), good, "the damaged file is gone again");
  g.trouble.full = true;
  await fails("backup_full");
  g.trouble.full = false;
  g.trouble.off = true;
  await fails("backup_api_off");
  g.trouble.off = false;
  g.withdraw();
  await fails("backup_signin");
  assert.deepEqual(g.names(), good);
  await click(place("drive"), "backupSignout");
  await until(async () => !(await state()).drive.signed, "signed out");
  await click(place("drive"), "backupConnect");
  await until(async () => (await state()).drive.signed && (await state()).drive.error === null, "signed in again");
  for (const p of context.pages()) if (p.url().startsWith("http://127.0.0.1")) await p.close();
  await page.bringToFront();
});

const newtab = () => context.pages().find((p) => p.url() === url("newtab.html"));
/** Chooses the latest copy of a place and brings it back. */
async function bringBack(key) {
  await click(part(), "backupRestore");
  if (mac) await click(step(), `backup_${key}`); // elsewhere there is only the folder
}
async function openWith(text) {
  await step().locator("input[name=code]").fill(text);
  await click(step(), "backupOpen");
}
async function back() {
  await until(async () => {
    page = newtab();
    return page && (await page.evaluate(() => chrome.runtime.sendMessage({ action: "host", request: { op: "folder_list" } })).catch(() => null))?.ok?.some((f) => f.name === "KEPTFOLDER");
  }, "the data is back after a restart");
}

test("a copy from Google takes the place of what is there, and that is put aside", onlyMac, async () => {
  const [folder] = await b.host(page, "folder_list");
  await b.host(page, "folder_delete", { id: folder.id });
  await b.host(page, "folder_create", { name: "LATERFOLDER" });
  await page.evaluate(() => chrome.storage.local.set({ keptSetting: "changed", laterSetting: 1 }));
  await settled();
  await bringBack("drive");
  await openWith(code.replace(/^./, (c) => (c === "2" ? "3" : "2")));
  await page.locator(".toast.show").waitFor();
  await openWith(code);
  await click(step(), "cancel").catch(() => {});
  assert.equal((await b.host(page, "folder_list"))[0].name, "LATERFOLDER", "only looking changes nothing");
  await bringBack("drive");
  await openWith(code);
  await step().locator("ul").waitFor();
  assert.match(await step().locator("ul").textContent(), /1/);
  await shot("restore");
  await click(step(), "backupDoRestore");
  await back();
  assert.equal((await b.host(page, "folder_list")).some((f) => f.name === "LATERFOLDER"), false);
  const kept = await page.evaluate(() => chrome.storage.local.get(["keptSetting", "laterSetting", "agentGrants"]));
  assert.deepEqual(kept, { keptSetting: "KEPTSETTING", agentGrants: { secret: "STAYSHERE" } });
  assert.equal((await state()).drive.signed, true, "the sign-in of this Mac goes on");
  const aside = readdirSync(data()).filter((n) => n.startsWith("before restoring"));
  assert.equal(aside.length, 1);
  assert.ok(existsSync(data(aside[0], "data.fnq")));
  assert.equal(existsSync(data("restore")), false);
});

test("on a computer that has lost its key a copy brings back both", async () => {
  await context.close();
  rmSync(data("insecure-test.key"));
  pick(disk());
  context = await browser(join(b.tmp, "profile"), {
    executablePath: process.env.FNQ_CHROMIUM, headless: true, env: b.env, viewport: { width: 1280, height: 800 }, ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${join(b.tmp, "ext")}`, `--load-extension=${join(b.tmp, "ext")}`, APART],
  });
  context.setDefaultTimeout(Number(process.env.FNQ_WAIT ?? 30_000));
  watch(context);
  page = await context.newPage();
  await until(() => page.goto(url("newtab.html")).then(() => true, () => false), "the page opens");
  assert.equal((await state()).closed, true);
  await settings();
  await shot("closed");
  await bringBack("folder");
  await click(step(), "backupOtherFolder");
  await step().locator("select").waitFor();
  await openWith(code);
  await click(step(), "backupDoRestore");
  await back();
  assert.equal((await state()).closed, undefined);
});

test("with a vault its own code counts, and passwords go only where they may", onlyMac, async () => {
  // Passwords in a vault with a code of its own, as it is when the vault comes after the backups.
  const { code: own } = await b.host(page, "vault_prepare");
  await b.host(page, "vault_confirm", { code: own });
  await b.host(page, "vault_save", { id: null, title: "Bank", note: "", data: { kind: "login", sites: ["https://bank.test"], username: "ann", password: "VAULTSECRET" } });
  pick(disk());
  await settings();
  await until(async () => (await state()).code_changed, "the new code is noticed");
  await page.reload();
  await settings();
  if (!(await state()).folder.on) { await place("folder").locator("input").click(); await until(async () => (await state()).folder.on, "the folder is on"); }
  if ((await state()).drive.on) { await place("drive").locator("input").click(); await until(async () => !(await state()).drive.on, "Google is off"); }
  if (!(await state()).icloud.on) { await place("icloud").locator("input").click(); await until(async () => (await state()).icloud.on, "iCloud is on"); }
  await copyNow();
  assert.equal((await state()).folder.error, "backup_code", "no backup that the code on paper does not open");
  await click(part(), "backupNewCode");
  await step().locator("input").fill(code);
  await click(step(), "done");
  await page.locator(".toast.show").waitFor();
  assert.equal((await state()).code_changed, true, "the old code is not taken");
  await step().locator("input").fill(own);
  await click(step(), "done");
  await until(async () => !(await state()).code_changed, "the new code is taken");
  await new Promise((r) => setTimeout(r, 1100));
  await copyNow();
  assert.deepEqual([(await state()).folder.error, (await state()).icloud.error], [null, null]);
  await shot("vault");
  for (const [key, vault] of [["icloud", false], ["folder", true]]) {
    const { copies } = await b.host(page, "backup_list", { place: key, pick: false });
    const { summary } = await b.host(page, "backup_open", { place: key, name: copies[0].name, code: own });
    assert.equal(summary.vault, vault, key);
  }
  const { copies } = await b.host(page, "backup_list", { place: "folder", pick: false });
  assert.equal(copies.length, 1, "the latest one stands for its day");
  // The passwords come back with the backup that has them.
  await b.host(page, "backup_open", { place: "folder", name: copies[0].name, code: own });
  const [login] = (await b.host(page, "vault_list", { offset: 0 })).items;
  await b.host(page, "vault_save", { id: login.id, title: "Changed later", note: "", data: { kind: "login", sites: ["https://bank.test"], username: "ann", password: "OTHER" } });
  await page.evaluate(() => chrome.runtime.sendMessage({ action: "backup_restore" }));
  await until(async () => readdirSync(data()).filter((n) => n.startsWith("before restoring")).length === 3 && !existsSync(data("restore")), "the swap");
  await back();
  await b.host(page, "vault_unlock_code", { code: own });
  assert.deepEqual((await b.host(page, "vault_list", { offset: 0 })).items.map((i) => i.title), ["Bank"]);
  assert.deepEqual(problems, []);
});
