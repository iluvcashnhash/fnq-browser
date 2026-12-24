/** The board: several boards, cards, drawing and files. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { choose, context, drag, host, install, msg, open, send, setUp, tmp, until, url, winId } from "./harness.mjs";

setUp();
before(install);

test("there are several boards, and notes go to the one that was open last", async () => {
  const board = await open(url("board.html"));
  const windowId = await winId(board);
  await send(board, { action: "switch", folder: null, windowId });
  await board.bringToFront();
  const make = async (name) => {
    await board.locator("#where").click();
    await choose(board, "newBoard");
    await board.locator("#edit input[name=name]").fill(name);
    await board.locator("#save").click();
    await until(async () => (await board.title()).startsWith(name), `${name} is open`);
  };
  await make("Physics");
  await make("Recipes");
  await board.locator("#view").dblclick({ position: { x: 300, y: 300 } });
  await board.locator("#title").fill("Pancakes");
  await board.locator("#done").click();
  await board.locator("#editor").waitFor({ state: "hidden" });
  await board.locator("#where").click();
  await board.locator(".menu-row", { hasText: "Physics" }).click();
  await until(async () => (await board.title()).startsWith("Physics"), "switched");
  assert.equal(await board.locator(".card").count(), 0);
  await board.keyboard.press("BracketRight");
  await board.locator(".card", { hasText: "Pancakes" }).waitFor();

  // The address follows the board, so a reload stays on it and it is not opened twice.
  await board.reload();
  await board.locator(".card", { hasText: "Pancakes" }).waitFor();
  assert.equal((await send(board, { action: "note", windowId, text: "Waffles" })).ok.board, "Recipes");

  await board.reload();
  await board.locator(".card", { hasText: "Pancakes" }).click({ button: "right" });
  await choose(board, "moveToBoard");
  await board.locator(".menu-row", { hasText: "Physics" }).click();
  await board.locator(".card", { hasText: "Pancakes" }).waitFor({ state: "detached" });
  await board.locator("#undo").click();
  await board.locator(".card", { hasText: "Pancakes" }).waitFor();

  await board.locator("#where").click({ button: "right" });
  await board.locator("#edit .danger").click();
  await board.locator("#confirm .danger").click();
  await until(async () => !(await host(board, "board_list")).boards.some((b) => b.name === "Recipes"), "board deleted");
  const trashed = (await host(board, "card_list", { folder: null, trashed: true, offset: 0 })).cards.map((c) => c.title);
  assert.ok(trashed.includes("Pancakes") && trashed.includes("Waffles"));
  await board.locator("#trash").click();
  await board.locator("#bin-empty").click();
  await board.locator("#confirm .danger").click();
  await until(async () => !(await host(board, "card_list", { folder: null, trashed: true, offset: 0 })).cards.length, "the trash is empty");
  await board.close();
});

test("cards are picked together, moved, colored, connected and undone", async () => {
  const board = await open(url("board.html"));
  const { id: folder } = await host(board, "board_create", { name: "Lab" });
  const add = (title, x, y, body = "") => host(board, "card_create", { folder, parent: null, title, body, source: null, x, y });
  const [a, b] = [await add("Alpha", 0, 0), await add("Beta", 0, 200), await add("Gamma", 500, 0, "- [ ] buy flour\n- **bold** <img src=x>\nhttps://example.com/x")];
  await board.goto(`${url("board.html")}?folder=${folder}`);
  const card = (title) => board.locator(".card", { hasText: title });
  await card("Gamma").waitFor();
  const cards = async () => Object.fromEntries((await host(board, "card_list", { folder, trashed: false, offset: 0 })).cards.map((c) => [c.title, c]));
  const [p, q] = [await card("Alpha").boundingBox(), await card("Beta").boundingBox()];

  await drag(board, { x: p.x - 20, y: p.y - 20 }, { x: q.x + q.width + 20, y: q.y + q.height + 20 }, { key: "Shift" });
  assert.equal(await board.locator(".card.picked").count(), 2);
  await drag(board, { x: p.x + 60, y: p.y + 15 }, { x: p.x + 60, y: p.y + 115 });
  await until(async () => { const c = await cards(); return c.Alpha.y > 50 && c.Beta.y - c.Alpha.y === 200 && c.Gamma.y === 0; }, "both moved together");
  await card("Beta").click({ button: "right" });
  await board.locator(".menu [data-color=blue]").click();
  await until(async () => { const c = await cards(); return c.Alpha.color === "blue" && c.Beta.color === "blue" && !c.Gamma.color; }, "both colored");
  await board.keyboard.press("Delete");
  await card("Alpha").waitFor({ state: "detached" });
  for (let i = 0; i < 3; i++) await board.keyboard.press("ControlOrMeta+KeyZ");
  await until(async () => { const c = await cards(); return c.Alpha?.y === 0 && c.Alpha.color === null && c.Beta?.y === 200; }, "three steps back");
  await board.keyboard.press("ControlOrMeta+Shift+KeyZ");
  await until(async () => (await cards()).Alpha.y > 50, "one step forward");
  await board.keyboard.press("ControlOrMeta+KeyZ");

  // A line pulled from one card to another connects them, but never in a circle.
  const pull = async (from, to, side = "right") => {
    await card(from).hover();
    const dot = await card(from).locator(`.branch[data-side=${side}]`).boundingBox();
    const end = await card(to).boundingBox();
    await drag(board, { x: dot.x + 15, y: dot.y + 15 }, { x: end.x + 40, y: end.y + 20 });
  };
  await pull("Alpha", "Beta");
  await until(async () => (await cards()).Beta.parent === a.id, "connected");
  await pull("Beta", "Alpha");
  await board.locator(".toast.show").waitFor();
  assert.equal((await cards()).Alpha.parent, null);
  assert.equal(await board.locator("#lines .line").count(), 1);

  // Markdown is drawn from text, and a box on the card ticks its line.
  assert.equal(await card("Gamma").locator("strong").textContent(), "bold");
  assert.equal(await card("Gamma").locator("img").count(), 0);
  assert.equal(await card("Gamma").locator("a").getAttribute("href"), "https://example.com/x");
  await card("Gamma").locator("input[type=checkbox]").click();
  await until(async () => (await cards()).Gamma.body.startsWith("- [x] buy flour"), "ticked");
  assert.equal(await board.locator("#editor").isHidden(), true);

  // Enter goes on with a list.
  await card("Beta").click();
  await board.locator("#body").fill("- [ ] one");
  await board.locator("#body").press("End");
  await board.locator("#body").press("Enter");
  assert.equal(await board.locator("#body").evaluate((e) => e.value), "- [ ] one\n- [ ] ");
  await board.locator("#body").press("Enter");
  assert.equal(await board.locator("#body").evaluate((e) => e.value), "- [ ] one\n");
  await board.keyboard.press("Escape");
  await board.locator("#editor").waitFor({ state: "hidden" });
  assert.equal((await cards()).Beta.id, b.id);
  await host(board, "board_delete", { id: folder });
  await board.goto(url("board.html"));
  await until(async () => (await board.evaluate(() => chrome.storage.local.get("board"))).board === null, "back on the shared board");
  await board.close();
});

test("a card has a hook on every side, and the line leaves on the side of the other card", async () => {
  const { page, id, things } = await newBoard("Hooks");
  const root = await host(page, "card_create", { folder: id, parent: null, title: "Root", body: "", source: null, x: 0, y: 0 });
  await page.reload();
  const card = page.locator(".card", { hasText: "Root" });
  await card.waitFor();
  for (const [side, dx, dy] of [["left", -300, 0], ["top", 0, -150], ["bottom", 0, 150], ["right", 300, 0]]) {
    await card.hover();
    const dot = await card.locator(`.branch[data-side=${side}]`).boundingBox();
    const from = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
    await drag(page, from, { x: from.x + dx, y: from.y + dy });
    await page.locator("#title").fill(side);
    await page.keyboard.press("Escape");
    await page.locator("#editor").waitFor({ state: "hidden" });
    // The editor may push the board aside, so everything is measured from the card.
    const made = (await things()).find((c) => c.title === side);
    assert.equal(made.parent, root.id);
    const now = await card.boundingBox();
    const other = await page.locator(".card", { hasText: side }).boundingBox();
    const away = { x: other.x + other.width / 2 - now.x - now.width / 2, y: other.y + other.height / 2 - now.y - now.height / 2 };
    assert.ok(dx ? Math.sign(away.x) === Math.sign(dx) && Math.abs(away.y) < 12 : Math.sign(away.y) === Math.sign(dy) && Math.abs(away.x) < 12, `${side}: ${JSON.stringify(away)}`);
    await page.locator("#fit").click();
  }
  const { w, h } = await card.evaluate((n) => ({ w: n.offsetWidth, h: n.offsetHeight }));
  const starts = await page.locator("#lines .line").evaluateAll((all) => all.map((p) => { const { x, y } = p.getPointAtLength(0); return `${Math.round(x)} ${Math.round(y)}`; }));
  assert.deepEqual(starts.sort(), [`0 ${Math.round(h / 2)}`, `${w / 2} 0`, `${w / 2} ${h}`, `${w} ${Math.round(h / 2)}`].sort());
  await host(page, "board_delete", { id });
  await page.close();
});

test("the whole board is copied for an AI chat with its branches", async () => {
  const { page, id } = await newBoard("Thinking");
  const add = (title, x, y, more = {}) => host(page, "card_create", { folder: id, parent: null, title, body: "", source: null, x, y, ...more });
  const root = await add("Biases", 0, 0, { body: "# Why\nBecause.", source: { url: "https://example.com/a", title: "A page", quote: "one\ntwo" } });
  await add("Second", 300, 200, { parent: root.id });
  await add("First", 300, 0, { parent: root.id });
  await add("Alone", 0, 500);
  await add("", 600, 500, { w: 20, h: 20, art: { kind: "rect", style: { width: 2, dash: false, fill: "none" } } });
  await page.reload();
  await page.locator(".card", { hasText: "Alone" }).waitFor();
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await page.locator("#copy").click();
  await until(() => page.evaluate(() => Boolean(window.copied)), "copied");
  const text = "# Thinking\n\n## 1. Biases\n\n> one\n> two\n\nA page: https://example.com/a\n\n### Why\nBecause.\n\n### 1.1. First\n\n### 1.2. Second\n\n## 2. Alone\n";
  assert.equal(await page.evaluate(() => window.copied), text);
  await page.locator(".toast.show").waitFor();

  // One branch only.
  await page.locator(".card", { hasText: "Second" }).click({ button: "right" });
  await choose(page, "copyBranchForAi");
  await until(async () => await page.evaluate(() => window.copied) === "# Thinking\n\n## 1. Second\n", "one branch");

  // The shortcut for pages asks the board for its text.
  const other = await open(url("newtab.html"));
  const tabId = await page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  assert.deepEqual(await other.evaluate((n) => chrome.runtime.sendMessage({ outline: n }), tabId), { text });
  assert.equal((await send(other, { action: "copy", tabId })).ok.characters, text.length);
  await other.close();
  await host(page, "board_delete", { id });
  await page.close();
});

test("the new tab finds boards and actions", async () => {
  const page = await open(url("newtab.html"));
  const { id: made } = await host(page, "board_create", { name: "Orbits" });
  const text = page.locator("#go textarea");
  const rows = page.locator("#hits .hit");
  await text.fill(await msg(page, "newBoard"));
  await rows.filter({ hasText: await msg(page, "action") }).first().click();
  await page.locator("#edit").waitFor();
  await page.keyboard.press("Escape");
  await text.fill("orbits");
  await rows.filter({ hasText: "Orbits" }).first().click();
  await page.waitForURL(`${url("board.html")}?folder=${made}`);
  await host(page, "board_delete", { id: made });
  await page.goto(url("board.html"));
  await until(async () => (await page.evaluate(() => chrome.storage.local.get("board"))).board === null, "back on the shared board");
  await page.close();
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf+Af/LAGrVAAAAAElFTkSuQmCC", "base64");
/** A second of quiet sound. */
function wav() {
  const data = Buffer.alloc(8000);
  const head = Buffer.from("RIFF....WAVEfmt ....................data....", "latin1");
  for (const [at, value] of [[4, 36 + data.length], [16, 16], [24, 8000], [28, 8000], [40, data.length]]) head.writeUInt32LE(value, at);
  for (const [at, value] of [[20, 1], [22, 1], [32, 1], [34, 8]]) head.writeUInt16LE(value, at);
  return Buffer.concat([head, data.fill(128)]);
}
async function newBoard(name) {
  const page = await open(url("board.html"));
  const { id } = await host(page, "board_create", { name });
  await page.goto(`${url("board.html")}?folder=${id}`);
  await until(async () => (await page.title()).startsWith(name), "the board is open");
  const things = async () => (await host(page, "card_list", { folder: id, trashed: false, offset: 0 })).cards;
  return { page, id, things };
}
/** Presses at the first point and moves through the others. */
async function stroke(page, points, hold = 0) {
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...p);
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
}

