/** Learning flashcards in rounds, in a real browser. The voice program makes tones, and its models are tiny files. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { start, until, url } from "./browser.mjs";

let b, page, set;
const models = mkdtempSync(join(tmpdir(), "fnq-models-"));
const flashes = async () => (await b.host(page, "flash_list", { offset: 0 })).flashes;
const say = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const options = (learn) => page.evaluate((o) => chrome.storage.local.set({ learn: o }), learn);
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** The question on the screen, or nothing. It does not wait, so that `until` can ask often. */
const asked = async () => (await page.locator("#learn .front").allInnerTexts())[0] ?? null;
const right = async () => (await flashes()).find((f) => f.front === shown).back;
let shown;
/** Waits for a question, and tells its kind. */
async function question(but = null) {
  await until(async () => { const text = await asked(); return text && text !== but && !await page.locator("#next").count(); }, "a question");
  shown = await asked();
  for (const [kind, what] of [["choice", ".options"], ["truth", ".pair"], ["blank", ".gap"], ["written", ".typed textarea"]]) if (await page.locator(what).count()) return kind;
  return "card";
}
const learn = async (more) => { await options({ effects: false, ...more }); await page.goto("about:blank"); await page.goto(url(`flash.html#learn=${set}`)); };

before(async () => {
  for (const name of ["qwen-tokenizer-12hz-Q8_0", "qwen-talker-1.7b-customvoice-Q8_0", "qwen-talker-0.6b-customvoice-Q8_0"]) writeFileSync(join(models, `${name}.gguf`), `${name}.gguf\n`);
  mkdirSync(models, { recursive: true });
  for (const name of ["plan.onnx", "words.json", "accent.onnx", "yo.onnx", "homographs.onnx", "sound.onnx"]) writeFileSync(join(models, `russian-${name}`), `russian-${name}\n`);
  b = await start({ answer: () => "<!doctype html><title>Page</title>", env: { FNQ_TEST_MODELS: pathToFileURL(models).href } });
  page = await b.open(url("flash.html"));
  set = (await b.host(page, "flash_add", { board: null, seen: [], set: { name: "Numbers" }, cards: NUMBERS.map((n, i) => ({ card: null, front: `What is ${i + 1}?`, back: `The number ${n}` })) })).set;
});
after(async () => { await b?.stop(); rmSync(models, { recursive: true, force: true }); });

