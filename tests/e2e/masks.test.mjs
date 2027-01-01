/**
 * Masks from the button to the tab, with a stand-in for the engine of FnQ and one for the program of the tunnels:
 * what is asked of them, and that no tab ever goes out past its server.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";

const LOOK = process.env.FNQ_LOOK;
const ID = "b831381d-6324-4d53-ad4f-8cda48b30811";
const LINK = `vless://${ID}@a.example:443?security=reality&pbk=PUB&sid=01&sni=site.example#Berlin%20server`;
/** Plays the engine: it opens an ordinary tab, and remembers mask and proxy. */
const ENGINE = `
const own = chrome.tabs, session = chrome.storage.session;
const [create, query, update] = [own.create, own.query, own.update].map((f) => f.bind(own));
const engine = async () => (await session.get("engine")).engine ?? { masks: {}, log: [] };
let line = Promise.resolve();
const change = (f) => (line = line.then(async () => { const e = await engine(); f(e); await session.set({ engine: e }); }));
own.create = async ({ fnqMask, ...rest }) => {
  if (!fnqMask) return create(rest);
  const mask = JSON.parse(fnqMask);
  if (mask.name === "refused") throw new Error("Wrong mask: name");
  const tab = await create(rest);
  await change((e) => { e.masks[tab.id] = mask; e.log.push(["open", mask.id, mask.proxy]); });
  return tab;
};
own.query = async (q) => { const { masks } = await engine(); return (await query(q)).map((tab) => ({ ...tab, fnqMask: masks[tab.id]?.id ?? "" })); };
own.update = async (id, props) => {
  if (!props || props.fnqProxy === undefined) return update(...(props ? [id, props] : [id]));
  await change((e) => { e.log.push(["proxy", e.masks[id].id, props.fnqProxy]); e.masks[id].proxy = props.fnqProxy; });
};
`;
const TUNNEL = `#!${process.execPath}
const { appendFileSync } = require("node:fs"), { createServer } = require("node:net"), { createInterface } = require("node:readline");
createInterface({ input: process.stdin }).once("line", (line) => {
  appendFileSync(__dirname + "/tunnel-log", process.pid + " " + line + "\\n");
  if (line.includes("broken.example")) { console.log('{"error":"no"}'); process.exit(1); }
  const server = createServer(() => {}).listen(0, "127.0.0.1", () => console.log(JSON.stringify({ port: server.address().port })));
});
process.stdin.on("end", () => process.exit(0));
`;

let b, home;
const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const engine = () => home.evaluate(() => chrome.storage.session.get("engine").then((a) => a.engine ?? { masks: {}, log: [] }));
const kept = () => home.evaluate(() => chrome.storage.local.get("masks").then((a) => a.masks));
const log = () => (existsSync(join(b.tmp, "data/tunnel-log")) ? readFileSync(join(b.tmp, "data/tunnel-log"), "utf8").trim().split("\n").map((l) => [Number(l.split(" ")[0]), JSON.parse(l.slice(l.indexOf(" ") + 1))]) : []);
const picture = async (name) => { if (LOOK) { await home.waitForTimeout(500); await home.screenshot({ path: join(LOOK, `${name}.png`) }); } };
const card = () => home.locator("#privacy");
const button = (key, ...values) => text(key, ...values).then((name) => home.getByRole("button", { name, exact: true }));
/** The words of an element, each part by itself: joined, "New mask" and "What" would look like the name of a text. */
const words = (at) => at.evaluate((e) => [...e.querySelectorAll("*")].filter((n) => !n.children.length).map((n) => n.textContent).join(" | "));
const row = (name) => card().getByRole("radio", { name: new RegExp(`^${name}`) });
async function fresh() {
  home = await b.open(url("newtab.html"));
  await home.locator("#who").waitFor();
}
/** Types an address into the new tab. With a mask that tab goes, and the site opens in another one. */
async function type(path, masked = true) {
  const went = masked ? home.waitForEvent("close") : home.waitForURL(`**${path}`);
  await home.locator("#go textarea").fill(`${b.base}${path}`);
  await home.locator("#go textarea").press("Enter");
  await went;
  await fresh();
}

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Site</title>", prepare: (ext) => {
    const file = join(ext, "lib/mask/able.js");
    writeFileSync(file, `${ENGINE}\n${readFileSync(file, "utf8")}`);
  } });
  writeFileSync(join(b.tmp, "data/fnq-tunnel"), TUNNEL);
  chmodSync(join(b.tmp, "data/fnq-tunnel"), 0o755);
  await fresh();
});
after(async () => b?.stop());

