/** Recording and repeating as the owner does it: with the mouse and the keyboard, from the sign-in to the file. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { until } from "./browser.mjs";
import { begin, how, month } from "./replay-site.mjs";

const PASSWORD = "Tr0ub4dor-horse";
const dl = realpathSync(mkdtempSync(join(tmpdir(), "fnq-replay-dl-")));
let b, ours, id;
before(async () => { b = await begin({ dl }); ours = b.ours; });
after(async () => { await b?.stop(); rmSync(dl, { recursive: true, force: true }); });

const steps = async () => (await b.now()).draft?.steps ?? [];
const count = (n) => until(async () => (await steps()).length >= n, `${n} steps are recorded`);

test("what a person does becomes steps, and the password does not", async () => {
  const site = await b.open(`${b.base}/login`);
  await ours.bringToFront();
  await ours.locator("#record").click();
  await until(async () => (await b.now()).draft, "recording begins");
  await site.bringToFront();
  await site.getByLabel("Телефон").click();
  await site.keyboard.type("9001234567");
  await site.getByLabel("Пароль").click();
  await site.keyboard.type(PASSWORD);
  await site.getByRole("button", { name: "Войти" }).click();
  await site.waitForURL("**/account");
  await site.getByRole("link", { name: "Счета" }).click();
  await site.waitForURL("**/bills");
  await site.getByRole("link", { name: "Скачать" }).first().click();
  await until(async () => (await steps()).some((s) => s.do === "download" && s.file === "bill-0.html"), "the file is a step");
  const all = await steps();
  assert.deepEqual(all.map((s) => s.do), ["open", "fill", "click", "wait", "click", "wait", "click", "download"]);
  assert.equal(all[2].login, true);
  assert.equal(all[6].target.near, month(-1));
  const memory = await b.worker.evaluate(async () => JSON.stringify([await chrome.storage.session.get(), await chrome.storage.local.get()]));
  assert.ok(!memory.includes(PASSWORD) && !JSON.stringify(all).includes("9001234567"));
});

test("the editor names it, turns the month into last month, and chooses a folder", async () => {
  await ours.bringToFront();
  await ours.getByRole("button", { name: await b.text("replayStop"), exact: true }).click();
  await ours.locator("#name").fill("Счёт за телефон");
  await ours.locator("#steps li").nth(6).locator(".what").click();
  await ours.locator("#steps .offer .link").first().click();
  assert.match(await ours.locator("#steps .chip").first().innerText(), new RegExp(month(-1)));
  await ours.locator("#steps li").nth(6).locator(".what").click();
  await ours.locator("#rest .value input").fill("Счета");
  await ours.locator("#save").click();
  await ours.locator(".item").waitFor();
  const [saved] = await b.ask("replay_list");
  id = saved.id;
  assert.equal(saved.name, "Счёт за телефон");
  assert.equal(saved.steps[6].target.near, "{last_month|LLLL yyyy|ru}");
  assert.equal(saved.folder, "Счета");
  assert.equal((await b.now()).draft, null);
  const files = readdirSync(join(b.tmp, "data"), { recursive: true }).filter((f) => /data\.fnq(-wal)?$/.test(String(f)));
  assert.ok(files.length);
  for (const f of files) { const raw = readFileSync(join(b.tmp, "data", String(f))); assert.ok(!raw.includes("Счёт за телефон") && !raw.includes("/bills")); }
});

test("it repeats although the page looks different now, and hands the sign-in over", async () => {
  how.layout = "new";
  await b.context.clearCookies();
  await ours.locator(".item").getByRole("button", { name: await b.text("replayStart", "Счёт за телефон") }).click();
  await b.phase("person");
  assert.equal((await b.now()).run.why, "fill");
  const site = await b.place();
  await site.getByLabel("Пароль").fill(PASSWORD);
  await ours.bringToFront();
  await ours.locator(".live").getByRole("button", { name: await b.text("replayGoOn") }).click();
  const run = await b.over(id);
  assert.equal(run.result, "done", JSON.stringify(run));
  await until(() => existsSync(join(dl, "Счета/bill-0.html")), "the bill is in its folder");
  assert.match(readFileSync(join(dl, "Счета/bill-0.html"), "utf8"), /bill-0/);
});

test("signed in already, it needs nobody", async () => {
  await ours.evaluate((r) => chrome.runtime.sendMessage({ action: "replay_start", id: r }), id);
  const run = await b.over(id);
  assert.equal(run.result, "done", JSON.stringify(run));
  assert.deepEqual(run.files, ["bill-0 (1).html"]);
});

test("lists, boxes, Enter and a new window are recorded and repeated", async () => {
  for (const p of b.context.pages()) if (p !== ours && p.url().startsWith("http")) await p.close();
  const site = await b.open(`${b.base}/open`);
  await ours.bringToFront();
  await ours.locator("#record:enabled").click();
  await until(async () => (await b.now()).draft, "recording begins");
  await site.bringToFront();
  const opened = b.context.waitForEvent("page");
  await site.getByRole("button", { name: "Открыть окно" }).click();
  const form = await opened;
  await form.waitForLoadState();
  await count(3);
  await form.waitForFunction(() => document.querySelector("fnq-sign"));
  await form.getByLabel("Все").click();
  await form.getByLabel("Год").selectOption("2026"); // the browser's own list cannot be clicked here, and what a program chooses is not recorded
  await form.getByLabel("Поиск").click();
  await form.keyboard.type("счёт");
  await form.keyboard.press("Enter");
  await until(async () => (await steps()).at(-1).do === "enter", "Enter is a step");
  const all = await steps();
  assert.deepEqual(all.map((s) => s.do), ["open", "click", "wait", "check", "type", "enter"]);
  assert.equal(all[2].tab, true);
  await ours.bringToFront();
  await ours.getByRole("button", { name: await b.text("replayStop"), exact: true }).click();
  await ours.locator("#name").fill("Окна");
  // The box after the search, by the keyboard.
  for (const n of [3, 4]) { await ours.locator("#steps li .what").nth(n).focus(); await ours.keyboard.press("Alt+ArrowDown"); }
  await ours.locator("#save").click();
  await until(async () => (await b.ask("replay_list")).length === 2, "it is saved");
  const saved = (await b.ask("replay_list")).find((r) => r.name === "Окна");
  assert.deepEqual(saved.steps.map((s) => s.do), ["open", "click", "wait", "type", "enter", "check"]);
  await form.close();
  await site.close();
  await b.ask("replay_start", { id: saved.id, answers: {} });
  const run = await b.over(saved.id);
  assert.equal(run.result, "done", JSON.stringify(run));
  const last = b.context.pages().at(-1);
  assert.deepEqual([await last.title(), await last.getByLabel("Все").isChecked()], ["Найдено счёт", true]);
});
