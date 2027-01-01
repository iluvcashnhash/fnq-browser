/** A made-up phone exchanges with fnq in a real browser: from the code on the screen to the question before much goes. All of it on this computer only. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { after, afterEach, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const program = resolve(import.meta.dirname, `../../target/e2e/debug/examples/pocket${process.platform === "win32" ? ".exe" : ""}`);
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const shot = async (name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `phone-${name}.png`) }); } };
const problems = [];
let b, page, phone, code;

/** The program in place of a phone. It answers one line for each line. */
function pocket(folder) {
  const child = spawn(program, [folder], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = [];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()(JSON.parse(line)));
  const ask = (request) => new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error(`the phone does not answer: ${JSON.stringify(request).slice(0, 40)}`)), 60_000);
    waiting.push((answer) => { clearTimeout(late); done(answer); });
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });
  return {
    ask,
    stop: () => child.kill(),
    async api(op, fields = {}) {
      const { ok, error } = await ask({ op, ...fields });
      assert.equal(error, undefined, JSON.stringify(error));
      return ok;
    },
    folders: async () => (await ask({ op: "folder_list" })).ok.folders,
  };
}

const t = (key, ...values) => page.evaluate(([k, v, pc]) => (pc && chrome.i18n.getMessage(`${k}_pc`, v)) || chrome.i18n.getMessage(k, v), [key, values.map(String), process.platform !== "darwin"]);
const state = () => b.host(page, "phone_state");
const part = () => page.locator("#options [data-part=phone]");
const step = () => page.locator("#phone-step");
const isOpen = (dialog) => dialog.evaluate((d) => d.open);
const click = async (where, key) => where.getByRole("button", { name: await t(key), exact: true }).click();
const sure = () => page.locator("#confirm .danger").click();
async function settings() {
  if (!await isOpen(page.locator("#options"))) await page.locator("#options-open").click();
  await part().locator("h3").first().waitFor();
}
const names = (folders) => folders.map((f) => f.name).sort();
const items = (folders, name) => folders.find((f) => f.name === name)?.items.length;

/** Whether the port takes connections, tried at the address itself and not asked from fnq. */
const answers = (port) => new Promise((done) => {
  const socket = connect(port, "127.0.0.1", () => { socket.destroy(); done(true); });
  socket.on("error", () => done(false));
});
/** What somebody gets who says these bytes. */
const say = (port, bytes) => new Promise((done) => {
  const got = [];
  const socket = connect(port, "127.0.0.1", () => socket.write(bytes));
  socket.on("data", (d) => got.push(d)).on("error", () => {}).on("close", () => done(Buffer.concat(got).length));
});

/** Shows the code, and takes it from the button that copies it. The clipboard of this computer is left alone. */
async function showCode() {
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { globalThis.copied = text; }; });
  await click(part(), "phoneConnect");
  await step().locator(".qr").waitFor();
  await click(step(), "phoneCopy");
  await until(() => page.evaluate(() => Boolean(globalThis.copied)), "the code is copied");
  return page.evaluate(() => { const { copied } = globalThis; delete globalThis.copied; return copied; });
}

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Site</title>" });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));
  page = await b.open(url("newtab.html"));
  phone = pocket(join(b.tmp, "pocket"));
  await b.host(page, "folder_create", { name: "FROMPC" });
  await phone.api("folder_create", { name: "FROMPHONE" });
});
afterEach(async (x) => { if (!x.passed && shots) for (const [i, p] of b.context.pages().entries()) await p.screenshot({ path: join(shots, `phone-failed-${i}.png`) }).catch(() => {}); });
after(async () => { phone?.stop(); await b?.stop(); });

test("nothing listens until the owner asks for a code", async () => {
  await settings();
  await part().locator(".button").first().waitFor();
  assert.equal((await state()).port, null);
  assert.equal(await part().locator(".switch").count(), 0, "nothing to turn off yet");
  assert.ok((await part().textContent()).includes(await t("phoneNoAudit")));
  assert.equal(existsSync(join(b.tmp, "data/meet.fnq")), false, "no keys before they are needed");
  await shot("off");
});

