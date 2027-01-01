/** Watching a piece of a page: picking it, looking again in a quiet tab, telling the owner, and stopping where a site says no. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const HOUR = 3_600_000;
let [price, layout, entries, blocked, b, home, panel, ahead] = [14_200, "old", ["Flat on Lake street", "Flat on Hill street", "Flat on Mill street"], false, null, null, null, 0];
const hits = [];
const spaced = (n) => String(n).replace(/(\d)(?=(\d{3})+$)/g, "$1 ");
const ticket = () => (layout === "old"
  ? `<main><h1>Flight to Rome</h1><p>One way with a small bag</p><div class=offer><span>Total for the trip</span> <b class=price>${spaced(price)} ₽</b> <button>Buy</button></div></main>`
  : `<div class=banner>Sale of the week</div><main><section class=new-wrap><h1>Flight to Rome</h1><p>One way with a small bag</p><div class="offer wide"><div class=line><span>Total for the trip</span> <s>${spaced(16_000)} ₽</s> <b class="price big">${spaced(price)} ₽</b></div><button>Buy</button></div></section></main>`)
  + `<aside><h2>Others looked at</h2><div class=card><a href=/paris>Flight to Paris</a> <b class=price>9 900 ₽</b></div></aside>`;
const PAGES = {
  "/ticket": ticket,
  "/flats": () => `<h1>Flats to let</h1><ul id=flats>${entries.map((e, i) => `<li><a href="/flat/${encodeURIComponent(e)}">${e}</a> <span>${i + 30} 000 ₽</span></li>`).join("")}</ul>`,
  // Drawn by a script after a while, as most shops do.
  "/script": () => `<h1>Coat</h1><div id=app>Loading</div><script>setTimeout(() => { document.querySelector("#app").innerHTML = "<p>Colour is blue</p><p>Our price <b class=cost>${price} €</b></p>"; }, 900)</script>`,
  "/stock": () => `<h1>Boots</h1><div class=sizes><button>41</button> <button ${price > 10_000 ? "disabled" : ""}>42</button> <button>43</button></div>`,
};
const answer = (path) => { hits.push(path); return `<!doctype html><title>${path === "/ticket" ? "Ticket to Rome" : "Shop"}</title><body>${blocked ? "<h1>Just a moment</h1><p>Are you a robot?</p>" : PAGES[path.split("?")[0]]?.() ?? "<p>nothing</p>"}`; };
const at = (path, name = "shop") => `http://${name}.example:${new URL(b.base).port}${path}`;

before(async () => {
  b = await start({
    answer, args: ["--host-resolver-rules=MAP *.example 127.0.0.1"],
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => { const file = `${ext}/page-pick.js`; const code = readFileSync(file, "utf8"); assert.match(code, /mode: "closed"/); writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"')); },
  });
  home = await b.open(url("newtab.html"));
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const list = async () => (await b.host(home, "memory_watch_list", { offset: 0 })).watches;
const notes = async () => Object.keys(await b.worker.evaluate(() => chrome.notifications.getAll())).filter((n) => n.startsWith("watch "));
const later = (hours) => writeFileSync(join(b.tmp, "data/clock-ahead"), String(ahead += hours * HOUR));
/** Lets the alarm ring now. The pause between two visits to a site is over too. */
async function ring() {
  await b.worker.evaluate(async () => { await chrome.storage.session.remove("watchVisits"); await chrome.alarms.create("watch", { when: Date.now() }); });
}
const tabIdOf = (page) => b.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((tab) => tab.url === u).id, page.url());
const said = (page) => page.locator("fnq-pick .bar");
/** Starts the picker on a page, as the button of the panel does. */
async function picking(path, query) {
  const page = await b.open(at(path));
  await page.locator(query).waitFor();
  const reply = await b.send(home, { action: "watch_pick", tabId: await tabIdOf(page) });
  assert.equal(reply.error, undefined, JSON.stringify(reply.error));
  await page.bringToFront();
  const box = await page.locator(query).boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.click(box.x + 5, box.y + box.height / 2);
  return page;
}
const press = async (page, key) => said(page).getByRole("button", { name: await text(key), exact: true }).click();
/** Picks a piece and saves it with the form of the panel. */
async function add(path, query, fill = async () => {}) {
  const page = await picking(path, query);
  await press(page, "pickTake");
  await page.locator("fnq-pick").waitFor({ state: "detached" });
  panel ??= await b.open(url("watch.html"));
  await panel.bringToFront();
  await panel.locator("#draft form").waitFor();
  await fill(panel.locator("#draft"));
  const before = (await list()).length;
  await panel.locator("#draft .main").click();
  await until(async () => (await list()).length === before + 1, "it is watched");
  await page.close();
  return (await list()).find((w) => w.url === at(path));
}
const byId = async (id) => (await list()).find((w) => w.id === id);

