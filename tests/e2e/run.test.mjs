import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { EICAR, base, choose, context, groups, host, install, launch, msg, open, opens, send, setUp, site, tmp, until, url, winId, worker } from "./harness.mjs";

setUp();

test("without the host, pages explain what to do", async () => {
  const page = await open(url("newtab.html"));
  await page.getByText("fnq-host install").waitFor();
  install();
  await page.reload();
  await until(async () => (await send(page, { action: "host", request: { op: "ping" } })).ok?.version, "host answers");
  assert.equal(await page.locator("#problem").isHidden(), true);
  await page.close();
});

test("a folder is created in the panel and becomes a tab group", async () => {
  const panel = await open(url("panel.html"));
  await panel.locator("#add").click();
  await panel.locator("#edit input[name=name]").fill("Work");
  await panel.locator("#save").click();
  await panel.getByRole("heading", { name: "Work" }).waitFor();
  await until(async () => (await groups(panel)).some((g) => g.title === "Work" && !g.collapsed), "group exists");
  const [work] = await host(panel, "folder_list");
  await host(panel, "item_add_site", { folder: work.id, title: "Page", url: `${base}/a` });
  await panel.getByRole("button", { name: "Page", exact: true }).waitFor();
  await panel.close();
});

test("switching opens a folder's page, collapses the rest and survives closed tabs", async () => {
  const page = await open(url("newtab.html"));
  const home = await host(page, "folder_create", { name: "Home" });
  await host(page, "item_add_site", { folder: home.id, title: "One", url: `${base}/one` });
  await host(page, "item_add_site", { folder: home.id, title: "Two", url: `${base}/two` });
  const windowId = await winId(page);
  const go = async (folder) => { const r = await send(page, { action: "switch", folder, windowId }); assert.equal(r.error, undefined); };
  const homeTabs = () => page.evaluate(async () => {
    const [g] = await chrome.tabGroups.query({ title: "Home" });
    return g ? (await chrome.tabs.query({ groupId: g.id })).map((t) => t.pendingUrl || t.url) : [];
  });
  await go(home.id);
  assert.deepEqual(await homeTabs(), [url(`space.html?folder=${home.id}`)]);
  const now = await groups(page);
  assert.deepEqual(now.map((g) => [g.title, g.collapsed]).sort(), [["Home", false], ["Work", true]]);

  // A new tab joins the current folder.
  const extra = await open(`${base}/extra`);
  await until(async () => (await homeTabs()).length === 2, "new tab joins the folder");
  await extra.close();

  // Coming back does not open the page twice.
  await go(null);
  assert.ok((await groups(page)).every((g) => g.collapsed));
  await go(home.id);
  assert.equal((await homeTabs()).length, 1);

  await go(null);
  await page.evaluate(async () => {
    const [g] = await chrome.tabGroups.query({ title: "Home" });
    await chrome.tabs.remove((await chrome.tabs.query({ groupId: g.id })).map((t) => t.id));
  });
  await go(home.id);
  assert.equal((await homeTabs()).length, 1);

  await host(page, "folder_update", { id: home.id, name: "House", color: "green" });
  assert.ok((await groups(page)).some((g) => g.title === "House" && g.color === "green"));
  await host(page, "folder_update", { id: home.id, name: "Home", color: "green" });
  await go(null);
  await page.close();
});

test("shortcuts step through folders and stop at the ends", async () => {
  const page = await open(url("newtab.html"));
  const windowId = await winId(page);
  const names = new Map((await host(page, "folder_list")).map((f) => [f.id, f.name]));
  const current = async () => names.get((await send(page, { action: "active", windowId })).ok) ?? null;
  const press = async (command) => {
    await worker.evaluate(([c, w]) => chrome.commands.onCommand.dispatch(c, { windowId: w }), [command, windowId]);
    return current();
  };
  await send(page, { action: "switch", folder: null, windowId });
  assert.equal(await press("previous-folder"), null);
  assert.equal(await press("next-folder"), "Work");
  assert.equal(await press("next-folder"), "Home");
  assert.equal(await press("next-folder"), "Home");
  assert.equal(await press("previous-folder"), "Work");
  await send(page, { action: "switch", folder: null, windowId });
  await page.close();
});

test("swiping the panel switches folders", async () => {
  const panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  await panel.locator(".desk").nth(2).waitFor({ state: "attached" });
  await panel.locator("#desks").evaluate((d) => d.scrollTo({ left: d.clientWidth, behavior: "smooth" }));
  const [work] = await host(panel, "folder_list");
  await until(async () => (await send(panel, { action: "active", windowId })).ok === work.id, "swipe switched");
  await send(panel, { action: "switch", folder: null, windowId });
  await panel.close();
});

/** Copies the open page at this address through the extension and returns the text. */
const copyOf = (ui, address) => ui.evaluate(async (pageUrl) => {
  const [tab] = await chrome.tabs.query({ url: pageUrl });
  const copied = new Promise((r) => chrome.runtime.onMessage.addListener((m) => { if (m.event === "test-copy") r(m.text); }));
  const answer = await chrome.runtime.sendMessage({ action: "copy", tabId: tab.id });
  if (answer.error) throw new Error(answer.error.message);
  return copied;
}, address);

test("page copy is Markdown without hidden text or form values", async () => {
  const page = await open(`${base}/copy`);
  const ui = await open(url("panel.html"));
  const text = await copyOf(ui, `${base}/copy`);
  assert.equal(text, `# Тестовая страница

${base}/copy

# Заголовок

Первый **важный** абзац со [ссылкой](${base}/next).

- раз
- два

\`\`\`
let a = 1;
  let b = 2;
\`\`\`

| A | B |
| --- | --- |
| 1 | 2 |
`);
  await page.close();
  await ui.close();
});

test("page copy keeps visible text of elements without a box", async () => {
  const page = await open(`${base}/boxless`);
  const ui = await open(url("panel.html"));
  const text = await copyOf(ui, `${base}/boxless`);
  for (const word of ["direct", "inside", "slotted", "fallback"]) assert.ok(text.includes(word), `${word} is missing: ${text}`);
  assert.doesNotMatch(text, /HIDDEN/);
  await page.close();
  await ui.close();
});

test("page copy skips a hidden article that is longer than the page", async () => {
  const page = await open(`${base}/views`);
  const ui = await open(url("panel.html"));
  const text = await copyOf(ui, `${base}/views`);
  assert.match(text, /on screen/);
  assert.doesNotMatch(text, /HIDDENVIEW/);
  await page.close();
  await ui.close();
});

