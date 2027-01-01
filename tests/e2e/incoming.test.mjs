/** Links that another program opens go to the folder of their site, or offer to be put into one. */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { onlyMac, start, until, url } from "./browser.mjs";

const problems = [];
let b, home, work, play, windowId;
/** Two sites of the test server: one by number, one by name. */
const named = () => b.base.replace("127.0.0.1", "localhost");
const routes = async () => (await b.host(home, "route_list")).routes;
/** The name of the folder that the tab of an address lies in, `""` outside every folder. */
const placeOf = (part) => b.worker.evaluate(async (part) => {
  const tab = (await chrome.tabs.query({})).find((t) => (t.pendingUrl || t.url).includes(part));
  if (!tab) return null;
  return tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE ? "" : (await chrome.tabGroups.get(tab.groupId)).title;
}, part);
/** A link from another program: the browser marks it as it does the ones that the system hands over. */
async function outside(address) {
  const session = await b.context.newCDPSession(home);
  await session.send("Target.createTarget", { url: address });
  await session.detach();
}
const pageOf = (part) => b.context.pages().find((p) => p.url().includes(part));
const goHome = () => b.send(home, { action: "go_home", windowId });
const rest = () => new Promise((r) => setTimeout(r, 1200));
const msg = (key, ...v) => home.evaluate(([k, a]) => chrome.i18n.getMessage(k, a), [key, v]);

before(async () => {
  b = await start({
    answer: (path) => `<!doctype html><title>Page ${path.slice(1)}</title><main>text</main>`,
    manifest: (m) => m.host_permissions.push("http://localhost/*"),
  });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(e.message)));
  home = await b.open(url("agents.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
  work = (await b.host(home, "folder_create", { name: "Work" })).id;
  play = (await b.host(home, "folder_create", { name: "Play" })).id;
  await b.host(home, "route_set", { site: "127.0.0.1", folder: work });
});
after(() => b?.stop());

test("a link from outside goes into the folder of its site", async () => {
  await b.send(home, { action: "switch", folder: play, windowId });
  await outside(`${b.base}/from-mail`);
  await until(async () => await placeOf("/from-mail") === "Work", "it lies in the folder of its site");
  await until(async () => b.worker.evaluate(async (id) => (await chrome.tabs.query({ active: true, windowId: id }))[0].url.includes("/from-mail"), windowId), "and is in front");
  assert.equal(await b.send(home, { action: "active", windowId }).then((r) => r.ok), work);
});

test("what the browser opens itself stays where it is", async () => {
  await goHome();
  const typed = await b.open(`${b.base}/typed`);
  await b.send(home, { action: "open_in", folder: play, windowId, urls: [`${b.base}/by-fnq`] });
  await rest();
  assert.equal(await placeOf("/typed"), "");
  assert.equal(await placeOf("/by-fnq"), "Play");
  await typed.close();
});

test("without a rule a sign offers a folder, and the choice can be remembered", async () => {
  await goHome();
  await outside(`${named()}/unknown`);
  await until(() => pageOf("/unknown"), "the link is open");
  const page = pageOf("/unknown");
  const sign = page.locator("#fnq-route");
  await sign.waitFor();
  const box = await sign.boundingBox();
  await page.mouse.click(box.x + 30, box.y + box.height / 2);
  await until(() => pageOf("route.html"), "a window of fnq asks which folder");
  const ask = pageOf("route.html");
  await ask.locator("input[name=always]").check();
  await ask.getByRole("button", { name: "Play" }).click();
  await until(async () => await placeOf("/unknown") === "Play", "the tab moves");
  await until(async () => (await routes()).some((r) => r.site === "localhost" && r.folder === play), "and the site is remembered");
  await until(() => ask.isClosed(), "the window goes");

  await goHome();
  await outside(`${named()}/again`);
  await until(async () => await placeOf("/again") === "Play", "the next one goes by itself");
  assert.equal(await pageOf("/again").locator("#fnq-route").count(), 0);
});

test("a shut folder asks, and a refusal leaves an ordinary tab", onlyMac, async () => {
  const confirm = join(b.env.FNQ_TEST_DIR, "confirm");
  await b.host(home, "lock_set", { id: work, on: true });
  await goHome();
  writeFileSync(confirm, "no");
  await outside(`${b.base}/refused`);
  await rest();
  assert.equal(await placeOf("/refused"), "");
  rmSync(confirm);
  await outside(`${b.base}/allowed`);
  await until(async () => await placeOf("/allowed") === "Work", "with a yes it goes in");
  await b.host(home, "lock_set", { id: work, on: false });
});

test("the sites of a folder are told and changed from its menu", async () => {
  await goHome();
  const page = await b.open(url("newtab.html"));
  const tile = page.locator("#spaces .tile", { has: page.locator("b", { hasText: "Work" }) });
  await tile.click({ button: "right" });
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: await msg("incomingSites"), exact: true }).click();
  const dialog = page.locator("#sites");
  await dialog.getByText("127.0.0.1").waitFor();
  await dialog.locator("input[name=site]").fill("https://www.github.com/some/page");
  await dialog.locator("input[name=site]").press("Enter");
  await dialog.getByText("github.com", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: await msg("incomingRemove", "127.0.0.1") }).click();
  await until(async () => JSON.stringify((await routes()).filter((r) => r.folder === work).map((r) => r.site)) === '["github.com"]', "one in, one out");
  await page.close();
  assert.deepEqual(problems, []);
});