test("at first a site opens as always", async () => {
  assert.equal(await home.locator("#who").textContent(), await text("maskNone"));
  await type("/plain", false);
  assert.deepEqual((await engine()).log, []);
});

test("a mask is chosen for one site, and then the choice is over", async () => {
  await home.locator("#who").click();
  assert.equal(await card().locator("[role=radio]").count(), 8, "as it is, at random, and six ready ones");
  assert.doesNotMatch(await words(card()), /null|undefined|mask[A-Z]|vpn[A-Z]/);
  const name = await card().locator("[role=radio] b").nth(2).textContent();
  await row(name).click();
  await until(async () => (await home.locator("#who").textContent()) === name, "the button names it");
  await picture("masks-card");
  await type("/masked");
  const { masks, log } = await engine();
  const [mask] = Object.values(masks);
  assert.deepEqual([mask.name, mask.proxy, mask.server, log.length], [name, null, undefined, 1]);
  assert.equal(mask.id, (await kept()).list[0].id);
  assert.equal((await kept()).chosen, null);
  await type("/plain", false);
  assert.equal((await engine()).log.length, 1);
});

test("another page of fnq can lead to the card", async () => {
  const shown = (page) => page.locator("#privacy:popover-open");
  await home.goto(url("newtab.html#privacy")); // the page is there already, and only the # changes
  await shown(home).waitFor();
  const page = await b.open(url("newtab.html#privacy"));
  await shown(page).waitFor();
  assert.equal(await page.locator("#who").getAttribute("aria-expanded"), "true");
  await page.reload();
  await page.locator("#who").waitFor();
  assert.equal(await shown(page).count(), 0, "a reload does not open it again");
  await page.close();
  await home.reload();
  await home.locator("#who").waitFor();
});

test("random people are somebody else every time, and the choice can stay", async () => {
  await home.locator("#who").click();
  await row(await text("maskRandom")).click();
  await card().getByRole("switch").click();
  await until(async () => (await kept()).stay, "it stays");
  await type("/one");
  await type("/two");
  const [one, two] = Object.values((await engine()).masks).slice(-2);
  assert.ok(one.id !== two.id && one.temporary && two.temporary);
  assert.equal(await home.locator("#who").textContent(), await text("maskRandom"));
});