test("one bad message is refused and the host keeps working", async () => {
  const page = await open(url("archive.html"));
  const answers = await page.evaluate(async () => {
    const ask = (request) => chrome.runtime.sendMessage({ action: "host", request });
    const half = "\ud83d";
    const card = (title, body) => ({ op: "card_create", folder: null, parent: null, title, body, source: null, x: 0, y: 0 });
    // Sent together: a neighbour must not suffer either.
    const [emoji, huge, neighbour] = await Promise.all([ask(card(`cut ${half}`, "")), ask(card("", "a".repeat(4_300_000))), ask({ op: "vault_generate" })]);
    await ask({ op: "card_trash", id: emoji.ok?.id });
    return { title: emoji.ok?.title, huge: huge.error?.code, neighbour: neighbour.error?.code ?? "ok" };
  });
  assert.deepEqual(answers, { title: "cut \ufffd", huge: "too_large", neighbour: "ok" });
  await page.close();
});

test("folders with many long links still load", async () => {
  const page = await open(url("archive.html"));
  const made = await page.evaluate(async () => {
    const ask = async (op, fields) => { const a = await chrome.runtime.sendMessage({ action: "host", request: { op, ...fields } }); if (a.error) throw new Error(`${op}: ${a.error.code}`); return a.ok; };
    const ids = [];
    for (const name of ["Long 1", "Long 2", "Long 3"]) {
      const { id } = await ask("folder_create", { name });
      ids.push(id);
      for (let n = 0; n < 45; n++) await ask("item_add_site", { folder: id, title: "t", url: `https://example.com/${n}?${"x".repeat(8000)}` });
    }
    return ids;
  });
  const list = (await send(page, { action: "host", request: { op: "folder_list" } }));
  for (const id of made) await host(page, "folder_delete", { id });
  assert.equal(list.error, undefined);
  assert.deepEqual(list.ok.filter((f) => made.includes(f.id)).map((f) => [f.name, f.items.length]), [["Long 1", 45], ["Long 2", 45], ["Long 3", 45]]);
  await page.close();
});

test("the board keeps cards, branches and edits", async () => {
  const board = await open(url("board.html"));
  await board.getByText(await msg(board, "boardEmpty")).waitFor();
  await board.locator("#view").dblclick({ position: { x: 300, y: 300 } });
  await board.locator("#title").fill("Корень идеи");
  await board.locator("#body").fill("SECRETBOARDTEXT");
  await board.locator("#done").click();
  await board.locator("#editor").waitFor({ state: "hidden" });
  const card = board.locator(".card", { hasText: "Корень идеи" });
  await card.hover();
  await card.locator(".branch").click();
  await board.locator("#title").fill("Ветка");
  await board.getByText(await msg(board, "saved"), { exact: true }).waitFor();
  assert.equal(await board.locator("#lines path").count(), 1);
  await board.locator("#done").click();

  const before = await card.boundingBox();
  await board.mouse.move(before.x + 40, before.y + 20);
  await board.mouse.down();
  await board.mouse.move(before.x + 140, before.y + 80, { steps: 5 });
  await board.mouse.up();
  await until(async () => (await host(board, "card_list", { folder: null, trashed: false, offset: 0 })).cards[0].x > 100, "move saved");
  assert.equal(await board.locator("#editor").isHidden(), true, "dragging does not open the card");

  await board.locator("#find input").fill("корень");
  await board.locator(".hit").click();
  assert.equal(await board.locator("#body").evaluate((e) => e.value), "SECRETBOARDTEXT");
  await board.locator("#discard").click();
  await board.getByRole("button", { name: await msg(board, "undo") }).click();
  await card.waitFor();
  await board.close();
});

test("double-clicking a card opens it and adds no other card", async () => {
  const board = await open(url("board.html"));
  const card = board.locator(".card", { hasText: "Корень" });
  await card.waitFor();
  const count = async () => (await host(board, "card_list", { folder: null, trashed: false, offset: 0 })).cards.length;
  const before = await count();
  await card.dblclick();
  await board.locator("#editor").waitFor();
  await board.waitForTimeout(300);
  assert.equal(await count(), before);
  await board.close();
});

test("Done keeps the last words after an earlier save had failed", async () => {
  const board = await open(url("board.html"));
  const { id } = await host(board, "card_create", { folder: null, parent: null, title: "Draft", body: "", source: null, x: 0, y: 900 });
  await board.reload();
  await board.locator(".card", { hasText: "Draft" }).click();
  await board.locator("#body").fill("x".repeat(210_000));
  await board.locator("#done").click();
  await board.getByText(await msg(board, "notSaved")).waitFor();
  await board.locator("#body").fill("short again");
  await board.getByText(await msg(board, "saved"), { exact: true }).waitFor();
  await board.locator("#body").fill("short again, last word");
  await board.locator("#done").click();
  await board.locator("#editor").waitFor({ state: "hidden" });
  const { cards } = await host(board, "card_list", { folder: null, trashed: false, offset: 0 });
  await host(board, "card_trash", { id });
  assert.equal(cards.find((c) => c.id === id).body, "short again, last word");
  await board.close();
});

test("the older of two open edits is refused and its text stays on screen", async () => {
  const board = await open(url("board.html"));
  await board.locator(".card", { hasText: "Корень" }).click();
  const [card] = (await host(board, "card_list", { folder: null, trashed: false, offset: 0 })).cards;
  await host(board, "card_save", { id: card.id, rev: card.rev, title: card.title, body: "newer" });
  await board.locator("#body").fill("older edit");
  await board.getByText(await msg(board, "notSaved")).waitFor();
  assert.equal(await board.locator("#body").evaluate((e) => e.value), "older edit");
  await board.locator("#done").click();
  await board.locator("#done").click();
  await board.locator(".card", { hasText: "newer" }).waitFor();
  await board.close();
});

test("the panel opens the board of the current folder", async () => {
  const panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  const [work] = await host(panel, "folder_list");
  await send(panel, { action: "switch", folder: work.id, windowId });
  const board = await opens("board.html", () => send(panel, { action: "board", windowId }));
  await until(async () => (await board.title()).startsWith("Work"), "folder board");
  await board.close();
  await panel.close();
});

