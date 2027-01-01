/** The film for new people, played by hand, and moving in from another browser with made-up passwords and cards. */
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const LOOK = process.env.FNQ_LOOK; // a folder for pictures
/** Stands for the browser's own setup page, which answers after the # of its address. */
const SETUP = `<!doctype html><title>Setup</title><script>
const all = [{ id: 7, name: "Google Chrome", profileName: "Ann", folder: "Default", history: true, favorites: true, extensions: true },
  { id: 8, name: "Google Chrome", profileName: "Work", folder: "Profile 1", history: true, favorites: false, extensions: false }];
const answer = (name, value) => location.replace("#fnq-" + name + "=" + encodeURIComponent(JSON.stringify(value)));
async function listen() {
  const [, name, value] = /^#fnq-(list|take)(?:=(.*))?$/.exec(location.hash) ?? [];
  if (name === "list") answer("found", all);
  if (name !== "take") return;
  const task = JSON.parse(decodeURIComponent(value));
  const { fail } = await (await fetch("/took", { method: "POST", body: JSON.stringify(task) })).json();
  answer(task.last ? "end" : "done", { n: task.n, failed: fail && task.what ? ["import"] : [] });
}
addEventListener("hashchange", listen); listen();
</script>`;

const seal = (text) => {
  const cipher = createCipheriv("aes-128-cbc", pbkdf2Sync("made-up", "saltysalt", 1003, 16, "sha1"), Buffer.alloc(16, " "));
  return Buffer.concat([Buffer.from("v10"), cipher.update(text), cipher.final()]);
};
/** A made-up Chrome with two passwords and a card. */
function chrome(data) {
  const folder = join(data, "home/Library/Application Support/Google/Chrome");
  mkdirSync(join(folder, "Default"), { recursive: true });
  mkdirSync(join(data, "browser-passwords"), { recursive: true });
  writeFileSync(join(data, "browser-passwords/Chrome Safe Storage"), "made-up");
  writeFileSync(join(folder, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Ann" } } } }));
  const logins = new DatabaseSync(join(folder, "Default/Login Data"));
  logins.exec("CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)");
  for (const [site, name, password] of [["https://shop.test/", "ann", "made-up-1"], ["https://mail.test/", "ann@mail.test", "made-up-2"]]) logins.prepare("INSERT INTO logins VALUES (?, ?, ?, 0)").run(site, name, seal(password));
  logins.close();
  const cards = new DatabaseSync(join(folder, "Default/Web Data"));
  cards.exec("CREATE TABLE credit_cards (name_on_card TEXT, nickname TEXT, expiration_month INTEGER, expiration_year INTEGER, card_number_encrypted BLOB); CREATE TABLE masked_credit_cards (id TEXT); INSERT INTO masked_credit_cards VALUES ('1')");
  cards.prepare("INSERT INTO credit_cards VALUES ('Ann Example', 'Trips', 3, 2031, ?)").run(seal("4111111111111111"));
  cards.close();
}

let b, setup, took = [], fail = false, slow = 0;
before(async () => {
  setup = createServer((req, res) => {
    if (req.method !== "POST") return res.setHeader("content-type", "text/html; charset=utf-8").end(SETUP);
    let body = "";
    req.on("data", (d) => { body += d; }).on("end", () => { took.push(JSON.parse(body)); setTimeout(() => res.end(JSON.stringify({ fail })), slow); });
  });
  await new Promise((r) => setup.listen(0, "127.0.0.1", r));
  const place = `http://127.0.0.1:${setup.address().port}/`;
  const swap = (file, ...pairs) => writeFileSync(file, pairs.reduce((text, [from, to]) => { assert.ok(text.includes(from), from); return text.replace(from, to); }, readFileSync(file, "utf8")));
  b = await start({
    answer: () => "<!doctype html><title>Site</title>",
    prepare: (folder) => {
      swap(join(folder, "lib/film/browsers.js"), ['"chrome://setup/"', JSON.stringify(place)], ["/^chrome:\\/\\/setup\\/?#", "/^http:[^#]*#"]);
      swap(join(folder, "background.js"), ["/^chrome:\\/\\/setup\\/?#fnq-(", "/#fnq-("]);
    },
  });
  chrome(b.env.FNQ_TEST_DIR);
});
after(async () => { setup?.close(); await b?.stop(); });

const picture = async (page, name) => { if (LOOK) { await page.waitForTimeout(900); await page.screenshot({ path: join(LOOK, `${name}.png`) }); } };
const msg = (page, key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const says = async (page, key) => { const text = await msg(page, key); await until(async () => (await page.locator("#words h1").textContent()) === text, key); };
const next = (page) => page.locator("#go.on").click();
const button = async (page, key, ...values) => page.locator("#move").getByRole("button", { name: await msg(page, key, ...values), exact: true });
const press = async (page, key, ...values) => (await button(page, key, ...values)).click();
/** Goes on with the keys until it is time to move in. */
async function toMove(page) {
  for (let scene = 0; scene < 5; scene++) {
    if (scene === 2) { await page.keyboard.down("Space"); await page.locator("#go.on").waitFor(); await page.keyboard.up("Space"); }
    else if (scene !== 1) { await page.keyboard.press("Enter"); await page.locator("#go.on").waitFor(); }
    await page.keyboard.press("Enter");
  }
  await says(page, "filmMove");
  await page.locator("#move .wide").waitFor();
}

test("where the browser has masks, somebody puts one on", async () => {
  const errors = [];
  const page = await b.context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  // Only FnQ's own engine says which mask a tab wears.
  await page.addInitScript(() => { const ask = globalThis.chrome?.tabs?.query.bind(chrome.tabs); if (ask) chrome.tabs.query = async (q) => (await ask(q)).map((tab) => ({ ...tab, fnqMask: "" })); });
  for (const by of ["mouse", "keys"]) {
    await page.goto(url("welcome.html"));
    for (let scene = 0; scene < 4; scene++) {
      if (scene === 2) { await page.keyboard.down("Space"); await page.locator("#go.on").waitFor(); await page.keyboard.up("Space"); }
      else if (scene !== 1) { await page.keyboard.press("Enter"); await page.locator("#go.on").waitFor(); }
      await page.keyboard.press("Enter");
    }
    await says(page, "filmWatched");
    assert.equal(await page.locator("#face").isVisible(), false);
    await page.keyboard.press("Enter");
    await says(page, "filmFace");
    assert.equal(await page.locator("#go").isVisible(), false, "first the mask");
    const before = await page.locator("#face dd").allTextContents();
    await picture(page, "4-face");
    if (by === "mouse") await page.locator("#wear").click(); else await page.keyboard.press("Enter");
    await says(page, "filmWorn");
    await until(async () => await page.locator("#face dd.new").count() === 4, "every line has turned");
    const after = await page.locator("#face dd").allTextContents();
    for (const [n, value] of before.entries()) assert.ok(value && after[n] && value !== after[n], `${value} ${after[n]}`);
    await picture(page, "4-mask");
    await next(page);
    await says(page, "filmMove");
  }
  assert.deepEqual(errors, []);
  await page.close();
});

test("the film is played by hand up to the browsers on this Mac", async () => {
  const errors = [];
  const page = await b.open(url("welcome.html"));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await says(page, "filmThrow");
  await page.waitForTimeout(500);
  await picture(page, "0-throw");
  assert.equal(await page.locator("#go").isVisible(), false, "first the star has to fly");
  await page.mouse.move(640, 320);
  await page.mouse.down();
  await page.mouse.move(520, 420, { steps: 5 });
  await picture(page, "0-pull");
  await page.mouse.up();
  await says(page, "filmThrown");
  await picture(page, "0-light");
  await next(page);
  await says(page, "filmSky");
  await page.mouse.move(700, 300, { steps: 4 });
  await page.waitForTimeout(700);
  await picture(page, "1-sky");
  await next(page);
  await says(page, "filmTabs");
  await picture(page, "2-tabs");
  await page.mouse.move(800, 600);
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#go").isVisible(), false, "a short press gathers nothing");
  await page.mouse.down();
  await says(page, "filmFolders");
  await page.mouse.up();
  await picture(page, "2-folders");
  await next(page);
  await says(page, "filmThought");
  await page.locator("#quote").click();
  await says(page, "filmKept");
  assert.equal(await page.locator("#board .note").count(), 3);
  assert.equal(await page.locator("#wire path").count(), 2);
  await page.waitForTimeout(600);
  await picture(page, "3-board");
  await next(page);
  await says(page, "filmWatched");
  const guarded = await msg(page, "filmGuarded");
  await page.waitForTimeout(900);
  await picture(page, "4-watched");
  // Around the page, as a hand does.
  for (let i = 0; i < 900 && await page.locator("#words h1").textContent() !== guarded; i++) await page.mouse.move(896 + Math.cos(i / 4) * 200, 352 + Math.sin(i / 4) * 230);
  await says(page, "filmGuarded");
  await picture(page, "4-guarded");
  await next(page);
  await says(page, "filmMove");
  await page.locator("#move .wide").waitFor();
  await picture(page, "5-move");
  for (const [width, height] of [[960, 600], [700, 760]]) {
    await page.setViewportSize({ width, height });
    await picture(page, `5-move-${width}`);
    const [words, move] = await Promise.all(["#words", "#move"].map((s) => page.locator(s).boundingBox()));
    assert.ok(move.y >= 0 && move.y + move.height <= height, "the choice fits into the window");
    assert.ok(await page.locator("#move").evaluate((m) => m.scrollHeight <= m.clientHeight + 1), `nothing is cut off at ${width}`);
    assert.ok(words.x + words.width <= move.x || move.y + move.height <= words.y, `the words are free at ${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const ann = await page.locator("#move [aria-pressed=true]").first().textContent();
  assert.equal(ann, "Chrome: Ann", "the browser with most in it comes first");
  assert.deepEqual(errors, []);
  await page.close();
});

test("bookmarks, passwords and cards move in, and the browser opens", async () => {
  took = []; fail = false;
  const page = await b.open(url("welcome.html"));
  await toMove(page);
  await press(page, "filmExtensions");
  await press(page, "filmExtensions");
  assert.equal(await (await button(page, "filmExtensions")).getAttribute("aria-pressed"), "true");
  await page.locator("#move").getByRole("button", { name: "DuckDuckGo" }).click();
  await press(page, "filmTake", "Chrome");
  await page.locator("#code span").first().waitFor();
  await picture(page, "5-code");
  assert.equal(existsSync(join(b.env.FNQ_TEST_DIR, "vault.fnq")), false, "no vault before the code is written down");
  await press(page, "back");
  await press(page, "filmTake", "Chrome");
  await press(page, "filmCodeKept");
  await says(page, "filmMoved");
  await picture(page, "5-moved");
  assert.deepEqual(await page.locator("#sum > div").allTextContents(), await Promise.all([["filmBookmarks", "filmDone"], ["filmHistory", "filmDone"], ["filmPasswords", "filmAdded", 2], ["filmCards", "filmAdded", 1], ["filmExtensions", "filmDone"]]
    .map(async ([kind, state, ...v]) => await msg(page, kind) + await msg(page, state, ...v))));
  assert.match(await page.locator("#move .hint").textContent(), /1/, "a card with only its last digits is mentioned");
  assert.deepEqual(took.map(({ n, ...task }) => task), [
    { profile: 7, what: { bookmarks: true, history: true, extensions: false }, search: "duckduckgo", last: false },
    { profile: 7, what: { bookmarks: false, history: false, extensions: true }, search: "duckduckgo", last: true },
  ]);
  const { items } = await b.host(page, "vault_list", { offset: 0 });
  assert.equal(items.length, 3);
  await until(() => !b.context.pages().some((p) => p.url().includes("#fnq-")), "the setup page is closed");
  await next(page);
  await says(page, "filmStar");
  await page.waitForTimeout(1500);
  await picture(page, "6-star");
  await next(page);
  await page.waitForTimeout(500);
  await picture(page, "6-away");
  await page.waitForURL(url("newtab.html"));
  await page.locator("#go textarea").fill("made up words");
  const asked = page.waitForRequest((r) => r.isNavigationRequest() && r.url().startsWith("https://"));
  await b.context.route("https://**", (route) => route.fulfill({ body: "ok" }));
  await page.keyboard.press("Enter");
  assert.equal((await asked).url(), "https://duckduckgo.com/?q=made+up+words");
  await page.close();
});

test("what fails is said and can be tried again", async () => {
  took = []; fail = true;
  const key = join(b.env.FNQ_TEST_DIR, "browser-passwords/Chrome Safe Storage");
  writeFileSync(key, "");
  const page = await b.open(url("welcome.html"));
  await toMove(page);
  await press(page, "filmExtensions");
  await press(page, "filmTake", "Chrome");
  await says(page, "filmAlmost");
  await picture(page, "5-almost");
  const bad = await page.locator("#sum .bad").allTextContents();
  assert.deepEqual(bad, [...Array(2).fill(await msg(page, "filmNoData", "Chrome")), ...Array(2).fill(await msg(page, "error_browser_key_denied"))]);
  fail = false;
  writeFileSync(key, "made-up");
  await page.locator("#sum button").first().click();
  await until(async () => await page.locator("#sum .bad").count() === 2, "the bookmarks came at the second try");
  await page.locator("#sum button").first().click();
  await says(page, "filmMoved");
  assert.equal(await page.locator("#sum .bad").count(), 0);
  await page.close();
});

test("passwords of Safari come from a file, which is deleted at the end", async () => {
  took = [];
  const file = join(b.env.FNQ_TEST_DIR, "pick.csv");
  writeFileSync(file, "Title,URL,Username,Password,Notes,OTPAuth\nFox,https://fox.test/,ann,made-up-3,,\n");
  const page = await b.open(url("welcome.html"));
  await toMove(page);
  await page.locator("#move").getByRole("button", { name: "Safari", exact: true }).click();
  await picture(page, "5-safari");
  await press(page, "filmTake", "Safari");
  await page.locator("#move ol").waitFor();
  await picture(page, "5-file");
  await press(page, "filmFilePick");
  await press(page, "deleteFile");
  await press(page, "filmFileEnough");
  await says(page, "filmMoved");
  assert.equal(existsSync(file), false);
  assert.equal(await page.locator("#sum > div").first().locator("span").textContent(), await msg(page, "filmAdded", 1));
  await page.close();
});

test("whoever starts fresh or skips the film is not held up", async () => {
  took = [];
  const page = await b.open(url("welcome.html"));
  await toMove(page);
  await press(page, "filmNowhere");
  await press(page, "engineYandex");
  await press(page, "filmFresh");
  await says(page, "filmMoved");
  assert.deepEqual(took.map(({ n, ...task }) => task), [{ search: "yandex", last: true }]);
  await page.close();
  const other = await b.open(url("welcome.html"));
  await other.locator("#skip").click();
  await other.waitForURL(url("newtab.html"));
  await other.close();
});

test("leaving in the middle of the move loses nothing", async () => {
  took = []; slow = 6000; // longer than a busy computer needs to open a tab
  const page = await b.open(url("welcome.html"));
  await toMove(page);
  for (const kind of ["filmPasswords", "filmCards"]) await press(page, kind); // these would ask for a code first
  await press(page, "filmTake", "Chrome");
  await until(() => took.length === 1, "the move has begun");
  await page.locator("#skip").click();
  await until(() => b.context.pages().some((p) => p.url() === url("newtab.html")), "the browser opens at once");
  assert.equal(took.length, 1);
  await until(() => page.isClosed(), "the film closes when everything is here");
  assert.deepEqual(took.map((task) => task.last), [false, true]);
  await until(() => !b.context.pages().some((p) => p.url().includes("#fnq-")), "the setup page is closed");
  slow = 0;
});

test("without the browser's help the passwords and cards still move in", async () => {
  const page = await b.open(url("newtab.html"));
  const names = await page.evaluate(async () => {
    const { merge } = await import("/lib/film/browsers.js");
    const chrome = { id: "chrome/Default", browser: "Google Chrome", profile: "Ann", logins: 5, cards: 0, masked: 0 };
    const two = [{ id: 1, name: "Google Chrome", profileName: "Same", folder: "Default", history: true, favorites: true, extensions: true }, { id: 2, name: "Google Chrome", profileName: "Same", folder: "Profile 1", history: true }];
    const show = (list) => list.map((s) => [s.name, s.takes, s.vault ?? null, s.profileId ?? null]);
    return {
      alone: show(merge([], [chrome])),
      folders: show(merge(two, [{ ...chrome, id: "chrome/Profile 1", logins: 9 }, chrome])),
      opera: show(merge([{ id: 3, name: "Opera", profileName: "Opera", folder: "com.operasoftware.Opera", favorites: true }], [{ ...chrome, id: "opera", browser: "Opera", logins: null }], false)),
      fox: show(merge([{ id: 4, name: "Mozilla Firefox", profileName: "x", folder: "x", favorites: true, history: true }], [])),
      nothing: show(merge([], [], false)),
    };
  });
  assert.deepEqual(names, {
    alone: [["Chrome", "p", "chrome/Default", null], ["Safari", "pc", null, null]],
    folders: [["Chrome: Same", "hp", "chrome/Profile 1", 2], ["Chrome: Same", "bhep", "chrome/Default", 1], ["Safari", "pc", null, null]],
    opera: [["Opera", "bp", "opera", 3]],
    fox: [["Firefox", "bhp", null, 4], ["Safari", "pc", null, null]],
    nothing: [],
  });
  await page.close();
});
