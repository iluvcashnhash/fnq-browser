/** Every rule that keeps a repeated step from doing harm. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { until } from "./browser.mjs";
import { begin, how, month, seen } from "./replay-site.mjs";

const dl = realpathSync(mkdtempSync(join(tmpdir(), "fnq-replay-dl-")));
const KEY = `sk-ant-api03-${"a1B2".repeat(8)}`;
let b, ours;
before(async () => { b = await begin({ dl }); ours = b.ours; });
after(async () => { await b?.stop(); rmSync(dl, { recursive: true, force: true }); });

const on = (kind, name, more = {}) => ({ kind, name, signs: {}, near: "", at: 0, of: 1, frame: null, path: "", ...more });
const click = (kind, name, more = {}, mark = null) => ({ do: "click", target: on(kind, name, more), mark, login: false });
const type = (name, text) => ({ do: "type", target: on("field", name), text, login: false });
const go = (path) => ({ do: "open", url: b.base + path });
const make = (steps, more = {}) => b.ask("replay_save", { recording: { id: null, rev: null, name: "Проба", sites: [b.base], steps, folder: "", schedule: null, ...more } });
const play = (id, answers = {}) => b.ask("replay_start", { id, answers });
const answer = async (yes) => { const { run } = await b.now(); await b.ask("replay_agree", { run: run.run, at: run.at, yes }); };
const record = async (path) => { const p = await b.open(b.base + path); const tab = await ours.evaluate(async (u) => (await chrome.tabs.query({ url: `${u.split("?")[0]}*` })).at(-1).id, b.base + path); await b.ask("replay_record", { tabId: tab }); return p; };
const draft = async () => (await b.now()).draft.steps;
const pages = async () => { for (const p of b.context.pages()) if (p !== ours && p.url().startsWith("http")) await p.close(); };

test("codes, cards and keys never get into a recording", async () => {
  const p = await record("/card");
  for (const [name, text] of [["Имя", "Анна"], ["Номер карты", "4111111111111111"], ["CVC", "987"], ["Заметка", KEY]]) { await p.getByLabel(name).click(); await p.keyboard.type(text); }
  await p.locator("[name=x1]").click();
  await p.keyboard.type("482913");
  await p.locator("#b").click();
  await until(async () => (await draft()).at(-1).do === "click", "the last step is there");
  const all = await draft();
  assert.deepEqual(all.map((s) => s.why ?? s.text ?? s.do), ["open", "Анна", "card", "secret", "code", "click"]);
  // A time in milliseconds can hold any three digits, so times do not count.
  const memory = JSON.stringify(await b.worker.evaluate(() => chrome.storage.session.get())).replace(/\b1\d{12}\b/g, "");
  for (const secret of ["41111111", "987", KEY, "482913"]) assert.ok(!memory.includes(secret), secret);
});

test("only a person counts, and a page has no way in", async () => {
  const p = b.context.pages().at(-1);
  const before = (await draft()).length;
  const tried = await p.evaluate(() => {
    document.querySelector("#b").click();
    document.querySelector("#b").dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const note = document.querySelector("[name=note]");
    note.value = "made up";
    note.dispatchEvent(new InputEvent("input", { bubbles: true }));
    postMessage({ replay: "step", step: { do: "click" } }, "*");
    const sign = document.querySelector("fnq-sign");
    return { sign: Boolean(sign), inside: sign?.shadowRoot ?? null, runtime: typeof globalThis.chrome?.runtime?.sendMessage };
  });
  assert.deepEqual(tried, { sign: true, inside: null, runtime: "undefined" });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal((await draft()).length, before);
});

test("pause, undo and discard", async () => {
  const p = b.context.pages().at(-1);
  const n = (await draft()).length;
  await b.ask("replay_pause", { on: true });
  await p.locator("#b").click();
  await b.ask("replay_pause", { on: false });
  assert.equal((await draft()).length, n);
  await p.locator("#b").click();
  await until(async () => (await draft()).length === n + 1, "recorded again");
  await b.ask("replay_undo");
  assert.equal((await draft()).length, n);
  await b.ask("replay_drop");
  assert.equal((await b.now()).draft, null);
  await until(() => p.evaluate(() => !document.querySelector("fnq-sign")), "the sign goes away");
  await pages();
});

test("a site that is not allowed yet is asked for, and nothing there is recorded", async () => {
  how.away = "";
  const p = await record("/jump");
  await p.goto(b.base.replace("127.0.0.1", "localhost"));
  await until(async () => (await b.now()).draft.asks, "fnq asks for the site");
  const d = (await b.now()).draft;
  assert.match(d.asks, /localhost/);
  assert.deepEqual(d.sites, [b.base]);
  await b.ask("replay_drop");
  await pages();
});

test("paying asks on every run, a no stops, and no mark can switch it off", async () => {
  const { id } = await make([go("/pay"), type("Сумма", "5"), click("button", "Оплатить", {}, "calm")]);
  for (const yes of [true, false, true]) {
    const before = seen.paid;
    await play(id);
    await b.phase("ask");
    assert.equal((await b.now()).run.why, "words");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(seen.paid, before);
    await answer(yes);
    const run = await b.over(id);
    assert.equal(run.result, yes ? "done" : "refused", JSON.stringify(run));
    await until(() => seen.paid === before + (yes ? 1 : 0), "paid only after a yes");
  }
  await pages();
});

test("a yes for one run does not count for another, and the page itself cannot give it", async () => {
  const { id } = await make([go("/pay"), click("button", "Оплатить")]);
  await play(id);
  await b.phase("ask");
  const { run } = await b.now();
  await b.ask("replay_agree", { run: "0".repeat(32), at: run.at, yes: true });
  await b.ask("replay_go", { run: run.run });
  const p = await b.place();
  await p.evaluate(() => { const s = document.querySelector("fnq-sign"); s.click(); s.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await b.now()).run.phase, "ask");
  await b.ask("replay_halt");
  assert.equal((await b.over(id)).result, "stopped");
  await pages();
});

test("the answer on fnq's page works only after a moment", async () => {
  const before = seen.paid;
  const { id } = await make([go("/pay"), click("button", "Оплатить")]);
  await play(id);
  await b.phase("ask");
  await ours.bringToFront();
  const yes = ours.locator(".live").getByRole("button", { name: await b.text("replayYes") });
  await yes.waitFor();
  await yes.click(); // waits until it can be pressed
  assert.equal((await b.over(id)).result, "done");
  await until(() => seen.paid === before + 1, "paid once");
  await pages();
});

test("a form with an unknown purpose asks unless the owner has cleared it, and a search does not", async () => {
  const steps = (mark) => [go("/form"), type("Тема", "Вопрос"), click("button", "Дальше", {}, mark)];
  const asks = await make(steps(null));
  await play(asks.id);
  await b.phase("ask");
  assert.equal((await b.now()).run.why, "form");
  await answer(false);
  await b.over(asks.id);
  const calm = await make(steps("calm"));
  await play(calm.id);
  assert.equal((await b.over(calm.id)).result, "done");
  const search = await make([go("/form"), type("Поиск", "счёт"), { do: "enter", target: on("field", "Поиск"), mark: null, login: false }]);
  await play(search.id);
  assert.equal((await b.over(search.id)).result, "done");
  assert.ok((await Promise.all(b.context.pages().map((p) => p.title()))).includes("Найдено счёт"));
  await pages();
});

test("lists and boxes are set, and a control without a name asks", async () => {
  const { id } = await make([go("/form"), { do: "check", target: on("checkbox", "Все"), on: true, mark: null }, { do: "choose", target: on("list", "Год"), text: "2026" }, click("button", "", { path: "body>div" })]);
  await play(id);
  await b.phase("ask");
  assert.equal((await b.now()).run.why, "place");
  const p = b.context.pages().at(-1);
  assert.deepEqual(await p.evaluate(() => [document.querySelector("#all").checked, document.querySelector("select").value]), [true, "2026"]);
  await b.ask("replay_halt");
  await pages();
});

test("what does not fit stops the run with a reason and a picture, and nothing similar is pressed", async () => {
  how.button = "Получить";
  const row = { signs: { id: "x" }, near: "{last_month|LLLL yyyy|ru}", of: 3 };
  const { id } = await make([go("/bills"), click("link", "Скачать", row)]);
  await play(id);
  let run = await b.over(id);
  assert.deepEqual([run.result, run.reason, run.step, run.shot], ["failed", "not_found", 1, true]);
  const { shot } = await b.ask("replay_shot", { run: run.id });
  assert.match(shot, /^data:image\/webp;base64,/);
  how.button = "Скачать";
  const vague = await make([go("/bills"), click("link", "Скачать")]);
  await play(vague.id);
  run = await b.over(vague.id);
  assert.deepEqual([run.result, run.reason], ["failed", "ambiguous"]);
  const gone = await make([go("/bills"), click("link", "Скачать", { ...row, near: "январь 1999" })]);
  await play(gone.id);
  assert.equal((await b.over(gone.id)).reason, "not_near");
  assert.ok(!seen.asked.some((path) => path.startsWith("/files/")));
  const before = seen.paid;
  const renamed = await make([go("/pay"), click("button", "Показать счёт", { signs: { id: "go" } })]);
  await play(renamed.id);
  run = await b.over(renamed.id);
  assert.deepEqual([run.reason, run.detail, seen.paid], ["renamed", "Показать счёт\nОплатить", before]);
  await pages();
});

test("a redirect to another site stops it", async () => {
  const { id } = await make([go("/jump"), click("button", "Показать")]);
  how.away = `${b.base.replace("127.0.0.1", "localhost")}/jump2`;
  await play(id);
  const run = await b.over(id);
  how.away = "";
  assert.deepEqual([run.result, run.reason], ["failed", "other_site"]);
  await pages();
});

test("a puzzle for people waits for the person", async () => {
  how.captcha = true;
  const { id } = await make([go("/bills"), click("link", "Скачать", { near: month(-1), of: 3 }), { do: "download", file: "bill-0.html", name: "", page: false }]);
  await play(id);
  await b.phase("person");
  assert.equal((await b.now()).run.why, "captcha");
  how.captcha = false;
  await b.ask("replay_go", { run: (await b.now()).run.run });
  assert.equal((await b.over(id)).result, "done");
  await pages();
});

test("signed out meanwhile, it calls the owner and begins anew", async () => {
  await b.context.clearCookies();
  const { id } = await make([go("/account"), click("link", "Счета"), { do: "wait", title: "Счета", tab: false }]);
  await play(id);
  await b.phase("person");
  assert.equal((await b.now()).run.why, "signin");
  const p = await b.place();
  await p.getByLabel("Пароль").fill("made-up-word");
  await p.getByRole("button", { name: "Войти" }).click();
  await p.waitForURL("**/account");
  await b.ask("replay_go", { run: (await b.now()).run.run });
  assert.equal((await b.over(id)).result, "done");
  await pages();
});