test("a right click on a folder of the new tab edits, recolors, moves and deletes it", async () => {
  const page = await open(url("newtab.html"));
  const made = await host(page, "folder_create", { name: "Temp" });
  const tile = (name) => page.locator(".tile", { hasText: name });
  await tile("Temp").click({ button: "right" });
  await choose(page, "editFolder");
  await page.locator("#edit input[name=name]").fill("Travel");
  await page.locator("#edit [name=color][value=red]").check();
  await page.locator("#save").click();
  await tile("Travel").waitFor();
  const folder = async () => (await host(page, "folder_list")).find((f) => f.id === made.id);
  assert.deepEqual([(await folder()).name, (await folder()).color], ["Travel", "red"]);

  // Colors are right in the menu, and the menu also works from the keyboard and from its button.
  await tile("Travel").hover();
  await tile("Travel").locator(".square").click();
  await page.locator(`.menu [data-color=green]`).click();
  await until(async () => (await folder()).color === "green", "recolored");
  await tile("Travel").click({ button: "right" });
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });

  await tile("Travel").dragTo(tile("Work"), { targetPosition: { x: 5, y: 40 } });
  await until(async () => (await host(page, "folder_list"))[0].id === made.id, "dragged to the front");
  await tile("Travel").click({ button: "right" });
  await choose(page, "moveRight");
  await until(async () => (await host(page, "folder_list"))[1].id === made.id, "moved right");

  await tile("Travel").click({ button: "right" });
  await choose(page, "deleteFolder");
  await page.locator("#confirm .danger").click();
  await tile("Travel").waitFor({ state: "detached" });
  assert.equal(await folder(), undefined);
  await page.close();
});

test("folder items are renamed and sorted, open tabs are kept and put to sleep", async () => {
  const panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  const { id: folder } = await host(panel, "folder_create", { name: "Reading" });
  await host(panel, "item_add_site", { folder, title: "First", url: `${base}/first` });
  await host(panel, "item_add_site", { folder, title: "Second", url: `${base}/second` });
  await send(panel, { action: "switch", folder, windowId });
  await panel.bringToFront();
  const rows = panel.locator(".desk:not([inert]) .items li");
  await send(panel, { action: "switch", folder, windowId });
  await rows.filter({ hasText: "Second" }).click({ button: "right" });
  await choose(panel, "rename");
  await panel.locator("#edit input").fill("Later");
  await panel.locator("#save").click();
  await rows.filter({ hasText: "Later" }).click({ button: "right" });
  await choose(panel, "moveUp");
  const titles = async () => (await host(panel, "folder_list")).find((f) => f.id === folder).items.map((i) => i.title);
  await until(async () => (await titles()).join() === "Later,First", "renamed and moved");

  await panel.evaluate(async ([u, w]) => {
    const [g] = await chrome.tabGroups.query({ title: "Reading", windowId: w });
    const tab = await chrome.tabs.create({ url: u, active: false });
    await chrome.tabs.group({ tabIds: tab.id, groupId: g.id });
  }, [`${base}/third`, windowId]);
  await until(async () => (await send(panel, { action: "keep_tabs", folder, windowId })).ok.added === 1, "the new page is saved");
  assert.equal((await titles()).length, 3);

  const slept = (await send(panel, { action: "sleep", folder, windowId })).ok;
  assert.ok(slept >= 1, `tabs asleep: ${slept}`);
  assert.equal((await send(panel, { action: "active", windowId })).ok, null);
  await panel.evaluate(async () => {
    const [g] = await chrome.tabGroups.query({ title: "Reading" });
    await chrome.tabs.remove((await chrome.tabs.query({ groupId: g.id })).map((x) => x.id));
  });
  await host(panel, "folder_delete", { id: folder });
  await panel.close();
});

test("the vault is created with a code, filled from a file and locked", async () => {
  const page = await open(url("vault.html"));
  await page.getByRole("button", { name: await msg(page, "vaultCreate") }).click();
  const code = await page.locator(".code").getAttribute("aria-label");
  assert.equal(existsSync(join(tmp, "data/vault.fnq")), false, "nothing is saved before the code is confirmed");
  await page.getByRole("button", { name: await msg(page, "codeWritten") }).click();
  await page.locator("input[name=code]").fill(code.replace("-", " ").toLowerCase());
  await page.keyboard.press("Enter");
  await page.getByText(await msg(page, "vaultEmpty")).waitFor();

  writeFileSync(join(tmp, "data/pick.csv"), `name,url,username,password,note\nTest site,${base}/login,ann,VAULTSECRET1,\n`);
  await page.locator("#more").click();
  await page.locator("#import").click();
  await page.locator("#delete-file").click();
  await until(() => !existsSync(join(tmp, "data/pick.csv")), "the export is deleted");
  await page.getByText("Test site").waitFor();
  assert.equal((await page.content()).includes("VAULTSECRET1"), false);

  await page.getByRole("button", { name: `${await msg(page, "copyPassword")}: Test site` }).click();
  await until(() => existsSync(join(tmp, "data/clipboard")) && readFileSync(join(tmp, "data/clipboard"), "utf8") === "VAULTSECRET1", "password copied by the host");

  await page.locator("#lock").click();
  await page.getByRole("button", { name: await msg(page, "unlockTouch") }).click();
  await page.getByText("Test site").waitFor();
  await page.close();
});

test("a login is filled only on its site, in visible fields of the main page", async () => {
  const form = await open(`${base}/login`);
  const ui = await open(url("vault.html"));
  const [login] = (await host(ui, "vault_list", { offset: 0 })).items;
  const fill = (address) => ui.evaluate(async ([u, id]) => {
    const [tab] = await chrome.tabs.query({ url: u });
    return chrome.runtime.sendMessage({ action: "fill", tabId: tab.id, id });
  }, [address, login.id]);
  assert.equal((await fill(`${base}/login`)).error, undefined);
  assert.equal(await form.locator("[name=who]").inputValue(), "ann");
  assert.equal(await form.locator("[name=secret]").inputValue(), "VAULTSECRET1");
  for (const trap of await form.locator("[name=trap]").all()) assert.equal(await trap.inputValue(), "", "invisible fields stay empty");
  assert.equal(await form.frameLocator("iframe").locator("input").inputValue(), "", "frames get nothing");
  assert.deepEqual(await form.evaluate(() => window.events), ["who", "secret"]);

  await form.reload();
  await host(ui, "vault_save", { id: login.id, title: "Test site", note: "", data: { kind: "login", sites: ["https://other.test"], username: "ann", password: "VAULTSECRET2" } });
  assert.equal((await fill(`${base}/login`)).error.code, "wrong_site");
  assert.equal(await form.locator("[name=secret]").inputValue(), "");
  const plain = await open(`${base}/copy`);
  await plain.evaluate(() => document.querySelector("form").remove());
  assert.equal((await fill(`${base}/copy`)).error.code, "no_form");
  for (const p of [plain, form, ui]) await p.close();
});

