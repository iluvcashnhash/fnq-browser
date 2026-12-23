/** The new tab: folder looks, tasks, stickers and the numbers of blocked requests. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

// A picture of one color, made in the page so that no file has to lie around.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let b, page;
const msg = (key) => page.evaluate((k) => chrome.i18n.getMessage(k), key);
const body = async () => (await b.host(page, "card_list", { folder: "home", trashed: false, offset: 0 })).cards.find((c) => c.id === "home-tasks")?.body ?? "";
const texts = (p = page) => p.locator("#tasks li .text").allInnerTexts();

before(async () => {
  b = await start({ answer: () => "plain", manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; } });
  page = await b.open(url("newtab.html"));
  await page.setViewportSize({ width: 1360, height: 860 });
});
after(() => b?.stop());

test("a folder gets a sign, an emoji or a picture, and a cover", async () => {
  const { id } = await b.host(page, "folder_create", { name: "Trip" });
  const look = async () => (await b.host(page, "folder_list")).find((f) => f.id === id).look;
  assert.deepEqual(await look(), { avatar: null, cover: { kind: "plain" } });
  const card = page.locator(`.tile[data-id="${id}"] .space-card`);
  await card.waitFor();
  const open = async () => {
    await card.click({ button: "right" });
    await page.locator(".menu").getByRole("menuitem", { name: await msg("folderLook"), exact: true }).click();
    await page.locator("#look").waitFor();
  };
  const save = async () => { await page.locator("#save-look").click(); await page.locator("#look").waitFor({ state: "detached" }); };

  await open();
  await page.locator("#look").getByRole("button", { name: await msg("sign_plane"), exact: true }).click();
  await page.locator("#look").getByRole("button", { name: await msg("cover_solid"), exact: true }).click();
  await page.locator('#look input[value="cyan"]').check();
  await save();
  assert.deepEqual(await look(), { avatar: { kind: "sign", name: "plane" }, cover: { kind: "solid" } });
  await page.locator(`.tile[data-id="${id}"][data-color="cyan"] .space-card[data-cover="solid"] .avatar.sign`).waitFor();

  await open();
  await page.locator("#look .emoji").fill("👨‍👩‍👧x");
  await save();
  assert.deepEqual((await look()).avatar, { kind: "emoji", text: "👨‍👩‍👧" });

  await open();
  for (const [at, place] of [[0, "#look .row"], [1, "#look .covers"]]) {
    const chooser = page.waitForEvent("filechooser");
    await page.locator(place).first().getByRole("button", { name: await msg("ownPicture") }).click();
    await (await chooser).setFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
    await page.locator(at ? "#look .cover-image" : "#look .avatar.picture img").waitFor({ state: "attached" });
  }
  await save();
  const { avatar, cover } = await look();
  assert.ok(avatar.mime === "image/webp" && avatar.bytes > 0 && cover.bytes > 0);
  await page.reload();
  await until(() => page.evaluate((i) => [...document.querySelectorAll(`.tile[data-id="${i}"] img`)].filter((m) => m.naturalWidth > 100).length === 2, id), "both pictures come back from the host");
});

test("tasks are added, ticked, changed, removed and brought back", async () => {
  const add = async (text) => { await page.locator("#tasks form input").fill(text); await page.keyboard.press("Enter"); await until(async () => (await texts()).includes(text), `${text} is there`); };
  await add("milk");
  await add("bread");
  await add("call Ann");
  assert.equal(await body(), "- [ ] milk\n- [ ] bread\n- [ ] call Ann");
  await page.locator("#tasks li", { hasText: "milk" }).locator(".box").click();
  await until(async () => (await body()).startsWith("- [x] milk"), "ticked");
  await until(async () => (await texts()).join() === "bread,call Ann,milk", "done tasks go down");
  await page.locator("#tasks li .text", { hasText: "bread" }).click();
  await page.keyboard.type(" and salt");
  await page.keyboard.press("Enter");
  await until(async () => /bread and salt/.test(await body()), "changed");
  const row = page.locator("#tasks li", { hasText: "salt" });
  await row.hover();
  await row.locator(".remove").click();
  await until(async () => !/salt/.test(await body()), "removed");
  await page.locator(".toast button").click();
  await until(async () => (await body()) === "- [x] milk\n- [ ] bread and salt\n- [ ] call Ann", "back in its place");
  await page.locator("#tasks-clear").click();
  await until(async () => (await body()) === "- [ ] bread and salt\n- [ ] call Ann", "done ones are gone");
});

test("two windows change tasks at once and nothing is lost", async () => {
  const other = await b.open(url("newtab.html"));
  await other.setViewportSize({ width: 1360, height: 860 });
  await until(async () => (await texts(other)).length === 2, "the other window shows them");
  await Promise.all([page, other].map((p, i) => p.evaluate(async (n) => {
    const { editTasks, taskLine } = await import("./lib/tasks.js");
    const { host } = await import("./lib/ui.js");
    for (let k = 0; k < 3; k++) await editTasks(({ op, ...f }) => host(op, f), { board: "Home", tasks: "Tasks" }, (l) => { l.push(taskLine(`w${n}-${k}`)); });
  }, i)));
  const now = await body();
  for (const i of [0, 1]) for (const k of [0, 1, 2]) assert.ok(now.includes(`w${i}-${k}`), now);
  await until(async () => (await texts(other)).length === 8 && (await texts()).length === 8, "both windows follow");
  await other.close();
});

test("stickers are written, changed, removed and brought back", async () => {
  await page.locator("#sticker-add").click();
  await page.keyboard.type("Buy a gift\nfor Ann");
  await page.locator('.sticker.editing [data-color="pink"]').click();
  await page.locator("h1").click();
  const paper = page.locator('.sticker:not(.editing)[data-color="pink"]');
  await paper.waitFor();
  await paper.click();
  await page.locator(".sticker textarea").fill("Buy flowers");
  // A change elsewhere must not take away the field.
  await b.host(page, "folder_create", { name: "Meanwhile" });
  await page.locator(".tile", { hasText: "Meanwhile" }).waitFor();
  assert.equal(await page.locator(".sticker textarea").inputValue(), "Buy flowers");
  await page.locator("h1").click();
  await page.locator(".sticker:not(.editing)", { hasText: "Buy flowers" }).waitFor();
  await paper.hover();
  await paper.locator(".remove").click();
  await paper.waitFor({ state: "detached" });
  await page.locator(".toast button").click();
  await paper.waitFor();

  const chooser = page.waitForEvent("filechooser");
  await page.locator("#sticker-picture").click();
  await (await chooser).setFiles({ name: "cat.png", mimeType: "image/png", buffer: PNG });
  await page.locator(".sticker.image").waitFor();
});

test("closing the page keeps what was being written", async () => {
  const cards = async () => (await b.host(page, "card_list", { folder: "home", trashed: false, offset: 0 })).cards;
  const other = await b.open(url("newtab.html"));
  await other.setViewportSize({ width: 1360, height: 860 });
  await other.locator("#sticker-add").click();
  await other.keyboard.type("Last words");
  await other.close();
  await until(async () => (await cards()).some((c) => c.title === "Last words"), "the new sticker is kept");
  const task = await b.open(url("newtab.html"));
  await task.setViewportSize({ width: 1360, height: 860 });
  await task.locator("#tasks li .text", { hasText: "w0-0" }).click();
  await task.keyboard.type(" at noon");
  await task.close();
  await until(async () => /w0-0 at noon/.test(await body()), "the changed task is kept");
});

test("a sticker that changed elsewhere is not overwritten", async () => {
  const card = (await b.host(page, "card_list", { folder: "home", trashed: false, offset: 0 })).cards.find((c) => c.title === "Buy flowers");
  await page.locator(".sticker", { hasText: "Buy flowers" }).click();
  await page.locator(".sticker textarea").fill("Mine");
  await b.host(page, "card_save", { id: card.id, rev: card.rev, title: "Theirs", body: "" });
  await page.locator("h1").click();
  await page.locator(".sticker:not(.editing)", { hasText: "Mine" }).waitFor();
  await page.locator(".sticker", { hasText: "Theirs" }).waitFor();
});

test("in a narrow window the column waits behind a button", async () => {
  await page.setViewportSize({ width: 700, height: 700 });
  assert.equal(await page.locator("#side").isVisible(), false);
  const [field, button] = [await page.locator("#go").boundingBox(), await page.locator("#side-open").boundingBox()];
  assert.ok(button.y + button.height < field.y, "the button does not touch the search");
  assert.equal(await page.locator("#side-open small").innerText(), "8");
  await page.locator("#side-open").click();
  await page.locator("#tasks li .box").first().click();
  await until(async () => /\[x\]/.test(await body()), "ticked");
  assert.ok(await page.locator("#side").isVisible());
  await page.locator("#ask").scrollIntoViewIfNeeded();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#side").isVisible(), false);
  await page.setViewportSize({ width: 1360, height: 860 });
  assert.ok(await page.locator("#side").isVisible());
});

test("the new tab asks one thing at a time, and an answer takes the question away for good", async () => {
  const ask = page.locator("#ask"), title = ask.locator("h2");
  assert.equal(await title.innerText(), await msg("loginTitle"));
  await ask.locator(".no").click();
  await until(async () => await title.innerText() === await msg("helperTitle"), "the second question");
  assert.equal(await page.locator("#blocked").isVisible(), false, "no numbers before anything is counted");
  await ask.locator(".no").click();
  await until(async () => await title.innerText() === await msg("videoTitle"), "the next question");
  await page.reload();
  await title.waitFor();
  assert.equal(await title.innerText(), await msg("videoTitle"), "the first one does not come back");
  await ask.locator(".yes").click();
  await page.locator("#options").waitFor();
  await page.locator("#options [data-part=video] code").waitFor(); // the step that only a person can do
  await page.keyboard.press("Escape");
  await until(async () => await title.innerText() === await msg("miniTitle"), "the fourth question");
  await options(page, "video", flip);
  await until(async () => !(await b.send(page, { action: "video" })).ok.on, "it is off");
  await ask.locator(".no").click();
  await until(async () => await title.innerText() === await msg("uploadTitle"), "the fifth question, and not the one about videos again");
  await ask.locator(".no").click();
  await until(async () => await title.innerText() === await msg("blockedTitle"), "the last question");
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get("mini")).mini.asked), true, "the player does not ask again over a book");
  await ask.locator(".no").click();
  await ask.waitFor({ state: "hidden" });
  await page.reload();
  await page.locator("#tasks li").first().waitFor();
  assert.equal(await ask.isVisible(), false);
});

test("a row in the corner leads to the AI chats and covers nothing", async () => {
  const home = await b.open(url("newtab.html"));
  const links = home.locator("#chats a");
  assert.deepEqual(await links.evaluateAll((all) => all.map((a) => [a.querySelector("img").alt, a.href])), [
    ["ChatGPT", "https://chatgpt.com/"], ["Claude", "https://claude.ai/new"], ["Grok", "https://grok.com/"],
    ["Gemini", "https://gemini.google.com/app"], ["Perplexity", "https://www.perplexity.ai/"],
  ]);
  await until(() => links.locator("img").evaluateAll((all) => all.every((img) => img.naturalWidth > 0)), "the logos are drawn");
  await home.locator(".space-card").first().waitFor();
  for (const [width, height] of [[1720, 960], [1280, 800], [1000, 700], [420, 500]]) {
    await home.setViewportSize({ width, height });
    const { chats, main, side, spaces, page: whole } = await home.evaluate(() => {
      const box = (s) => { const { left, right, top, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, right, top, bottom }; };
      return { chats: box("#chats"), main: box("main"), side: box("#side"), spaces: box("#spaces"), page: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight } };
    });
    const at = `${width}x${height}: ${JSON.stringify({ chats, main, side, spaces, whole })}`;
    assert.equal(chats.right, (width >= 1160 ? side.left : width) - 12, at);
    assert.ok(Math.abs(whole.height - 12 - chats.bottom) < 1, at); // the height of the page is rounded
    assert.ok(chats.top >= spaces.bottom && whole.width <= width, at);
  }
  await b.context.route("https://claude.ai/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Claude</title>" }));
  await home.setViewportSize({ width: 1280, height: 800 });
  await links.nth(1).click();
  await home.waitForURL("https://claude.ai/new");
  await home.close();
});

test("numbers of blocked requests are shown by kind and period", async () => {
  assert.equal(await page.evaluate(() => askBrowser({ permissions: ["webRequest"] })), true);
  await options(page, "blocked", flip);
  await until(async () => (await page.locator("#blocked dd").count()) === 5, "counting is on");
  await page.evaluate(async () => {
    const { blocked } = await chrome.storage.local.get("blocked");
    const { today } = await import("./lib/blocked.js");
    blocked.days = { [today()]: { ads: 12, trackers: 34, danger: 1, other: 5, files: 0 } };
    blocked.total = { ads: 1200, trackers: 34, danger: 1, other: 5, files: 0 };
    await chrome.storage.local.set({ blocked });
  });
  const numbers = async () => (await page.locator("#blocked dd").allInnerTexts()).map((s) => s.replace(/\D/g, ""));
  await until(async () => (await numbers()).join() === "12,34,1,5,0", "today");
  await page.getByRole("button", { name: await msg("allTime"), exact: true }).click();
  await until(async () => (await numbers()).join() === "1200,34,1,5,0", "all of it");
  await page.locator("#blocked-more").click();
  await page.locator(".menu").getByRole("menuitem", { name: await msg("blockedClear") }).click();
  await page.locator("#confirm .danger").click();
  await until(async () => (await numbers()).join() === "0,0,0,0,0", "cleared");
});
