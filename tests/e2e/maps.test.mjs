/** Mind maps on the board: words on lines, and putting maps in order. */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { choose, drag, host, install, msg, open, setUp, until, url } from "./harness.mjs";
import { tidy } from "../../extension/lib/canvas/layout.js";
import { joined, leadsBack, withLines, withLinesOf } from "../../extension/lib/canvas/links.js";
import { lineAround, lineBetween, sidesOf, spotFor, trace } from "../../extension/lib/canvas/geometry.js";

setUp();
before(install);

const card = (id, parent, x, y, more = {}) => ({ id, parent, x, y, w: 230, h: 60, label: null, kind: "card", ...more });
const after = (items, way, only) => { const moved = tidy(items, way, only); return items.map((c) => ({ ...c, ...moved.get(c.id) })); };
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const apart = (items) => items.forEach((a, i) => items.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${JSON.stringify(a)} lies on ${JSON.stringify(b)}`)));
const at = (items, id) => items.find((c) => c.id === id);

/** A board where everything lies in a heap, always the same one. */
function heap(count) {
  let seed = 7;
  const random = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  return Array.from({ length: count }, (_, i) => card(`c${i}`, i > 2 && random(6) ? `c${random(i)}` : null, random(900), random(700), { w: 120 + random(200), h: 40 + random(260), label: random(3) ? null : { w: 40 + random(130), h: 21 } }));
}

test("no card lies on another one after any layout, and a second run changes nothing", () => {
  for (const way of ["both", "right", "down"]) for (const count of [2, 12, 90, 400]) {
    const items = heap(count);
    const done = after(items, way);
    apart(done);
    const roots = items.filter((c) => !c.parent && items.some((o) => o.parent === c.id)).sort((a, b) => a.y - b.y);
    if (roots[0]) assert.deepEqual([at(done, roots[0].id).x, at(done, roots[0].id).y], [roots[0].x, roots[0].y], "the first map starts where it did");
    assert.equal(tidy(done, way).size, 0, `${way} ${count}`);
  }
});

test("branches keep their order and sides, and words have room", () => {
  const items = [card("root", null, 0, 0), card("b", "root", 300, 90), card("a", "root", 280, 10), card("a1", "a", 700, 5), card("c", "root", 310, 95, { y: 200, label: { w: 160, h: 20 } })];
  const right = after(items, "right");
  assert.ok(at(right, "a").y < at(right, "b").y && at(right, "b").y < at(right, "c").y);
  assert.equal(at(right, "a").x, 230 + 160 + 36, "the longest words fit between the cards");
  assert.equal(at(right, "a1").x, at(right, "a").x + 230 + 90);

  const both = after(items, "both");
  const left = both.filter((c) => c.x < 0).map((c) => c.id);
  assert.ok(left.length && left.length < 3 && !left.includes("a"), "shared out");
  assert.deepEqual(after(both.map((c) => (c.id === "b" ? { ...c, y: c.y - 5 } : c)), "both").filter((c) => c.x < 0).map((c) => c.id), left, "and then they stay on their sides");

  const down = after(items, "down");
  assert.deepEqual(new Set(["a", "b", "c"].map((id) => at(down, id).y)).size, 1);
  assert.deepEqual(sidesOf(at(down, "root"), ["a", "b", "c"].map((id) => at(down, id))), ["bottom", "bottom", "bottom"]);
  assert.deepEqual(sidesOf(at(right, "root"), ["a", "b", "c"].map((id) => at(right, id))), ["right", "right", "right"]);
});

test("what does not belong to a map only makes room, and a drawing goes with its card", () => {
  const items = [card("root", null, 0, 0), card("a", "root", 20, 20), card("b", "root", 40, 40),
    card("far", null, 3000, 0), card("near", null, 330, 20), card("ink", null, 45, 90, { w: 60, h: 20, kind: "drawing" }),
    card("one", null, 3000, 900, { kind: "drawing" }), card("two", null, 3010, 910, { kind: "drawing" })];
  const done = after(items, "right");
  for (const id of ["root", "far", "one", "two"]) assert.deepEqual(at(done, id), at(items, id), id);
  assert.notDeepEqual(at(done, "near"), at(items, "near"));
  const [b, was, ink] = [at(done, "b"), at(items, "b"), at(done, "ink")];
  assert.deepEqual([ink.x - b.x, ink.y - b.y], [45 - was.x, 90 - was.y]);

  // Only one of two maps.
  const two = [...items, card("other", null, 0, 2000), card("o1", "other", 5, 2005)];
  const part = after(two, "right", new Set(["a"]));
  assert.deepEqual([at(part, "other"), at(part, "o1")], [at(two, "other"), at(two, "o1")]);
  assert.notDeepEqual(at(part, "a"), at(two, "a"));
  // Without any lines cards stand in columns.
  const plain = after([card("1", null, 0, 0), card("2", null, 10, 5), card("3", null, 5, 300), card("4", null, 0, 310)], "both");
  apart(plain);
  assert.equal(new Set(plain.map((c) => c.x)).size, 2);
  assert.equal(tidy([card("1", null, 0, 0)], "both").size, 0);
  assert.equal(tidy([], "down").size, 0);
});

test("the first line that can hold a card on the map does so, and the others only connect", () => {
  const cards = new Map([["a"], ["b", "a"], ["c", "b"], ["d"]].map(([id, parent = null]) => [id, { id, parent, label: parent ? `from ${parent}` : "" }]));
  const [a, b, c, d] = cards.values();
  assert.ok(leadsBack(cards, "c", a) && !leadsBack(cards, "a", c) && joined(a, b) && joined(b, a) && !joined(a, c));
  assert.deepEqual(withLines(cards, a, [{ from: "c", label: "x" }]), { parent: null, label: "", links: [{ from: "c", label: "x" }] }, "a circle only connects");
  assert.deepEqual(withLines(cards, d, [{ from: "gone", label: "" }, { from: "c", label: "y" }]), { parent: "c", label: "y", links: [{ from: "gone", label: "" }] });
  assert.deepEqual(withLines(cards, b, []), { parent: null, label: "" });
  // Together they make no circle either.
  const ring = [["d", "a"], ["a", "d"]].map(([to, from]) => [cards.get(to), [{ from, label: "" }]]);
  assert.deepEqual(withLinesOf(cards, ring).map(([, change]) => change.parent), ["a", null]);
});

test("a further line goes around cards when it can, and its words lie on none", () => {
  const card = (x, y) => ({ x, y, w: 230, h: 48 });
  const inside = (p, b) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h;
  const hidden = (line, boxes) => trace(line, 60).slice(1, -1).filter((p) => boxes.some((b) => inside(p, b))).length;
  const [a, middle, b] = [card(0, 0), card(320, 0), card(640, 0)];
  assert.equal(lineAround(a, b, [a, b]).d, lineBetween(a, b).d, "a free way stays straight");
  assert.ok(hidden(lineBetween(a, b), [middle]) > 0);
  const line = lineAround(a, b, [a, middle, b]);
  assert.equal(hidden(line, [a, middle, b]), 0);
  const spot = spotFor(line, { w: 120, h: 25 }, [a, middle, b], []);
  assert.ok(![a, middle, b].some((c) => inside(spot, { x: c.x - 60, y: c.y - 12.5, w: c.w + 120, h: c.h + 25 })));
  const frame = { x: -50, y: -50, w: 400, h: 200 };
  assert.equal(lineAround(a, b, [a, b, frame]).d, lineBetween(a, b).d, "a frame around one end is no obstacle");
  // On a whole map as well, in every direction.
  const grid = [0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((y) => card(x * 320, y * 90)));
  for (const from of grid) for (const to of grid) if (from !== to) assert.ok(hidden(lineAround(from, to, grid), grid) <= hidden(lineBetween(from, to), grid));
});

async function board(name, list) {
  const page = await open(url("board.html"));
  const { id } = await host(page, "board_create", { name });
  const ids = {};
  for (const [title, parent, x, y] of list) ids[title] = (await host(page, "card_create", { folder: id, parent: ids[parent] ?? null, title, body: "", source: null, x, y })).id;
  await page.goto(`${url("board.html")}?folder=${id}`);
  await page.locator(".card", { hasText: list.at(-1)[0] }).waitFor();
  const things = async () => Object.fromEntries((await host(page, "card_list", { folder: id, trashed: false, offset: 0 })).cards.map((c) => [c.title, c]));
  return { page, things, node: (title) => page.locator(".card", { hasText: title }), close: async () => { await host(page, "board_delete", { id }); await page.close(); } };
}
/** The middle of a line on the screen. */
const middleOf = (page, id) => page.locator(`#lines .reach[data-link$=" ${id}"]`).first().evaluate((p) => { const { x, y } = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(p.getScreenCTM()); return { x, y }; });

test("a click on a line writes on it, and the words can be changed, undone and taken away", async () => {
  const { page, things, node, close } = await board("Words", [["Root", null, 0, 0], ["Leaf", "Root", 460, 120]]);
  const { Leaf } = await things();
  const field = page.locator(".label-field");
  const word = page.locator(".label");
  const press = async () => { const { x, y } = await middleOf(page, Leaf.id); await page.mouse.click(x, y); };
  await press();
  await field.fill("  leads   to ");
  await field.press("Enter");
  await until(async () => (await things()).Leaf.label === "leads to", "kept");
  assert.equal(await word.innerText(), "leads to");
  const [box, middle] = [await word.boundingBox(), await middleOf(page, Leaf.id)];
  assert.ok(Math.abs(box.x + box.width / 2 - middle.x) < 2 && Math.abs(box.y + box.height / 2 - middle.y) < 2, "on the middle of the line");

  // Escape keeps the old words, and a press elsewhere the new ones.
  await word.click();
  await field.fill("no");
  await field.press("Escape");
  assert.equal(await word.innerText(), "leads to");
  await word.click();
  await field.fill("explains");
  await page.mouse.click(30, 700);
  await until(async () => (await things()).Leaf.label === "explains", "changed");
  assert.equal(await page.locator(".card").count(), 2, "no press made a card");
  await page.locator("#undo").click();
  await until(async () => (await things()).Leaf.label === "leads to", "undone");

  // A double click opens the field and nothing else, and the board can be moved by a line.
  const at = await middleOf(page, Leaf.id);
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".card").count(), 2);
  await drag(page, await middleOf(page, Leaf.id), { x: at.x + 50, y: at.y + 60 });
  assert.equal(await field.count(), 0);
  assert.ok(Math.abs((await middleOf(page, Leaf.id)).x - at.x - 50) < 3);

  // They go along to an AI and to a copy.
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await page.locator("#copy").click();
  await until(() => page.evaluate(() => window.copied?.includes("*1 → 1.1: leads to*")), "copied for an AI");
  await page.keyboard.press("ControlOrMeta+KeyA");
  await page.keyboard.press("ControlOrMeta+KeyD");
  await until(async () => await word.count() === 2, "the copy has them too");
  await page.locator("#undo").click();
  await until(async () => await word.count() === 1, "one again");

  // They end with the line, and come back with it.
  await word.click({ button: "right" });
  await choose(page, "cutLine");
  await until(async () => { const { Leaf: l } = await things(); return l.parent === null && !l.label; }, "detached");
  assert.equal(await word.count(), 0);
  await page.locator("#undo").click();
  await until(async () => (await things()).Leaf.label === "leads to", "both are back");
  await node("Leaf").click({ button: "right" });
  await choose(page, "labelEdit");
  await field.fill("");
  await field.press("Enter");
  await until(async () => !(await things()).Leaf.label, "empty words are none");
  assert.equal(await word.count(), 0);
  await close();
});

