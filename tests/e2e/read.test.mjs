/** Reading aloud in a real browser. The voice program makes tones instead of speech, and the models are tiny files. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { base, env, install, msg, open, send, setUp, tmp, until, url, worker } from "./harness.mjs";

const models = join(tmp, "models");
env.FNQ_TEST_MODELS = pathToFileURL(models).href;
mkdirSync(models);
const provide = (change = "") => {
  for (const name of ["qwen-tokenizer-12hz-Q8_0", "qwen-talker-1.7b-customvoice-Q8_0", "qwen-talker-0.6b-customvoice-Q8_0"])
    writeFileSync(join(models, `${name}.gguf`), `${change || name}.gguf\n`.slice(0, name.length + 6).padEnd(name.length + 6, "x"));
};
setUp();
before(install);

const LINES = ["Первое предложение читается вслух.", "Второе предложение идёт за первым.", "Третье предложение уже середина.", "Четвёртое предложение почти конец.", "Пятое предложение самое последнее."];
let panel, page;
const state = () => send(panel, { action: "reading", order: "state" }).then((a) => a.ok);
const press = (order) => panel.locator(`#player [data-order="${order}"]`).click();

/** Selects the whole page and picks "Read aloud" in its menu. */
async function read(text) {
  await page.evaluate((lines) => {
    document.body.replaceChildren(...lines.map((l) => Object.assign(document.createElement("p"), { textContent: l })));
    getSelection().selectAllChildren(document.body);
  }, text);
  const address = page.url();
  await worker.evaluate(async (address) => {
    const [tab] = await chrome.tabs.query({ url: address });
    chrome.contextMenus.onClicked.dispatch({ menuItemId: "read-aloud", frameId: 0, selectionText: "?" }, tab);
  }, address);
}
/** Notes every sentence that the player shows. */
const watch = () => panel.evaluate(() => {
  window.said = [];
  window.watching?.disconnect();
  const note = () => { const s = document.querySelector(".said")?.textContent; if (s && s !== window.said.at(-1)) window.said.push(s); };
  window.watching = new MutationObserver(note);
  window.watching.observe(document.querySelector("#player"), { childList: true, subtree: true, characterData: true });
});
const said = () => panel.evaluate(() => window.said);
const ended = () => until(async () => (await state()).status === "idle", "reading ends");

test("the first use offers the voices, refuses a damaged file and then reads", async () => {
  panel = await open(url("panel.html"));
  page = await open(`${base}/read`);
  provide("damaged");
  await watch();
  await read(LINES);
  await panel.locator('#player [data-order="download"]').waitFor();
  assert.match(await panel.locator("#player").innerText(), /Hugging Face/);
  await press("download");
  await panel.getByText(await msg(panel, "error_models_damaged")).waitFor();
  provide();
  await press("download");
  await until(async () => (await state()).status === "playing", "reading starts by itself after the download");
  await ended();
  assert.deepEqual(await said(), LINES);
  assert.equal(await panel.locator("#player").isHidden(), true);
});

test("the highest speed skips nothing and is remembered", async () => {
  await watch();
  await read([...LINES, ...LINES.map((l) => `Снова: ${l}`)]);
  await panel.locator("#player select").first().selectOption("2.5");
  await ended();
  assert.deepEqual(await said(), [...LINES, ...LINES.map((l) => `Снова: ${l}`)]);
  assert.equal((await state()).settings.speed, 2.5);
  await send(panel, { action: "reading", order: "change", change: { speed: 1 } });
  assert.equal((await send(panel, { action: "reading", order: "change", change: { speed: 9 } })).error.code, "invalid");
});

test("pause, steps and stop", async () => {
  // Long enough that it cannot end by itself before it is stopped, however busy the computer is.
  await read(Array(10).fill(LINES).flat());
  await until(async () => (await state()).status === "playing", "playing");
  await press("pause");
  const { index } = await state();
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepEqual([(await state()).status, (await state()).index], ["paused", index], "a pause holds the place");
  await press("next");
  await until(async () => (await state()).index === index + 1, "one step forward");
  assert.equal((await state()).status, "paused", "steps do not end a pause");
  await press("back");
  await until(async () => (await state()).index === index, "one step back");
  await press("resume");
  await until(async () => (await state()).index > index, "reading goes on");
  await press("close");
  await until(async () => (await state()).status === "idle", "stopped");
  await until(() => panel.locator("#player").isHidden(), "the player goes away");
});

