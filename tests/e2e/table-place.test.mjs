/** Ordering the elements of a page and putting them back. The parts run in an ordinary page here, without the extension. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { PAGES } from "./table-pages.mjs";

const ext = resolve(import.meta.dirname, "../../extension");
let browser, page;
before(async () => { browser = await chromium.launch({ executablePath: process.env.FNQ_CHROMIUM, headless: true }); page = await browser.newPage(); });
after(() => browser?.close());
async function show(html) {
  await page.setContent(html);
  await page.evaluate(() => {
    globalThis.chrome = { ...globalThis.chrome, i18n: { getMessage: (k) => k } };
    globalThis.start = () => {
      const { find, place } = fnqTable;
      globalThis.list = find.survey()[0];
      globalThis.why = place.hindrance(list);
      if (why) return;
      globalThis.p = place.make(list);
      list = find.renew(list);
      p.follow(list);
      globalThis.rows = find.readList(list).rows;
    };
    /** The first cells in the order in which they are seen. */
    globalThis.seen = () => rows.filter((r) => r.els[0].getClientRects().length).map((r) => { const b = r.els[0].getBoundingClientRect(); return [b.top, b.left, r.els[0].textContent.trim().split("\n")[0].slice(0, 12)]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  });
  for (const part of ["values", "find", "place"]) await page.addScriptTag({ content: readFileSync(join(ext, `table/${part}.js`), "utf8") });
}

for (const name of ["cards", "blocks", "table", "rows", "cells", "turns"]) test(`${name}: turned round, half hidden, and back to the letter`, async () => {
  await show(PAGES[name]().replace('id="list"', 'id="list" style="color:black"').replace("<li>", '<li style="margin:0">'));
  const got = await page.evaluate(() => {
    const html = document.body.innerHTML;
    start();
    const before = seen();
    const back = rows.toReversed(), shown = back.filter((_, i) => i % 2 === 0), rest = back.filter((_, i) => i % 2);
    p.apply(shown, rest);
    p.show(rows, [{ id: "own", name: "Own" }], (r) => `v${rows.indexOf(r)}`, (r) => r.els[0].querySelector("h3") ?? null);
    const after = seen(), values = document.querySelectorAll("fnq-value").length;
    p.apply(back, []);
    const all = seen();
    p.hold(true);
    p.restore();
    return { before, after, all, values, same: document.body.innerHTML === html, html, now: document.body.innerHTML };
  });
  assert.deepEqual(got.after, got.before.toReversed().filter((_, i) => i % 2 === 0));
  assert.deepEqual(got.all, got.before.toReversed());
  assert.ok(got.values >= got.before.length);
  const at = [...got.html].findIndex((c, i) => c !== got.now[i]);
  assert.ok(got.now === got.html, `${got.html.slice(at - 60, at + 60)}\n---\n${got.now.slice(at - 60, at + 60)}`);
});

test("things between the rows stay where they are, and buttons go on working", async () => {
  await show(PAGES.blocks());
  const got = await page.evaluate(() => {
    start();
    p.apply(rows.toReversed(), []);
    const all = [...document.querySelector("#list").children].map((e) => e.className || e.tagName);
    document.querySelector("article .like").click();
    return { first: all[0], ad: all.indexOf("ad"), last: all.at(-1), liked: window.liked };
  });
  assert.deepEqual(got, { first: "H2", ad: 11, last: "end", liked: 40 });
});

test("what the site adds meanwhile stands in its own place afterwards", async () => {
  await show(PAGES.blocks());
  const got = await page.evaluate(() => {
    start();
    const box = document.querySelector("#list"), end = box.querySelector(".end");
    const watch = new MutationObserver(() => {});
    watch.observe(box, { childList: true });
    p.apply(rows.toReversed(), []);
    watch.takeRecords();
    const fresh = (id) => { const e = document.createElement("article"); e.id = id; e.textContent = id; return e; };
    end.before(fresh("before-end"));
    rows[39].els[0].after(fresh("after-last"));   // the last one of the site is the first one now
    rows[5].els[0].before(fresh("before-six"));
    rows[7].els[0].remove();
    p.note(watch.takeRecords());
    p.restore();
    const all = [...box.children].map((e) => e.id || e.querySelector("a")?.getAttribute("href") || e.className || e.tagName);
    return { six: all.indexOf("before-six"), sixth: all.indexOf("/flat/6"), gone: all.indexOf("/flat/8"), tail: all.slice(-4) };
  });
  assert.equal(got.six + 1, got.sixth);
  assert.equal(got.gone, -1);
  assert.deepEqual(got.tail, ["/flat/40", "after-last", "before-end", "end"]);
});

test("rows at absolute places are left alone", async () => {
  await show(`<div id="list" style="position:relative;height:400px">${[1, 2, 3, 4].map((i) => `<div style="position:absolute;top:${i * 40}px"><b>Строка ${i}</b> <i>${i * 10} ₽</i></div>`).join("")}</div>`);
  assert.equal(await page.evaluate(() => { start(); return why; }), "absolute");
});

test("two thousand cards change places quickly", async () => {
  for (const name of ["cards", "blocks"]) {
    await show(PAGES[name]().replace(/(<article[\s\S]*<\/article>)/, (all) => all.repeat(50)));
    const [n, took, back] = await page.evaluate(() => {
      start();
      const mix = rows.toSorted((a, b) => (rows.indexOf(a) * 7919) % 2003 - (rows.indexOf(b) * 7919) % 2003);
      const measure = (work) => { const from = performance.now(); work(); document.body.getBoundingClientRect(); return Math.round(performance.now() - from); };
      return [rows.length, measure(() => p.apply(mix, [])), measure(() => p.restore())];
    });
    console.log(`# ${n} rows, ${name}: order with layout ${took} ms, back ${back} ms`);
    assert.equal(n, 2000);
    assert.ok(took < 1500);
  }
});
