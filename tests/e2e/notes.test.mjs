/** The editor of a note: how it looks while writing, and files between the lines. */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { host, install, msg, open, setUp, until, url } from "./harness.mjs";
import { png } from "./samples.mjs";

setUp();
before(install);

const cardsOf = async (page) => (await host(page, "card_list", { folder: null, trashed: false, offset: 0 })).cards;
let y = 0;
async function note(title, body = "") {
  const page = await open(url("board.html"));
  const { id } = await host(page, "card_create", { folder: null, parent: null, title, body, source: null, x: 0, y: (y += 700) });
  await page.reload();
  await page.locator(".card", { hasText: title }).click();
  await page.locator("#editor").waitFor();
  const field = page.locator("#body");
  return { page, id, field, value: () => field.evaluate((e) => e.value), saved: async () => (await cardsOf(page)).find((c) => c.id === id), press: (name) => page.locator(`#format [data-do=${name}]`).click(),
    end: async () => { await field.click(); await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End"); }, close: async () => { await host(page, "card_trash", { id }); await page.close(); } };
}
/** Gives the field something as the clipboard or a drag would. */
const give = (field, type, texts, files = []) => field.evaluate((node, [kind, all, list]) => {
  const data = new DataTransfer();
  for (const [name, text] of Object.entries(all)) data.setData(name, text);
  for (const [name, mime, bytes] of list) data.items.add(new File([Uint8Array.fromBase64(bytes)], name, { type: mime }));
  const box = node.lastElementChild.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 };
  node.dispatchEvent(kind === "paste" ? new ClipboardEvent(kind, { ...at, clipboardData: data }) : new DragEvent(kind, { ...at, dataTransfer: data }));
}, [type, texts, files.map(([name, mime, bytes]) => [name, mime, bytes.toString("base64")])]);

test("a text comes back from the editor as it was", async () => {
  const page = await open(url("board.html"));
  const texts = ["", "one line", "a\n\n\nb\n", "# A\n## B\n### C", "- a\n  - b\n    - c\n- [ ] d\n- [x] e", "1. a\n2. b\n  1. c\n3. d", "> q\n> r", "---", "```js\nif (a) {\n  b;\n}\n```\nafter", "```\n\n```",
    "**b** *i* ~~s~~ ==m== `c` [l](https://a.example/x)", "**bold *both* bold**", "see https://a.example/b?c=d_e, ok", "2 * 3 * 4 and a_b_c", "snake **not closed", "![cat.png](fnq-file:0123-abcd/image/png/12)\ntext", "  indented", "| a | b |\n| --- | --- |", "a == b == c", "\ttab", "ёж 🦊 **жирный**"];
  const back = await page.evaluate(async (all) => { const { linesOf, write } = await import("./lib/rich-lines.js"); return all.map((text) => write(linesOf(text))); }, texts);
  assert.deepEqual(back, texts);
  // Whatever marks lie on it, no letter gets lost.
  const lost = await page.evaluate(async () => {
    const { textOf, tidyRuns, write } = await import("./lib/rich-lines.js");
    const words = ["a", " ", "*", "**", "b c", "`", "~~", "==", "]", "[x](", "https://a.example", "я", "\\"];
    let seed = 7;
    const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const bad = [];
    for (let n = 0; n < 4000; n++) {
      const runs = tidyRuns(Array.from({ length: 1 + pick(5) }, () => ({ t: words[pick(words.length)], m: Object.fromEntries(["strong", "em", "s", "mark", "code"].filter(() => !pick(3)).map((k) => [k, true])) })));
      const text = runs.map((r) => r.t).join("");
      const written = text && write(runs);
      // Signs that stand in the text itself may be read as marks, but they are still there.
      if (written !== text && textOf(written).map((r) => r.t).join("") !== text) bad.push(runs);
    }
    return bad.slice(0, 3);
  });
  assert.deepEqual(lost, []);
  await page.close();
});

test("a note shows its look while it is written", async () => {
  const { page, field, value, saved, press, close } = await note("Writing");
  await field.click();
  await page.keyboard.type("# Trip");
  assert.equal(await field.locator("[data-type=h1]").textContent(), "Trip");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Take the **red** coat");
  assert.equal(await field.locator("strong").textContent(), "red");
  assert.equal(await field.locator("strong").evaluate((e) => e.parentElement.textContent), "Take the red coat", "the signs are gone, and what follows is not bold");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- tent");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("pegs");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.equal(await value(), "# Trip\nTake the **red** coat\n- tent\n  - pegs\n");
  await page.keyboard.type("[] call");
  await field.locator("[data-type=task]").click({ position: { x: 8, y: 10 } });
  assert.equal(await value(), "# Trip\nTake the **red** coat\n- tent\n  - pegs\n- [x] call");
  await until(async () => (await saved()).body === await value(), "saved");
  // The card shows the same.
  const card = page.locator(".card", { hasText: "Writing" });
  assert.deepEqual([await card.locator("h3").textContent(), await card.locator("strong").textContent(), await card.locator("input:checked").count()], ["Trip", "red", 1]);
  await press("check");
  assert.equal((await value()).split("\n").at(-1), "call");
  for (let n = 0; n < 40 && await value() !== ""; n++) await page.keyboard.press("ControlOrMeta+z");
  assert.equal(await value(), "", "every step can be taken back");
  for (let n = 0; n < 40; n++) await page.keyboard.press("ControlOrMeta+Shift+z");
  assert.equal((await value()).split("\n").at(-1), "call");
  await close();
});

test("the buttons change what is selected", async () => {
  const { page, field, value, press, close } = await note("Buttons", "one two three\nfour");
  await field.locator(".line").first().dblclick({ position: { x: 6, y: 10 } });
  if (process.platform !== "win32") await page.keyboard.press("Shift+ArrowRight"); // Windows takes the space by itself
  await press("bold");
  await press("marker");
  assert.equal(await value(), "**==one==** two three\nfour");
  assert.equal(await page.locator("#format [data-do=bold]").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("ControlOrMeta+b");
  assert.equal(await value(), "==one== two three\nfour");
  await press("link");
  await page.locator("#edit input").fill("not a site");
  await page.locator("#save").click();
  await page.getByText(await msg(page, "error_bad_link")).waitFor();
  await page.locator("#edit input").fill("example.com/a(b)");
  await page.locator("#save").click();
  await until(async () => (await value()).startsWith("[==one==](https://example.com/a%28b%29)") || (await value()).startsWith("==[one](https://example.com/a%28b%29)=="), "linked");
  await page.keyboard.press("ControlOrMeta+a");
  await press("list");
  assert.match(await value(), /^- .* two three\n- four$/);
  await press("numbers");
  assert.match(await value(), /^1\. .* two three\n2\. four$/);
  await page.locator("#format .style").click();
  await page.locator(".menu-row", { hasText: await msg(page, "styleHeading") }).click();
  assert.match(await value(), /^## .* two three\n## four$/);
  await page.keyboard.press("Backspace");
  assert.equal((await value()).replace("## ", ""), "");
  await close();
});

test("photos, sound and other files stand between the lines", async () => {
  const { page, field, value, saved, id, close } = await note("Files", "above\nbelow");
  await field.locator(".line").first().click();
  await page.locator("#format input[type=file]").setInputFiles([{ name: "red [1].png", mimeType: "image/png", buffer: png(300, 200, [200, 40, 40]) }, { name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("PLANTEXT") }]);
  const FILE = (name, mime, bytes) => `!\\[${name}\\]\\(fnq-file:[0-9a-f-]+/${mime}/${bytes}\\)`;
  const [red, plan] = [FILE("red +1 *\\.png", "image/png", png(300, 200, [200, 40, 40]).length), FILE("plan\\.txt", "application/octet-stream", 8)];
  await until(async () => new RegExp(`^above\n${red}\n${plan}\nbelow$`).test(await value()), "both are in the text");
  await give(field, "paste", {}, [["blue.png", "image/png", png(40, 90, [40, 40, 200])]]);
  await until(async () => /blue\.png/.test((await saved()).body), "pasted");
  await give(field, "drop", {}, [["green.png", "image/png", png(50, 50, [40, 200, 40])]]);
  await until(async () => /green\.png/.test((await saved()).body) && !(await field.locator("progress").count()), "dropped");
  assert.equal(await field.locator("img").count(), 3);

  // They come from the store after a restart, on the card as well, and opening a note changes nothing.
  const before = await saved();
  await page.reload();
  const card = page.locator(".card", { hasText: "Files" });
  await until(() => card.locator("img").first().evaluate((i) => i.naturalWidth === 300), "the picture is on the card");
  await card.locator("h2").click();
  await until(() => field.locator("img").first().evaluate((i) => i.naturalWidth === 300), "and in the note");
  await page.locator("#done").click();
  await page.locator("#editor").waitFor({ state: "hidden" });
  assert.deepEqual([(await saved()).rev, (await saved()).body], [before.rev, before.body]);

  await card.locator("h2").click();
  await field.locator(".media").first().hover();
  await field.locator(".media .remove").first().click();
  await until(async () => !/red/.test((await saved()).body), "taken out");
  await page.keyboard.press("ControlOrMeta+z");
  await until(async () => /red/.test((await saved()).body), "and brought back");
  // A copied note takes its pictures along.
  await page.keyboard.press("ControlOrMeta+a");
  const copied = await field.evaluate((node) => { const data = new DataTransfer(); node.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: data })); return [data.getData("text/plain"), data.getData("application/x-fnq-note")]; });
  assert.ok(!copied[0].includes("fnq-file") && copied[0].includes("plan.txt"));
  assert.equal(copied[1].match(/fnq-file/g).length, 4);
  // Closing waits for a file that is still on its way.
  const slow = await page.evaluateHandle(() => { const real = chrome.runtime.sendMessage; chrome.runtime.sendMessage = async (m) => { if (m.request?.op === "file_put") await new Promise((r) => setTimeout(r, 700)); return real.call(chrome.runtime, m); }; });
  await give(field, "drop", {}, [["late.png", "image/png", png(20, 20, [0, 0, 0])]]);
  await page.locator("#done").click();
  await page.locator("#editor").waitFor({ state: "hidden" });
  assert.match((await saved()).body, /late\.png/);
  await slow.dispose();
  assert.equal(id, (await saved()).id);
  await close();
});