test("a board is deleted only after its last changes are saved", async () => {
  const { page, id, things } = await newBoard("Slow");
  const other = await host(page, "board_create", { name: "Elsewhere" });
  const card = await host(page, "card_create", { folder: id, parent: null, title: "Late", body: "", source: null, x: 0, y: 0 });
  await page.reload();
  await page.locator(".card", { hasText: "Late" }).click({ button: "right" });
  await choose(page, "moveToBoard");
  await page.locator(".menu-row", { hasText: "Elsewhere" }).click();
  await until(async () => !(await things()).length, "the card is moved");
  // A busy computer saves slowly.
  await page.evaluate(() => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (m) => { if (m.request?.op === "card_arrange") await new Promise((r) => setTimeout(r, 1500)); return real(m); };
  });
  await page.locator("#undo").click();
  await page.locator("#where").click({ button: "right" });
  await page.locator("#edit .danger").click();
  await page.locator("#confirm .danger").click();
  await until(async () => !(await host(page, "board_list")).boards.some((b) => b.id === id), "board deleted");
  assert.ok((await host(page, "card_list", { folder: null, trashed: true, offset: 0 })).cards.some((c) => c.id === card.id), "the card went with its board");
  await host(page, "card_erase", { ids: [card.id] });
  await host(page, "board_delete", { id: other.id });
  await page.close();
});

