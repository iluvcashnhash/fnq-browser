/** From the star through fnq's window to a filled form, and one-time codes. */
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const form = (inner, more = "") => `<!doctype html><title>Site</title><style>input{width:240px;height:30px;margin:4px;display:block}</style><form ${more}>${inner}</form>
<script>window.sent = 0; addEventListener("submit", (e) => { sent++; });</script>`;
const BOXES = [1, 2, 3, 4, 5, 6].map((n) => `<input name=d${n} maxlength=1>`).join("");
const PAGES = {
  "/both": form("<input name=user><input name=pass type=password><button>Log in</button>", "action=/after"),
  "/signin": form("<input name=user autocomplete=username><button>Next</button>", "action=/password"),
  "/news": `${form("<input name=news type=email><button>Subscribe</button>")}${form("<input name=user autocomplete=username><button>Next</button>")}`,
  "/code": form("<input name=code maxlength=6 placeholder='Verification code'>"),
  "/boxes": form(BOXES),
  "/marked": form("<input name=code autocomplete=one-time-code>"),
};
const page = (path) => PAGES[path.split("?")[0]] ?? (path.startsWith("/password") ? form("<input name=pass type=password><button>Log in</button>") : form("done"));
const KEY = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
let b, home, other;

const openShadow = (ext) => {
  const file = `${ext}/login-page.js`;
  writeFileSync(file, readFileSync(file, "utf8").replace('mode: "closed"', 'mode: "open"'));
};
before(async () => {
  b = await start({
    answer: page,
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      openShadow(ext);
      // Without a toolbar the window is an ordinary page, which a test can click in.
      appendFileSync(`${ext}/background.js`, `\nglobalThis.realPopup = chrome.action.openPopup.bind(chrome.action); globalThis.toolbar = false;
        chrome.action.openPopup = async (o) => { if (!toolbar) throw new Error("Browser window has no toolbar."); return realPopup(o); };
        `);
    },
  });
  home = await b.open(url("newtab.html"));
  other = b.base.replace("127.0.0.1", "localhost");
  await options(home, "login", flip);
  const { code } = await b.host(home, "vault_prepare");
  await b.host(home, "vault_confirm", { code });
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const save = async (sites, username, password, otp = "") => (await b.host(home, "vault_save", { title: `${username} title`, note: "", data: { kind: "login", sites, username, password, otp } })).id;
const star = (p) => p.locator("fnq-login").getByRole("button");
const windows = () => b.context.pages().filter((p) => p.url().startsWith(url("login.html")));
async function click(p) {
  await star(p).click();
  await until(() => windows().length === 1, "the window opens");
  return windows()[0];
}
const closed = () => until(() => windows().length === 0, "the window closes");
const row = (w, name) => w.locator("button.login", { hasText: name });
const values = (p, ...names) => p.evaluate((n) => n.map((x) => document.querySelector(`[name=${x}]`).value), names);
const stay = (ms = 500) => new Promise((r) => setTimeout(r, ms));

test("with an empty vault the window says so and leads there with the site", async () => {
  const p = await b.open(`${b.base}/both`);
  const w = await click(p);
  await w.getByText(await text("loginNone", new URL(b.base).host)).waitFor();
  await w.getByRole("button", { name: await text("loginAdd") }).click();
  await until(() => b.context.pages().some((x) => x.url().includes("vault.html")), "the vault opens");
  const vault = b.context.pages().find((x) => x.url().includes("vault.html"));
  await until(async () => await vault.locator("#item textarea[name=sites]").inputValue({ timeout: 500 }).catch(() => "") === b.base, "with the site filled in");
  await vault.close();
  await closed();
  await p.close();
});

let ann;
test("star, Touch ID, a click on the login, and the form is filled but not sent", async () => {
  ann = await save([b.base], "ann", "PW-ANN-1");
  await save([b.base], "bob", "PW-BOB-1");
  await save([other], "eve", "PW-EVE-1");
  await b.host(home, "vault_lock");
  const p = await b.open(`${b.base}/both`);
  const w = await click(p);
  await row(w, "ann").waitFor();
  assert.equal(await w.locator("button.login").count(), 2, "only this site's logins");
  await row(w, "ann").click();
  await closed();
  assert.deepEqual(await values(p, "user", "pass"), ["ann", "PW-ANN-1"]);
  assert.equal(await p.evaluate(() => sent), 0);
  assert.equal(new URL(p.url()).pathname, "/both");
  await p.close();
});

test("the name first, the password on the next page, and the chosen login first", async () => {
  const p = await b.open(`${b.base}/signin`);
  let w = await click(p);
  await row(w, "bob").click();
  await closed();
  assert.deepEqual(await values(p, "user"), ["bob"]);
  await p.getByRole("button", { name: "Next" }).click();
  await p.waitForURL(/password/);
  await star(p).waitFor();
  w = await click(p);
  await row(w, "bob").waitFor();
  assert.match(await w.locator("button.login").first().textContent(), /bob/);
  await row(w, "bob").click();
  await closed();
  assert.deepEqual(await values(p, "pass"), ["PW-BOB-1"]);
  await p.close();
});

test("the login goes into the field with the star, not into an earlier one", async () => {
  const p = await b.open(`${b.base}/news`);
  const w = await click(p);
  await row(w, "ann").click();
  await closed();
  await until(async () => (await values(p, "user"))[0] === "ann", "the name is filled in");
  assert.deepEqual(await values(p, "news"), [""]);
  await p.close();
});

test("a page that has moved on gets nothing", async () => {
  const p = await b.open(`${b.base}/both`);
  const w = await click(p);
  await row(w, "ann").waitFor();
  await p.goto(`${other}/both`);
  await closed();
  assert.deepEqual(await values(p, "user", "pass"), ["", ""]);
  await p.close();
});

test("one click writes the code after its login was filled in", async () => {
  await b.host(home, "vault_trash", { id: ann });
  const id = await save([b.base], "ann", "PW-ANN-2", KEY);
  for (const [path, fields] of [["/code", ["code"]], ["/boxes", ["d1", "d2", "d3", "d4", "d5", "d6"]]]) {
    const p = await b.open(`${b.base}${path}`);
    await stay();
    assert.equal(await star(p).count(), 0, "nothing was filled in this tab yet");
    await p.goto(`${b.base}/both`);
    await row(await click(p), "ann").click();
    await closed();
    await p.goto(b.base + path);
    await star(p).click();
    const { code } = await b.host(home, "vault_code", { id });
    await until(async () => (await values(p, ...fields)).join("") === code, `the code is in ${path}`);
    assert.equal(windows().length, 0);
    await p.goto(other + path);
    await stay();
    assert.equal(await star(p).count(), 0, "another site");
    await p.close();
  }
});

test("a marked code field opens the window with the logins that have codes", async () => {
  const p = await b.open(`${b.base}/marked`);
  const w = await click(p);
  await row(w, "ann").waitFor();
  assert.equal(await w.locator("button.login").count(), 1);
  await row(w, "ann").click();
  await closed();
  assert.match((await values(p, "code"))[0], /^\d{6}$/);
  await p.close();
});

test("after ten minutes the code needs the window again", async () => {
  const p = await b.open(`${b.base}/both`);
  await row(await click(p), "ann").click();
  await closed();
  await b.worker.evaluate(async () => {
    const { logins } = await chrome.storage.session.get("logins");
    for (const l of Object.values(logins)) if (l.used) l.used.at -= 10 * 60_000;
    await chrome.storage.session.set({ logins });
  });
  await p.goto(`${b.base}/code`);
  await stay();
  assert.equal(await star(p).count(), 0);
  await p.close();
});

test("what a page may know and ask for", async () => {
  const p = await b.open(`${b.base}/both`);
  await star(p).waitFor();
  const world = async (f, arg) => (await b.worker.evaluate(async ([src, a, at]) => {
    const [tab] = (await chrome.tabs.query({})).filter((x) => x.url === at);
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (m) => chrome.runtime.sendMessage(m).then((x) => x ?? "nothing", () => "nothing"), args: [a] });
    return r.result;
  }, [String(f), arg, p.url()]));
  for (const action of ["login_look", "login_unlock", "login_pick", "login_turn"]) assert.equal(await world(null, { action, tab: 1, id: ann, on: false }), "nothing", action);
  const said = JSON.stringify([await world(null, { login: "fields", password: true, code: false }), await world(null, { login: "star", what: "login" })]);
  assert.deepEqual(JSON.parse(said), [{ ok: { code: false } }, { ok: {} }]);
  await until(() => windows().length === 1, "the window");
  await windows()[0].close();
  await p.close();
});

