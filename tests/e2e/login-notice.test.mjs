/** What fnq takes for a sign-in, and what not. The tests listen to what a page reports. */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const wrap = (inner) => `<!doctype html><title>Site</title><style>input{width:240px;height:30px;margin:4px;display:block}</style>${inner}`;
const form = (inner, action = "/after") => wrap(`<form action="${action}">${inner}</form>`);
const LOGIN = `<input name=user><input name=pass type=password>`;
const three = ["old", "new", "again"].map((n) => `<input name=${n} type=password>`).join("");
const PAGES = {
  "/both": form(`${LOGIN}<button type=button id=eye onclick="this.form.pass.type='text'">Show password</button><a id=forgot href="/forgot">Forgot password?</a><button id=go>Log in</button>`),
  "/name": form(`<input name=user autocomplete=username><button id=go>Next</button>`),
  "/script": wrap(`<div>${LOGIN}<div role=button tabindex=0 id=go onclick="document.querySelector('[name=pass]').value='';history.pushState(0,'','/in');this.parentElement.remove()">Sign in</div></div>`),
  "/plain-button": wrap(`<div>${LOGIN}<button id=other>Help</button><a id=forgot href="#">Forgot password?</a></div>`),
  "/two": form(`<input name=old type=password><input name=new type=password><button id=go>Save</button>`),
  "/three": form(`${three}<button id=go>Save</button>`),
  "/new": form(`<input name=email type=email><input name=first><input name=new type=password autocomplete=new-password><input name=again type=password autocomplete=new-password><button id=go>Create</button>`),
  "/pin": form(`${LOGIN}<input name=c type=password maxlength=6 autocomplete=one-time-code><button id=go>Log in</button>`),
  "/card": form(`<input name=number autocomplete=cc-number><input name=exp><input name=cardCvv type=password><button id=go>Pay</button>`),
  "/blocked": form(`<input name=email type=email required><input name=new type=password autocomplete=new-password><button id=go>Create</button>`),
  "/leave": wrap(`<div>${LOGIN}<button id=go onclick="location.href='/after'">Log in</button></div>`),
  "/react": form(`${LOGIN}<button id=go>Log in</button><script>document.querySelector("[name=pass]").addEventListener("blur", (e) => { const n = e.target.cloneNode(); n.value = e.target.value; e.target.replaceWith(n); });</script>`),
};
let b, home;
before(async () => {
  b = await start({
    answer: (path) => PAGES[path.split("?")[0]] ?? wrap("done"),
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => appendFileSync(`${ext}/background.js`, `\nglobalThis.heard = []; chrome.runtime.onMessage.addListener((m, s) => { if (m.login) heard.push({ ...m, origin: s.origin }); });`),
  });
  home = await b.open(url("newtab.html"));
  await options(home, "login", flip);
});
after(() => b?.stop());

const stay = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const heard = () => b.worker.evaluate(() => globalThis.heard);
/** Opens a page, does something, and returns the logins and names that it reported. */
async function reports(path, act) {
  const page = await b.open(b.base + path);
  await until(async () => (await heard()).some((m) => m.login === "fields"), "the script is there");
  await stay(150);
  await b.worker.evaluate(() => { heard.length = 0; });
  await act(page);
  await stay();
  const said = (await heard()).filter((m) => m.login !== "fields");
  await page.close();
  for (const m of said) { assert.equal(m.origin, b.base); delete m.origin; }
  return said;
}
const type = async (page, fields) => { for (const [name, value] of Object.entries(fields)) await page.locator(`[name=${name}]`).pressSequentially(value); };
const sent = (username, password, fresh = false) => [{ login: "sent", username, password, fresh }];

test("a typed login, sent with the button or with Enter", async () => {
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "pw1" }); await p.click("#go"); }), sent("ann", "pw1"));
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "pw1" }); await p.keyboard.press("Enter"); }), sent("ann", "pw1"));
  assert.deepEqual(await reports("/name", async (p) => { await type(p, { user: "ann" }); await p.click("#go"); }), [{ login: "name", username: "ann" }]);
});