test("ink, shapes and polygons are drawn, resized, erased and undone", async () => {
  const { page, things } = await newBoard("Sketch");
  const count = (n, what) => until(async () => (await things()).length === n, what);
  await page.keyboard.press("p");
  await stroke(page, Array.from({ length: 30 }, (_, i) => [200 + i * 8, 200 + Math.round(40 * Math.sin(i / 2))]));
  await count(1, "a stroke is saved");
  const [ink] = await things();
  assert.ok(ink.art.kind === "path" && ink.art.smooth && ink.art.points.length > 10 && ink.w > 200, JSON.stringify(ink));

  // A rough circle that ends with a pause becomes an even one.
  await stroke(page, Array.from({ length: 41 }, (_, i) => [650 + 80 * Math.cos((i / 40) * 2 * Math.PI) + (i % 3), 220 + 78 * Math.sin((i / 40) * 2 * Math.PI)]), 800);
  await count(2, "the circle is saved");
  assert.equal((await things())[1].art.kind, "ellipse");

  // R and a drag make a rectangle, Shift makes it a square, and it is picked afterwards.
  await page.keyboard.press("r");
  await drag(page, { x: 200, y: 330 }, { x: 330, y: 400 }, { key: "Shift" });
  await count(3, "a square is saved");
  const square = (await things())[2];
  assert.ok(square.art.kind === "rect" && Math.abs(square.w - square.h) < 1.5 && Math.abs(square.w - 130) < 2, JSON.stringify(square));
  await page.locator(".item.picked").waitFor();
  await page.locator("#look [data-color=red]").click();
  await page.locator(`#look [title="${await msg(page, "fill_tint")}"]`).click();
  await until(async () => { const s = (await things())[2]; return s.color === "red" && s.art.style.fill === "tint"; }, "color and fill");
  const corner = await page.locator("[data-handle=se]").boundingBox();
  await drag(page, { x: corner.x + 5, y: corner.y + 5 }, { x: corner.x + 65, y: corner.y + 25 });
  await until(async () => Math.abs((await things())[2].w - square.w - 60) < 2, "resized");
  await page.locator("#undo").click();
  await until(async () => Math.abs((await things())[2].w - square.w) < 0.2, "the old size is back");

  // A polygon is closed by a click on its first corner. Its corners can be moved.
  await page.keyboard.press("g");
  for (const [x, y] of [[500, 380], [640, 380], [570, 500], [502, 382]]) await page.mouse.click(x, y);
  await count(4, "a polygon is saved");
  let poly = (await things())[3];
  assert.ok(poly.art.closed && poly.art.points.length === 6, JSON.stringify(poly.art));
  const dot = await page.locator("[data-handle=p2]").boundingBox();
  await drag(page, { x: dot.x + 6, y: dot.y + 6 }, { x: dot.x + 6, y: dot.y + 46 });
  await until(async () => Math.abs((await things())[3].h - poly.h - 40) < 2, "a corner is moved");

  // An arrow with Shift keeps to even angles.
  await page.keyboard.press("a");
  await drag(page, { x: 760, y: 420 }, { x: 900, y: 426 }, { key: "Shift" });
  await count(5, "an arrow is saved");
  const arrow = (await things())[4];
  assert.ok(arrow.art.arrow && arrow.h < 0.2, JSON.stringify(arrow));

  await page.keyboard.press("e");
  await stroke(page, [[650, 90], [650, 190]]);
  await count(4, "the circle is erased");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await count(5, "and brought back");
  await page.close();
});

