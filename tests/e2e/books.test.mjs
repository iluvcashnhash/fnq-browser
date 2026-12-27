/** The bookshelf and the reader, from the file on the Mac to the quote on the board. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";
import { epub, fb2, pdf, protectedEpub } from "./samples.mjs";

let b, home, windowId;
const problems = [];
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
const put = (files) => {
  const dir = join(b.tmp, "data/pick-books");
  mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
};

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>${path}</title><p>Text` });
  b.context.on("page", (p) => { p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)); p.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(b.base)) problems.push(`request: ${r.url()}`); }); });
  home = await b.open(url("newtab.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
});
afterEach(async (t) => {
  if (t.passed || !shots) return;
  for (const [i, page] of b.context.pages().entries()) await page.screenshot({ path: join(shots, `failed-${t.name.slice(0, 24).replace(/\W+/g, "-")}-${i}.png`) }).catch(() => {});
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const books = async () => (await b.host(home, "book_list", { offset: 0 })).books;
const idOf = async (title) => (await books()).find((x) => x.title === title)?.id;
const read = async (title, at = "") => {
  const page = await b.open(url(`book.html?id=${await idOf(title)}${at && `&at=${at}`}`));
  await page.locator("body[data-ready]").waitFor();
  return page;
};
const where = (page) => page.locator("#where").innerText();
/** Selects words in the page as a mouse would do it. */
async function select(page, words) {
  const box = await page.evaluate((w) => {
    const walk = document.createTreeWalker(document.querySelector("#view"), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const at = walk.currentNode.data.indexOf(w);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(walk.currentNode, at);
      range.setEnd(walk.currentNode, at + w.length);
      const rects = [...range.getClientRects()];
      const [first, last] = [rects[0], rects.at(-1)];
      return { a: [first.left + 0.5, first.top + first.height / 2], z: [last.right + 0.5, last.top + last.height / 2] };
    }
  }, words);
  assert.ok(box, `"${words}" is on the page`);
  await page.mouse.move(...box.a);
  await page.mouse.down();
  await page.mouse.move(...box.z, { steps: 5 });
  await page.mouse.up();
  await page.locator("#pop").waitFor();
  return page.evaluate(() => getSelection().toString());
}
const press = async (page, key) => page.locator(`#pop [data-do="${key}"]`).click();
const painted = (page, name) => page.evaluate((n) => [...(CSS.highlights.get(n) ?? [])].map(String).join("|"), name);

test("the shelf opens from its button, and picked files appear with covers", async () => {
  await shot(home, "home");
  const [rail, button] = [await home.locator(".rail").boundingBox(), await home.locator("#books").boundingBox()];
  const first = await home.locator("#add").boundingBox();
  assert.ok(button.x >= rail.x + rail.width && button.x < rail.x + rail.width + 20, "right of the rail");
  assert.ok(Math.abs(button.y + button.height / 2 - first.y - first.height / 2) < 4, "at the height of its first button");
  await home.locator("#books").click();
  await home.getByText(await text("shelfEmpty")).waitFor();
  await shot(home, "shelf-empty");
  put({ "fox.fb2": fb2(), "harbour.epub": epub(), "locked.epub": protectedEpub(), "pages.pdf": pdf(12), "plain.txt": "Просто текст.\n\nВторой абзац, 🦊 и хвост.\n" });
  await home.locator("#shelf-add").click();
  await home.locator(".toast.show").getByText(await text("error_book_protected")).waitFor();
  await until(async () => (await home.locator(".book").count()) === 4, "four books");
  assert.deepEqual((await books()).map((x) => x.format).sort(), ["EPUB", "FB2", "PDF", "TXT"]);
  await home.locator(".book", { hasText: "Лиса в городе" }).locator(".cover img").waitFor();
  await shot(home, "shelf");
  // The same files once more change nothing.
  await home.locator("#shelf-add").click();
  await until(async () => (await home.locator("#shelf-work").isHidden()), "done");
  assert.equal((await books()).length, 4);
});

