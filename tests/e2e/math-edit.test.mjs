/** Formulas where they are written and read: the editor of a note, the board, stickers and flashcards. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { before, test } from "node:test";
import { host, install, open as openPage, setUp, until, url } from "./harness.mjs";

setUp();
before(install);

const S = String.raw;
const problems = [];
const open = async (address) => { const page = await openPage(address); listen(page); await page.reload(); return page; };
const listen = (page) => page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(m.text()); });
/** Pictures to look at, if a folder for them is given. */
const shot = async (page, name) => { if (process.env.FNQ_SHOTS) await page.screenshot({ path: join(process.env.FNQ_SHOTS, `${name}.png`) }); };

const cardsOf = async (page) => (await host(page, "card_list", { folder: null, trashed: false, offset: 0 })).cards;
async function note(title, body = "") {
  const page = await open(url("board.html"));
  const { id } = await host(page, "card_create", { folder: null, parent: null, title, body, source: null, x: 0, y: 0 });
  await page.reload();
  await page.locator(".card", { hasText: title }).click();
  await page.locator("#editor").waitFor();
  const field = page.locator("#body");
  return { page, id, field, value: () => field.evaluate((e) => e.value), saved: async () => (await cardsOf(page)).find((c) => c.id === id),
    keys: async (...all) => { for (const key of all) await page.keyboard.press(key); }, end: async () => { await field.click({ position: { x: 5, y: 5 } }); await page.keyboard.press("Meta+ArrowDown"); },
    /** Marks a part of the text by its place in the source. */
    caret: () => field.evaluate(() => { const s = getSelection(); return `${s.anchorNode.textContent.slice(0, s.anchorOffset)}|${s.anchorNode.textContent.slice(s.anchorOffset)}`; }),
    close: async () => { await host(page, "card_trash", { id }); await page.close(); } };
}
const paste = (field, texts) => field.evaluate((node, all) => {
  const data = new DataTransfer();
  for (const [name, text] of Object.entries(all)) data.setData(name, text);
  node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
}, texts);
const copied = (page, type = "copy") => page.evaluate((kind) => {
  const data = new DataTransfer();
  (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent(kind, { bubbles: true, cancelable: true, clipboardData: data }));
  return data.getData("text/plain");
}, type);

test("a text with formulas comes back from the editor as it was", async () => {
  const page = await open(url("board.html"));
  const texts = [S`($\vec{V} = \text{const}$) и $\vec{R}$`, "$$x^2$$", "$$\nx\n+y\n$$\nafter", "a\n\\[\nx\n\\]", S`- $a_1$ и *b*` + "\n> $$x$$\n## $y$", "**жирный $x_1$ текст**", "$K^*K^*$", "$a*b$ и $c*d$", "`$x$`", "```\n$x$\n```", "от $5 до $10", "$$\nx", "[$x$](https://a.example/$x$)", S`$\frac{a$`, "$x_1$$", "==$a==b$=="];
  const back = await page.evaluate(async (all) => { const { linesOf, write } = await import("./lib/rich-lines.js"); return all.map((text) => write(linesOf(text))); }, texts);
  assert.deepEqual(back, texts);
  await page.close();
});

test("a formula is drawn once the caret has left it, and can be opened again", async () => {
  const { page, field, value, saved, keys, caret, end, close } = await note("Mechanics");
  assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some((r) => r.name.includes("temml"))), false, "a page without formulas does not load the library");
  await field.click();
  await page.keyboard.type(S`Тело движется ($\vec{V} = \text{const}$), если`);
  await field.locator(".math mover").waitFor();
  assert.equal(await field.locator(".math").count(), 1);
  assert.equal(await field.locator(".tex").count(), 0);
  await page.keyboard.type(S` $\vec{R}$`);
  // The caret is right behind the formula, so its source is still open, with a look at it below.
  assert.equal(await field.locator(".tex").textContent(), S`$\vec{R}$`);
  assert.equal(await field.locator(".tex").evaluate((e) => e.spellcheck), false);
  await page.locator(".math-peek mover").waitFor();
  await shot(page, "editor-open");
  await page.keyboard.type(" = 0.");
  await until(async () => await field.locator(".math").count() === 2, "both are drawn");
  assert.equal(await page.locator(".math-peek").isVisible(), false);
  const text = S`Тело движется ($\vec{V} = \text{const}$), если $\vec{R}$ = 0.`;
  assert.equal(await value(), text);
  await until(async () => (await saved()).body === text, "saved as LaTeX");
  await shot(page, "editor-drawn");

  // A click opens it, right before its end.
  await field.locator(".math").nth(1).click();
  assert.equal(await caret(), S`$\vec{R}|$`);
  await page.keyboard.type("_1");
  assert.equal(await value(), text.replace(S`\vec{R}`, S`\vec{R}_1`));
  // The caret walks out, and in again from the other side.
  await keys("ArrowRight", "ArrowRight");
  await until(async () => await field.locator(".math").count() === 2 && await field.locator(".tex").count() === 0, "both are drawn");
  await keys("ArrowLeft");
  await field.locator(".tex").waitFor();
  await keys("ArrowLeft");
  assert.equal(await caret(), S`$\vec{R}_1|$`);
  await keys("Backspace", "Backspace");
  assert.equal(await value(), text);

  // Every step can be taken back and done again.
  await end();
  for (let n = 0; n < 60 && await value() !== ""; n++) await keys("Meta+z");
  assert.equal(await value(), "");
  for (let n = 0; n < 60 && await value() !== text; n++) await keys("Meta+Shift+z");
  assert.equal(await value(), text);
  // Typing after a formula at the very end of a line, and before one at its beginning.
  await field.evaluate((e) => { e.value = "$x$"; });
  await end();
  await page.keyboard.type("!");
  await keys("Home");
  await page.keyboard.type("?");
  assert.equal(await value(), "?$x$!");
  await close();
});