test("pasted text and a password made visible count too", async () => {
  assert.deepEqual(await reports("/both", async (p) => {
    await p.locator("[name=pass]").focus();
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Input.insertText", { text: "pasted" });
    await p.click("#eye");
    await p.click("#go");
  }), sent("", "pasted"));
});

test("pages without a form, and pages that leave at once", async () => {
  for (const path of ["/script", "/leave", "/react"]) {
    assert.deepEqual(await reports(path, async (p) => { await type(p, { user: "ann", pass: "pw1" }); await p.click("#go"); }), sent("ann", "pw1"), path);
  }
});

test("other clicks are no sign-in", async () => {
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "wrong" }); await p.click("#eye"); await p.click("#forgot"); }), []);
  assert.deepEqual(await reports("/plain-button", async (p) => { await type(p, { user: "ann", pass: "pw1" }); await p.click("#other"); await p.click("#forgot"); }), []);
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "wrong" }); await p.goto(`${b.base}/after`); }), []);
});

test("a card and a form that the browser holds back are no sign-in", async () => {
  assert.deepEqual(await reports("/card", async (p) => { await type(p, { number: "4242", exp: "12/29", cardCvv: "737" }); await p.click("#go"); }), []);
  assert.deepEqual(await reports("/blocked", async (p) => { await type(p, { email: "ann", new: "two" }); await p.click("#go"); await p.keyboard.press("Enter"); }), []);
  assert.deepEqual(await reports("/blocked", async (p) => { await type(p, { email: "ann@x.com", new: "two" }); await p.click("#go"); }), sent("ann@x.com", "two", true));
});

test("which of several passwords is the new one", async () => {
  const go = (fields) => async (p) => { await type(p, fields); await p.click("#go"); };
  assert.deepEqual(await reports("/two", go({ old: "one", new: "two" })), sent("", "two", true));
  assert.deepEqual(await reports("/three", go({ old: "one", new: "two", again: "two" })), sent("", "two", true));
  assert.deepEqual(await reports("/three", go({ old: "one", new: "two", again: "tow" })), []);
  assert.deepEqual(await reports("/new", go({ email: "ann@x.com", first: "Ann", new: "two", again: "two" })), sent("ann@x.com", "two", true));
  assert.deepEqual(await reports("/new", go({ email: "ann@x.com", first: "Ann", new: "two", again: "tow" })), []);
  assert.deepEqual(await reports("/pin", go({ user: "ann", pass: "pw1", c: "123456" })), sent("ann", "pw1"));
});

test("what fnq or a script wrote is not a typed password", async () => {
  const put = (page, name, value) => b.worker.evaluate(async ([at, n, v]) => {
    const { id } = (await chrome.tabs.query({})).find((x) => x.url === at);
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ["login-fields.js"] }); // as every real filling does
    await chrome.scripting.executeScript({ target: { tabId: id }, func: (n, v) => fnqFields.put(document.querySelector(`[name=${n}]`), v), args: [n, v] });
  }, [page.url(), name, value]);
  assert.deepEqual(await reports("/both", async (p) => { await put(p, "user", "ann"); await put(p, "pass", "stored"); await p.click("#go"); }), []);
  // Typed first, and then fnq filled in the right one.
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "typed" }); await put(p, "pass", "stored"); await p.click("#go"); }), []);
  assert.deepEqual(await reports("/both", async (p) => { await put(p, "user", "ann"); await put(p, "pass", "stored"); await p.locator("[name=pass]").press("End"); await p.keyboard.type("2"); await p.click("#go"); }), sent("ann", "stored2"));
  // An agent of the owner works with events that a script makes.
  assert.deepEqual(await reports("/both", (p) => p.evaluate(() => {
    const f = document.forms[0];
    f.pass.value = "agent"; f.pass.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#go").click();
  })), []);
  assert.deepEqual(await reports("/both", async (p) => { await type(p, { user: "ann", pass: "pw1" }); await p.evaluate(() => document.querySelector("#go").click()); }), []);
});