test("text is written on the board and inside a shape", async () => {
  const { page, things } = await newBoard("Words");
  await page.keyboard.press("t");
  await page.mouse.click(300, 250);
  await page.keyboard.type("Newton’s <b>law</b>");
  await page.keyboard.press("Escape");
  await until(async () => (await things())[0]?.body === "Newton’s <b>law</b>", "the text is saved");
  assert.equal(await page.locator(".text-art b").count(), 0);
  await page.keyboard.press("o");
  await page.mouse.click(600, 300);
  await until(async () => (await things()).length === 2, "a click makes a shape of a usual size");
  await page.keyboard.press("Enter");
  await page.keyboard.type("F = ma");
  await page.mouse.click(900, 550);
  await until(async () => (await things())[1].body === "F = ma", "the text of the shape is saved");
  await page.locator(".drawing .words", { hasText: "F = ma" }).waitFor();
  assert.equal((await host(page, "search", { query: "newton" })).length, 1);
  // Emptied text goes away.
  await page.locator(".text-art").dblclick();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await until(async () => (await things()).length === 1, "the empty text is gone");
  await page.close();
});

test("pictures, sound and any other file are dropped, shown and saved back", async () => {
  const { page, id, things } = await newBoard("Media");
  // More than one part, so that the pieces are put together again.
  const big = Buffer.alloc(1_300_000, "SECRETFILE");
  const files = [["dots.png", "image/png", PNG], ["quiet.wav", "audio/wav", wav()], ["notes.xyz", "", big], ["fake.png", "image/png", Buffer.from("no picture")]];
  await page.evaluate((list) => {
    const data = new DataTransfer();
    for (const [name, type, text] of list) data.items.add(new File([Uint8Array.fromBase64(text)], name, { type }));
    const view = document.querySelector("#view");
    view.dispatchEvent(new DragEvent("drop", { dataTransfer: data, clientX: 100, clientY: 200, bubbles: true, cancelable: true }));
  }, files.map(([name, type, data]) => [name, type, data.toString("base64")]));
  await until(async () => (await things()).length === 4, "all files are kept");
  const [picture, sound, other, fake] = await things();
  assert.deepEqual([picture.art.mime, sound.art.mime, other.art.mime, fake.art.mime], ["image/png", "audio/wav", "application/octet-stream", "application/octet-stream"]);
  assert.equal(other.art.bytes, big.length);
  for (const name of readdirSync(join(tmp, "data"), { recursive: true })) {
    const path = join(tmp, "data", name);
    if (statSync(path).isFile()) assert.equal(readFileSync(path).includes("SECRETFILE"), false, `${name} is readable on disk`);
  }

  // After a reload everything comes from the host.
  await page.reload();
  await until(() => page.locator(".media img").evaluate((i) => i.naturalWidth === 2), "the picture is shown");
  await until(() => page.locator(".media audio").evaluate((a) => a.duration > 0.9), "the sound can be played");
  const tile = page.locator(".media", { hasText: "notes.xyz" });
  const [download] = await Promise.all([page.waitForEvent("download"), tile.locator("button").click()]);
  assert.equal(download.suggestedFilename(), "notes.xyz");
  assert.ok(readFileSync(await download.path()).equals(big), "the saved file is the same");

  // A picture keeps its proportions, and a copy on another board shows the same file.
  await page.locator(".media.image").click();
  const dot = await page.locator("[data-handle=se]").boundingBox();
  await drag(page, { x: dot.x + 6, y: dot.y + 6 }, { x: dot.x + 106, y: dot.y + 6 });
  await until(async () => { const [p] = await things(); return p.w > picture.w + 50 && Math.abs(p.w / p.h - picture.w / picture.h) < 0.02; }, "resized evenly");
  const second = await host(page, "board_create", { name: "Copies" });
  const copy = await page.evaluate(() => { const data = new DataTransfer(); document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true })); return data.getData("application/x-fnq-cards"); });
  await page.goto(`${url("board.html")}?folder=${second.id}`);
  await until(async () => (await page.title()).startsWith("Copies"), "the other board");
  await page.evaluate((text) => { const data = new DataTransfer(); data.setData("application/x-fnq-cards", text); document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); }, copy);
  await until(() => page.locator(".media img").evaluate((i) => i.naturalWidth === 2), "the copy is shown");

  // Files leave the disk with their last card.
  const stored = () => readdirSync(join(tmp, "data")).filter((n) => n.endsWith(".files")).flatMap((n) => readdirSync(join(tmp, "data", n))).length;
  assert.equal(stored(), 4);
  for (const board of [id, second.id]) await host(page, "board_delete", { id: board });
  const trashed = (await host(page, "card_list", { folder: null, trashed: true, offset: 0 })).cards.map((c) => c.id);
  await host(page, "card_erase", { ids: trashed });
  assert.equal(stored(), 0);
  await page.close();
});