let flight;
test("a price is picked with the mouse, and no click reaches the site", async () => {
  const page = await picking("/ticket", ".offer .price");
  await page.evaluate(() => { window.clicks = 0; document.querySelector("main").addEventListener("click", () => window.clicks++); });
  assert.match(await said(page).textContent(), /14 200/);
  await press(page, "pickWider");
  assert.match(await said(page).textContent(), /Total for the trip/);
  await press(page, "pickNarrower");
  assert.doesNotMatch(await said(page).textContent(), /Total for the trip/);
  await page.locator("fnq-pick").evaluate((e) => e.shadowRoot.querySelector(".main").click());
  assert.equal(await page.locator("fnq-pick").count(), 1, "a click by a script does nothing");
  await page.keyboard.press("Escape");
  await page.locator("fnq-pick").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.clicks), 0);
  await page.close();
  flight = await add("/ticket", ".offer .price");
  assert.deepEqual([flight.name, flight.goal.when, flight.every, flight.alone, flight.points[0].value.number], ["Ticket to Rome", "change", 180, true, 14_200]);
});

test("later fnq looks by itself in a silent tab behind the others, and says what the price was and is", async () => {
  [price, layout] = [11_900, "new"];
  const started = hits.length;
  await home.bringToFront();
  await b.worker.evaluate(() => { globalThis.seenTabs = []; globalThis.told = []; const make = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, note) => { told.push([note.title, note.message, note.silent]); return make(id, note); }; chrome.tabs.onUpdated.addListener((id, c, tab) => { if (tab.url.includes("/ticket")) seenTabs.push({ active: tab.active, muted: tab.mutedInfo.muted, group: tab.groupId }); }); });
  later(4);
  await ring();
  await until(async () => (await byId(flight.id)).points.length === 2, "the new price is there").catch(async (e) => {
    // It happened once at GitHub and never again. What fnq knows at this moment tells a slow page from a lost alarm.
    const { trouble, next } = await byId(flight.id);
    const at = await b.worker.evaluate(async () => ({ alarm: await chrome.alarms.get("watch"), session: await chrome.storage.session.get(["watchVisits", "quietTabs"]), online: navigator.onLine, tabs: (await chrome.tabs.query({})).map((tab) => [tab.url, tab.status]), now: Date.now() }));
    throw new Error(`${e.message}; ${JSON.stringify({ trouble, next, visited: hits.slice(started), ...at })}`);
  });
  assert.equal((await byId(flight.id)).points[1].value.number, 11_900, "not the old price and not that of the neighbour");
  const [note] = await notes();
  assert.ok(note?.includes(flight.id));
  // The browser does not give back what a notification says, so the worker writes it down.
  assert.deepEqual(await b.worker.evaluate(() => told), [["Ticket to Rome", await text("watchWasNow", "14 200 ₽", "11 900 ₽"), true]]);
  await until(async () => !(await b.worker.evaluate(() => chrome.tabs.query({}))).some((tab) => tab.url.includes("/ticket")), "the tab is gone");
  const seen = await b.worker.evaluate(() => seenTabs);
  assert.ok(seen.length && seen.every((s) => !s.active && s.muted && s.group === -1), JSON.stringify(seen));
  assert.equal(await home.evaluate(() => document.visibilityState), "visible");
  assert.equal(hits.slice(started).filter((p) => p === "/ticket").length, 1);
});