test("marked formulas are copied, cut, replaced and deleted as LaTeX", async () => {
  const { page, field, value, keys, end, close } = await note("Clipboard", S`до $\vec{R}$ после`);
  await field.locator(".math").waitFor();
  await end();
  await keys("Meta+a");
  assert.equal(await copied(page), S`до $\vec{R}$ после`);
  assert.equal(await field.locator(".math").count() + await field.locator(".tex").count(), 1);
  await keys("ArrowRight", "Shift+Home");
  assert.equal(await copied(page, "cut"), S`до $\vec{R}$ после`);
  assert.equal(await value(), "");
  await paste(field, { "text/plain": S`A $x^2$ B` });
  assert.equal(await value(), S`A $x^2$ B`);
  await field.locator(".math msup").waitFor();
  // Over the whole line with a letter.
  await keys("Shift+Home");
  await page.keyboard.type("Z");
  assert.equal(await value(), "Z");
  await keys("Meta+z");
  assert.equal(await value(), S`A $x^2$ B`);
  await keys("Meta+a", "Meta+b");
  assert.equal(await value(), S`**A $x^2$ B**`);
  await keys("Meta+b", "Backspace");
  assert.equal(await value(), "");
  // Into an open formula goes the plain text.
  await page.keyboard.type("$a$");
  await keys("ArrowLeft");
  await paste(field, { "text/plain": "_1*b*", "text/html": "<b>_1*b*</b>" });
  assert.equal(await value(), "$a_1*b*$");
  await close();
});

test("a formula from a chat or Wikipedia comes as LaTeX", async () => {
  const { page, field, value, close } = await note("From afar");
  await field.click();
  const katex = (tex) => `<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>R</mi></mrow><annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">R</span></span>`;
  await paste(field, { "text/html": `<p>Сила ${katex(S`\vec{R}`)} равна <b>нулю</b></p><p><span class="katex-display">${katex("a &lt; b")}</span></p><p><span class="mwe-math-element"><math><annotation encoding="application/x-tex">{\\displaystyle x^{2}}</annotation></math><img src="https://a.example/x.svg" alt="x"></span></p>`, "text/plain": "x" });
  assert.equal(await value(), S`Сила $\vec{R}$ равна **нулю**` + "\n$$a < b$$\n$x^{2}$");
  await field.locator(".math.block").waitFor();
  await close();
});

test("a block is written over several lines", async () => {
  const { page, field, value, keys, close } = await note("Block");
  await field.click();
  await page.keyboard.type("Before");
  await keys("Enter");
  await page.keyboard.type(S`$$`);
  await keys("Enter");
  await page.keyboard.type(S`f(x) = \begin{cases} x, & \text{если } x > 0 \\`);
  await keys("Enter");
  await page.keyboard.type(S`0 \end{cases}`);
  await keys("Enter");
  await page.keyboard.type(S`$$`);
  const text = "Before\n$$\n" + S`f(x) = \begin{cases} x, & \text{если } x > 0 \\` + "\n" + S`0 \end{cases}` + "\n$$";
  assert.equal(await value(), text);
  assert.equal(await field.locator("[data-type=math]").count(), 1);
  await page.locator(".math-peek mtable").waitFor();
  await shot(page, "editor-block-open");
  await keys("Enter");
  await page.keyboard.type("After");
  await field.locator(".math.block mtable").waitFor();
  assert.equal(await value(), `${text}\nAfter`);
  await shot(page, "editor-block");
  // Inside of it Enter makes a line of the formula.
  await field.locator(".math.block").click();
  await field.locator(".tex").waitFor();
  await keys("ArrowLeft", "Enter");
  await page.keyboard.type("+1");
  assert.equal(await value(), `${text.slice(0, -3)}\n+1\n$$\nAfter`);
  assert.equal(await field.locator(".line").count(), 3);
  await keys("Meta+z", "Meta+z");
  // The caret at the beginning of the line below goes into it and eats nothing.
  await field.locator(".line", { hasText: "After" }).click();
  await keys("Home", "Backspace");
  assert.equal(await value(), `${text}\nAfter`);
  await keys("ArrowRight", "ArrowLeft", "Delete");
  assert.equal(await value(), `${text}\nAfter`);
  await close();
});