test("a dropped file goes to the shelf, an unknown one is refused in words", async () => {
  const drop = (name, content) => home.evaluate(([name, content]) => {
    const data = new DataTransfer();
    data.items.add(new File([content], name));
    document.querySelector("main").dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [name, content]);
  await drop("notes.md", "# Заметки\n\nТекст с **жирным** словом.");
  await until(async () => (await books()).length === 5, "the dropped book is there");
  await home.locator(".toast.show").getByText(await text("bookAdded", "notes")).waitFor(); // its message must not cover the next one
  await drop("broken.epub", "PK not an archive");
  await home.locator(".toast.show").getByText("broken.epub").waitFor();
  await drop("song.xyz", "la la");
  await home.locator(".toast.show").getByText(await text("error_book_unknown")).waitFor();
  assert.equal((await books()).length, 5);
});

test("search on the shelf finds titles and words inside", async () => {
  const field = home.locator("#shelf input");
  await field.fill("quiet harb");
  await until(async () => (await home.locator(".book").count()) === 1, "one title");
  await field.fill("Ночь");
  await home.locator(".found").first().waitFor();
  assert.match(await home.locator(".found mark").first().innerText(), /ночь/i);
  await shot(home, "shelf-search");
  await home.keyboard.press("Escape");
  await until(async () => (await home.locator(".book").count()) === 5, "all again");
  await home.locator("#shelf-sort").click();
  await home.locator(".menu").getByText(await text("shelf_title")).click();
  const { compare } = new Intl.Collator(await home.evaluate(() => chrome.i18n.getUILanguage()), { numeric: true, sensitivity: "base" });
  await until(async () => { const titles = await home.locator(".book b.ellipsis").allInnerTexts(); return titles.length === 5 && titles.join() === titles.toSorted(compare).join(); }, "sorted by title");
});

test("pages turn, the place is kept, and the contents lead to chapters", async () => {
  await home.locator(".book", { hasText: "Лиса в городе" }).locator(".open").click();
  await home.locator("body[data-ready]").waitFor();
  const page = home;
  assert.equal(await page.title(), "Лиса в городе");
  assert.deepEqual(await page.locator("#toc li button").evaluateAll((all) => all.map((x) => x.firstChild.textContent)), ["Вечер", "Ночь", "Утро"]);
  await shot(page, "reader");
  const overflow = () => page.evaluate(() => { const v = document.querySelector("#view").getBoundingClientRect(); return document.querySelector(".flow").getBoundingClientRect().bottom <= v.bottom + 1 && document.documentElement.scrollHeight <= innerHeight; });
  assert.ok(await overflow(), "the text fits the window");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const seen = await where(page);
  await until(async () => (await books()).find((x) => x.title === "Лиса в городе").done > 0, "the place is saved");
  const { place } = (await books()).find((x) => x.title === "Лиса в городе");
  await page.reload();
  await page.locator("body[data-ready]").waitFor();
  assert.equal(await where(page), seen);
  assert.deepEqual((await books()).find((x) => x.title === "Лиса в городе").place, place);
  await page.locator("#toc button", { hasText: "Утро" }).click();
  await until(async () => (await page.locator("#toc [aria-current=true]").innerText()).startsWith("Утро"), "the last chapter");
  await page.locator(".toast button").click();
  await until(async () => (await where(page)) === seen, "back again");
  // To the very end, with every page once and none twice.
  await page.keyboard.press("Home");
  const known = [];
  for (let i = 0; i < 200; i++) {
    known.push(await page.locator("#view").evaluate((v) => `${v.querySelector("section").textContent.slice(0, 80)}/${v.querySelector(".flow").scrollLeft}`));
    await page.keyboard.press("PageDown");
    await page.waitForTimeout(30);
    if (await page.locator("#track").inputValue() === "1000") break;
  }
  assert.equal(new Set(known).size, known.length);
  await until(async () => (await books()).find((x) => x.title === "Лиса в городе").done === 1, "read to the end");
});

test("footnotes open in place, and the place survives another size and scrolling", async () => {
  const page = home;
  await page.keyboard.press("Home");
  await page.locator("a.note").click();
  await page.locator("#note").getByText("придумана для проверки").waitFor();
  await shot(page, "footnote");
  await page.keyboard.press("Escape");
  await page.evaluate(() => location.assign(`${location.href}&at=1.4000`));
  await page.locator("body[data-ready]").waitFor();
  const find = () => page.evaluate(async () => { const { placeUnder } = await import("./lib/book/letters.js"); const v = document.querySelector("#view").getBoundingClientRect(); const f = document.querySelector(".flow").getBoundingClientRect(); return placeUnder(f.left + 40, v.top + 60); });
  assert.equal((await find())[0], 1);
  await page.locator("#look").click();
  await shot(page, "looks");
  await page.locator("#looks").getByText(await text("byScroll")).click();
  await until(async () => page.evaluate(() => !document.querySelector("#view").classList.contains("paged")), "scrolling");
  const [part, letter] = await find();
  assert.equal(part, 1);
  assert.ok(Math.abs(letter - 4000) < 400, `still there: ${letter}`);
  await page.keyboard.press("Escape");
  // Scrolling up brings the chapter before without a jump.
  for (let i = 0; i < 25; i++) { await page.mouse.move(700, 400); await page.mouse.wheel(0, -500); await page.waitForTimeout(40); }
  await until(async () => (await find())?.[0] === 0, "the first chapter is above");
  await shot(page, "scroll");
  await page.locator("#look").click();
  const above = await where(page);
  await page.locator("#looks").getByText(await text("byPages")).click();
  await until(async () => (await page.locator("#view section").count()) === 1, "one part at a time");
  assert.equal(await where(page), above, "and at the same place");
  await page.locator("#looks").getByText(await text("theme_sepia")).click();
  await shot(page, "sepia");
  await page.locator("#looks").getByText(await text("theme_night")).click();
  await page.keyboard.press("Escape");
});

test("text is marked, noted, found again after a reload and unmarked", async () => {
  const page = home;
  await page.evaluate(() => location.assign(`${location.href}&at=0.0`));
  await page.locator("body[data-ready]").waitFor();
  const words = "Она не торопилась, потому что в городе ночью";
  assert.equal(await select(page, words), words);
  await shot(page, "selection");
  await page.locator('#pop [data-color="green"]').click();
  await until(async () => (await painted(page, "green")) === words, "painted");
  await page.keyboard.press("b");
  await until(async () => (await page.locator("#marks li[data-mark]").count()) === 2, "a mark and a bookmark");
  assert.equal(await page.locator("#keep").getAttribute("aria-pressed"), "true");
  await page.reload();
  await page.locator("body[data-ready]").waitFor();
  assert.equal(await painted(page, "green"), words);
  // A click on the mark opens its tools.
  const at = await page.evaluate(() => { const r = [...CSS.highlights.get("green")][0].getClientRects()[0]; return [r.left + 20, r.top + r.height / 2]; });
  await page.mouse.click(...at);
  await press(page, "markNote");
  await page.locator("#edit textarea").fill("Спросить у лисы");
  await page.locator("#save").click();
  await page.locator("#marks b", { hasText: "Спросить у лисы" }).waitFor();
  await shot(page, "marks");
  await page.locator("#marks li", { hasText: "Спросить" }).hover();
  await page.locator("#marks li", { hasText: "Спросить" }).locator(".remove").click();
  await until(async () => (await painted(page, "green")) === "", "gone");
  await page.locator(".toast button").click();
  await until(async () => (await painted(page, "green")) === words, "and back");
});

test("a book marked as read stays so when it is opened, and quick jumps end at the last one", async () => {
  const page = home;
  const now = async () => (await books()).find((x) => x.title === "Лиса в городе");
  const { id, place } = await now();
  await b.host(page, "book_place", { id, place, done: 1 });
  await page.reload();
  await page.locator("body[data-ready]").waitFor();
  await page.waitForTimeout(1000);
  assert.deepEqual([(await now()).done, (await now()).place], [1, place]);
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await page.waitForTimeout(500);
  assert.match(await page.locator("#view h1, #view h2").first().innerText(), /Вечер/);
});

test("search inside the book paints exactly what it found", async () => {
  const page = home;
  await page.keyboard.press("/");
  await page.locator("#finder input").fill("глава 2, абзац 7");
  await page.locator("#found button").first().waitFor();
  assert.equal(await page.locator("#found button").count(), 1);
  await page.keyboard.press("Enter");
  await until(async () => (await painted(page, "hit")) === "Глава 2, абзац 7", "painted");
  await shot(page, "search");
  await page.keyboard.press("Escape");
  await until(async () => (await painted(page, "hit")) === "", "gone");
});

test("a quote goes to the board beside the book, and its link leads back", async () => {
  const page = home;
  await page.locator("#board").click();
  const isBoard = (p) => p.url().startsWith(url("board.html"));
  await until(() => b.context.pages().some(isBoard), "the board opens");
  const tabs = await b.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => ({ url: t.url || t.pendingUrl, split: t.splitViewId })));
  const [book, side] = ["book.html", "board.html"].map((name) => tabs.find((t) => t.url.startsWith(url(name))));
  assert.notEqual(book.split, -1);
  assert.equal(side.split, book.split);
  const board = b.context.pages().find(isBoard);
  await page.bringToFront();
  await page.keyboard.press("Home");
  const words = (await page.evaluate(() => { const v = document.querySelector("#view").getBoundingClientRect(); return [...document.querySelectorAll(".flow p")].find((p) => { const r = p.getClientRects()[0]; return r && /^Глава/.test(p.textContent) && r.left >= v.left && r.right <= v.right && r.top > v.top; }).textContent.slice(0, 16); }));
  await select(page, words);
  await press(page, "quoteToBoard");
  const link = board.locator(".card a.to-book");
  await link.waitFor();
  assert.match(await link.innerText(), /^Лиса в городе, /);
  await shot(board, "board");
  const start = await where(page);
  await page.keyboard.press("End");
  await until(async () => (await where(page)) !== start, "at the end");
  const end = await where(page);
  await board.bringToFront();
  await link.click();
  await until(async () => (await where(page)) !== end, "the book goes to the place");
  assert.ok((await page.locator("#view").innerText()).includes(words));
  assert.equal(b.context.pages().filter((p) => p.url().startsWith(url("book.html"))).length, 1, "in the same tab");
  await select(page, words);
  await press(page, "helperTask");
  await until(async () => { const { cards } = await b.host(page, "card_list", { folder: "home", trashed: false, offset: 0 }).catch(() => ({ cards: [] })); return cards.some((c) => c.body.includes(words) && c.body.includes("Лиса в городе")); }, "the task is written");
  await board.close();
});

