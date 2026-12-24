/** Flashcards: made from a board by a stand-in for the owner's agent, checked, and repeated. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

let b, page, folder, root;
const outside = resolve(import.meta.dirname, "../../README.md"); // in the home folder, where no agent may look
const file = (name) => join(b.tmp, name);
const say = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const flashes = async () => (await b.host(page, "flash_list", { offset: 0 })).flashes;
/** A program that answers like Codex or Claude Code. It says what it could see on the way. */
function agent(name, answer, { signed = true, before: first = "" } = {}) {
  const dir = file("data/agents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh
case "$1 $2" in "login status"|"auth status") exit ${signed ? 0 : 1};; esac
printf '%s\\n' "$@" > "${file(`${name}-words.txt`)}"
while IFS= read -r line; do printf '%s\\n' "$line"; done > "${file(`${name}-input.txt`)}"
if read -r line < "${outside}"; then echo open; else echo shut; fi > "${file(`${name}-files.txt`)}" 2>/dev/null
if /bin/ls / >/dev/null 2>&1; then echo ran; else echo refused; fi > "${file(`${name}-programs.txt`)}" 2>/dev/null
${first}
printf '%s' '${answer}'
`);
  chmodSync(join(dir, name), 0o755);
}
const read = (name) => readFileSync(file(name), "utf8").trim();
const cards = (list) => JSON.stringify({ cards: list.map(([from, front, back]) => ({ from, front, back })) });

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Page</title>" });
  page = await b.open(url("board.html"));
  folder = (await b.host(page, "board_create", { name: "Thinking" })).id;
  const add = (title, body, x, y, parent = null) => b.host(page, "card_create", { folder, parent, title, body, source: null, x, y });
  root = await add("Biases", "Errors of thinking.", 0, 0);
  await add("Survivorship", "Only the planes that came back were counted.", 300, 0, root.id);
  await page.goto(`${url("board.html")}?folder=${folder}`);
  await page.locator(".card", { hasText: "Survivorship" }).waitFor();
});
after(() => b?.stop());

test("an agent makes a draft, the owner checks it, and only the rest is kept", async () => {
  agent("codex", cards([[2, "Which planes were counted?", "Those that came back"], [1, "What is a bias?", "An error of thinking"], [9, "Nonsense?", "Yes"]]));
  agent("claude", "", { signed: false });
  await page.locator("#flash").click();
  const go = page.locator("#flash-go");
  await until(() => go.isEnabled(), "Codex is signed in");
  assert.equal(await page.locator("#flash-ask input[value=claude]").isDisabled(), true);
  assert.match(await page.locator("#flash-ask .login code").innerText(), /claude'? auth login$/);
  assert.ok((await page.locator("#flash-ask").innerText()).includes(await say("flashCloud", "OpenAI")));
  await go.click();

  const rows = page.locator("#flash-draft .draft-card");
  await until(async () => await rows.count() === 3, "the draft opens");
  assert.equal(await rows.first().locator("small").innerText(), "Survivorship");
  // The agent got the notes and the way to them, and could not look around.
  const input = read("codex-input.txt");
  assert.ok(input.includes(`"n":2,"path":["Biases"],"text":"Survivorship\\n\\nOnly the planes that came back were counted."`), input.slice(-600));
  assert.deepEqual([read("codex-files.txt"), read("codex-programs.txt")], ["shut", "refused"]);

  await rows.nth(2).locator("button").click();
  await rows.nth(1).locator("textarea").nth(1).fill("A steady error of thinking");
  // They go to a set that is named after the board.
  assert.equal(await page.locator("#flash-draft .set-field input").inputValue(), "Thinking");
  await page.locator("#flash-save").click();
  await page.locator("#flash-draft").waitFor({ state: "detached" });
  assert.deepEqual((await flashes()).map((f) => [f.front, f.back, f.at?.title]), [
    ["Which planes were counted?", "Those that came back", "Survivorship"], ["What is a bias?", "A steady error of thinking", "Biases"]]);
});

test("the next time only changed cards go out, with the questions that are there already", async () => {
  await b.host(page, "card_save", { id: root.id, rev: root.rev, title: "Biases", body: "Errors of thinking that come back." });
  await page.reload();
  await page.locator(".card", { hasText: "Survivorship" }).waitFor();
  agent("claude", JSON.stringify({ is_error: false, result: "", structured_output: JSON.parse(cards([[1, "Do biases come back?", "Yes"]])) }));
  await page.locator("#flash").click();
  await page.locator("#flash-ask input[value=claude]:enabled").check();
  await page.locator("#flash-go").click();
  await page.locator("#flash-draft").waitFor();
  const input = read("claude-input.txt");
  assert.ok(input.includes("that come back.") && !input.includes("planes that came back were") && input.includes('["What is a bias?"]'), input.slice(-400));
  // No tools at all.
  const words = read("claude-words.txt").split("\n");
  assert.equal(words[words.indexOf("--tools") + 1], "");
  assert.ok(words.includes("--strict-mcp-config") && words.includes("--no-session-persistence"));

  // Nothing is lost when the tab is closed before the draft was looked at.
  await page.reload();
  await page.locator(".toast.show button").click();
  assert.equal(await page.locator("#flash-draft .set-field select option:checked").innerText(), "Thinking"); // the set from the first time
  await page.locator("#flash-save").click();
  await until(async () => (await flashes()).length === 3, "saved");
  assert.equal(new Set((await flashes()).map((f) => f.set)).size, 1);
});

test("a run can be stopped, and what goes wrong is said", async () => {
  const ask = async () => {
    await page.locator("#flash").click();
    await page.locator("#flash-ask input[type=checkbox]").evaluate((c) => { c.checked = true; c.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.locator("#flash-ask input[value=codex]:enabled").check();
    await page.locator("#flash-go").click();
  };
  const told = (text) => page.locator(".toast.show", { hasText: text }).waitFor();
  agent("codex", cards([]), { before: "while :; do :; done" });
  await ask();
  await until(() => existsSync(file("codex-programs.txt")), "it runs");
  await until(async () => (await b.host(page, "flash_busy"))?.board === folder, "it is busy");
  await page.getByRole("button", { name: await say("flashStop") }).click();
  await told(await say("error_flash_stopped"));
  assert.equal(await b.host(page, "flash_busy"), null);

  agent("codex", "", { before: "echo 'ERROR: usage limit' >&2; exit 1" });
  await ask();
  await told("ERROR: usage limit");
  agent("codex", "I would rather talk.");
  await ask();
  await told(await say("flashFailed", "?"));
  agent("codex", cards([]));
  await ask();
  await told(await say("flashNone"));
  assert.equal(await b.host(page, "flash_draft", { board: folder }), null);
});

test("cards are repeated from the new tab, with keys, and an answer can be taken back", async () => {
  await page.goto(url("newtab.html"));
  await until(async () => await page.locator("#flash small").innerText() === "3", "three wait");
  await page.locator("#flash").click();
  await page.waitForURL(url("flash.html"));
  await page.locator("#modes [data-mode=go]").click(); // it is remembered from here on
  const front = page.locator(".front");
  assert.equal(await page.locator("#mix-chance").isDisabled(), true); // there is only one set
  await page.locator(".set", { hasText: "Thinking" }).locator(".button").click();
  await until(async () => await front.innerText() === "Which planes were counted?", "the first question");
  assert.equal(await page.locator(".back").count(), 0);
  await page.keyboard.press("Digit3"); // not before the answer is shown
  await page.keyboard.press("Space");
  assert.equal(await page.locator(".back").innerText(), "Those that came back");
  assert.deepEqual(await page.locator(".grades small").allInnerTexts(), await page.evaluate(async () => { const { pause } = await import("./lib/flash/day.js"); return [0, 1, 2, 8].map(pause); }));
  await page.keyboard.press("Digit3");
  await until(async () => await front.innerText() === "What is a bias?", "the second question");
  await page.keyboard.press("Meta+KeyZ");
  await until(async () => await front.innerText() === "Which planes were counted?", "back at the first");
  assert.equal((await flashes())[0].reps, 0);

  // A forgotten card comes again after the others.
  await page.keyboard.press("Space");
  await page.keyboard.press("Digit1");
  for (const text of ["What is a bias?", "Do biases come back?"]) {
    await until(async () => await front.innerText() === text, text);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Digit4");
  }
  await until(async () => await front.innerText() === "Which planes were counted?", "the forgotten one");
  await page.locator("#ask .flash .top button").last().click();
  await page.locator(".done").waitFor();
  await page.locator(".toast.show button").click();
  await until(async () => await front.innerText() === "Which planes were counted?", "brought back");
  await page.locator(".reveal").click();
  await page.locator(".grades button").nth(2).click();
  await page.getByText(await say("flashDone")).waitFor();

  // The link leads to the card on its board.
  await page.locator("#sets").click();
  await page.locator(".set a").waitFor(); // the way back to the sets is over, so the next change of the address is ours
  // What is typed while the set is still loading stays.
  await page.evaluate(() => new Promise((done) => {
    addEventListener("hashchange", () => {
      const field = document.querySelector("#list input[type=search]");
      field.value = "planes";
      field.dispatchEvent(new Event("input"));
      done();
    }, { once: true });
    document.querySelector(".set a").click();
  }));
  await until(async () => await page.locator(".entry").count() === 1, "found");
  await page.locator(".entry button").nth(1).click();
  await page.locator("#flash-edit textarea").first().fill("Which planes did they count?");
  await page.locator("#save").click();
  await until(async () => (await flashes())[0].front === "Which planes did they count?", "edited");
  await page.locator("#new").click();
  await page.locator("#flash-edit textarea").first().fill("Mine?");
  await page.locator("#flash-edit textarea").last().fill("- **yes** <img src=x>");
  await page.locator("#save").click();
  await page.locator("#flash-edit").waitFor({ state: "detached" });
  await page.locator("#start").click();
  await until(async () => await front.innerText() === "Mine?", "my own card");
  await page.keyboard.press("Space");
  assert.equal(await page.locator(".back strong").innerText(), "yes");
  assert.equal(await page.locator(".back img").count(), 0);
});

test("chosen, all or random sets are mixed, and a finished set can be gone through again", async () => {
  const fill = async (name, count) => (await b.host(page, "flash_add", { board: null, seen: [], set: { name }, cards: Array.from({ length: count }, (_, i) => ({ card: null, front: `${name} ${i}`, back: "A" })) })).set;
  const [physics, money] = [await fill("Physics", 4), await fill("Money", 4)];
  await page.goto(url("flash.html"));
  const row = (name) => page.locator(".set", { hasText: name });
  const front = page.locator(".front");
  /** Answers what is asked, and tells the questions. */
  async function round(count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      await until(async () => !out.includes(await front.innerText()), "another question");
      out.push(await front.innerText());
      await page.keyboard.press("Space");
      await page.keyboard.press("Digit4");
    }
    return out;
  }
  await row("Money").waitFor();
  assert.deepEqual(await page.locator(".set b").allInnerTexts(), ["Money", "Physics", "Thinking"]);
  assert.equal(await page.locator("#mix-chosen").isDisabled(), true);
  await row("Physics").locator("input").check();
  assert.equal(await page.locator("#mix-chosen").isDisabled(), true); // one is no mix
  await row("Money").locator("input").check();
  await page.locator("#mix-chosen").click();
  await until(async () => await page.locator("h1").innerText() === "Money + Physics", "both are named");
  const order = await page.evaluate(async (sets) => {
    const out = new Set();
    for (let mix = 0; mix < 5; mix++) out.add((await chrome.runtime.sendMessage({ action: "host", request: { op: "flash_due", from: 0, until: Date.now(), sets, mix } })).ok.flashes.map((f) => f.front).join());
    return out.size;
  }, [physics, money]);
  assert.ok(order > 1);
  assert.match(await page.locator(".flash .of").innerText(), /Physics|Money/);
  const asked = await round(8);
  assert.deepEqual(asked.toSorted(), ["Money", "Physics"].flatMap((n) => [0, 1, 2, 3].map((i) => `${n} ${i}`)));

  // Everything is done for today. Another round leaves the schedule alone.
  const before = JSON.stringify(await flashes());
  await page.locator("#practice").click();
  await front.waitFor();
  const first = await front.innerText();
  await page.keyboard.press("Space");
  assert.equal(await page.locator(".grades button").count(), 2);
  await page.keyboard.press("Digit1"); // not known, so it comes back at the end
  for (let i = 0; i < 8; i++) {
    const text = await front.innerText();
    if (i === 7) assert.equal(text, first);
    await page.keyboard.press("Space");
    await page.keyboard.press("Digit2");
    if (i < 7) await until(async () => await front.innerText() !== text, "the next one");
  }
  await page.locator(".done").waitFor();
  assert.equal(JSON.stringify(await flashes()), before);

  await page.goBack();
  await page.locator("#mix-chance").click();
  await page.waitForURL(/#go=\w+,\w+$/);
  await page.locator("#sets").click();
  await page.locator("#mix-all").click();
  await page.waitForURL(/#go=all$/);
  await until(async () => await front.innerText() === "Mine?", "the only one left for today");
});

test("cards move between sets, and a set is named, removed and brought back", async () => {
  await page.goto(url("flash.html"));
  const names = () => page.locator(".set b").allInnerTexts();
  const menu = async (name, item) => { await page.locator(".set", { hasText: name }).locator(".square").click(); await page.locator(".menu-row", { hasText: await say(item) }).click(); };
  await page.locator("#set-new").click();
  await page.locator("#edit input").fill("money");
  await page.locator("#save").click();
  await page.locator(".toast.show", { hasText: await say("error_flash_set_there") }).waitFor();
  await page.locator("#edit input").fill("Risk");
  await page.locator("#save").click();
  await until(async () => (await names()).includes("Risk"), "a new set");

  // From the search over all sets.
  await page.locator("#list input[type=search]").fill("money");
  await until(async () => await page.locator(".entry").count() === 4, "found in every set");
  await page.locator(".entry input").first().check();
  await page.locator(".entry input").nth(1).check();
  await page.locator("#move").click();
  await page.locator("#flash-move select").selectOption({ label: "Risk" });
  await page.locator("#save").click();
  await page.locator("#flash-move").waitFor({ state: "detached" });
  await page.locator("#list input[type=search]").fill("");
  await page.locator(".set", { hasText: "Risk" }).locator("small", { hasText: await say("flashSetCount", 2) }).first().waitFor();

  await menu("Risk", "rename");
  await page.locator("#edit input").fill("Dispersion");
  await page.locator("#save").click();
  await until(async () => (await names()).includes("Dispersion"), "renamed");
  const count = (await flashes()).length;
  await menu("Dispersion", "flashSetRemove");
  await until(async () => (await flashes()).length === count - 2, "its cards go along");
  await page.locator(".toast.show button").click();
  await until(async () => (await flashes()).length === count && (await names()).includes("Dispersion"), "all is back");
});

test("no page of the flashcards reports an error", async () => {
  const problems = [];
  const own = await b.context.newPage();
  own.on("pageerror", (e) => problems.push(e.message));
  own.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  for (const name of ["flash.html", "newtab.html", `board.html?folder=${folder}`]) { await own.goto(url(name)); await own.waitForTimeout(400); }
  assert.deepEqual(problems, []);
  await own.close();
});
