/** The star in login and code fields. Its elements are closed to the page, so the tests look at it from fnq's own copy. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { flip, options, start, until, url } from "./browser.mjs";

const form = (inner, more = "") => `<!doctype html><title>Site</title><meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'"><style>input{width:240px;height:30px;margin:4px;display:block}</style><form ${more}>${inner}</form>`;
const PAGES = {
  "/bare": "<!doctype html><title>Bare</title>",
  "/plain": form("<input name=q>"),
  "/both": form("<input name=user><input name=pass type=password><button>Go</button>"),
  "/marked": form("<input name=x autocomplete=username><button>Next</button>"),
  "/signin": form("<input name=email type=email><button>Next</button>"),
  "/account": form("<input name=email type=email><button>Log in</button>"),
  "/news": form("<input name=email type=email><button>Subscribe</button>"),
  "/signin-news": form("<input name=email type=email><button>Subscribe</button>"),
  "/register": form("<input name=email autocomplete=username><input name=p type=password autocomplete=new-password><button>Create</button>"),
  "/hidden": form(`<input name=a type=password style="opacity:0"><input name=b type=password style="position:absolute;left:-9999px"><input name=c type=password style="clip-path:inset(50%)">`),
  "/covered": `${form("<input name=pass type=password>")}<div style="position:fixed;inset:0;background:#fff;z-index:9">cover</div>`,
  "/code": form(`<input name=c autocomplete="one-time-code">`),
  "/late": form("<i>wait</i>"),
  "/eye": form(`<div style="position:relative;width:240px"><input name=pass type=password><button type=button id=eye style="position:absolute;right:4px;top:4px;width:28px;height:28px">o</button></div>`),
  "/shadow": `<!doctype html><title>Shadow</title><x-login></x-login><script>document.querySelector("x-login").attachShadow({ mode: "open" }).innerHTML = "<input type=password name=pass style='width:240px;height:30px'>";</script>`,
  "/modal": `<!doctype html><title>Modal</title><style>.off{display:none}input{width:240px;height:30px}</style><div id=m class=off><input name=pass type=password></div>`,
};
let b, home;
before(async () => {
  b = await start({
    answer: (path) => PAGES[path] ?? form(""),
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    prepare: (ext) => {
      const file = `${ext}/login-page.js`;
      const code = readFileSync(file, "utf8");
      assert.match(code, /mode: "closed"/);
      writeFileSync(file, code.replace('mode: "closed"', 'mode: "open"'));
    },
  });
  home = await b.open(url("newtab.html"));
});
after(() => b?.stop());

const star = (page) => page.locator("fnq-login").getByRole("button");
const stay = (ms = 500) => new Promise((r) => setTimeout(r, ms));
/** Whether the star stands inside this field. */
const standsIn = async (page, field) => {
  const [s, f] = [await star(page).boundingBox({ timeout: 300 }).catch(() => null), await page.locator(field).boundingBox()];
  return Boolean(s && f && s.x >= f.x && s.x + s.width <= f.x + f.width && s.y >= f.y - 1 && s.y + s.height <= f.y + f.height + 1);
};
const has = (page, field) => until(() => standsIn(page, field), `the star stands in ${field}`);
const none = async (page) => { await stay(); assert.equal(await star(page).count(), 0, page.url()); };
/** What reaches the service worker from a page. */
const heard = () => b.worker.evaluate(() => globalThis.heard ?? (globalThis.heard = [], chrome.runtime.onMessage.addListener((m) => { if (m.login) heard.push(m); }), heard));

test("no star before it is turned on, and then at once in open pages", async () => {
  const page = await b.open(`${b.base}/both`);
  await none(page);
  await options(home, "login", flip);
  await has(page, "[name=user]");
  await page.close();
});

test("the star goes where the person is", async () => {
  const page = await b.open(`${b.base}/both`);
  await page.locator("[name=pass]").focus();
  await has(page, "[name=pass]");
  await page.locator("[name=user]").focus();
  await has(page, "[name=user]");
  assert.equal(await page.locator("fnq-login").count(), 1);
  await page.close();
});

test("a name alone needs a sign that this is a sign-in", async () => {
  for (const path of ["/marked", "/signin", "/account"]) {
    const page = await b.open(b.base + path);
    await has(page, "input");
    await page.close();
  }
  for (const path of ["/plain", "/news", "/signin-news"]) {
    const page = await b.open(b.base + path);
    await none(page);
    await page.close();
  }
});

test("no star for a new password, nor in fields that cannot be seen", async () => {
  for (const path of ["/register", "/hidden", "/covered"]) {
    const page = await b.open(b.base + path);
    await none(page);
    await page.close();
  }
});