test("a book lies in a folder and is found from the new tab", async () => {
  const page = await b.open(url("newtab.html"));
  const folder = await b.host(page, "folder_create", { name: "Чтение" });
  await page.locator("#books").click();
  const tile = page.locator(".book", { hasText: "The Quiet Harbour" });
  await tile.click({ button: "right" });
  await page.locator(".menu").getByText(await text("bookToFolder")).click();
  await page.locator(".menu").getByText("Чтение").click();
  await until(async () => (await b.host(page, "folder_list")).find((f) => f.id === folder.id).items.length === 1, "in the folder");
  await page.keyboard.press("Escape");
  await page.locator("#go textarea").fill("quiet");
  await page.locator(".hit", { hasText: "The Quiet Harbour" }).first().waitFor();
  await shot(page, "find");
  const space = await b.open(url(`space.html?folder=${folder.id}`));
  await space.getByText("The Quiet Harbour").first().waitFor();
  await space.locator('[data-panel="books"] .file[data-kind="book"] .sight .icon').waitFor();
  await shot(space, "folder");
  await space.close();
  await page.locator(".hit", { hasText: "The Quiet Harbour" }).first().click();
  await page.locator("body[data-ready]").waitFor();
  assert.equal(await page.title(), "The Quiet Harbour");
  assert.equal(await page.locator("#view script, #view img").count(), 0);
  await page.close();
});