test("money, mistakes and Markdown inside a formula do no harm", async () => {
  const { page, field, value, keys, close } = await note("Harmless");
  await field.click();
  await page.keyboard.type("от $5 до $10 и **важно** ");
  assert.equal(await value(), "от $5 до $10 и **важно** ");
  assert.equal(await field.locator(".math, .tex").count(), 0);
  await keys("Enter");
  await page.keyboard.type("$K^*K^*$ и $a_{1}*b*c$ конец");
  await field.locator(".math").nth(1).waitFor();
  assert.equal(await field.locator("em").count(), 0);
  await keys("Enter");
  await page.keyboard.type(S`$\frac{a$ тут, $\href{https://a.example}{x}$ там`);
  assert.equal(await field.locator(".line").nth(2).textContent(), S`$\frac{a$ тут, $\href{https://a.example}{x}$ там`);
  assert.equal(await field.locator(".line").nth(2).locator(".math, a").count(), 0);
  await keys("Enter");
  await page.keyboard.type("`$x$`");
  await keys("ArrowRight");
  assert.equal(await field.locator(".line").nth(3).locator(".math").count(), 0);
  assert.equal(await value(), "от $5 до $10 и **важно** \n$K^*K^*$ и $a_{1}*b*c$ конец\n" + S`$\frac{a$ тут, $\href{https://a.example}{x}$ там` + "\n`$x$`");
  // Whatever keys are pressed around formulas, the page and the text agree.
  await field.evaluate((e) => { e.value = "a $x_1$ b $y$\n$$z$$\n$q$"; });
  await field.click({ position: { x: 5, y: 5 } });
  let seed = 11;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const all = ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Backspace", "Delete", "Enter", "Shift+ArrowRight", "Shift+ArrowLeft", "Shift+ArrowDown", "Meta+z", "Meta+Shift+z", "Meta+b", "a", "$", "_", "Space"];
  for (let n = 0; n < 250; n++) {
    const key = all[pick(all.length)];
    await keys(key);
    const [shown, kept] = await field.evaluate(async (e) => {
      const { linesOf, plain } = await import("./lib/rich-lines.js");
      const text = (node) => (node.nodeType === Node.TEXT_NODE ? node.data : node.classList?.contains("math") ? node.dataset.tex : [...node.childNodes].map(text).join(""));
      return [[...e.children].map((c) => text(c)).join("\n").replace(/\s/g, " "), linesOf(e.value).map((l) => (l.runs ? plain(l) : "")).join("\n").replace(/\s/g, " ")];
    });
    assert.equal(kept, shown, `after ${n + 1} keys, the last one ${key}`);
  }
  await close();
});

test("cards, titles, lines and words on the board show formulas", async () => {
  const page = await open(url("board.html"));
  const { id: folder } = await host(page, "board_create", { name: "Physics" });
  const add = (title, body, x, y, more = {}) => host(page, "card_create", { folder, parent: null, title, body, source: null, x, y, ...more });
  const a = await add(S`Закон $F = ma$`, S`Если $\vec{R} = 0$, то:` + "\n$$\n" + S`\vec{V} = \text{const}` + "\n$$\n- $\\sqrt{x}$\n\nцена от $5 до $10", 0, 0);
  await add("Рядом", S`$$\int_0^\infty e^{-x}\,dx = 1$$`, 480, 60, { parent: a.id, label: S`при $t \to 0$` });
  await add("", S`Текст $\begin{pmatrix}1&2\\3&4\end{pmatrix}$`, 0, 420, { art: { kind: "text", size: 18 }, w: 260, h: 60 });
  await page.goto(`${url("board.html")}?folder=${folder}`);
  const card = page.locator(".card", { hasText: "цена" });
  await card.locator("h2 math").waitFor();
  assert.deepEqual([await card.locator("math").count(), await card.locator("math[display=block]").count(), await card.locator("msqrt").count()], [4, 1, 1]);
  assert.ok((await card.innerText()).includes("цена от $5 до $10"));
  await page.locator(".words mtable").waitFor();
  await shot(page, "board");
  // The ends of the lines belong to the size that the cards have with their formulas drawn.
  const drawn = () => page.locator("#lines path").evaluateAll((all) => all.map((p) => p.getAttribute("d")).join());
  const before = await drawn();
  assert.ok(before);
  await page.evaluate(() => document.dispatchEvent(new Event("math")));
  assert.equal(await drawn(), before);
  assert.equal(await page.locator(".label math").count(), 1);
  // The words of a line are written as LaTeX.
  await page.locator(".label").dblclick();
  assert.equal(await page.locator(".label-field").inputValue(), S`при $t \to 0$`);
  await page.close();
});