test("a round asks, judges at once, brings back what was missed, and gives experience", async () => {
  await page.goto(url("newtab.html"));
  await page.goto(url("flash.html"));
  await page.locator(".set .button").click(); // learning is offered first
  await page.waitForURL(`**/flash.html#learn=${set}`);
  await learn({ length: 3, kinds: ["choice"], shuffle: false });
  assert.equal(await question(), "choice");
  assert.equal(shown, "What is 1?");
  assert.equal(await page.locator(".options > button:not(.hint)").count(), 4);
  await page.locator(".hint").click();
  assert.equal(await page.locator(".options > button:disabled").count(), 2);
  // One wrong answer.
  const wrong = page.locator(".options > button:not(:disabled)", { hasNotText: "The number one" });
  await wrong.click();
  assert.equal(await page.locator(".result.wrong .answer").innerText().then((t) => t.includes("The number one")), true);
  assert.equal(await page.locator("#override").count(), 0); // only what was written can be overruled
  await page.keyboard.press("Enter");
  const seen = [];
  for (let i = 0; i < 3; i++) {
    await question(seen.at(-1) ?? "What is 1?");
    seen.push(shown);
    const answer = await right();
    const at = (await page.locator(".options > button:not(.hint) span").allInnerTexts()).indexOf(answer);
    await page.keyboard.press(`Digit${at + 1}`);
    await page.locator(".result.right").waitFor();
    await page.keyboard.press("Enter");
  }
  assert.deepEqual(seen, ["What is 2?", "What is 3?", "What is 1?"]);
  await page.locator("#round").waitFor();
  assert.equal(await page.locator(".score").innerText(), await say("learnScore", 2, 3));
  assert.ok((await page.locator(".gain").innerText()).includes("+20 XP"));
  assert.ok((await page.locator(".learned details").innerText()).includes("What is 1?"));
  const levels = (await flashes()).map((f) => f.level ?? 0);
  assert.deepEqual(levels, [0, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal((await flashes()).every((f) => f.first === null), true); // the days of repeating stay as they are
  const { days } = await b.host(page, "stat_list", { offset: 0 });
  assert.ok(days.at(-1).learn[0] >= 1 && days.at(-1).learn[1] >= 3, "the statistics count wrong and right answers");
});

test("written answers forgive slips, can be overruled, and are typed again after a mistake", async () => {
  await learn({ length: 4, kinds: ["written"], shuffle: false, retype: true });
  const write = async (text) => { await page.locator(".typed textarea").fill(text); await page.keyboard.press("Enter"); };
  assert.equal(await question(), "written");
  await write((await right()).toUpperCase().replace("NUMBER", "NUBMER"));
  await page.locator(".result.right").waitFor();
  await page.keyboard.press("Enter");
  let last = shown;
  await question(last);
  await write("something else");
  await page.locator(".result.wrong").waitFor();
  assert.equal(await page.locator("#next").isDisabled(), true);
  await page.locator("#override").click();
  await page.locator(".result.right").waitFor();
  await page.keyboard.press("Enter");
  last = shown;
  await question(last);
  await page.locator("#give-up").click();
  await page.locator("#retype").fill("the number");
  assert.equal(await page.locator("#next").isDisabled(), true);
  await page.locator("#retype").fill((await right()).toLowerCase());
  await page.keyboard.press("Enter");
  last = shown;
  await question(last);
  // Without the smart check every letter counts.
  await learn({ length: 4, kinds: ["written"], shuffle: false, smart: false, override: false });
  await question();
  await write((await right()).toUpperCase());
  await page.locator(".result.wrong").waitFor();
  assert.equal(await page.locator("#override").count(), 0);
});

test("all cards are learned with every kind of question, and learning can start over", async () => {
  await b.host(page, "flash_unlearn", { ids: (await flashes()).map((f) => f.id) });
  await learn({ length: 10 });
  const kinds = new Set();
  let last = null;
  for (let i = 0; i < 80 && !await page.locator("#again").count(); i++) {
    if (await page.locator("#round").count()) { await page.locator("#round").click(); last = null; }
    const kind = await question(last);
    kinds.add(kind);
    last = shown;
    const answer = await right();
    if (kind === "choice") await page.locator(".options > button", { hasText: answer }).click();
    if (kind === "truth") await page.keyboard.press(await page.locator(".back").innerText() === answer ? "Digit1" : "Digit2");
    if (kind === "card") { await page.keyboard.press("Space"); await page.keyboard.press("Digit2"); }
    if (kind === "written") { await page.locator(".typed textarea").fill(answer); await page.keyboard.press("Enter"); }
    if (kind === "blank") {
      const [head, tail] = await page.locator(".sentence").evaluate((p) => [p.firstChild.data ?? "", p.lastChild.data ?? ""]);
      await page.locator(".gap").fill(answer.slice(head.length, answer.length - tail.length));
      await page.keyboard.press("Enter");
    }
    if (kind !== "card") { await page.locator(".result.right").waitFor(); await page.keyboard.press("Enter"); }
    await until(async () => await page.locator("#round, #again").count() || ![null, last].includes(await asked()), "it goes on");
  }
  assert.deepEqual([...kinds].sort(), ["blank", "card", "choice", "truth", "written"]);
  assert.equal((await flashes()).every((f) => f.level === 3), true);
  await page.locator("#again").click();
  await question();
  assert.equal((await flashes()).some((f) => f.level), false);
});

test("the options reach the round: stars, the exam, the direction and music", async () => {
  await learn({ length: 5, kinds: ["choice"] });
  await question();
  await page.locator("#learn .top [aria-pressed]").click();
  await until(async () => (await flashes()).filter((f) => f.star).length === 1, "a star");
  const open = () => page.locator("#learn .learn-bar .square").click();
  await open();
  const form = page.locator("#learn-options");
  await form.locator("[name=starred]").check();
  await form.locator("[name=answer]").selectOption("front");
  await form.locator("[name=music]").selectOption("chords");
  const day = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  await form.locator("[name=exam]").fill(day);
  await until(async () => (await b.host(page, "flash_sets", { from: 0, until: 0, main: "x" })).sets[0].exam === day, "the exam is kept");
  await form.locator(".button.main").click();
  await form.waitFor({ state: "detached" });
  const starred = (await flashes()).find((f) => f.star);
  await until(async () => await asked() === starred.back, "the only card with a star, the other way round");
  assert.equal((await page.evaluate(async () => (await import("./lib/flash/sound.js")).heard())).track, "chords");
  await page.locator(".options > button", { hasText: starred.front }).click();
  await page.keyboard.press("Enter");
  // 3 steps in 3 days are one round a day, and that is done.
  await until(async () => ((await page.locator("#pace").allInnerTexts())[0] ?? "").includes(await say("learnOnTime")), "the pace");
  await page.locator(".learned .button").last().click();
  await page.locator(".set").waitFor();
  assert.equal((await page.evaluate(async () => (await import("./lib/flash/sound.js")).heard())).track, "");
  assert.ok((await page.locator(".set a").innerText()).includes(await page.evaluate((d) => chrome.i18n.getMessage("learnExamOn", [new Date(`${d}T00:00`).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "long" })]), day)));
});

test("a card is read by the own voice, and only by that page", async () => {
  await b.host(page, "voice_download");
  await until(async () => { const v = await b.host(page, "voice_status"); return v.installed && v.russian; }, "the voices are there");
  await learn({ kinds: ["written"], length: 1 });
  await question();
  await page.evaluate(() => { window.heard = 0; chrome.runtime.onMessage.addListener((m) => { if (m.event === "card_sound") window.heard += m.pcm.length; }); });
  await page.getByRole("button", { name: await say("learnSay") }).click();
  await until(() => page.evaluate(() => window.heard > 1000), "the voice");
  assert.equal((await page.evaluate(() => chrome.runtime.sendMessage({ action: "reading", order: "state" }))).ok.status, "idle");
});

test("learning reports no error, also in a narrow window", async () => {
  const problems = [];
  const own = await b.context.newPage();
  own.on("pageerror", (e) => problems.push(e.message));
  own.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  await own.setViewportSize({ width: 420, height: 800 });
  for (const where of ["flash.html", `flash.html#set=${set}`, `flash.html#learn=${set}`, "flash.html#learn=all"]) {
    await own.goto("about:blank");
    await own.goto(url(where));
    await own.waitForTimeout(400);
    assert.equal(await own.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, where);
  }
  assert.deepEqual(problems, []);
  await own.close();
});