test("a PDF keeps its look, its text can be selected, and only near pages are drawn", async () => {
  const page = await read("pages");
  await page.locator(".page img").first().waitFor();
  await page.locator(".words span").first().waitFor();
  await shot(page, "pdf");
  assert.ok(await page.locator(".page").count() <= 5);
  const box = await page.evaluate(() => { const s = [...document.querySelectorAll(".words span")].find((x) => x.textContent.startsWith("Page 1, line 3")); const [p, r] = [s.closest(".page").getBoundingClientRect(), s.getBoundingClientRect()]; return [(r.left - p.left) / p.width, r.width / p.width]; });
  assert.ok(Math.abs(box[0] - 72 / 595) < 0.01, `left: ${box[0]}`);
  assert.ok(box[1] > 0.5 && box[1] < 0.75, `width: ${box[1]}`);
  await select(page, "Page 1, line 5");
  await page.locator('#pop [data-color="yellow"]').click();
  await until(async () => (await painted(page, "yellow")) === "Page 1, line 5", "marked");
  await page.keyboard.press("End");
  await page.locator('.page[aria-label="12"] img').waitFor();
  assert.match(await where(page), /12/);
  await until(async () => (await books()).find((x) => x.title === "pages").done === 1, "read");
  await page.keyboard.press("/");
  await page.locator("#finder input").fill("Page 7, line 2.");
  await page.keyboard.press("Enter");
  await page.locator("#found button").first().click();
  await until(async () => (await painted(page, "hit")) === "Page 7, line 2.", "found");
  await shot(page, "pdf-search");
  await page.close();
});