test("a server is added from a link, kept secret, and carries the tab", async () => {
  await home.locator("#who").click();
  await (await button("vpnAdd")).click();
  await home.locator("#server textarea").fill("nonsense");
  await home.locator("#server .main").click();
  const link = await text("error_vpn_link");
  await until(async () => await home.locator("#server [role=alert]").textContent() === link, "it says what is wrong");
  await home.locator("#server textarea").fill(LINK);
  await picture("masks-server");
  await home.locator("#server .main").click();
  await home.locator("#server").waitFor({ state: "detached" });
  const { servers } = await b.host(home, "server_list");
  assert.deepEqual(servers.map(({ id: _, ...s }) => s), [{ name: "Berlin server", label: "VLESS Reality", open: false }]);
  const all = JSON.stringify(await home.evaluate(() => chrome.storage.local.get(null)));
  assert.ok(!all.includes(ID) && !all.includes("a.example"), "the browser's own storage has no keys");
  await type("/through");
  const mask = Object.values((await engine()).masks).at(-1);
  assert.match(mask.proxy, /^socks5:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(log().length, 1);
  assert.deepEqual(log()[0][1], { kind: "vless", host: "a.example", port: 443, user: ID, tls: { kind: "reality", name: "site.example", public_key: "PUB", short_id: "01" } });
  await type("/again");
  assert.equal(log().length, 1, "two tabs share one tunnel");
});

test("after a start of the browser its tabs are led again, whatever has woken the worker", async () => {
  const before = (await engine()).log.length, runs = log().length;
  // Shut down by hand, the worker starts anew with the next message, as it does in a new session.
  await home.evaluate(() => chrome.storage.session.remove("masksLed"));
  const cdp = await b.context.newCDPSession(home);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await until(async () => (await b.send(home, { action: "upload" }).catch(() => null))?.ok && (await engine()).log.length > before, "the tabs are told");
  await until(async () => (await engine()).log.slice(before).filter((l) => /^socks5:/.test(l[2])).length >= 2, "both have a way");
  assert.ok((await engine()).log.slice(before).every((l) => l[2] !== "none"));
  assert.ok(log().length >= runs);
});

test("when the tunnel ends, its tabs wait and then get a new one", async () => {
  const before = (await engine()).log.length, runs = log().length;
  process.kill(log().at(-1)[0], "SIGKILL");
  await until(() => log().length === runs + 1, "another tunnel runs");
  await until(async () => (await engine()).log.length >= before + 4, "both tabs know");
  const told = (await engine()).log.slice(before);
  for (const id of new Set(told.map((l) => l[1]))) {
    const mine = told.filter((l) => l[1] === id).map((l) => l[2]);
    assert.equal(mine[0], "wait");
    assert.match(mine.at(-1), /^socks5:/);
    assert.ok(!mine.includes("none"));
  }
});

test("a deleted or broken server never lets a tab out directly", async () => {
  const [{ id }] = (await b.host(home, "server_list")).servers;
  const before = (await engine()).log.length, tabs = (await b.context.pages()).length;
  await b.send(home, { action: "server_drop", id });
  assert.ok((await engine()).log.slice(before).every((l) => l[2] === "wait"));
  assert.equal((await b.send(home, { action: "mask_open", url: `${b.base}/x`, real: { dpr: 1, width: 1000, height: 800 } })).error.code, "vpn_gone");
  await b.send(home, { action: "server_put", text: LINK.replace("a.example", "broken.example") });
  const [other] = (await b.host(home, "server_list")).servers;
  await b.send(home, { action: "mask_server", server: other.id });
  assert.equal((await b.send(home, { action: "mask_open", url: `${b.base}/x`, real: { dpr: 1, width: 1000, height: 800 } })).error.code, "vpn_failed");
  assert.equal((await b.context.pages()).length, tabs, "no tab has opened");
});

test("an own mask: what does not fit is said, what is wrong is refused, and other data make another person", async () => {
  await b.send(home, { action: "mask_choose", id: null });
  await home.locator("#who").click();
  await card().locator("[data-key=add]").click();
  const form = home.locator("#mask-edit form"), field = (name) => form.locator(`[name=${name}]`);
  await field("name").fill("Mine");
  await form.locator("summary").click();
  await field("os").selectOption("linux");
  await field("renderer").fill("ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)");
  await until(async () => (await form.locator(".warn").textContent()).includes(await text("maskOdd_gpu")), "a hint");
  await picture("masks-edit");
  assert.doesNotMatch(await words(form), /null|undefined|mask[A-Z]/);
  await field("timezone").fill("Europe/Nowhere");
  await form.locator(".main").click();
  assert.equal(await home.locator("#mask-edit").count(), 1, "a wrong one is not saved");
  await field("timezone").fill("Europe/Berlin");
  await form.locator(".main").click();
  await home.locator("#mask-edit").waitFor({ state: "detached" });
  const mine = async () => (await kept()).list.find((m) => m.name.startsWith("Mine"));
  const first = await mine();
  assert.equal((await kept()).chosen, first.id);
  await b.send(home, { action: "mask_save", mask: { ...first, name: "Mine too" } });
  assert.equal((await mine()).id, first.id, "a name changes nobody");
  await b.send(home, { action: "mask_save", mask: { ...first, cores: first.cores + 2 } });
  assert.notEqual((await mine()).id, first.id);
});

test("where the engine refuses, no tab opens and it is said", async () => {
  const list = (await kept()).list;
  await b.send(home, { action: "mask_save", mask: { ...list[1], name: "refused" } });
  const tabs = (await b.context.pages()).length;
  assert.ok((await b.send(home, { action: "mask_open", as: list[1].id, url: `${b.base}/x`, real: { dpr: 1, width: 1000, height: 800 } })).error);
  assert.equal((await b.context.pages()).length, tabs);
});
