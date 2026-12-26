/** The offer to save or update a login after a sign-in. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { after, afterEach, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const wrap = (inner) => `<!doctype html><title>Site</title><style>input{width:240px;height:30px;margin:4px;display:block}</style>${inner}`;
const form = (inner, action, more = "") => wrap(`<form action="${action}" ${more}>${inner}<button id=go>Log in</button></form><a id=forgot href="/reset">Forgot password?</a>`);
const LOGIN = `<input name=user><input name=pass type=password>`;
const PAGES = {
  "/login": form(LOGIN, "/in"),
  "/wrong": form(LOGIN, "/wrong"),
  "/stays": form(LOGIN, "", `onsubmit="return false"`),
  // While the server thinks, the fields are disabled, hidden or taken out of the page. Then: "wrong password".
  "/slow": form(LOGIN, "", `onsubmit="const f = this; f.pass.disabled = true; setTimeout(() => { f.pass.disabled = false; }, 900); return false"`),
  "/spinner": form(LOGIN, "", `onsubmit="const f = this; f.style.display = 'none'; setTimeout(() => { f.style.display = ''; }, 900); return false"`),
  "/removed": form(LOGIN, "", `onsubmit="const p = this.pass, n = p.nextSibling; p.remove(); setTimeout(() => n.before(p), 1800); return false"`),
  "/hides": form(LOGIN, "", `onsubmit="this.style.display = 'none'; return false"`),
  "/modal": wrap(`<h1>inside</h1><form style="display:none">${LOGIN}</form>`),
  "/to-modal": form(LOGIN, "/modal"),
  "/pay": wrap(`<form action="/in"><input name=number autocomplete=cc-number><input name=exp autocomplete=cc-exp><input name=pass type=password autocomplete=cc-csc><button id=go>Pay</button></form>`),
  "/opens-stays": wrap(`<button id=open onclick="window.open('/stays', 'x', 'width=420,height=420')">Sign in</button>`),
  "/reset": form(`<input name=mail type=email>`, "/in"),
  "/spa": wrap(`<div>${LOGIN}<button id=go onclick="setTimeout(() => this.parentElement.remove(), 100)">Log in</button></div>`),
  "/step": form(LOGIN, "/code"),
  "/code": form(`<input name=c autocomplete=one-time-code>`, "/in"),
  "/change": form(`<input name=old type=password><input name=pass type=password>`, "", `onsubmit="return false"`),
  "/opens": wrap(`<button id=open onclick="window.open('/small', 'x', 'width=420,height=420')">Sign in</button>`),
  "/small": form(LOGIN, "/closes"),
  "/closes": wrap(`<script>setTimeout(() => window.close(), 200)</script>`),
};
let b, home, other, code;
before(async () => {
  b = await start({
    answer: (path) => (path.startsWith("/cross") ? form(LOGIN, `http://localhost:${path.split("?")[1]?.split("&")[0]}/in`) : PAGES[path.split("?")[0]] ?? wrap("<h1>inside</h1>")),
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      const file = `${ext}/lib/login.js`;
      let source = readFileSync(file, "utf8");
      for (const [from, to] of [["const FRESH = 3000", "const FRESH = 600"], ["const GONE = 1000", "const GONE = 300"], ["const JUDGE = 30_000", "const JUDGE = 4000"], ["const HIDDEN = 5000", "const HIDDEN = 1300"], ["const CLOSES = 5000", "const CLOSES = 700"], ["forget(tab, id)), ms)", "forget(tab, id)), globalThis.hold ?? ms)"]]) {
        assert.ok(source.includes(from), from);
        source = source.replace(from, to);
      }
      writeFileSync(file, source);
      appendFileSync(`${ext}/background.js`, `\nglobalThis.away = false;
        chrome.action.openPopup = async () => { throw new Error("Browser window has no toolbar."); };
        const realGet = chrome.windows.get.bind(chrome.windows);
        chrome.windows.get = async (...a) => { const w = await realGet(...a); return { ...w, focused: !away }; };`);
    },
  });
  home = await b.open(url("newtab.html"));
  other = b.base.replace("127.0.0.1", "localhost");
  await options(home, "login", flip);
  ({ code } = await b.host(home, "vault_prepare"));
  await b.host(home, "vault_confirm", { code });
});
after(() => b?.stop());
// What a failed test leaves open must not confuse the next one.
afterEach(async () => { for (const p of b.context.pages()) if (p !== home) await p.close().catch(() => {}); });

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const windows = () => b.context.pages().filter((p) => p.url().startsWith(url("login.html")));
const stay = (ms = 900) => new Promise((r) => setTimeout(r, ms));
const press = async (w, key, ...values) => w.getByRole("button", { name: await text(key, ...values), exact: true }).click();
const says = async (w, key, ...values) => w.getByText(await text(key, ...values)).first().waitFor();
const closed = () => until(() => windows().length === 0, "the window closes");
const items = async () => { await b.host(home, "vault_unlock"); const { items } = await b.host(home, "vault_list", { offset: 0 }); return Promise.all(items.filter((i) => !i.trashed).map(async (i) => (await b.host(home, "vault_get", { id: i.id })))); };
const logins = async () => (await items()).map((i) => [i.data.username, i.data.password, i.data.old.length]).sort();
const clear = async () => { for (const i of await items()) await b.host(home, "vault_trash", { id: i.id }); };
const save = async (username, password, site = b.base) => (await b.host(home, "vault_save", { title: `${username} title`, note: "", data: { kind: "login", sites: [site], username, password } })).id;
async function signIn(path, user, pass, page) {
  page ??= await b.open(path.startsWith("http") ? path : b.base + path);
  await page.locator("[name=pass]").waitFor();
  await stay(250);
  if (user) await page.locator("[name=user]").fill("");
  if (user) await page.locator("[name=user]").pressSequentially(user);
  await page.locator("[name=pass]").pressSequentially(pass);
  await page.click("#go");
  return page;
}
const offer = async () => { await until(() => windows().length === 1, "the offer opens"); return windows()[0]; };
const nothing = async (ms) => { await stay(ms); assert.equal(windows().length, 0); };
const tabOf = (page) => b.worker.evaluate(async (at) => (await chrome.tabs.query({})).find((x) => x.url === at).id, page.url());
const mark = async (page) => b.worker.evaluate(async (tabId) => [await chrome.action.getBadgeText({ tabId }), await chrome.action.getPopup({ tabId })], await tabOf(page));
const marked = async (page) => { const [sign, popup] = await mark(page); return sign !== "" && popup.includes("login.html"); };

test("a new login is saved, under a name that can be changed", async () => {
  let p = await signIn("/login", "ann", "one");
  let w = await offer();
  await says(w, "offerSave");
  await w.getByText(new URL(b.base).host).first().waitFor();
  assert.equal(await w.locator("input[name=username]").inputValue(), "ann");
  assert.ok(!(await w.content()).includes("one<") && !(await w.locator("body").innerText()).includes("one\n"));
  await w.locator("input[name=username]").fill("ann@x.com");
  await press(w, "save");
  await closed();
  assert.deepEqual(await logins(), [["ann@x.com", "one", 0]]);
  assert.equal(await marked(p), false);
  await p.close();
  p = await signIn("/login", "ann@x.com", "one");
  await nothing();
  await p.close();
});

test("another password is an update, and the old one is kept", async () => {
  const p = await signIn("/login", "ANN@x.com", "two");
  const w = await offer();
  await says(w, "offerUpdate");
  await press(w, "offerUpdateYes");
  await closed();
  assert.deepEqual(await logins(), [["ann@x.com", "two", 1]]);
  await p.close();
});

test("a typed name that is known asks before it replaces anything", async () => {
  const p = await signIn("/login", "bob", "three");
  const w = await offer();
  await w.locator("input[name=username]").fill("ann@x.com");
  await press(w, "save");
  await says(w, "offerExists", "ann@x.com");
  assert.deepEqual(await logins(), [["ann@x.com", "two", 1]]);
  await press(w, "offerUpdateYes");
  await closed();
  assert.deepEqual(await logins(), [["ann@x.com", "three", 2]]);
  await p.close();
});

test("a change form that stays, without a name", async () => {
  await save("bob", "x1");
  let p = await b.open(`${b.base}/change`);
  await p.locator("[name=old]").pressSequentially("x1");
  await signIn("/change", null, "x2", p);
  let w = await offer();
  await says(w, "offerPick");
  await says(w, "offerFresh");
  await w.locator("button.login", { hasText: "bob" }).click();
  await closed();
  assert.deepEqual(await logins(), [["ann@x.com", "three", 2], ["bob", "x2", 1]]);
  await p.close();
  p = await b.open(`${b.base}/change`);
  await p.locator("[name=old]").pressSequentially("x2");
  await signIn("/change", null, "x3", p);
  w = await offer();
  await press(w, "offerNew");
  await w.locator("input[name=username]").fill("cat");
  await press(w, "save");
  await closed();
  assert.equal((await logins()).length, 3);
  await p.close();
});

test("a locked vault: save, update and already saved", async () => {
  await clear();
  await save("bob", "old");
  for (const [user, pass, end] of [["ann", "one", "saved"], ["bob", "new", "update"], ["ann", "one", "same"]]) {
    await b.host(home, "vault_lock");
    const p = await signIn("/login", user, pass);
    const w = await offer();
    await says(w, "offerSave");
    await press(w, "save");
    if (end === "update") { await says(w, "offerUpdate"); await press(w, "offerUpdateYes"); }
    if (end === "same") await says(w, "offerSame");
    await closed();
    await p.close();
  }
  assert.deepEqual(await logins(), [["ann", "one", 0], ["bob", "new", 1]]);
});

test("a locked vault and no name: after unlocking it asks whose password it is", async () => {
  await clear();
  await save("bob", "x1");
  await b.host(home, "vault_lock");
  const p = await b.open(`${b.base}/change`);
  await p.locator("[name=old]").pressSequentially("x1");
  await signIn("/change", null, "x2", p);
  const w = await offer();
  await says(w, "offerSave");
  await press(w, "save");
  await says(w, "offerPick");
  await w.locator("button.login", { hasText: "bob" }).click();
  await closed();
  assert.deepEqual(await logins(), [["bob", "x2", 1]]);
  await p.close();
});

test("a wrong password is never offered", async () => {
  await clear();
  let p = await signIn("/wrong", "ann", "bad");
  await nothing();
  await p.click("#forgot");
  await nothing();
  await p.close();
  p = await signIn("/stays", "ann", "bad");
  await nothing(4500);
  await p.evaluate(() => document.forms[0].remove());
  await nothing();
  await p.close();
  // The right one after a wrong one.
  p = await signIn("/stays", "ann", "bad");
  await p.locator("[name=pass]").fill("");
  await p.evaluate(() => { document.forms[0].removeAttribute("onsubmit"); document.forms[0].action = "/in"; });
  await signIn("/stays", "ann", "good", p);
  await press(await offer(), "save");
  await closed();
  assert.deepEqual(await logins(), [["ann", "good", 0]]);
  await p.close();
});

test("a field that is only away for a while is no success", async () => {
  await clear();
  await save("ann", "good");
  for (const path of ["/slow", "/spinner"]) {
    const p = await signIn(path, "ann", "bad");
    await nothing(1800);
    await p.close();
  }
  // Away for so long that fnq has asked. It takes the question back.
  const p = await signIn("/removed", "ann", "bad");
  await says(await offer(), "offerUpdate");
  await closed();
  assert.equal(await marked(p), false);
  await p.close();
  assert.deepEqual(await logins(), [["ann", "good", 0]]);
});

test("a form that stays hidden is a success, and one hidden on the next page is no failure", async () => {
  await clear();
  for (const path of ["/hides", "/to-modal"]) {
    const p = await signIn(path, "ann", "one");
    await (await offer()).close();
    await p.close();
  }
});

test("a window that opens by itself takes no answer from the keyboard", async () => {
  await clear();
  const p = await signIn("/login", "ann", "one");
  const w = await offer();
  await says(w, "offerSave");
  await stay(700);
  await w.keyboard.type("secret ");
  await w.keyboard.press("Enter");
  await stay(400);
  assert.equal(windows().length, 1);
  assert.equal(await w.locator("input[name=username]").inputValue(), "ann");
  assert.deepEqual(await logins(), []);
  await p.close();
});

test("an answer counts only for the question that was on the screen", async () => {
  await clear();
  const id = await save("ann", "good");
  const p = await signIn("/login", "ann", "two");
  const w = await offer();
  await says(w, "offerUpdate");
  const tab = await tabOf(p);
  for (const message of [{ action: "login_keep", login: id, username: "ann" }, { action: "login_drop" }, { action: "login_never" }]) {
    assert.equal((await b.send(home, { ...message, tab, offer: "another" })).error.code, "offer_late");
  }
  assert.deepEqual(await logins(), [["ann", "good", 0]]);
  await press(w, "offerUpdateYes");
  await closed();
  assert.deepEqual(await logins(), [["ann", "two", 1]]);
  await p.close();
});

test("a card's security code is no password, and a login that fnq filled in is no news", async () => {
  await clear();
  let p = await signIn("/pay", null, "737");
  await nothing();
  await p.close();
  const id = await save("zed", "stored");
  p = await b.open(`${b.base}/login`);
  await stay(250);
  await p.locator("[name=user]").pressSequentially("zed");
  await p.locator("[name=pass]").pressSequentially("typed");
  assert.equal((await b.send(home, { action: "fill", tabId: await tabOf(p), id })).error, undefined);
  await b.host(home, "vault_lock");
  await p.click("#go");
  await nothing();
  await p.close();
});

test("a sign-in window that the person closes is no success", async () => {
  await clear();
  const p = await b.open(`${b.base}/opens-stays`);
  const [small] = await Promise.all([b.context.waitForEvent("page"), p.click("#open")]);
  await signIn("/stays", "ann", "bad", small);
  await stay(900);
  await small.close();
  await nothing();
  await p.close();
});

test("the recovery code can show that the login is already saved", async () => {
  await clear();
  await save("ann", "one");
  await b.host(home, "vault_lock");
  const p = await signIn("/login", "ann", "one");
  const w = await offer();
  await says(w, "offerSave");
  await b.host(home, "vault_unlock_code", { code });
  await says(w, "offerSame");
  await closed();
  assert.equal(await marked(p), false);
  await p.close();
});

test("pages that never reload, code steps, other sites and sign-in windows", async () => {
  await clear();
  let p = await signIn("/spa", "ann", "one");
  await (await offer()).close();
  await p.close();
  p = await signIn("/step", "ann", "one");
  await nothing(4500); // longer than the time to judge
  await p.locator("[name=c]").fill("123456");
  await p.click("#go");
  await (await offer()).close();
  await p.close();
  p = await signIn(`/cross?${new URL(b.base).port}`, "ann", "one");
  let w = await offer();
  assert.ok(p.url().startsWith(other));
  await w.getByText(new URL(b.base).host).first().waitFor();
  await w.close();
  await p.close();
  p = await b.open(`${b.base}/opens`);
  const [small] = await Promise.all([b.context.waitForEvent("page"), p.click("#open")]);
  await signIn("/small", "ann", "one", small);
  w = await offer();
  assert.ok(small.isClosed());
  assert.equal(new URL(w.url()).searchParams.get("tab"), String(await tabOf(p)));
  await press(w, "save");
  await closed();
  assert.deepEqual(await logins(), [["ann", "one", 0]]);
  await p.close();
});

test("no answer leaves a mark, and the answers end it", async () => {
  await clear();
  const p = await signIn("/login", "ann", "one");
  await (await offer()).close();
  await until(() => marked(p), "the mark stays");
  await p.goto(`${b.base}/elsewhere`);
  await nothing(); // by itself it opens once
  await until(() => marked(p), "also on the next page");
  const again = await b.open(url(`${(await mark(p))[1].split("/").pop()}`));
  await says(again, "offerSave");
  await press(again, "offerLater");
  await until(async () => !await marked(p), "Not now ends it");
  await signIn("/login", "ann", "one", (await p.goto(`${b.base}/login`), p));
  await press(await offer(), "offerNever");
  await closed();
  assert.equal(await marked(p), false);
  await signIn("/login", "ann", "one", (await p.goto(`${b.base}/login`), p));
  await nothing();
  await home.bringToFront();
  await home.locator("#options-open").click();
  await home.locator("#options [data-part=login]").getByRole("button", { name: await text("loginShowAgain", "127.0.0.1") }).click();
  await home.locator("#options").evaluate((d) => d.close());
  await signIn("/login", "ann", "one", (await p.goto(`${b.base}/login`), await p.bringToFront(), p));
  await (await offer()).close();
  assert.deepEqual(await logins(), []);
  await p.close();
});

test("it waits until the person is there", async () => {
  const p = await signIn("/login", "ann", "one");
  await home.bringToFront();
  await nothing(1200);
  assert.equal(await marked(p), true);
  await b.worker.evaluate(() => { away = true; });
  await p.bringToFront();
  await nothing();
  await b.worker.evaluate(() => { away = false; });
  await home.bringToFront();
  await p.bringToFront();
  await (await offer()).close();
  await p.close();
});

test("two browser windows, each with its own offer", async () => {
  const opened = b.context.waitForEvent("page");
  await b.worker.evaluate((u) => { chrome.windows.create({ url: u }); }, `${b.base}/login?second`);
  const second = await opened;
  const first = await signIn("/login", "ann", "one");
  let w = await offer();
  assert.equal(new URL(w.url()).searchParams.get("tab"), String(await tabOf(first)));
  await press(w, "offerLater");
  await closed();
  await second.bringToFront();
  await signIn("", "bob", "two", second);
  w = await offer();
  assert.equal(new URL(w.url()).searchParams.get("tab"), String(await tabOf(second)));
  assert.equal(await w.locator("input[name=username]").inputValue(), "bob");
  await press(w, "offerLater");
  await closed();
  await first.close();
  await second.close();
});

test("time, a stopped host and turning it off end an offer", async () => {
  await b.worker.evaluate(() => { globalThis.hold = 2500; });
  let p = await signIn("/login", "ann", "one");
  await (await offer()).close();
  await until(() => marked(p), "the mark");
  await until(async () => !await marked(p), "the mark goes with the time");
  await b.worker.evaluate(() => { globalThis.hold = undefined; });
  await p.close();

  p = await signIn("/login", "ann", "one");
  const w = await offer();
  await says(w, "offerSave");
  execFileSync("pkill", ["-f", `${b.tmp}/data/bin/fnq-host`]);
  await says(w, "offerLate");
  await until(async () => !await marked(p), "the mark goes with the host");
  await w.close();
  await p.close();

  p = await signIn("/login", "ann", "one");
  await (await offer()).close();
  await home.bringToFront();
  await options(home, "login", flip);
  await until(async () => !await marked(p), "the mark goes with the switch");
  await p.close();
});

test("the password is nowhere in what the extension stores", async () => {
  await options(home, "login", flip);
  const p = await signIn("/login", "ann", "SECRETPW");
  const w = await offer();
  await says(w, "offerSave");
  const stored = await b.worker.evaluate(async () => JSON.stringify([await chrome.storage.local.get(), await chrome.storage.session.get()]));
  assert.ok(!stored.includes("SECRETPW"));
  const look = await w.evaluate((tab) => chrome.runtime.sendMessage({ action: "login_look", tab, offer: true }), Number(new URL(w.url()).searchParams.get("tab")));
  assert.equal(look.ok.mode, "offer");
  assert.ok(!JSON.stringify(look).includes("SECRETPW"));
  await w.close();
  await p.close();
});

// The last one: the worker that the other tests talk to is gone after it.
test("a worker that starts anew forgets the offer without an error", async () => {
  const p = await signIn("/login", "ann", "one");
  const w = await offer();
  await says(w, "offerSave");
  const tab = await tabOf(p);
  const cdp = await home.context().newCDPSession(home);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await stay(500);
  await press(w, "save");
  await says(w, "offerLate");
  await until(() => home.evaluate(async (tabId) => await chrome.action.getBadgeText({ tabId }) === "" && await chrome.action.getPopup({ tabId }) === "", tab), "the mark goes");
});
