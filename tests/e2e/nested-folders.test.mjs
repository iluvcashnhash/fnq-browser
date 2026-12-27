/** Folders inside folders: on the new tab, on their pages and in the panel. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const problems = [];
let b, home, study, work;
const msg = (key, ...v) => home.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v.map(String)]);
const folders = () => b.host(home, "folder_list");
/** The whole tree as text, each folder inside the brackets of its parent. */
async function tree() {
  const all = await folders();
  const part = (id) => all.filter((f) => (f.parent ?? null) === id).map((f) => { const deeper = part(f.id); return f.name + (deeper && `(${deeper})`); }).join(" ");
  return part(null);
}
const idOf = async (name) => (await folders()).find((f) => f.name === name)?.id;
const make = async (name, parent = null) => (await b.host(home, "folder_create", { name, parent })).id;
const choose = async (page, key) => page.locator(".menu:popover-open").getByRole("menuitem", { name: await msg(key), exact: true }).click();
const spaceOf = (id) => b.context.pages().find((p) => p.url().includes(`space.html?folder=${id}`));
async function name(page, text) {
  await page.locator("#edit input[name=name]").fill(text);
  await page.locator("#save").click();
}

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title><main>text</main>` });
  b.context.on("page", (p) => {
    p.on("console", (m) => { if (m.type() === "error" && p.url().includes("chrome-extension")) problems.push(m.text()); });
    p.on("pageerror", (e) => problems.push(e.message));
  });
  home = await b.open(url("agents.html"));
  [study, work] = [await make("Study"), await make("Work")];
});
after(() => b?.stop());

test("a folder is made inside another one, and the way back is above its name", async () => {
  const page = await b.open(url(`space.html?folder=${study}`));
  await page.setViewportSize({ width: 1360, height: 900 });
  assert.equal(await page.locator("#path").isVisible(), false);
  await page.locator("#new-inside").click();
  await name(page, "Uni");
  await until(async () => await tree() === "Study(Uni) Work", "it lies inside");
  const uni = await idOf("Uni");
  await until(() => spaceOf(uni), "its page opens");
  const inner = spaceOf(uni);
  await inner.locator("#path button", { hasText: "Study" }).waitFor();
  await inner.locator("#new-inside").click();
  await name(inner, "Maths 4");
  await until(async () => await tree() === "Study(Uni(Maths 4)) Work", "and deeper");
  const maths = await idOf("Maths 4");
  await until(() => spaceOf(maths), "its page opens too");
  await until(async () => (await spaceOf(maths).locator("#path button").allInnerTexts()).join() === "Study,Uni", "the way back");
  assert.ok(await spaceOf(maths).locator("#path button").evaluateAll((all) => all.every((n) => n.scrollWidth <= n.clientWidth)), "short names are shown whole");
  // The rail shows the top and the branch down to here.
  assert.deepEqual(await spaceOf(maths).locator("#folders .place").evaluateAll((all) => all.map((n) => n.ariaLabel)), ["Study", "Uni", "Maths 4", "Work"]);
  await spaceOf(maths).locator("#path button", { hasText: "Study" }).click();
  await until(async () => home.evaluate(async (id) => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url.includes(id), study), "one step is enough to the top");
  const top = spaceOf(study);
  await until(async () => (await top.locator("#inside .inside b").allInnerTexts()).join() === "Uni", "only what lies right inside");
  await top.locator("#go textarea").fill("uni");
  await top.locator("#inside .inside").waitFor();
  await top.locator("#go textarea").fill("nothing like this");
  await top.locator("#nothing").waitFor();
  await top.locator("#go textarea").fill("");
});

test("the new tab shows the top, and a folder is dropped into another one", async () => {
  const page = await b.open(url("newtab.html"));
  const tile = (text) => page.locator("#spaces .tile", { has: page.locator("b", { hasText: text }) });
  await tile("Study").waitFor();
  assert.equal(await page.locator("#spaces .tile[data-id]").count(), 2);
  assert.ok((await tile("Study").innerText()).includes(await msg("foldersInside", 1)));
  await tile("Work").locator(".space-card").dragTo(tile("Study").locator(".space-card"));
  await until(async () => await tree() === "Study(Uni(Maths 4) Work)", "dropped on its middle");
  await page.locator(".toast button").click();
  await until(async () => await tree() === "Study(Uni(Maths 4)) Work", "and taken back");
  // At its edge it only changes the order.
  await tile("Work").waitFor();
  let box; // the page may be drawing its tiles anew, and then there is none for a moment
  await until(async () => (box = await tile("Study").boundingBox()), "the tile stands still");
  await tile("Work").locator(".space-card").dragTo(tile("Study").locator(".space-card"), { targetPosition: { x: 6, y: box.height / 2 } });
  await until(async () => await tree() === "Work Study(Uni(Maths 4))", "before the other");
  await page.close();
});

test("the menu puts a folder elsewhere, but never into itself", async () => {
  const page = await b.open(url("newtab.html"));
  const tile = (text) => page.locator("#spaces .tile", { has: page.locator("b", { hasText: text }) });
  await tile("Study").click({ button: "right" });
  await choose(page, "folderInto");
  assert.deepEqual(await page.locator(".menu:popover-open .menu-row .ellipsis").allInnerTexts(), ["Work"]);
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: "Work", exact: true }).click();
  await until(async () => await tree() === "Work(Study(Uni(Maths 4)))", "inside");
  await page.close();
  const inner = await b.open(url(`space.html?folder=${study}`));
  await inner.locator("#more").click();
  await choose(inner, "folderOut");
  await until(async () => await tree() === "Work Study(Uni(Maths 4))", "at the top again");
  await inner.close();
});

test("the panel unfolds the branch, and the keys go through the tree", async () => {
  const windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await b.send(home, { action: "switch", folder: null, windowId });
  const panel = await b.open(url("panel.html"));
  const beads = () => panel.locator(".bead:not(.home)").evaluateAll((all) => all.map((n) => n.ariaLabel).join());
  await until(async () => await beads() === "Work,Study", "only the top");
  await panel.locator(".bead", { hasText: "S" }).evaluate((n) => n.click());
  await until(async () => await beads() === "Work,Study,Uni", "the branch opens");
  const desk = panel.locator(".desk:not([inert])");
  await desk.locator(".item", { hasText: "Uni" }).evaluate((n) => n.click());
  await until(async () => await beads() === "Work,Study,Uni,Maths 4", "and goes on");
  await until(async () => (await panel.locator(".desk:not([inert]) h1").innerText()) === "Uni", "its desk is there");
  const now = () => b.worker.evaluate(async () => { const { id } = await chrome.windows.getLastFocused(); const key = `window:${id}`; return (await chrome.storage.session.get(key))[key]?.active; });
  for (const [command, to] of [["next-folder", "Maths 4"], ["previous-folder", "Uni"], ["previous-folder", "Study"], ["previous-folder", "Work"]]) {
    await b.worker.evaluate((c) => chrome.windows.getLastFocused().then(({ id }) => chrome.commands.onCommand.dispatch(c, { windowId: id, id: 0 })), command);
    await until(async () => await now() === await idOf(to), `${command} leads to ${to}`);
  }
  await until(async () => await beads() === "Work,Study", "the branch is folded again");
  await panel.close();
});

test("things go into a folder at any depth, and its path is shown", async () => {
  await b.host(home, "shelf_add", { folder: work, group: null, links: [{ title: "Formulas", url: "https://example.com/formulas", kind: "bookmark" }] });
  const page = await b.open(url(`space.html?folder=${work}`));
  await page.locator(".thing", { hasText: "Formulas" }).click({ button: "right" });
  await choose(page, "toFolder");
  await page.locator(".menu:popover-open .menu-row", { hasText: "Maths 4" }).filter({ hasText: "Study / Uni" }).click();
  const maths = await idOf("Maths 4");
  await until(async () => (await b.host(home, "shelf_list", { folder: maths, offset: 0 })).entries.length === 1, "moved");
  await page.close();
});

test("the menu of a folder opens even if it is pressed before the folder is there", async () => {
  const page = await b.context.newPage();
  await page.addInitScript(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message, ...rest) => { if (message?.request?.op === "folder_list") await new Promise((done) => setTimeout(done, 1500)); return send(message, ...rest); };
  });
  await page.goto(url(`space.html?folder=${work}`));
  await page.locator("#more").click();
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: await msg("deleteFolder"), exact: true }).waitFor();
  await page.close();
});

test("those inside a deleted folder come up, with all that they hold", async () => {
  const uni = await idOf("Uni");
  const page = await b.open(url(`space.html?folder=${uni}`));
  await page.locator("#more").click();
  await choose(page, "deleteFolder");
  assert.ok((await page.locator("#confirm").innerText()).includes(await msg("deleteFolderInside", 1)));
  await page.locator("#confirm .danger").click();
  await until(async () => await tree() === "Work Study(Maths 4)", "one level up");
  assert.equal((await b.host(home, "shelf_list", { folder: await idOf("Maths 4"), offset: 0 })).entries.length, 1);
  await until(() => page.isClosed() || !page.url().includes(uni), "its page is left");
});

test("many levels fit a narrow window", async () => {
  let parent = study;
  for (let i = 0; i < 12; i++) parent = await make(`A level with a rather long name ${i}`, parent);
  const page = await b.open(url(`space.html?folder=${parent}`));
  await page.locator("#path button").first().waitFor();
  for (const width of [1280, 620, 380]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`);
  }
  await page.close();
});

test("the pages reported no errors", () => assert.deepEqual(problems, []));