test("an owner's agent never reads the fields that were filled in", async () => {
  const p = await b.open(`${b.base}/both`);
  await row(await click(p), "ann").click();
  await closed();
  const hidden = await b.worker.evaluate(async (at) => {
    const { id } = (await chrome.tabs.query({})).find((x) => x.url === at);
    const [r] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => [...document.querySelectorAll("input")].map((i) => globalThis.fnqHidden?.has(i) ?? false) });
    return r.result;
  }, p.url());
  assert.deepEqual(hidden, [true, true]); // what page-tools.js never reads
  await p.close();
});

test("at the toolbar it is the button's own popup, and the button gets its panel back", async () => {
  const p = await b.open(`${b.base}/both`);
  await b.worker.evaluate(() => { toolbar = true; });
  await star(p).click();
  const shown = () => b.worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).map((c) => c.documentUrl));
  await until(async () => (await shown()).some((u) => u.includes("login.html")), "the popup shows");
  await p.goto(`${b.base}/after`);
  await until(async () => (await shown()).length === 0, "and closes with the page");
  const left = await b.worker.evaluate(async (at) => chrome.action.getPopup({ tabId: (await chrome.tabs.query({})).find((x) => x.url === at).id }), p.url());
  assert.equal(left, "");
  await b.worker.evaluate(() => { toolbar = false; });
  await p.close();
});