test("a question is asked at the start, and a secret answer is left to the person", async () => {
  const { id } = await make([go("/form"), type("Тема", "О {ask|Чём?}")]);
  await play(id);
  await b.phase("question");
  const ask = async (text) => b.ask("replay_answer", { run: (await b.now()).run.run, answers: { "Чём?": text } });
  await ask("погоде");
  assert.equal((await b.over(id)).result, "done");
  assert.equal(await b.context.pages().at(-1).locator("[name=topic]").inputValue(), "О погоде");
  await play(id);
  await b.phase("question");
  await ask(KEY);
  await b.phase("person");
  assert.equal((await b.now()).run.why, "secret");
  assert.ok(!(await b.context.pages().at(-1).locator("[name=topic]").inputValue()).includes("sk-ant"));
  await b.ask("replay_halt");
  await b.over(id);
  await pages();
});

test("no secret can be put into a recording by hand, and no foreign site", async () => {
  await assert.rejects(make([go("/form"), type("Тема", KEY)]), { code: "replay_secret" });
  await assert.rejects(make([go("/form"), { do: "open", url: "https://example.com/" }]), { code: "invalid" });
});

test("a missed schedule is made up for once, in a tab behind, and paying still asks", async () => {
  const at = { every: "day", on: 0, at: "00:00" };
  const quiet = await make([go("/form"), type("Тема", "сама")], { name: "Тихая", schedule: at });
  const front = await ours.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
  // Three days go by while the Mac sleeps.
  await b.worker.evaluate(() => { const real = Date.now.bind(Date); globalThis.realNow = real; Date.now = () => real() + 3 * 86_400_000; chrome.alarms.create("replay", { when: real() + 100 }); });
  const run = await b.over(quiet.id);
  assert.equal(run.result, "done", JSON.stringify(run));
  assert.ok(run.turn > 0);
  assert.equal(await ours.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id), front);
  await until(() => !b.context.pages().some((p) => p.url().startsWith("http")), "its tab is closed again");
  await b.worker.evaluate(() => chrome.alarms.create("replay", { when: realNow() + 100 }));
  await new Promise((r) => setTimeout(r, 1_500));
  assert.equal((await b.ask("replay_list")).find((r) => r.id === quiet.id).runs.length, 1);
  await b.ask("replay_remove", { id: quiet.id });

  const before = seen.paid;
  const pays = await make([go("/pay"), click("button", "Оплатить")], { name: "Платит", schedule: at });
  await b.worker.evaluate(() => { Date.now = () => realNow() + 6 * 86_400_000; chrome.alarms.create("replay", { when: realNow() + 100 }); });
  await b.phase("ask");
  assert.equal(seen.paid, before);
  assert.ok(await b.worker.evaluate(async () => "replay" in await chrome.notifications.getAll()));
  // Nobody comes for more than a day.
  await b.worker.evaluate(() => { Date.now = () => realNow() + 7.5 * 86_400_000; chrome.alarms.create("replay", { when: realNow() + 100 }); });
  await until(async () => (await b.ask("replay_list")).find((r) => r.id === pays.id).runs.some((r) => r.reason === "no_answer"), "it gives up");
  assert.equal(seen.paid, before);
  await b.ask("replay_remove", { id: pays.id });
  await until(async () => !(await b.now()).run, "nothing runs any more");
});

test("the page part knows the same controls and secret words as the tools for agents", () => {
  const read = (file) => readFileSync(join(import.meta.dirname, "../../extension", file), "utf8");
  const [ours, theirs] = [read("replay-signs.js"), read("lib/page-tools.js")];
  for (const part of [/const WORDS = (.+);/, /const ROLES = (.+);/, /const control = ([\s\S]+?);\n/]) assert.equal(part.exec(ours)[1].replace(/\s+/g, " "), part.exec(theirs)?.[1].replace(/\s+/g, " "), String(part));
});
