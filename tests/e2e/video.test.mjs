/** A video goes on in the browser's floating window when its tab is left. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { allow } from "../../tools/allow-video.mjs";
import { flip, options, start, until, url } from "./browser.mjs";

// The sound is there but far too low to hear: the browser floats only a video that it can hear.
const CLIP = readFileSync(join(import.meta.dirname, "media/clip.webm"));
const ALLOW = "https://*";
const video = (id, more = "") => `<video id="${id}" src="/clip.webm" width="320" loop ${more}></video>`;
const PAGES = {
  "/one": video("v"),
  "/two": `${video("small", 'style="width:80px"')}${video("big", 'style="width:600px" disablepictureinpicture')}`,
  "/own": `${video("v")}<script>navigator.mediaSession.setActionHandler("enterpictureinpicture", () => { document.title = "the site did it"; });</script>`,
};
let b, home, keys, site, secure;
before(async () => {
  keys = mkdtempSync(join(tmpdir(), "fnq-key-"));
  // The browser floats videos of https sites only.
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(keys, "key"), "-out", join(keys, "cert"), "-days", "2", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
  site = createServer({ key: readFileSync(join(keys, "key")), cert: readFileSync(join(keys, "cert")) }, (req, res) => {
    if (req.url !== "/clip.webm") return res.setHeader("content-type", "text/html").end(`<!doctype html><title>Video</title>${PAGES[req.url] ?? ""}`);
    const from = Number(/bytes=(\d+)/.exec(req.headers.range ?? "")?.[1] ?? 0);
    res.writeHead(206, { "content-type": "video/webm", "accept-ranges": "bytes", "content-range": `bytes ${from}-${CLIP.length - 1}/${CLIP.length}` }).end(CLIP.subarray(from));
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  secure = `https://127.0.0.1:${site.address().port}`;
  await begin();
});
async function begin(settings) {
  b = await start({
    answer: () => "<!doctype html><title>Other</title>",
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    ignore: ["--mute-audio"], settings,
    args: ["--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP www.youtube.com 127.0.0.1"],
  });
  home = await b.open(url("newtab.html"));
}
after(async () => { await b?.stop(); site?.close(); if (keys) rmSync(keys, { recursive: true, force: true }); });

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
const part = () => home.locator("#options [data-part=video]");
const state = async () => (await b.send(home, { action: "video" })).ok;
const floats = (page) => page.evaluate(() => document.pictureInPictureElement?.id ?? null);
const tab = (address) => home.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u), address);
const show = (address) => home.evaluate(async (u) => { await chrome.tabs.update((await chrome.tabs.query({})).find((x) => x.url === u).id, { active: true }); }, address);
/** The test driver tells every tab that it is in front. For Helium such a tab is never left, so this one hears the truth. */
const real = (page) => page._connection.toImpl(page).delegate._mainFrameSession._client.send("Emulation.setFocusEmulationEnabled", { enabled: false });
const address = (path) => (path.startsWith("https:") ? path : `${secure}${path}`);
/** Opens a page, plays its videos until the browser hears them, and goes to another tab. */
async function leave(path, ...ids) {
  const page = await b.open(address(path));
  await real(page);
  await page.evaluate((all) => Promise.all(all.map((id) => document.getElementById(id).play())), ids);
  await until(async () => (await tab(address(path))).audible, "the browser hears it");
  await show(url("newtab.html"));
  return page;
}
const stay = () => new Promise((r) => setTimeout(r, 1500));

test("nothing floats until it is turned on", async () => {
  const page = await leave("/one", "v");
  await stay();
  assert.equal(await floats(page), null);
  await page.close();
  await options(home, "video", flip);
  await until(async () => (await state()).on, "it is on");
});

test("fnq shows the one step that only a person can do, until a video has floated", async () => {
  await home.locator("#options-open").click();
  await part().getByText(ALLOW).waitFor();
  const [settings] = await Promise.all([b.context.waitForEvent("page"), part().getByRole("button", { name: await text("videoSettings") }).click()]);
  await until(() => settings.url().startsWith("chrome://settings/content/autoPictureInPicture"), "the settings open");
  await until(() => settings.evaluate(() => !!globalThis.chrome?.send), "the settings are ready");
  // What the button "Add" on that page does.
  await settings.evaluate((site) => chrome.send("setCategoryPermissionForPattern", [site, "", "auto-picture-in-picture", "allow", false]), ALLOW);
  const allowed = () => settings.evaluate(async () => (await (await import("chrome://resources/js/cr.js")).sendWithPromise("getExceptionList", "auto-picture-in-picture")).map((x) => `${x.origin} ${x.setting}`).join());
  await until(async () => (await allowed()) === `${ALLOW} allow`, "the settings know it");
  await settings.close();
  const page = await leave("/one", "v");
  await until(async () => (await floats(page)) === "v", "the video floats");
  assert.equal(await page.evaluate(() => document.getElementById("v").paused), false, "it goes on");
  await until(async () => (await part().getByText(ALLOW).count()) === 0, "the step is gone");
  await show(`${secure}/one`);
  await until(async () => (await floats(page)) === null, "back in the tab it is in its place again");
  assert.equal(await page.evaluate(() => document.getElementById("v").paused), false, "and still goes on");
  await page.close();
});

test("the largest playing video floats, even if the site forbids it", async () => {
  const page = await leave("/two", "small", "big");
  await until(async () => (await floats(page)) === "big", "the big one floats");
  await page.close();
});

test("a paused video stays where it is", async () => {
  const page = await leave("/two", "small");
  await until(async () => (await floats(page)) === "small", "the playing one floats");
  await page.close();
});

test("a site with a way of its own keeps it", async () => {
  const page = await leave("/own", "v");
  await until(async () => (await page.title()) === "the site did it", "the site was asked");
  assert.equal(await floats(page), null);
  await page.close();
});

test("turned off, it stops at once, on open pages too", async () => {
  const page = await b.open(`${secure}/one`);
  await real(page);
  await show(url("newtab.html"));
  await options(home, "video", flip);
  await until(async () => !(await state()).on, "it is off");
  await show(`${secure}/one`);
  await page.evaluate(() => document.getElementById("v").play());
  await until(async () => (await tab(`${secure}/one`)).audible, "the browser hears it");
  await show(url("newtab.html"));
  await stay();
  assert.equal(await floats(page), null);
});

test("sites that were allowed in the settings file float without that step, and others do not", async () => {
  await b.stop();
  const settings = {};
  assert.ok(allow(settings).includes("youtube.com"));
  assert.deepEqual(allow(settings), [], "nothing is added twice");
  await begin(settings);
  await options(home, "video", flip);
  const tube = await leave(`https://www.youtube.com:${site.address().port}/one`, "v");
  await until(async () => (await floats(tube)) === "v", "the video floats");
  await tube.close();
  const other = await leave("/one", "v");
  await stay();
  assert.equal(await floats(other), null);
});