test("a big drawing stays quick", async () => {
  const { page, id } = await newBoard("Many");
  await page.evaluate(async (folder) => {
    const style = { width: 4, dash: false, fill: "none" };
    for (let i = 0; i < 1500; i += 50) await Promise.all(Array.from({ length: 50 }, (_, k) => chrome.runtime.sendMessage({ action: "host", request: {
      op: "card_create", folder, parent: null, title: "", body: "", source: null, x: ((i + k) % 50) * 22, y: Math.floor((i + k) / 50) * 20, w: 20, h: 18,
      art: { kind: "path", points: Array.from({ length: 80 }, (_, n) => (n % 2 ? 9 + 9 * Math.sin(n) : n / 4)), smooth: true, closed: false, arrow: false, soft: false, style },
    } })));
  }, id);
  await page.reload();
  await until(async () => await page.locator(".drawing").count() === 1500, "all strokes are shown");
  await page.keyboard.press("p");
  const started = Date.now();
  await stroke(page, Array.from({ length: 30 }, (_, i) => [200 + i * 8, 300 + (i % 5) * 9]));
  await until(async () => await page.locator(".drawing").count() === 1501, "one more stroke");
  const took = Date.now() - started;
  assert.ok(took < 2500, `a stroke took ${took} ms`);
  await page.close();
});

test("no board page reports a content policy or script error", async () => {
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  await page.goto(url("board.html"));
  for (const key of ["p", "m", "e", "r", "g", "t", "v", "h", "Escape"]) await page.keyboard.press(key);
  await page.locator("#help").click();
  await page.locator("#keys dl").waitFor();
  assert.deepEqual(problems, []);
  await page.close();
});