test("an item is edited, trashed and brought back in the page", async () => {
  const page = await open(url("vault.html"));
  await page.locator(".entry .open", { hasText: "Test site" }).click();
  assert.equal(await page.locator("#fields [name=password]").getAttribute("type"), "password");
  await page.locator("#fields [name=title]").fill("Renamed");
  await page.locator(`#fields [title="${await msg(page, "generate")}"]`).click();
  await until(async () => (await page.locator("#fields [name=password]").inputValue()).length === 20, "generated");
  await page.locator("#item .main").click();
  await page.locator(".entry .open", { hasText: "Renamed" }).click();
  await page.locator("#item-trash").click();
  await page.getByRole("button", { name: await msg(page, "undo") }).click();
  await page.locator(".entry .open", { hasText: "Renamed" }).waitFor();
  await page.close();
});

test("one-time codes are copied from the list and weak passwords are listed", async () => {
  const page = await open(url("vault.html"));
  await host(page, "vault_save", { id: null, title: "Bank", note: "", data: { kind: "login", sites: ["https://bank.test"], username: "ann", password: "qwerty", otp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" } });
  await page.getByRole("button", { name: `${await msg(page, "copyCode")}: Bank` }).click();
  await until(() => /^\d{6}$/.test(readFileSync(join(tmp, "data/clipboard"), "utf8")), "the code is copied by the host");
  await page.locator("#risks summary").click();
  await page.locator("#risks .entry", { hasText: "Bank" }).getByText(await msg(page, "risk_weak")).waitFor();
  await page.close();
});

test("locking in one window hides secrets and a pending code in the others", async () => {
  const [a, b] = [await open(url("vault.html")), await open(url("vault.html"))];
  await b.locator(".entry .open", { hasText: "Renamed" }).click();
  await b.locator("#fields [name=password]").waitFor();
  await a.locator("#lock").click();
  await b.locator("#item").waitFor({ state: "hidden" });
  assert.equal(await b.locator("#fields input").count(), 0);
  await b.getByText(await msg(b, "lostDraft")).waitFor();

  await b.getByRole("button", { name: await msg(b, "unlockTouch") }).click();
  await b.locator("#more").click();
  await b.locator("#new-code").click();
  await b.locator(".code").waitFor();
  await host(a, "vault_lock");
  await b.getByText(await msg(b, "codeExpired")).waitFor();
  assert.equal(await b.locator(".code").count(), 0);
  for (const p of [a, b]) await p.close();
});

test("Touch ID can be set up again when the vault already has it", async () => {
  const page = await open(url("vault.html"));
  await page.getByRole("button", { name: await msg(page, "unlockTouch") }).click();
  await page.locator("#more").click();
  await page.getByRole("button", { name: await msg(page, "renewTouch") }).click();
  await page.locator("#settings").waitFor({ state: "hidden" });
  await page.locator("#lock").click();
  await page.getByRole("button", { name: await msg(page, "unlockTouch") }).click();
  await page.locator(".entry .open", { hasText: "Renamed" }).waitFor();
  await page.close();
});

test("a revealed password disappears when the host stops", async () => {
  const page = await open(url("vault.html"));
  await page.locator(".entry .open", { hasText: "Renamed" }).click();
  await page.locator("#fields [name=password]").waitFor();
  execFileSync("pkill", ["-KILL", "-f", join(tmp, "data/bin/fnq-host")]);
  await page.locator("#item").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#fields input").count(), 0);
  await page.getByRole("button", { name: await msg(page, "unlockTouch") }).waitFor();
  assert.equal(await page.locator(".entry").count(), 0);
  await page.close();
});

test("the new tab saves a note to the board and opens the passwords", async () => {
  const page = await open(url("newtab.html"));
  const text = page.locator("#go textarea");
  await page.locator("[name=mode][value=note]").check({ force: true });
  await text.fill("Quick thought\nand its details");
  await text.press("Enter");
  await page.getByText(await msg(page, "noteSaved")).waitFor();
  assert.equal(await text.inputValue(), "");
  const folder = await page.evaluate(async () => (await chrome.runtime.sendMessage({ action: "active", windowId: (await chrome.windows.getCurrent()).id })).ok);
  const { cards } = await host(page, "card_list", { folder: folder ?? null, trashed: false, offset: 0 });
  const note = cards.find((c) => c.title === "Quick thought");
  assert.equal(note.body, "and its details");
  for (const c of cards) if (c.id !== note.id) assert.ok(note.y > c.y, "the note lies below the other cards");
  await host(page, "card_trash", { id: note.id });

  await page.goto(url("panel.html"));
  await page.evaluate(async () => chrome.storage.session.set({ show: { windowId: (await chrome.windows.getCurrent()).id, page: "vault" } }));
  await page.waitForURL(url("vault.html"));
  assert.deepEqual(await page.evaluate(() => chrome.storage.session.get("show")), {}, "it opens only once");
  await page.close();
});

test("the panel changes pages when it already shows one of them", async () => {
  const ask = (page, name) => page.evaluate(async (n) => chrome.storage.session.set({ show: { windowId: (await chrome.windows.getCurrent()).id, page: n } }), name);
  // The same pages also open as ordinary tabs, and those must stay where they are.
  const tab = await open(url("antivirus.html"));
  const panel = await context.newPage();
  // Only a page in a tab gets an answer here, so without one this page counts as the panel.
  await panel.addInitScript(() => { if (globalThis.chrome?.tabs) chrome.tabs.getCurrent = async () => undefined; });
  await panel.goto(url("vault.html"));
  for (const name of ["antivirus", "archive", "vault"]) {
    await ask(panel, name);
    await panel.waitForURL(url(`${name}.html`));
    await until(async () => !(await tab.evaluate(() => chrome.storage.session.get("show"))).show, "the request is used up");
  }
  assert.equal(tab.url(), url("antivirus.html"));
  await tab.close();
  await panel.close();
});

test("the new tab finds open tabs, folders, notes and history", async () => {
  const page = await open(url("newtab.html"));
  const seen = await open(`${base}/old-story`);
  await seen.goto(`${base}/newer`);
  const note = await host(page, "card_create", { folder: null, parent: null, title: "Тестовая мысль", body: "", source: null, x: 0, y: 0 });
  const text = page.locator("#go textarea");
  const rows = page.locator("#hits .hit");
  await text.fill("тестовая");
  await rows.filter({ hasText: await msg(page, "openTab") }).first().waitFor();
  await rows.filter({ hasText: "Тестовая мысль" }).waitFor();
  await rows.filter({ hasText: "old-story" }).or(rows.filter({ hasText: await msg(page, "visited") })).first().waitFor();
  await text.fill("home");
  await rows.filter({ hasText: await msg(page, "kindFolder") }).waitFor();

  // Arrows choose a row and go back to the typed text; Escape closes the list.
  await text.press("ArrowDown");
  assert.equal(await rows.first().getAttribute("aria-selected"), "true");
  await text.press("ArrowUp");
  assert.equal(await page.locator("#hits [aria-selected=true]").count(), 0);
  await text.press("Escape");
  assert.equal(await page.locator("#hits").isHidden(), true);

  // Choosing a note opens it on its board.
  await text.fill("Тестовая мысль");
  await rows.filter({ hasText: await msg(page, "board") }).first().click();
  await page.waitForURL((u) => u.href.startsWith(url("board.html")) && u.searchParams.get("card") === note.id);
  await host(page, "card_trash", { id: note.id });

  // Choosing an open tab goes to that tab instead of loading the page again.
  await page.goto(url("newtab.html"));
  await text.fill("/newer");
  await rows.filter({ hasText: await msg(page, "openTab") }).first().click();
  await until(() => worker.evaluate(async (u) => (await chrome.tabs.query({ active: true })).some((tab) => tab.url === u), `${base}/newer`), "the open tab is in front");
  await seen.close();
  if (!page.isClosed()) await page.close();
});

test("duplicate tabs are closed and can be brought back", async () => {
  const [a, b, other] = [await open(`${base}/same`), await open(`${base}/same`), await open(`${base}/other`)];
  const page = await open(url("panel.html"));
  const count = () => page.evaluate(async (u) => (await chrome.tabs.query({ url: `${u}/*` })).map((tab) => tab.url.replace(u, "")).filter((p) => /^\/(same|other)$/.test(p)).sort(), base);
  await until(async () => (await count()).length === 3, "all three are open");
  await page.locator("#tidy").click();
  await until(async () => (await count()).length === 2, "one duplicate is closed");
  assert.deepEqual(await count(), ["/other", "/same"]);
  await page.locator(".toast button").click();
  await until(async () => (await count()).length === 3, "it is back");
  for (const p of context.pages()) if (/\/(same|other)$/.test(p.url())) await p.close();
  await page.close();
});

test("idle tabs move to the archive and come back", async () => {
  const pages = [await open(`${base}/idle-one`), await open(`${base}/idle-two`)];
  const page = await open(url("archive.html"));
  await page.getByText(await msg(page, "archiveEmpty")).waitFor();
  await page.locator("#days").selectOption("3");
  await until(() => worker.evaluate(async () => (await chrome.alarms.getAll()).length === 1), "the check is planned");
  const tabs = () => page.evaluate(async (u) => (await chrome.tabs.query({ url: `${u}/idle-*` })).length, base);
  // Three days have not passed, so nothing moves.
  await page.evaluate(async () => (await import("./lib/archive.js")).sweep());
  assert.equal(await tabs(), 2);
  await page.evaluate(async () => {
    const { putAway } = await import("./lib/archive.js");
    for (const tab of await chrome.tabs.query({ url: "http://127.0.0.1/*" })) if (!tab.url.includes("/idle-")) await chrome.tabs.update(tab.id, { pinned: true });
    await putAway(Date.now());
  });
  assert.equal(await tabs(), 0);
  for (const tab of await page.evaluate(() => chrome.tabs.query({ pinned: true }))) await page.evaluate((i) => chrome.tabs.update(i, { pinned: false }), tab.id);
  await page.reload();
  await page.locator("#tabs li").nth(1).waitFor();
  await page.locator("#tabs .open", { hasText: "127.0.0.1" }).first().click();
  await until(async () => await tabs() === 1 && await page.locator("#tabs li").count() === 1, "one tab is back and has left the archive");
  await page.locator("#days").selectOption("0");
  await until(() => worker.evaluate(async () => (await chrome.alarms.getAll()).length === 0), "the check is off");
  await page.locator("#tabs .square").click({ force: true });
  await until(async () => await page.locator("#tabs li").count() === 0, "the entry is removed");
  for (const p of context.pages()) if (p.url().includes("/idle-")) await p.close();
  await page.close();
});

test("a link opens in a small window, and a command returns to the last used tab", async () => {
  const page = await open(url("newtab.html"));
  const first = await open(`${base}/jump-one`);
  const second = await open(`${base}/jump-two`);
  const inFront = () => worker.evaluate(async () => (await chrome.tabs.query({ active: true, windowType: "normal" })).map((tab) => tab.url));
  await first.bringToFront();
  await second.bringToFront();
  await until(async () => (await inFront()).includes(`${base}/jump-two`), "the second tab is in front");
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, windowType: "normal" });
    chrome.commands.onCommand.dispatch("recent-tab", tab);
  });
  await until(async () => (await inFront()).includes(`${base}/jump-one`), "the first tab is back in front");
  await worker.evaluate(async (linkUrl) => {
    const [tab] = await chrome.tabs.query({ active: true, windowType: "normal" });
    chrome.contextMenus.onClicked.dispatch({ menuItemId: "peek", linkUrl }, tab);
  }, `${base}/peeked`);
  await until(() => worker.evaluate(async (u) => (await chrome.windows.getAll({ populate: true, windowTypes: ["popup"] })).map((w) => w.tabs.map((tab) => tab.url || tab.pendingUrl)).flat().includes(u), `${base}/peeked`), "the link is in a small window");
  for (const p of context.pages()) if (/\/(jump-|peeked)/.test(p.url())) await p.close();
  await page.close();
});

