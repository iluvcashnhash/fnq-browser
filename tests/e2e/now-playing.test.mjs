/** What is read aloud in "Now Playing" of the system, one sound at a time, and a small player that covers nothing. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";
import { epub, fb2 } from "./samples.mjs";

const CLIP = readFileSync(join(import.meta.dirname, "media/clip.webm")); // eight seconds, far too low to hear
const PAGES = { "/video": '<video src="/clip.webm" width="320" loop></video>', "/deep": '<x-player></x-player><script>document.querySelector("x-player").attachShadow({ mode: "closed" }).innerHTML = "<video src=/clip.webm loop></video>"; </script>' };
const shots = process.env.FNQ_SHOTS;
let b, home, web, base, fox, plain;
const problems = [];
const models = mkdtempSync(join(tmpdir(), "fnq-models-"));
for (const name of ["qwen-tokenizer-12hz-Q8_0", "qwen-talker-1.7b-customvoice-Q8_0", "qwen-talker-0.6b-customvoice-Q8_0"]) writeFileSync(join(models, `${name}.gguf`), `${name}.gguf\n`.padEnd(name.length + 6, "x"));
for (const name of ["plan.onnx", "words.json", "accent.onnx", "yo.onnx", "homographs.onnx", "sound.onnx"]) writeFileSync(join(models, `russian-${name}`), `russian-${name}\n`);

/** Stands in for the system: tells what the hidden page has given to it, and presses its buttons. */
const SYSTEM = `const buttons = {}; let place;
const session = MediaSession.prototype, { setActionHandler, setPositionState } = session;
session.setActionHandler = function (name, run) { buttons[name] = run; return setActionHandler.call(this, name, run); };
session.setPositionState = function (now) { place = now; return setPositionState.call(this, now); };
chrome.runtime.onMessage.addListener((m, s, respond) => {
  if (m.system === undefined) return;
  if (m.system) buttons[m.system]();
  const { metadata: d, playbackState } = navigator.mediaSession;
  respond({ title: d?.title, artist: d?.artist, album: d?.album, art: d?.artwork.map((a) => [a.sizes, a.type]), playbackState, endless: place?.duration === Infinity, buttons: Object.keys(buttons).filter((k) => buttons[k]) });
});`;