test("a quiet visit leaves the history as the owner made it", async () => {
  const visits = await b.worker.evaluate((u) => chrome.history.getVisits({ url: u }), at("/ticket"));
  assert.equal(visits.length, 2, "only the two times the page was opened in a tab of its own");
});

test("the panel shows the value, its history and the time", async () => {
  await panel.bringToFront();
  const row = panel.locator(`.watch[data-id="${flight.id}"]`);
  await until(async () => /11 900/.test(await row.textContent()), "the new value is in the list");
  await row.locator(".open").click();
  assert.match(await row.locator(".past").textContent(), /11 900 ₽[\s\S]*14 200 ₽/);
  await b.send(home, { action: "watch_now", id: flight.id });
  price = 12_300;
  await b.send(home, { action: "watch_now", id: flight.id });
  await until(async () => (await row.locator(".line path").count()) === 1, "three values make a line");
  const numbers = (await row.locator(".line path").getAttribute("d")).match(/[\d.]+/g).map(Number);
  assert.ok(numbers.every((n) => n >= 0 && n <= 100), numbers.join());
  price = 11_900;
  assert.doesNotMatch(await panel.locator("main").textContent(), /undefined|null|NaN/);
});

test("in an open folder the quiet tab does not join the tabs of the folder", async () => {
  const folder = await b.host(home, "folder_create", { name: "Trip" });
  const windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  assert.equal((await b.send(home, { action: "switch", folder: folder.id, windowId })).error, undefined);
  await b.worker.evaluate(() => { seenTabs.length = 0; });
  await b.send(home, { action: "watch_now", id: flight.id });
  const seen = await b.worker.evaluate(() => seenTabs);
  assert.ok(seen.length && seen.every((s) => !s.active && s.group === -1), JSON.stringify(seen));
  await b.send(home, { action: "switch", folder: null, windowId });
});

test("nothing is loaded before its time, and two visits to one site keep a distance", async () => {
  const stock = await add("/stock", ".sizes button:nth-child(2)", (form) => form.locator("[name=when]").selectOption("change"));
  const before = hits.length;
  await ring();
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(hits.length, before);
  later(4);
  await b.worker.evaluate(async () => { await chrome.storage.session.set({ watchVisits: { "shop.example": Date.now() } }); await chrome.alarms.create("watch", { when: Date.now() }); });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(hits.length, before, "the site was visited a moment ago");
  await b.host(home, "memory_watch_remove", { id: stock.id });
});

test("a size that is sold out can be waited for", async () => {
  price = 14_200;
  const boots = await add("/stock", ".sizes button:nth-child(2)", (form) => form.locator("[name=when]").selectOption("free"));
  assert.equal(boots.points[0].value.off, true);
  price = 9_000;
  await b.send(home, { action: "watch_now", id: boots.id });
  assert.equal((await byId(boots.id)).points.at(-1).value.off, false);
  assert.ok((await notes()).some((n) => n.includes(boots.id)));
  await b.host(home, "memory_watch_remove", { id: boots.id });
});

test("a list tells only its new entries", async () => {
  const page = await picking("/flats", "#flats li:nth-child(2) a");
  await press(page, "pickList");
  await press(page, "pickTake");
  await page.locator("fnq-pick").waitFor({ state: "detached" });
  await page.close();
  await panel.bringToFront();
  await panel.locator("#draft [name=kind]").selectOption("list");
  await panel.locator("#draft .main").click();
  await until(async () => (await list()).some((w) => w.url === at("/flats")), "the list is watched");
  const watch = (await list()).find((w) => w.url === at("/flats"));
  entries = ["Flat on River street", entries[2], entries[0]];
  await b.send(home, { action: "watch_now", id: watch.id });
  const { value } = (await byId(watch.id)).points.at(-1);
  assert.deepEqual([value.count, value.fresh.length], [3, 1]);
  assert.match(value.fresh[0].text, /River/);
  assert.ok((await notes()).some((n) => n.includes(watch.id)));
  await b.host(home, "memory_watch_remove", { id: watch.id });
});