/* ---------- window modes ---------- */

const ask = async (page, message) => { const r = await send(page, message); assert.equal(r.error, undefined, JSON.stringify(r.error)); return r.ok; };
const rowOf = (panel, path) => panel.locator(`#strip li[data-url="${base}${path}"]`);
const paths = (panel) => panel.locator("#strip li[data-url]").evaluateAll((all, b) => all.map((li) => li.dataset.url).filter((u) => u.startsWith(`${b}/v-`)).map((u) => u.replace(b, "")), base);
const muted = (page, path) => page.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].mutedInfo.muted, `${base}${path}`);
const closeAll = async (pattern) => { for (const p of context.pages()) if (pattern.test(p.url())) await p.close(); };

/** Opens a panel whose questions about its window are answered by `plan`: "hold" waits for `release`, "fail" gets no answer. */
async function slowPanel(...plan) {
  const panel = await context.newPage();
  await panel.addInitScript((plan) => {
    const ask = chrome.runtime.sendMessage.bind(chrome.runtime);
    const held = new Promise((r) => { globalThis.release = r; });
    globalThis.asked = 0;
    chrome.runtime.sendMessage = async (m, ...rest) => {
      if (m?.action !== "window") return ask(m, ...rest);
      const how = plan[globalThis.asked++];
      if (how === "fail") return undefined;
      const answer = await ask(m, ...rest);
      if (how === "hold") await held;
      return answer;
    };
  }, plan);
  await panel.goto(url("panel.html"));
  await panel.waitForFunction(() => globalThis.asked > 0);
  return panel;
}
const pressed = (panel) => panel.locator("[data-mode=tabs]").getAttribute("aria-pressed");
async function leave(panel) {
  await send(panel, { action: "modes", windowId: await winId(panel), change: { tabs: false } });
  await panel.close();
}