test("the code is shown for a while, and closing its window ends it", async () => {
  code = await showCode();
  assert.match(code, /^FNQ1\.[\w-]{100,}$/);
  await shot("code");
  const { port, until: end } = await state();
  assert.ok(port > 0 && end > 0);
  assert.equal(await answers(port), true);
  const look = await step().locator(".qr").evaluate((svg) => {
    const { x, y, width, height } = svg.firstChild.getBBox(), size = svg.viewBox.baseVal.width;
    return { rim: [x, y, size - x - width, size - y - height], back: getComputedStyle(svg).backgroundColor, dots: getComputedStyle(svg.firstChild).fill };
  });
  assert.deepEqual(look.rim, [4, 4, 4, 4], "the empty rim that a camera needs");
  assert.deepEqual([look.back, look.dots], ["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  assert.match(await step().locator("[role=timer]").textContent(), /[0-5]:[0-5]\d/);

  // The code is nowhere but in the picture.
  assert.equal((await page.content()).includes(code), false);
  const kept = await page.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null), { ...localStorage }, location.href]));
  assert.equal(kept.includes(code.slice(5, 40)), false);
  assert.equal(JSON.stringify(await state()).includes(code.slice(5, 40)), false);
  // Windows lets nobody read those that are locked. One is an index of pages, and the others are empty.
  for (const name of readdirSync(join(b.tmp, "data"), { withFileTypes: true }).filter((f) => f.isFile() && !/-shm$|\.lock$/.test(f.name))) {
    assert.equal(readFileSync(join(b.tmp, "data", name.name)).includes(code.slice(5, 40)), false, name.name);
  }

  await step().locator("header button").click();
  await until(async () => (await state()).port === null, "the port is shut with the window");
  assert.equal(await answers(port), false);
  assert.equal(await step().textContent(), "");
  assert.equal((await phone.ask({ pair: code })).error.code, "meet_unreachable");
});

test("a code that nobody used goes by itself", async () => {
  // The program believes that it is earlier, so its five minutes are over in a moment.
  writeFileSync(join(b.tmp, "data/clock-ahead"), String(-4.95 * 60_000));
  await click(part(), "phoneConnect");
  await page.locator(".toast.show", { hasText: await t("phoneLate") }).waitFor();
  assert.equal(await isOpen(step()), false);
  await until(async () => (await state()).port === null, "the port is shut with it");
  rmSync(join(b.tmp, "data/clock-ahead"));
});

test("a page that goes away takes its code along", async () => {
  await showCode();
  const other = await b.open(url("newtab.html"));
  await page.close();
  page = other;
  await until(async () => (await state()).port === null, "nobody sees the code any more");
  await settings();
});

test("strangers get no answer, and a phone with the code gets everything", async () => {
  code = await showCode();
  const { port } = await state();
  for (const bytes of ["GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", Buffer.from([1, 0, 48, ...Array(48).fill(7)]), Buffer.from([2, 0, 48, ...Array(48).fill(7)])]) assert.equal(await say(port, bytes), 0);
  const { ok, error } = await phone.ask({ pair: code });
  assert.equal(error, undefined, JSON.stringify(error));
  assert.equal(ok.added, 1);
  const both = ["FROMPC", "FROMPHONE"];
  assert.deepEqual(names(await phone.folders()), both);
  assert.deepEqual(names(await b.host(page, "folder_list")), both);
  await until(async () => !await isOpen(step()), "the code has gone from the screen");
  await part().locator("[data-phone]", { hasText: "Pocket" }).waitFor();
  await page.locator("main, body").getByText("FROMPHONE").first().waitFor({ state: "attached" });
  await until(async () => (await part().textContent()).includes(await t("phoneDone", "Pocket", 1, 0, 0)), "what the exchange has done");
  await shot("paired");
  const second = pocket(join(b.tmp, "second"));
  assert.equal((await second.ask({ pair: code })).error.code, "meet_broken", "the code was for one phone");
  second.stop();
});

test("an open folder takes the name and the color that the phone gives it", async () => {
  const windowId = await page.evaluate(async () => (await chrome.windows.getCurrent()).id);
  const { id } = (await phone.folders()).find((f) => f.name === "FROMPHONE");
  await b.send(page, { action: "switch", folder: id, windowId });
  const groups = () => b.worker.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => `${g.title} ${g.color}`));
  await until(async () => (await groups()).some((g) => g.startsWith("FROMPHONE ")), "its group is open");
  await phone.api("folder_update", { id, name: "RENAMED", color: "cyan" });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  await until(async () => (await groups()).includes("RENAMED cyan"), "the group follows");
  // Back to this page, and to the name that the other tests know.
  await b.send(page, { action: "switch", folder: null, windowId });
  await phone.api("folder_update", { id, name: "FROMPHONE", color: "cyan" });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  await page.bringToFront();
});