test("the daily goal appears only when wanted, and fills with reading", async () => {
  const page = await b.open(url("newtab.html"));
  assert.equal(await page.locator("#goal").isHidden(), true);
  await page.locator("#books").click();
  await page.locator("#shelf-goal").click();
  await page.locator("#goal-dialog input").fill("2");
  await shot(page, "goal-dialog");
  await page.locator("#save").click();
  await page.locator("#goal").waitFor();
  // The player is there only on a Mac, and without it the others move up.
  const row = await Promise.all(["#books", ...(process.platform === "darwin" ? ["#media"] : []), "#flash", "#goal"].map((s) => page.locator(s).boundingBox()));
  const beside = (left, right) => right.x > left.x + left.width && right.x < left.x + left.width + 20 && right.y === left.y;
  assert.ok(row.every((box, i) => !i || beside(row[i - 1], box)), "in one row with the shelf's button");
  assert.equal(await page.locator("#goal").evaluate((g) => g.classList.contains("done")), false);
  const add = (seconds) => page.evaluate(async (s) => { const { addTime } = await import("./lib/goal.js"); const now = Date.now(); await addTime(now - s * 1000, now); await addTime(now - s * 1000, now); }, seconds);
  await page.evaluate(() => chrome.storage.local.remove("readTime"));
  await add(70);
  await until(async () => (await page.locator("#goal").innerText()) === await text("goalState", 1, 2), "one minute, counted once");
  await shot(page, "goal");
  await page.evaluate(() => chrome.storage.local.get("readTime").then(({ readTime }) => chrome.storage.local.set({ readTime: { ...readTime, until: 0 } })));
  await add(60);
  await until(() => page.locator("#goal").evaluate((g) => g.classList.contains("done")), "reached");
  await shot(page, "goal-done");
  await page.locator("#goal").click();
  await page.locator("#goal-off").click();
  await until(() => page.locator("#goal").isHidden(), "gone again");
  await page.close();
});

test("a deleted book is gone everywhere", async () => {
  const page = await b.open(url("newtab.html"));
  await page.locator("#books").click();
  await page.locator(".book", { hasText: "The Quiet Harbour" }).click({ button: "right" });
  await page.locator(".menu").getByText(await text("bookDelete")).click();
  await shot(page, "delete");
  await page.locator("#confirm .danger").click();
  await until(async () => !(await idOf("The Quiet Harbour")), "deleted");
  assert.equal((await b.host(page, "folder_list")).flatMap((f) => f.items).length, 0);
  assert.equal(await page.locator("#shelf").isVisible(), true);
  await page.close();
});

test("no page failed or asked the network for anything", () => assert.deepEqual(problems, []));