test("a mode that is pressed before the panel knows its window is not lost", async () => {
  const panel = await slowPanel("hold", "hold");
  await panel.locator("[data-mode=tabs]").click();
  await panel.evaluate(() => release());
  await panel.locator("#strip").waitFor({ timeout: 5000 });
  assert.equal(await pressed(panel), "true");
  await leave(panel);
});

test("the setup of a window opens even when it is pressed early", async () => {
  const panel = await slowPanel("hold", "hold");
  await panel.locator("#setup").click();
  await panel.evaluate(() => release());
  await panel.locator("#window-setup[open]").waitFor({ timeout: 5000 });
  await panel.close();
});

test("the modes work although the first question about the window got no answer", async () => {
  const panel = await slowPanel("fail");
  await panel.locator("[data-mode=tabs]").click();
  await panel.locator("#strip").waitFor({ timeout: 5000 });
  assert.equal(await pressed(panel), "true");
  await leave(panel);
});

test("a question that fails does not throw away the answer to the one before", async () => {
  const panel = await slowPanel("hold", "fail", "fail", "fail");
  await send(panel, { action: "modes", windowId: await winId(panel), change: { tabs: true } });
  await panel.waitForFunction(() => globalThis.asked > 1);
  await panel.evaluate(() => release());
  await panel.waitForFunction(() => document.querySelector("#switcher span").textContent, null, { timeout: 5000 });
  await leave(panel);
});

test("the vertical list finds, opens, pins, closes and reorders tabs", async () => {
  const panel = await open(url("panel.html"));
  for (const p of ["/v-one", "/v-two", "/v-three"]) await open(`${base}${p}`);
  await panel.locator("[data-mode=tabs]").click();
  await rowOf(panel, "/v-three").waitFor();
  assert.equal(await panel.locator("#desks").isHidden(), true);
  assert.deepEqual(await paths(panel), ["/v-one", "/v-two", "/v-three"]);

  await rowOf(panel, "/v-one").locator(".item").click();
  await until(async () => await rowOf(panel, "/v-one").locator(".item").getAttribute("aria-current") === "true", "the tab is in front");
  await rowOf(panel, "/v-three").dragTo(rowOf(panel, "/v-one"), { targetPosition: { x: 40, y: 3 } });
  await until(async () => (await paths(panel)).join() === "/v-three,/v-one,/v-two", "dragging reorders");
  await rowOf(panel, "/v-three").locator(".item").press("Alt+ArrowDown");
  await until(async () => (await paths(panel)).join() === "/v-one,/v-three,/v-two", "the keyboard reorders");
  assert.equal(await rowOf(panel, "/v-three").locator(".item").evaluate((b) => b === document.activeElement), true);

  await rowOf(panel, "/v-two").locator(".pin").click({ force: true });
  await until(async () => (await paths(panel))[0] === "/v-two", "a pinned tab goes first");

  await panel.locator("#find-tab").fill("v-th");
  await until(async () => (await paths(panel)).join() === "/v-three", "search filters");
  await open(`${base}/v-later`);
  await panel.waitForTimeout(300);
  assert.equal(await panel.locator("#find-tab").inputValue(), "v-th");
  assert.deepEqual(await paths(panel), ["/v-three"]);
  await rowOf(panel, "/v-three").locator(".shut").click({ force: true });
  await until(async () => (await paths(panel)).length === 0, "the tab is closed");
  await panel.locator("#find-tab").fill("");
  await panel.locator("[data-mode=tabs]").click();
  await until(() => panel.locator("#strip").isHidden(), "the folders are back");
  assert.equal(await panel.locator("#desks").isHidden(), false);
  await closeAll(/\/v-/);
  await panel.close();
});

test("the folder mode shows one folder, and dragging moves a tab between folders", async () => {
  const panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  await ask(panel, { action: "switch", folder: null, windowId });
  await open(`${base}/f-loose`);
  const work = (await host(panel, "folder_list")).find((f) => f.name === "Work");
  await ask(panel, { action: "switch", folder: work.id, windowId });
  await open(`${base}/f-work`);
  await panel.locator("[data-mode=folder]").click();
  await until(async () => await panel.locator("[data-mode=tabs]").getAttribute("aria-pressed") === "true", "the list comes with it");
  await rowOf(panel, "/f-work").waitFor();
  await until(async () => await rowOf(panel, "/f-loose").count() === 0, "tabs outside the folder are hidden");
  await panel.locator(".bead.home").click();
  await rowOf(panel, "/f-loose").waitFor();
  await until(async () => await rowOf(panel, "/f-work").count() === 0, "tabs of the folder are hidden");

  await panel.locator("[data-mode=folder]").click();
  await rowOf(panel, "/f-work").waitFor();
  await rowOf(panel, "/f-loose").dragTo(rowOf(panel, "/f-work"));
  await until(() => panel.evaluate(async (b) => {
    const [[x], [y]] = [await chrome.tabs.query({ url: `${b}/f-loose` }), await chrome.tabs.query({ url: `${b}/f-work` })];
    return x.groupId !== -1 && x.groupId === y.groupId;
  }, base), "the tab is in the folder");

  await panel.locator("[data-mode=folder]").click();
  await panel.locator("[data-mode=tabs]").click();
  await until(async () => await panel.locator("[data-mode=folder]").getAttribute("aria-pressed") === "false", "without the list there is nothing to filter");
  await ask(panel, { action: "switch", folder: null, windowId });
  await closeAll(/\/f-/);
  await panel.close();
});