test("a card that is being written is not written over", async () => {
  const card = await b.host(page, "card_create", { folder: null, parent: null, title: "Plan", body: "", source: null, x: 0, y: 0 });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  const board = await b.open(url("board.html"));
  await board.locator(".card", { hasText: "Plan" }).dblclick();
  const there = (await phone.api("card_list", { folder: null, trashed: false, offset: 0 })).cards.find((c) => c.id === card.id);
  await phone.api("card_save", { id: card.id, rev: there.rev, title: "Written there", body: "" });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  assert.equal(await board.locator("#title").inputValue(), "Plan", "an open card stays as it is");
  await board.locator("#title").fill("Written here");
  await board.locator("#state", { hasText: await t("error_conflict") }).waitFor();
  assert.equal(await board.locator("#title").inputValue(), "Written here");
  const kept = (await b.host(page, "card_list", { folder: null, trashed: false, offset: 0 })).cards.find((c) => c.id === card.id);
  assert.equal(kept.title, "Written there");
  await board.close();
  await page.bringToFront();
});

/** A folder with 30 links on both sides, of which the phone throws 25 away. Answers the exchange that is going on then. */
async function throwAway(name) {
  const folder = await b.host(page, "folder_create", { name });
  await b.host(page, "item_add_sites", { folder: folder.id, sites: Array.from({ length: 30 }, (_, i) => ({ title: `Link ${i}`, url: `https://example.org/${name}/${i}` })) });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  const there = (await phone.folders()).find((f) => f.id === folder.id);
  await phone.api("items_remove", { folder: folder.id, items: there.items.slice(0, 25).map((i) => i.id) });
  return phone.ask({ exchange: true });
}
const counts = async (name) => [items(await b.host(page, "folder_list"), name), items(await phone.folders(), name)];

test("before much goes the owner is asked, and every answer does what it says", async () => {
  await settings();
  for (const [answer, expected] of [["remove", [5, 5]], ["keep", [30, 30]], ["stop", [30, 5]]]) {
    const name = `MANY${answer.toUpperCase()}`;
    const exchange = throwAway(name);
    await step().locator(`[data-answer=${answer}]`).waitFor();
    const words = await step().textContent();
    for (const word of [await t("phoneAsk", "Pocket"), await t("phoneAskHere", 25), await t("phoneAskFolder", name, 25, 30), "Link 0"]) assert.ok(words.includes(word), word);
    if (answer === "remove") await shot("question");
    await step().locator(`[data-answer=${answer}]`).click();
    const { error } = await exchange;
    assert.equal(error?.code, answer === "stop" ? "meet_stopped" : undefined);
    await until(async () => !await isOpen(step()) && !(await state()).busy, "the question has gone");
    assert.deepEqual(await counts(name), expected, answer);
  }
  await until(async () => (await part().textContent()).includes(await t("error_meet_stopped")), "the section says how it ended");
  // The next one brings the same question. Keeping everything ends it for good.
  const again = phone.ask({ exchange: true });
  await step().locator("[data-answer=keep]").click();
  assert.equal((await again).error, undefined);
  assert.deepEqual(await counts("MANYSTOP"), [30, 30]);
});

test("a window that closes late does not answer the next question", async () => {
  // A browser tells of a closed window with the next picture that it draws. On a slow computer another question is there by then.
  await step().evaluate((d) => d.addEventListener("close", (e) => {
    if (e.late) return;
    e.stopImmediatePropagation();
    setTimeout(() => { d.dispatchEvent(Object.assign(new Event("close"), { late: true })); globalThis.closedLate = (globalThis.closedLate ?? 0) + 1; }, 700);
  }, true));
  const first = throwAway("LATE");
  await step().locator("[data-answer=stop]").click();
  assert.equal((await first).error.code, "meet_stopped");
  const again = phone.ask({ exchange: true });
  await step().locator("[data-answer=keep]").waitFor();
  await until(() => page.evaluate(() => globalThis.closedLate === 1), "the first window is told as closed");
  await step().locator("[data-answer=keep]").click();
  assert.equal((await again).error, undefined);
  assert.deepEqual(await counts("LATE"), [30, 30]);
  await until(() => page.evaluate(() => globalThis.closedLate === 2), "the second one too");
  await page.reload();
  await settings();
});