test("fields that come late, change or hide are followed", async () => {
  let page = await b.open(`${b.base}/late`);
  await none(page);
  await page.evaluate(() => { document.forms[0].replaceChildren(Object.assign(document.createElement("input"), { type: "password", name: "pass" })); });
  await has(page, "[name=pass]");
  await page.locator("[name=pass]").focus();
  await page.evaluate(() => { const old = document.querySelector("[name=pass]"); const n = old.cloneNode(); old.before(document.createElement("br"), n); old.remove(); n.focus(); });
  await has(page, "[name=pass]");
  await page.evaluate(() => document.querySelector("[name=pass]").remove());
  await until(async () => await star(page).count() === 0, "the star goes with its field");
  await page.close();
  page = await b.open(`${b.base}/modal`);
  await none(page);
  await page.evaluate(() => document.querySelector("#m").classList.remove("off"));
  await has(page, "[name=pass]");
  await page.close();
  page = await b.open(`${b.base}/shadow`);
  await has(page, "[name=pass]");
  await page.close();
});

test("the star leaves the site's own button alone", async () => {
  const page = await b.open(`${b.base}/eye`);
  await has(page, "[name=pass]");
  const [s, eye] = [await star(page).boundingBox(), await page.locator("#eye").boundingBox()];
  assert.ok(s.x + s.width <= eye.x, "side by side");
  await page.close();
});

test("only a real click counts, by mouse or keyboard", async () => {
  await heard();
  const page = await b.open(`${b.base}/both`);
  await has(page, "[name=user]");
  await page.evaluate(() => { const s = document.querySelector("fnq-login"); s.click(); s.shadowRoot.querySelector("button").click(); s.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true })); });
  await stay(300);
  const stars = async () => (await heard()).filter((m) => m.login === "star");
  assert.deepEqual(await stars(), []);
  await star(page).click();
  await until(async () => (await stars()).length === 1, "the click arrives");
  assert.deepEqual((await stars())[0], { login: "star", what: "login" });
  await page.locator("[name=pass]").focus();
  for (let i = 0; i < 4 && !await star(page).evaluate((n) => n.matches(":focus")); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await until(async () => (await stars()).length === 2, "the key arrives");
  await page.close();
});

/** The rules for fields without a browser full of stars: `fnqFields` in a bare page. */
const rules = readFileSync(new URL("../../extension/login-fields.js", import.meta.url), "utf8");
const inPage = async (html, what) => {
  const page = await b.open(`${b.base}/bare`);
  await page.setContent(form(html).replace(/<meta[^>]*>/, ""));
  await page.evaluate(rules);
  const found = await page.evaluate(what);
  await page.close();
  return found;
};
const codes = (html) => inPage(html, () => (fnqFields.code() ?? []).map((i) => i.name));

test("which fields take a code", async () => {
  const boxes = (name) => [1, 2, 3, 4, 5, 6].map((n) => `<input name=${name}${n} maxlength=1>`).join("");
  assert.deepEqual(await codes(`<input name=a><input name=c autocomplete="section-x one-time-code">`), ["c"]);
  assert.deepEqual(await codes(`<input name=verificationCode maxlength=6>`), ["verificationCode"]);
  assert.deepEqual(await codes(`<label>Код подтверждения <input name=c maxlength=6></label>`), ["c"]);
  assert.deepEqual(await codes(`<input name=totpPin type=tel>`), ["totpPin"]);
  assert.deepEqual(await codes(`<input name=c type=password maxlength=6 placeholder="Verification code">`), ["c"]);
  assert.deepEqual(await codes(boxes("d")), ["d1", "d2", "d3", "d4", "d5", "d6"]);
  for (const no of [`<input name=pin maxlength=4>`, `<input name=cvc maxlength=4>`, `<label>Security code <input name=c maxlength=4></label>`, `<input name=postcode maxlength=6>`,
    `<input name=promoCode maxlength=8>`, `<input name=code maxlength=6>`, `<input name=verification_code>`, `<input name=pass type=password>`,
    `<fieldset aria-label="Card PIN">${boxes("d")}</fieldset>`, `<input name=a maxlength=1><input name=b maxlength=1>`]) assert.deepEqual(await codes(no), [], no);
});

test("a code field is not taken for a password", async () => {
  const found = await inPage(`<input name=c type=password maxlength=6 autocomplete=one-time-code>`, () => fnqFields.login({ loose: true }));
  assert.equal(found, null);
});

test("watching a busy page costs little", async () => {
  const page = await b.open(`${b.base}/both`);
  await has(page, "[name=user]");
  await page.evaluate(() => {
    const box = document.body.appendChild(document.createElement("div"));
    globalThis.busy = setInterval(() => box.replaceChildren(...Array.from({ length: 2000 }, (_, i) => Object.assign(document.createElement("p"), { textContent: i }))), 100);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.start");
  await stay(3000);
  const { profile } = await cdp.send("Profiler.stop");
  const ours = new Set(profile.nodes.filter((n) => /login-(page|fields)\.js/.test(n.callFrame.url)).map((n) => n.id));
  const total = profile.samples.reduce((sum, id, i) => sum + (ours.has(id) ? profile.timeDeltas[i] : 0), 0) / 1000;
  assert.ok(total > 0, "the script is seen at work");
  assert.ok(total < 150, `${total.toFixed(1)} ms of 3000`);
  await page.close();
});

test("turning it off takes the stars away", async () => {
  const page = await b.open(`${b.base}/both`);
  await has(page, "[name=user]");
  await options(home, "login", flip);
  await until(async () => await star(page).count() === 0, "the star is gone");
  await page.close();
});