test("the quiet mode mutes one window and respects tabs muted by a person", async () => {
  const panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  await open(`${base}/q-one`);
  const quiet = (id, on) => ask(panel, { action: "modes", windowId: id, change: { quiet: on } });
  const other = await panel.evaluate(async (u) => (await chrome.windows.create({ url: u })).id, `${base}/q-other`);
  await panel.locator("[data-mode=quiet]").click();
  await until(() => muted(panel, "/q-one"), "open tabs are muted");
  await panel.evaluate((u) => chrome.tabs.create({ url: u, active: false }), `${base}/q-new`);
  await until(() => muted(panel, "/q-new").catch(() => false), "new tabs are muted");
  assert.equal(await muted(panel, "/q-other"), false, "another window is left alone");
  assert.equal((await ask(panel, { action: "window", windowId: other })).modes.quiet, false);

  const move = (path, to) => panel.evaluate(async ([u, w]) => { const [tab] = await chrome.tabs.query({ url: u }); await chrome.tabs.move(tab.id, { windowId: w, index: -1 }); }, [`${base}${path}`, to]);
  await move("/q-new", other);
  await until(async () => !(await muted(panel, "/q-new")), "outside the quiet window the sound is back");
  await quiet(windowId, false);
  await until(async () => !(await muted(panel, "/q-one")), "the sound is back");
  await panel.evaluate((id) => chrome.windows.remove(id), other);
  await closeAll(/\/q-/);
  await panel.close();
});

test("sets are saved, applied with one click, kept and removed", async () => {
  let panel = await open(url("panel.html"));
  const windowId = await winId(panel);
  await panel.locator("[data-mode=tabs]").click();
  await panel.locator("[data-mode=quiet]").click();
  await until(async () => await panel.locator("[data-mode][aria-pressed=true]").count() === 2, "both are on");
  await panel.locator("#setup").click();
  await panel.locator("#window-name").fill("Focus window");
  await panel.locator("#set-name").fill("Deep work");
  await panel.locator("#window-save").click();
  await panel.locator("#switcher", { hasText: "Focus window" }).waitFor();
  await panel.locator("#sets button", { hasText: "Deep work" }).waitFor();
  await ask(panel, { action: "modes", windowId, change: { tabs: false, folder: false, quiet: false, full: false } });
  await until(async () => await panel.locator("[data-mode][aria-pressed=true]").count() === 0, "all are off");
  await panel.reload();
  await panel.locator("#sets button", { hasText: "Deep work" }).click();
  await until(async () => await panel.locator("[data-mode][aria-pressed=true]").count() === 2, "the set is applied");
  assert.equal(await panel.locator("#sets button").first().getAttribute("aria-pressed"), "true");
  await panel.locator("#setup").click();
  await panel.locator("#set-name").fill("Second");
  await panel.locator("#set-save").click();
  await panel.locator("#set-list li").nth(1).locator(".square").click();
  await until(async () => await panel.locator("#set-list li").count() === 1, "one set is left");
  await panel.locator("#set-list .square").click();
  await until(async () => await panel.locator("#sets button").count() === 0, "the set is removed");
  await ask(panel, { action: "rename", windowId, name: "" });
  await ask(panel, { action: "modes", windowId, change: { tabs: false, quiet: false } });
  await panel.close();
});

test("the switcher lists windows with the previous one first and goes there", async () => {
  const page = await open(url("newtab.html"));
  const here = await winId(page);
  const make = (path) => page.evaluate(async (u) => (await chrome.windows.create({ url: u })).id, `${base}${path}`);
  const [one, two] = [await make("/s-one"), await make("/s-two")];
  await ask(page, { action: "rename", windowId: one, name: "First" });
  await ask(page, { action: "modes", windowId: one, change: { quiet: true } });
  const used = async (id) => {
    await worker.evaluate((w) => chrome.windows.onFocusChanged.dispatch(w), id);
    await until(async () => (await ask(page, { action: "windows" }))[0].id === id, "the order is known");
  };
  for (const id of [here, one, two]) await used(id);
  const list = await opens("windows.html", () => worker.evaluate((w) => chrome.commands.onCommand.dispatch("windows", { windowId: w }), two));
  await list.locator("#windows button").nth(2).waitFor();
  const names = await list.locator("#windows button b").allTextContents();
  assert.equal(names[0], "First");
  assert.equal(await list.locator("#windows button").first().evaluate((b) => b === document.activeElement), true);
  assert.equal(await list.locator("#windows button").last().getAttribute("data-id"), String(two), "the current window is last");
  assert.equal(await list.locator("#windows button").first().locator(".icon").count(), 1, "its mode is shown");
  await list.keyboard.press("ArrowDown");
  assert.equal(await list.locator("#windows button").nth(1).evaluate((b) => b === document.activeElement), true);
  await list.keyboard.press("ArrowUp");
  const closed = list.waitForEvent("close");
  await list.keyboard.press("Enter");
  await closed;
  await until(async () => (await ask(page, { action: "windows" }))[0].id === one, "the chosen window is in front");
  for (const id of [one, two]) await page.evaluate((w) => chrome.windows.remove(w), id);
  await page.close();
});

const checks = (page) => page.evaluate(async () => (await chrome.storage.session.get("checks")).checks ?? []);
const kept = () => existsSync(join(tmp, "data/quarantine")) ? readdirSync(join(tmp, "data/quarantine")) : [];

test("downloads are checked and known malware goes to quarantine", async () => {
  const page = await open(url("antivirus.html"));
  await page.getByText(await msg(page, "avAbout")).waitFor();
  const get = async (path) => {
    const before = (await checks(page)).length;
    await page.evaluate((u) => chrome.downloads.download({ url: u }), base + path);
    let done;
    await until(async () => { const all = await checks(page); done = all[0]; return all.length > before && done.verdict; }, `${path} is checked`);
    return done;
  };
  assert.equal((await get("/d/notes.bin")).verdict, "clean");
  const bad = await get("/d/bad.bin");
  assert.deepEqual([bad.verdict, bad.moved], ["match", true]);
  assert.match(bad.rule, /eicar/i); // Apple's own rule usually answers first
  assert.equal(kept().length, 1);
  assert.throws(() => readFileSync(join(tmp, "data/quarantine", kept()[0])), { code: "EACCES" });
  const locked = await get("/d/tool.rar");
  assert.deepEqual([locked.verdict, locked.reason], ["unchecked", "unsupported"]);

  // The page shows both lists; erasing takes two clicks.
  await page.locator("#kept .finding").waitFor();
  const erase = page.locator("#kept .finding").getByRole("button", { name: await msg(page, "avErase") });
  await erase.click();
  await page.getByText(await msg(page, "eraseSure")).waitFor();
  assert.equal(kept().length, 1);
  await erase.click();
  await until(() => kept().length === 0, "the file is erased");
  await page.close();
});