test("a page drawn by a script works, and a limit speaks only when it is crossed", async () => {
  price = 140;
  const coat = await add("/script", ".cost", async (form) => { await form.locator("[name=when]").selectOption("below"); await form.locator("[name=than]").fill("120"); });
  assert.deepEqual(coat.goal, { when: "below", than: 120 });
  const count = async () => (await notes()).filter((n) => n.includes(coat.id)).length;
  for (const [now, told] of [[130, 0], [119, 1]]) {
    price = now;
    await b.send(home, { action: "watch_now", id: coat.id });
    assert.equal((await byId(coat.id)).points.at(-1).value.number, now);
    assert.equal(await count(), told, String(now));
  }
  await b.host(home, "memory_watch_remove", { id: coat.id });
});

test("a CAPTCHA stops the visits until the owner has been there", async () => {
  blocked = true;
  later(4);
  await ring();
  await until(async () => (await byId(flight.id)).trouble === "captcha", "it says why");
  assert.equal((await byId(flight.id)).next, null);
  const before = hits.length;
  later(48);
  await ring();
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(hits.length, before, "no more visits");
  blocked = false;
  price = 11_500;
  const page = await b.open(at("/ticket"));
  await until(async () => (await byId(flight.id)).trouble === null, "the owner's own visit counts");
  const now = await byId(flight.id);
  assert.equal(now.points.at(-1).value.number, 11_500);
  assert.ok(now.next > 0);
  await page.close();
});

test("a piece that is gone is said to be gone", async () => {
  const kept = PAGES["/ticket"];
  PAGES["/ticket"] = () => "<main><h1>Flight to Rome</h1><p>Sold out. Look at <b class=price>9 900 ₽</b> to Paris</p></main>";
  await b.send(home, { action: "watch_now", id: flight.id });
  PAGES["/ticket"] = kept;
  const { trouble, points } = await byId(flight.id);
  assert.ok(["gone", "unsure"].includes(trouble), trouble);
  assert.equal(points.at(-1).value.number, 11_500);
});

test("a private page is watched only when the owner opens it, unless they choose otherwise", async () => {
  PAGES["/account/orders"] = () => "<h1>Orders</h1><p>Order of boots</p><p>Bonus points: <b class=points>120</b></p>";
  const page = await picking("/account/orders", ".points");
  await press(page, "pickTake");
  await page.close();
  await panel.bringToFront();
  await panel.locator("#draft form").waitFor();
  assert.equal(await panel.locator("#draft [name=often]").inputValue(), "0");
  assert.equal(await panel.locator("#draft .warn").isVisible(), false);
  await panel.locator("#draft [name=often]").selectOption("180");
  assert.equal(await panel.locator("#draft .warn").textContent(), await text("watchLeft"));
  await panel.locator("#draft .button:not(.main)").click();
  await panel.locator("#draft").waitFor({ state: "hidden" });
});

test("a removed watch comes back, and the file holds nothing that can be read", async () => {
  await panel.locator(`.watch[data-id="${flight.id}"] .square`).click();
  await panel.getByRole("menuitem", { name: await text("watchRemove") }).click();
  await until(async () => !(await byId(flight.id)), "it is gone");
  await panel.locator(".toast button").click();
  await until(async () => Boolean(await byId(flight.id)), "it is back");
  const raw = readFileSync(join(b.tmp, "data/memory.fnq")).toString("latin1");
  for (const word of ["Rome", "example", "11 500"]) assert.ok(!raw.includes(word), word);
});