test("text from a page keeps its look and brings nothing else", async () => {
  const { page, field, value, close } = await note("Pasted");
  await field.click();
  await give(field, "paste", { "text/plain": "x", "text/html": `<html><body><!--StartFragment--><b style="font-weight:normal"><h2>Head <i>line</i></h2><p>One <b>bold</b> and <a href="https://a.example/x" onclick="alert(1)">link</a><script>window.bad = 1</script><img src="https://a.example/t.png" onerror="window.bad = 1"></p>
<ul><li><p>a</p><ul><li>b</li></ul></li><li><input type="checkbox" checked> c</li></ul><ol start="3"><li>d</li></ol><blockquote>quote</blockquote><pre>x\n  y</pre><p><span style="font-weight:700">heavy</span> <a href="javascript:alert(1)">js</a></p></b><!--EndFragment--></body></html>` });
  assert.equal(await value(), "## Head *line*\nOne **bold** and [link](https://a.example/x)\n- a\n  - b\n- [x] c\n3. d\n> quote\n```\nx\n  y\n```\n**heavy** js");
  assert.equal(await page.evaluate(() => window.bad), undefined);
  assert.equal(await field.locator("img, script").count(), 0);
  // An address over selected words becomes a link.
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("here");
  await page.keyboard.press("ControlOrMeta+a");
  await give(field, "paste", { "text/plain": "https://a.example/y" });
  assert.equal(await value(), "[here](https://a.example/y)");
  await close();
});