test("a new text takes the place of the old one", async () => {
  await read(Array.from({ length: 40 }, (_, i) => `Старый текст, предложение номер ${i}, ещё читается.`));
  await until(async () => (await state()).status === "playing", "the old one plays");
  await watch();
  await read(LINES);
  await until(async () => (await state()).text === LINES[0], "the new one plays");
  await panel.evaluate(() => { window.said = []; });
  await ended();
  assert.deepEqual((await said()).filter((s) => s.startsWith("Старый")), []);
});

test("another voice goes on from the same sentence", async () => {
  await read(LINES);
  await until(async () => (await state()).index === 1, "the second sentence");
  await panel.locator("#player .picks select").first().selectOption("ryan");
  await until(async () => (await state()).status === "playing", "playing again");
  assert.ok((await state()).index >= 1);
  assert.equal((await state()).settings.russian, "ryan");
  await ended();
});

test("a failed second request leaves the controls of the first", async () => {
  await read(Array.from({ length: 12 }, (_, i) => `Длинный текст, предложение номер ${i}, читается.`));
  await until(async () => (await state()).status === "playing", "playing");
  await page.evaluate(() => getSelection().removeAllRanges());
  const address = page.url();
  await worker.evaluate(async (address) => {
    const [tab] = await chrome.tabs.query({ url: address });
    chrome.commands.onCommand.dispatch("read-aloud", tab);
  }, address);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await state()).status, "playing");
  await press("close");
  await until(async () => (await state()).status === "idle", "stopped");
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await state()).status, "idle", "and it stays silent");
});

test("a voice that crashes is explained, and the next text works", async () => {
  await read(["Это предложение проходит без ошибок.", "А на этом предложении голос CRASH падает."]);
  await panel.getByText(await msg(panel, "error_voice_crashed")).waitFor();
  await watch();
  await read(LINES);
  await until(async () => (await state()).status === "playing", "playing");
  await ended();
  assert.deepEqual(await said(), LINES);
});

test("a text field is read from its selection, and an empty selection is explained", async () => {
  await page.evaluate(() => {
    document.body.innerHTML = "<textarea></textarea>";
    const field = document.querySelector("textarea");
    field.value = "Лишнее. Только эта часть выделена здесь. Лишнее.";
    field.focus();
    field.setSelectionRange(8, 40);
  });
  const run = () => worker.evaluate(async (address) => {
    const [tab] = await chrome.tabs.query({ url: address });
    chrome.commands.onCommand.dispatch("read-aloud", tab);
  }, page.url());
  await run();
  await until(async () => (await state()).text === "Только эта часть выделена здесь.", "the selected part");
  await ended();
  await page.evaluate(() => { document.body.textContent = ""; getSelection().removeAllRanges(); });
  await run();
  await panel.getByText(await msg(panel, "error_nothing_to_read")).waitFor();
  await press("close");
});

test("the voices can be deleted", async () => {
  await read(LINES);
  await until(async () => (await state()).status === "playing", "playing");
  await press("remove");
  await panel.getByText(await msg(panel, "readRemoveSure")).waitFor();
  assert.notEqual((await state()).status, "idle", "one click deletes nothing");
  await press("remove");
  await until(() => panel.locator("#player").isHidden(), "the player goes away");
  await read(LINES);
  await panel.locator('#player [data-order="download"]').waitFor();
  await press("close");
});

// Last, because it takes the place of the real hidden page.
test("the hidden page reaches nothing of the host but the voice", async () => {
  const hidden = await open(url("offscreen.html"));
  const answers = await hidden.evaluate(async () => {
    const port = chrome.runtime.connect({ name: "reader" });
    const ask = (call, op) => new Promise((resolve) => {
      port.onMessage.addListener((m) => { if (m.answer === call) resolve(m.error?.code ?? "ok"); });
      port.postMessage({ call, request: { op } });
    });
    return [await ask(1, "voice_status"), await ask(2, "folder_list"), await ask(3, "vault_names"), await ask(4, "agent_on"), await ask(5)];
  });
  assert.deepEqual(answers, ["ok", "invalid", "invalid", "invalid", "invalid"]);
});