test("a picked folder is checked inside a disk image, and nothing moves without a click", async () => {
  const page = await open(url("antivirus.html"));
  const pick = join(tmp, "data/pick");
  mkdirSync(join(tmp, "image/deep"), { recursive: true });
  mkdirSync(pick);
  writeFileSync(join(tmp, "image/deep/bad.bin"), EICAR);
  writeFileSync(join(pick, "my work.txt"), "edited for weeks");
  execFileSync("hdiutil", ["create", "-quiet", "-srcfolder", join(tmp, "image"), "-volname", "Имя с пробелом", join(pick, "a.dmg")]);
  await page.locator("#check-folder").click();
  await page.locator("#recent .finding[data-verdict=match]", { hasText: "pick" }).waitFor({ timeout: 30_000 });
  const [found] = await checks(page);
  assert.equal(found.inside, "pick/a.dmg/deep/bad.bin");
  assert.equal(existsSync(join(pick, "a.dmg")), true);
  assert.deepEqual(readdirSync(join(tmp, "data/scan")), [], "the image is unmounted");

  await page.locator("#recent").getByRole("button", { name: await msg(page, "avMove") }).click();
  await until(() => !existsSync(join(pick, "a.dmg")) && kept().length === 1, "the image is in quarantine");
  assert.deepEqual(readdirSync(pick), ["my work.txt"], "the rest of the folder stays");
  const back = page.locator("#kept").getByRole("button", { name: await msg(page, "restore") });
  await back.click();
  await page.getByText(await msg(page, "avRestoreSure")).waitFor();
  await back.click();
  await until(() => existsSync(join(pick, "a.dmg")) && kept().length === 0, "the image is back");

  // Inside an app the whole app goes, because the rest of it would only be broken.
  rmSync(join(pick, "a.dmg"));
  mkdirSync(join(pick, "Bad.app/Contents/MacOS"), { recursive: true });
  writeFileSync(join(pick, "Bad.app/Contents/MacOS/Bad"), EICAR);
  await page.locator("#check-folder").click();
  await until(async () => (await checks(page))[0].inside === "pick/Bad.app/Contents/MacOS/Bad", "the app is found");
  await page.locator("#recent").getByRole("button", { name: await msg(page, "avMove") }).first().click();
  await until(() => !existsSync(join(pick, "Bad.app")) && kept().length === 1, "the app is in quarantine");
  assert.deepEqual(readdirSync(pick), ["my work.txt"]);
  await host(page, "av_erase", { id: (await host(page, "av_list"))[0].id });
  await page.close();
});

test("downloads that finish together are all listed", async () => {
  const page = await open(url("antivirus.html"));
  const before = (await checks(page)).length;
  await page.evaluate((u) => Promise.all([1, 2, 3, 4, 5].map(() => chrome.downloads.download({ url: u }))), `${base}/d/notes.bin`);
  await until(async () => { const all = await checks(page); return all.length === before + 5 && all.every((c) => c.verdict); }, "all five are checked");
  await until(async () => (await page.evaluate(() => chrome.storage.local.get("pendingChecks"))).pendingChecks.length === 0, "nothing is left to do");
  await page.close();
});

test("a file that changes after the check is not moved", async () => {
  const page = await open(url("antivirus.html"));
  rmSync(join(tmp, "data/pick"), { recursive: true, force: true });
  writeFileSync(join(tmp, "data/pick"), EICAR);
  await page.locator("#check-file").click();
  const move = page.locator("#recent .finding").first().getByRole("button", { name: await msg(page, "avMove") });
  await move.waitFor();
  writeFileSync(join(tmp, "data/pick"), "something new and important");
  await move.click();
  await page.getByText(await msg(page, "error_file_changed")).waitFor();
  assert.equal(readFileSync(join(tmp, "data/pick"), "utf8"), "something new and important");
  await page.close();
});

test("data survives a browser restart and is unreadable on disk", async () => {
  // As if the browser had been closed while it checked a download.
  const cut = join(tmp, "cut short.bin");
  writeFileSync(cut, EICAR);
  await worker.evaluate((path) => chrome.storage.local.set({ pendingChecks: [{ id: "cut", path, when: 1, tries: 1 }, { id: "bad", path: "/x/trap.bin", when: 1, tries: 3 }] }), cut);
  await context.close();
  for (const f of ["data.fnq", "data.fnq-wal", "vault.fnq", "vault.fnq-wal"]) {
    let bytes; try { bytes = readFileSync(join(tmp, "data", f)); } catch { continue; }
    assert.equal(bytes.includes("SECRETBOARDTEXT") || bytes.includes("VAULTSECRET") || bytes.includes("Work"), false);
  }
  await launch();
  const page = await open(url("newtab.html"));
  await page.locator(".space-card", { hasText: "Work" }).waitFor();
  assert.equal((await host(page, "card_list", { folder: null, trashed: false, offset: 0 })).cards.length, 2);
  const status = (await send(page, { action: "host", request: { op: "vault_status" } })).ok;
  assert.deepEqual([status.exists, status.unlocked], [true, false], "a restart locks the vault");
  await until(async () => (await checks(page)).filter((c) => c.verdict).length === 2, "unfinished checks are finished");
  const all = Object.fromEntries((await checks(page)).map((c) => [c.id, c]));
  assert.deepEqual([all.cut.verdict, all.cut.moved, existsSync(cut)], ["match", true, false]);
  assert.deepEqual([all.bad.verdict, all.bad.reason], ["unchecked", "crashed"], "a file that keeps ending the check is given up on");
  await page.close();
});

test("no page reports a content policy or script error", async () => {
  const problems = [];
  for (const name of ["panel.html", "newtab.html", "board.html", "vault.html", "antivirus.html", "archive.html", "windows.html", "space.html"]) {
    const page = await context.newPage();
    page.on("console", (m) => { if (m.type() === "error") problems.push(`${name}: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
    await page.goto(url(name));
    await page.waitForTimeout(400);
    await page.close();
  }
  assert.deepEqual(problems, []);
});