test("tasks show formulas", async () => {
  const page = await open(url("newtab.html"));
  await page.locator("#tasks form input").fill("доказать $a^2 + b^2 = c^2$");
  await page.keyboard.press("Enter");
  await page.locator("#tasks li .text math").waitFor();
  assert.equal(await page.locator("#tasks li .text msup").count(), 3);
  await page.close();
});

test("a side of a flashcard is shown while it is written, and copying gives LaTeX", async () => {
  const page = await open(url("flash.html"));
  await page.locator("#new").click();
  const fields = page.locator("#flash-edit textarea");
  await fields.first().fill("Без формул, от $5 до $10");
  assert.equal(await page.locator("#flash-edit .math-side:visible").count(), 0);
  await fields.first().fill(S`Что такое $\vec{R}$?`);
  await fields.nth(1).fill(S`Сумма $\sum_{i=1}^n \vec{F}_i$`);
  await page.locator("#flash-edit .math-side mover").first().waitFor();
  assert.equal(await page.locator("#flash-edit .math-side:visible").count(), 2);
  assert.equal(await fields.first().evaluate((e) => e.spellcheck), false);
  await shot(page, "flash-edit");
  const text = await page.evaluate(() => {
    document.activeElement.blur();
    const side = document.querySelector("#flash-edit .math-side");
    getSelection().selectAllChildren(side);
    const data = new DataTransfer();
    side.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: data }));
    return data.getData("text/plain");
  });
  assert.equal(text.trim(), S`Что такое $\vec{R}$?`);
  await page.close();
});

test("stickers show formulas, and their source while they are written", async () => {
  const page = await open(url("newtab.html"));
  await page.locator("#sticker-add").click();
  await page.locator(".sticker textarea").fill(S`Скорость $v = \frac{s}{t}$` + "\nи $\\alpha$");
  await page.keyboard.press("Meta+Enter");
  const paper = page.locator(".sticker:not(.editing)", { hasText: "Скорость" });
  await paper.locator("mfrac").waitFor();
  assert.equal(await paper.locator("math").count(), 2);
  await shot(page, "sticker");
  await paper.click({ position: { x: 12, y: 12 } });
  assert.equal(await page.locator(".sticker textarea").inputValue(), S`Скорость $v = \frac{s}{t}$` + "\nи $\\alpha$");
  await page.keyboard.press("Escape");
  await page.close();
});

test("flashcards ask and answer with formulas", async () => {
  const page = await open(url("flash.html"));
  const { set } = await host(page, "flash_add", { board: null, seen: [], set: { name: "Physics" }, cards: [S`$\frac{s}{t}$`, S`$\vec{F} = m\vec{a}$`, S`$\sqrt{x}$`, S`$x^2$`].map((back, i) => ({ card: null, front: S`Формула ${i}: $\vec{R}_${i}$?`, back })) });
  await page.evaluate(() => chrome.storage.local.set({ learn: { effects: false, length: 4, kinds: ["choice"], shuffle: false } }));
  await page.goto("about:blank");
  await page.goto(url(`flash.html#learn=${set}`));
  await page.locator(".options > button math").first().waitFor();
  assert.equal(await page.locator("#learn .front math").count(), 1);
  assert.equal(await page.locator(".options > button:not(.hint) math").count(), 4);
  await shot(page, "learn-choice");
  await page.evaluate(() => chrome.storage.local.set({ learn: { effects: false, length: 4, kinds: ["written"], shuffle: false } }));
  await page.goto("about:blank");
  await page.goto(url(`flash.html#learn=${set}`));
  const field = page.locator(".typed textarea");
  await field.waitFor();
  const front = await page.locator("#learn .front .math").getAttribute("data-tex");
  const answers = ["s/t", "F = ma", "√x", "x^2"];
  await field.fill(answers[Number(/_(\d)/.exec(front)[1])]);
  await page.keyboard.press("Enter");
  await page.locator(".result.right").waitFor();
  await shot(page, "learn-right");
  await page.close();
});

test("nothing was refused by the rules of the pages", () => {
  assert.deepEqual(problems.filter((p) => /Content Security|Refused|fnq:|Uncaught/.test(p)), []);
});