test("a question that nobody sees comes as a notification, and a page that goes away means no", async () => {
  await page.locator("#options").evaluate((d) => d.close());
  const exchange = throwAway("UNSEEN");
  await until(async () => (await state()).question, "a question");
  await until(() => b.worker.evaluate(async () => "phone" in await chrome.notifications.getAll()), "the notification");
  // What a click on it opens.
  const other = await b.open(url("newtab.html#phone"));
  await other.locator("#phone-step [data-answer=keep]").waitFor();
  await other.close();
  assert.equal((await exchange).error.code, "meet_stopped");
  assert.deepEqual(await counts("UNSEEN"), [30, 5]);
  await until(() => b.worker.evaluate(async () => !("phone" in await chrome.notifications.getAll())), "the notification goes with the question");
  await settings();
  const again = phone.ask({ exchange: true });
  await step().locator("[data-answer=remove]").click();
  assert.equal((await again).error, undefined);
  assert.deepEqual(await counts("UNSEEN"), [5, 5]);
});

test("a question takes the place of a code, which ends then", async () => {
  const folder = (await b.host(page, "folder_list")).find((f) => f.name === "MANYKEEP");
  await phone.api("items_remove", { folder: folder.id, items: folder.items.slice(0, 25).map((i) => i.id) });
  await showCode();
  const exchange = phone.ask({ exchange: true });
  await step().locator("[data-answer=keep]").waitFor();
  await until(async () => (await state()).until === null, "no code that nobody sees");
  await step().locator("[data-answer=keep]").click();
  assert.equal((await exchange).error, undefined);
  assert.deepEqual(await counts("MANYKEEP"), [30, 30]);
});

test("the last exchange can be undone here", async () => {
  await phone.api("folder_create", { name: "REGRETTED" });
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  await until(async () => (await part().textContent()).includes(await t("phoneDone", "Pocket", 1, 0, 0)), "it has come");
  await click(part(), "phoneUndo");
  assert.ok((await page.locator("#confirm").textContent()).includes(await t("phoneUndoAbout")));
  await sure();
  await until(async () => !names(await b.host(page, "folder_list")).includes("REGRETTED"), "it is gone here");
  assert.ok(names(await phone.folders()).includes("REGRETTED"), "and not on the phone");
  await until(async () => (await part().textContent()).includes(await t("phoneUndone", "Pocket", 0, 0, 1)), "the section says so");
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  assert.ok(names(await b.host(page, "folder_list")).includes("REGRETTED"), "the next exchange brings it back, as the page has said");
});

test("turned off nothing listens, and turned on the phone finds the same place", async () => {
  const { port } = await state();
  await part().locator(".switch").click();
  await until(async () => (await state()).on === false, "off");
  assert.equal(await answers(port), false);
  assert.equal((await phone.ask({ exchange: true })).error.code, "meet_unreachable");
  await until(async () => (await part().textContent()).includes(await t("phoneOff")), "the section says so");
  await part().locator(".switch").click();
  await until(async () => (await state()).port === port, "on, at the same port");
  assert.equal((await phone.ask({ exchange: true })).error, undefined);
  await page.setViewportSize({ width: 420, height: 800 });
  await shot("narrow");
  assert.ok(await page.locator("#options").evaluate((d) => d.scrollWidth <= d.clientWidth), "nothing sticks out of a narrow window");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("a forgotten phone is a stranger, and without phones nothing listens", async () => {
  const { port } = await state();
  await part().locator("[data-phone] button").click();
  await sure();
  await until(async () => (await state()).phones.length === 0, "forgotten");
  assert.equal(await answers(port), false);
  assert.equal((await phone.ask({ exchange: true })).error.code, "meet_unreachable");
  await part().locator("[data-phone]").waitFor({ state: "detached" });
  assert.ok(names(await b.host(page, "folder_list")).includes("FROMPHONE"), "what was exchanged stays");
  // While another code is open, the forgotten one still hears nothing.
  await showCode();
  assert.equal((await phone.ask({ exchange: true })).error.code, "meet_broken");
  await step().locator("header button").click();
  assert.deepEqual(problems, []);
});