test("one press puts the board in order, and one step takes it back", async () => {
  const { page, things, node, close } = await board("Order", [["Root", null, 0, 0], ["A", "Root", 30, 20], ["B", "Root", 60, 40], ["C", "Root", 90, 60], ["C1", "C", 100, 70], ["Lonely", null, 300, 0]]);
  const before = await things();
  const boxes = () => page.locator(".card").evaluateAll((all) => all.map((n) => ({ id: n.textContent, x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight })));
  for (const [name, check] of [
    ["tidyBoth", (c) => c.A.x > c.Root.x && c.C.x < c.Root.x && c.C1.x < c.C.x],
    ["tidyDown", (c) => c.A.y === c.B.y && c.B.y === c.C.y && c.C1.y > c.C.y && c.A.y > c.Root.y],
    ["tidyRight", (c) => c.A.x === c.B.x && c.B.x === c.C.x && c.C1.x > c.C.x && c.A.x > c.Root.x],
  ]) {
    await page.locator("#tidy").click();
    await choose(page, name);
    await until(async () => check(await things()), name);
    apart(await boxes());
    const c = await things();
    assert.deepEqual([c.Root.x, c.Root.y], [0, 0]);
  }
  await page.locator("#tidy").click();
  await choose(page, "tidyRight");
  await page.locator(".toast.show", { hasText: await msg(page, "tidyAlready") }).waitFor();
  for (let i = 0; i < 3; i++) await page.locator("#undo").click();
  await until(async () => { const now = await things(); return Object.keys(before).every((k) => now[k].x === before[k].x && now[k].y === before[k].y); }, "three steps back");

  // All buttons stay in reach when the board stands next to a page.
  for (const width of [1000, 861, 790]) {
    await page.setViewportSize({ width, height: 800 });
    const [first, last] = [await page.locator("#where").boundingBox(), await page.locator("#new").boundingBox()];
    assert.ok(last.x + last.width <= width && Math.abs(first.y - last.y) < 10, `one row at ${width}: ${JSON.stringify(last)}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // From the menu of a card, for its own map.
  await node("C1").click({ button: "right", position: { x: 200, y: 30 } });
  await choose(page, "tidyThese");
  await choose(page, "tidyRight");
  await until(async () => (await things()).C1.x > 500, "its map is in order");
  await close();
});

test("a card takes lines from several cards, and each line lives on its own", async () => {
  const { page, things, node, close } = await board("Several", [["Root", null, 0, 0], ["A", "Root", 400, -150], ["B", "Root", 400, 150], ["End", "A", 800, 0]]);
  const { Root, A, B, End } = await things();
  const count = (n) => until(async () => await page.locator("#lines .line").count() === n, `${n} lines`);
  const pull = async (from, to) => {
    await page.keyboard.press("Digit1");
    await node(from).hover();
    const [dot, end] = [await node(from).locator(".branch[data-side=right]").boundingBox(), await node(to).boundingBox()];
    await drag(page, { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 }, { x: end.x + end.width / 2, y: end.y + end.height / 2 });
  };
  const on = (from, to) => page.locator(`[data-link="${from.id} ${to.id}"]`);
  await count(3);
  await pull("B", "End");
  await count(4);
  await until(async () => { const { End: e } = await things(); return e.parent === A.id && e.links?.[0].from === B.id; }, "the old line stays");
  // Twice is once, in both directions.
  await pull("End", "B");
  await page.locator(".toast.show", { hasText: await msg(page, "alreadyJoined") }).waitFor();
  await count(4);
  // A circle is only a further line.
  await pull("End", "Root");
  await count(5);
  await until(async () => { const { Root: r } = await things(); return r.parent === null && r.links?.[0].from === End.id; }, "a circle");
  await page.locator("#undo").click();
  await count(4);
  await until(async () => !(await things()).Root.links, "undone");

  // Words on the new line only.
  await on(B, End).first().click({ button: "right", force: true });
  await choose(page, "labelLine");
  await page.locator(".label-field").fill("supports");
  await page.keyboard.press("Enter");
  await until(async () => (await things()).End.links?.[0].label === "supports", "kept");
  assert.ok(!(await things()).End.label);
  assert.deepEqual(await page.locator(".label").allInnerTexts(), ["supports"]);
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await page.locator("#copy").click();
  await until(() => page.evaluate(() => window.copied?.includes("### 1.1. A\n\n#### 1.1.1. End\n\n*1.2 → 1.1.1: supports*\n\n### 1.2. B")), "copied for an AI");

  // All of it is there after a reload, in a copy, and goes with one undo.
  await page.reload();
  await count(4);
  await page.keyboard.press("ControlOrMeta+KeyA");
  await page.keyboard.press("ControlOrMeta+KeyD");
  await count(8);
  assert.equal(await page.locator(".label", { hasText: "supports" }).count(), 2);
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await count(4);
  await page.keyboard.press("ControlOrMeta+Shift+KeyZ");
  await count(8);
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await count(4);

  // The map follows the chosen line. Without its first line a card keeps the other one.
  await page.locator(".label").click({ button: "right" });
  await choose(page, "mainLine");
  await until(async () => { const { End: e } = await things(); return e.parent === B.id && e.label === "supports" && e.links[0].from === A.id && !e.links[0].label; }, "swapped");
  await count(4);
  await page.locator(".label").click({ button: "right" });
  await choose(page, "cutLine");
  await until(async () => { const { End: e } = await things(); return e.parent === A.id && !e.links && !e.label; }, "the other line is left");
  await page.locator("#undo").click();
  await count(4);

  // A card that goes to another board leaves its lines behind, and undo brings them back.
  await node("B").click({ button: "right" });
  await choose(page, "detach");
  await count(3);
  await page.locator("#undo").click();
  await count(4);
  await node("End").click({ button: "right" });
  await choose(page, "moveToBoard");
  await page.locator(".menu-row").first().click();
  await count(2);
  await page.locator("#undo").click();
  await count(4);
  await until(async () => (await things()).End?.links?.length === 1, "with both lines");
  assert.equal((await things()).Root.id, Root.id);
  await close();
});