before(async () => {
  web = createServer((req, res) => {
    if (req.url !== "/clip.webm") return res.setHeader("content-type", "text/html").end(`<!doctype html><title>A clip</title>${PAGES[req.url] ?? ""}`);
    const from = Number(/bytes=(\d+)/.exec(req.headers.range ?? "")?.[1] ?? 0);
    res.writeHead(206, { "content-type": "video/webm", "accept-ranges": "bytes", "content-range": `bytes ${from}-${CLIP.length - 1}/${CLIP.length}` }).end(CLIP.subarray(from));
  });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${web.address().port}`;
  b = await start({
    answer: () => "<!doctype html><title>Other</title>",
    env: { FNQ_TEST_MODELS: pathToFileURL(models).href },
    manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; },
    // The browser calls a tab audible only when its sound is not muted.
    ignore: ["--mute-audio"],
    args: ["--autoplay-policy=no-user-gesture-required"],
    prepare: (ext) => {
      const change = (file, from, to) => { const code = readFileSync(join(ext, file), "utf8"); assert.ok(code.includes(from), `${file}: ${from}`); writeFileSync(join(ext, file), code.replace(from, to)); };
      change("mini.js", 'mode: "closed"', 'mode: "open"');
      // So the tones of the test voice are far too low to hear as well.
      change("stretch-worklet.js", "const count = this.#stretch.read(out);", "const count = this.#stretch.read(out); for (let i = 0; i < out.length; i++) out[i] *= 0.0005;");
      writeFileSync(join(ext, "test-system.js"), SYSTEM);
      change("offscreen.html", '<script src="offscreen.js">', '<script src="test-system.js"></script><script src="offscreen.js">');
    },
  });
  b.context.on("page", (p) => p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)));
  const dir = join(b.tmp, "data/pick-books");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "лиса.fb2"), fb2());
  writeFileSync(join(dir, "plain.epub"), epub({ "a.xhtml": `<html><body>${"<p>The harbour was quiet, and nobody was on the water that evening.</p>".repeat(20)}</body></html>` }));
  home = await b.open(url("newtab.html"));
  await b.host(home, "book_pick");
  const { books } = await b.host(home, "book_list", { offset: 0 });
  [fox, plain] = ["Лиса в городе", "The Quiet Harbour"].map((title) => books.find((x) => x.title === title).id);
  await order("download");
  await until(async () => (await b.host(home, "voice_status")).installed, "the voices are here");
});
after(async () => { await b?.stop(); web?.close(); rmSync(models, { recursive: true, force: true }); });

const order = async (what, more = {}) => { const a = await b.send(home, { action: "reading", order: what, ...more }); assert.equal(a.error, undefined, JSON.stringify(a.error)); return a.ok; };
const status = async () => (await order("state")).status;
const becomes = (what, why) => until(async () => (await status()) === what, why ?? what);
const listen = async (id, at) => { const a = await b.send(home, { action: "listen", id, at }); assert.equal(a.error, undefined, JSON.stringify(a.error)); };
const system = (press = "") => home.evaluate((p) => chrome.runtime.sendMessage({ system: p }), press);
const plate = (page) => page.evaluate(() => document.querySelector("fnq-player")?.shadowRoot.querySelector(".toggle").dataset.do);

/* ---------- the system ---------- */

test("the system gets the book with its chapter, its cover and its buttons", async () => {
  await listen(fox, [0, 0]);
  await becomes("playing");
  await until(async () => (await system()).art?.length === 1, "the cover");
  const now = await system();
  assert.equal(now.title, "Лиса в городе");
  const { book } = await order("state");
  assert.equal(now.artist, [book.chapter, `${Math.floor(book.done * 100)} %`].filter(Boolean).join(" · "));
  assert.equal(now.album, book.author);
  assert.match(now.art[0][0], /^\d+x\d+$/);
  assert.equal(now.playbackState, "playing");
  assert.equal(now.endless, true, "ten seconds of silence are not the length of the book");
  assert.deepEqual(now.buttons.sort(), ["nexttrack", "pause", "play", "previoustrack", "stop"]);
});

test("the browser itself keeps the book as something that can be played, also during a pause", async () => {
  const media = await b.open("chrome://media-internals/#audioFocus");
  const line = async () => { await media.reload(); await media.waitForTimeout(500); return media.evaluate(() => document.querySelector("#audio-focus-session-list, #audioFocus, audio-focus")?.innerText.replace(/\s+/g, " ") ?? ""); };
  await until(async () => /offscreen\.html.*Playing.*Controllable/.test(await line()), "it plays");
  await system("pause");
  await becomes("paused", "paused by the system");
  await until(async () => /offscreen\.html.*Paused.*Controllable/.test(await line()), "it is still there");
  await media.close();
});

test("the buttons of the system and those of the player do the same", async () => {
  await home.bringToFront();
  await order("pause");
  await until(async () => await plate(home) === "resume", "the player shows the pause");
  assert.equal((await system()).playbackState, "paused");
  await system("play");
  await becomes("playing");
  await until(async () => await plate(home) === "pause", "the player shows that it plays");
  await until(async () => (await order("state")).index >= 2, "some sentences later");
  const from = async () => { const { book } = await order("state"); return book.from[0] * 1e6 + book.from[1]; };
  await system("pause");
  await becomes("paused");
  const here = await from();
  await system("previoustrack");
  await until(async () => await from() < here, "a sentence back");
  await system("nexttrack");
  await until(async () => await from() === here, "and forward again");
  assert.equal(await status(), "paused", "both leave the pause as it is");
  await order("resume");
  await becomes("playing");
  assert.equal((await system()).playbackState, "playing");
});

test("a pause that outlives the service worker can be ended from the system", async () => {
  await system("pause");
  await becomes("paused");
  const settings = await b.open("chrome://serviceworker-internals/");
  await settings.evaluate(() => [...document.querySelectorAll("button")].filter((x) => /stop/i.test(x.className + x.textContent)).forEach((x) => x.click()));
  await settings.waitForTimeout(500);
  await settings.close();
  await system("play");
  await becomes("playing");
});

test("another book, a text and the end change what the system shows", async () => {
  await listen(plain, [0, 0]);
  await until(async () => (await system()).title === "The Quiet Harbour", "the other book");
  assert.deepEqual((await system()).art, [], "it has no cover, and not the one of the book before");
  // A text is no book, so its own words stay out of the list of the system.
  await b.open(`${base}/other`);
  await b.worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, url: "http://127.0.0.1/*" }); chrome.contextMenus.onClicked.dispatch({ menuItemId: "read-aloud", frameId: 0, selectionText: "Some words of a page that are read aloud for a while. ".repeat(6) }, tab); });
  const name = await home.evaluate(() => chrome.i18n.getMessage("readingAloud"));
  await until(async () => (await system()).title === name, "a text");
  assert.equal((await system()).artist, "");
  await order("close");
  await until(async () => { const now = await system(); return now.playbackState === "none" && now.title === undefined && !now.buttons.length; }, "nothing is left");
});

/* ---------- one sound at a time ---------- */

for (const path of ["/video", "/deep"]) test(`a video and a book give way to each other: ${path}`, async () => {
  const page = await b.open(`${base}${path}`);
  if (path === "/deep") await page.evaluate(() => { window.clip = null; const add = Element.prototype.attachShadow; const host = document.createElement("x-player"); const root = add.call(host, { mode: "closed" }); window.clip = document.createElement("video"); clip.src = "/clip.webm"; clip.loop = true; root.append(clip); document.body.append(host); });
  else await page.evaluate(() => { window.clip = document.querySelector("video"); });
  await listen(fox, [0, 0]);
  await becomes("playing");
  await page.evaluate(() => clip.play());
  await becomes("paused", "the video takes the voice's place");
  assert.equal(await page.evaluate(() => clip.paused), false, "and goes on");
  await order("resume");
  await until(() => page.evaluate(() => clip.paused), "the voice takes it back");
  await becomes("playing");
  await page.waitForTimeout(3000);
  assert.equal(await status(), "playing", "the end of the video does not pause the voice");
  // What cannot be heard disturbs nobody.
  await page.evaluate(() => { clip.muted = true; return clip.play(); });
  await page.waitForTimeout(1500);
  assert.equal(await status(), "playing");
  await order("pause");
  await order("resume");
  await becomes("playing");
  assert.equal(await page.evaluate(() => clip.paused), false, "a silent video may go on");
  await page.close();
});

test("a short signal does not stop the voice, and music without a player does", async () => {
  const page = await b.open(`${base}/other`);
  const tone = (seconds) => page.evaluate((s) => { const c = new AudioContext(), o = new OscillatorNode(c), g = new GainNode(c, { gain: 0.0005 }); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + s); }, seconds);
  await becomes("playing");
  await tone(0.6);
  await page.waitForTimeout(5500);
  assert.equal(await status(), "playing", "a signal");
  await tone(12);
  await becomes("paused", "music");
  await page.close();
});

test("a call takes the voice's place, and the voice never stops a call", async () => {
  await order("resume");
  await becomes("playing");
  const page = await b.open(`${base}/other`);
  await page.evaluate(() => {
    const c = new AudioContext(), o = new OscillatorNode(c), g = new GainNode(c, { gain: 0.0005 }), out = c.createMediaStreamDestination();
    o.connect(g).connect(out);
    o.start();
    window.call = Object.assign(document.createElement("audio"), { srcObject: out.stream });
    document.body.append(call);
    return call.play();
  });
  await becomes("paused");
  await order("resume");
  await becomes("playing", "the person wants both");
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => call.paused), false);
  await page.close();
});

/* ---------- the place of the small player ---------- */

const SIZES = [[1440, 900], [1280, 720], [1100, 640], [820, 560], [640, 900], [500, 420]];
/** Everything that is clicked and that the player lies on. A board, a book's pages and the sky move under it. */
const covered = (page) => page.evaluate(() => {
  const box = document.querySelector("fnq-player").shadowRoot.querySelector(".box").getBoundingClientRect();
  const out = [];
  for (const node of document.querySelectorAll("a[href], button, input, select, textarea, summary, label, [role=button], [tabindex]:not([tabindex='-1'])")) {
    if (node.closest("#view, #stage > canvas") || !node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    let { left, top, right, bottom } = node.getBoundingClientRect();
    for (let p = node.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflow !== "visible") { const r = p.getBoundingClientRect(); [left, top, right, bottom] = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)]; }
    if (Math.min(right, box.right) - Math.max(left, box.left) > 0 && Math.min(bottom, box.bottom) - Math.max(top, box.top) > 0) out.push(node.id || node.title || node.ariaLabel || node.textContent.trim().slice(0, 20) || node.tagName);
  }
  if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) out.push("the edge of the window");
  return { out, box: [box.left, box.top, box.width, box.height].map(Math.round), tiny: box.width < 100 };
});

test("the small player lies on nothing that is clicked, on every page and in every corner", async () => {
  await b.send(home, { action: "mini_turn", on: false }); // the question is answered
  for (let i = 0; i < 9; i++) await b.host(home, "folder_create", { name: `Папка ${i}` });
  const { id: folder } = (await b.host(home, "folder_list"))[0];
  await order("pause");
  const bad = [];
  for (const address of ["newtab.html", `space.html?folder=${folder}`, "board.html", "flash.html", `book.html?id=${fox}`, "planetarium.html"]) {
    const page = await b.open(url(address));
    await page.locator("fnq-player").waitFor({ state: "attached" });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const corner of ["bl", "br", "tl", "tr"]) {
        await page.evaluate((c) => chrome.storage.local.set({ miniCorner: c }), corner);
        await page.waitForTimeout(260);
        const { out, box, tiny } = await covered(page);
        if (process.env.FNQ_PLACES) console.log(address.slice(0, 12), width, height, corner, box.join(), tiny ? "tiny" : "", out.join(" | "));
        if (out.length) bad.push(`${address} ${width}x${height} ${corner} ${box}: ${out}`);
        if (shots && corner === "bl") await page.screenshot({ path: join(shots, `place-${address.split(".")[0]}-${width}.png`) });
      }
    }
    await page.close();
  }
  assert.deepEqual(bad, []);
});

test("after scrolling, the player moves away from what came under it", async () => {
  await home.evaluate(() => chrome.storage.local.set({ miniCorner: "bl" }));
  await home.setViewportSize({ width: 1280, height: 620 });
  await home.bringToFront();
  for (const top of [150, 300, 5000]) {
    await home.evaluate((y) => scrollTo(0, y), top);
    await home.waitForTimeout(400);
    assert.deepEqual((await covered(home)).out, [], `at ${top}`);
  }
});

test("open, it stays inside the window, and closed it goes back", async () => {
  const box = home.locator("fnq-player .box");
  const before = await box.boundingBox();
  await box.hover();
  await until(async () => (await box.getAttribute("class")).includes("open"), "it opens");
  const large = await box.boundingBox();
  assert.ok(large.width > 250 && large.x >= 0 && large.y >= 0 && large.x + large.width <= 1280 && large.y + large.height <= 620, JSON.stringify(large));
  await home.mouse.move(640, 5);
  await until(async () => JSON.stringify(await box.boundingBox()) === JSON.stringify(before), "where it was");
});

test("no page of fnq had an error", () => assert.deepEqual(problems, []));
