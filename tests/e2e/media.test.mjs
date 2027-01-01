/** The player: films, songs and photos, from the file on the Mac to the card on the board. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { start, until, url } from "./browser.mjs";
import { dng, png } from "./samples.mjs";

const SAMPLES = join(resolve(import.meta.dirname, "../.."), "crates/fnq-media/tests/samples");
let b, home, windowId;
const said = []; // what the player writes down when a way fails
const problems = [];
const shots = process.env.FNQ_SHOTS; // a folder for pictures, for a person to look at
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); } };

/** Puts files where the system's window would find them: `{ name: sample or bytes }`. */
function put(folder, files) {
  const dir = join(b.tmp, "data", folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, from] of Object.entries(files)) if (typeof from === "string" && existsSync(join(SAMPLES, from))) copyFileSync(join(SAMPLES, from), join(dir, name)); else writeFileSync(join(dir, name), from);
  return dir;
}

before(async () => {
  b = await start({ answer: (path) => `<!doctype html><title>${path}</title><p>Text` });
  b.context.on("page", (p) => { p.on("console", (m) => { if (m.text().startsWith("fnq:")) said.push(m.text()); }); p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)); p.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(b.base)) problems.push(`request: ${r.url()}`); }); });
  home = await b.open(url("newtab.html"));
  windowId = await home.evaluate(async () => (await chrome.windows.getCurrent()).id);
});
afterEach(async (t) => {
  if (!t.passed && said.length) console.log(said.join("\n"));
  said.length = 0;
  if (!t.passed && shots) for (const [i, page] of b.context.pages().entries()) await page.screenshot({ path: join(shots, `failed-${t.name.slice(0, 24).replace(/\W+/g, "-")}-${i}.png`) }).catch(() => {});
  for (const page of b.context.pages()) if (page !== home && page.url().includes("media.html")) await page.close();
  if (home.url().includes("media.html")) await home.goto(url("newtab.html"));
});
after(() => b?.stop());

const text = (key, ...values) => home.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const pick = async (what) => (await b.host(home, "media_pick", { what, id: null })).added;
const entryOf = (id) => b.host(home, "media_get", { id });
/** Opens the player for an entry. */
async function play(id, more = "") {
  const page = await b.open(url(`media.html?id=${id}${more}`));
  await page.locator("body[data-ready]").waitFor();
  return page;
}
const now = (page) => page.evaluate(() => { const f = document.querySelector("#film"); return { time: f.currentTime, paused: f.paused, width: f.videoWidth, height: f.videoHeight, rate: f.playbackRate, ended: f.ended, way: document.body.dataset.way, length: Number(document.querySelector("#track").ariaValueMax) }; });
const runs = (page, from = 0.4) => until(async () => (await now(page)).time > from, "the film plays");
const near = (a, b2, by, what) => assert.ok(Math.abs(a - b2) <= by, `${what}: ${a}, not ${b2}`);
/** How different the dots of the film are. Black pictures with a good report are the usual trap. */
const colors = (page) => page.evaluate(() => {
  const film = document.querySelector("#film");
  const c = new OffscreenCanvas(32, 18).getContext("2d");
  c.drawImage(film, 0, 0, 32, 18);
  return new Set([...new Uint32Array(c.getImageData(0, 0, 32, 18).data.buffer)]).size;
});

test("a folder opens from the shelf, plays, and goes on where it stopped", async () => {
  const srt = "1\n00:00:00,500 --> 00:00:01,500\nПервая строка\n\n2\n00:00:03,000 --> 00:00:04,500\nSecond <i>line</i>\n";
  put("pick-folder", { "Part 2.mkv": "h264.mkv", "Part 1.mp4": "h264.mp4", "Part 1.ru.srt": srt, "Part 10.webm": "vp9.webm", "notes.txt": "no" });
  await home.locator("#media").click();
  await home.locator("#media-shelf").waitFor();
  const empty = await text("mediaShelfEmpty");
  await until(async () => (await home.locator("#media-shelf").innerText()).includes(empty), "the shelf says that it is empty");
  await home.locator('#media-shelf [data-do="open"]').click();
  await home.getByRole("menuitem", { name: await text("mediaOpenFolder") }).click();
  await home.locator("body[data-ready]").waitFor();
  await runs(home);
  assert.equal((await now(home)).way, "direct");
  assert.equal(await home.locator("#title").innerText(), "Test film", "the film's own name");
  if (await home.locator("#side").isHidden()) await home.keyboard.press("q");
  assert.deepEqual(await home.locator(".queue li button > span > span").allInnerTexts(), ["Test film", "Part 2", "Part 10"], "neighbours in the order of people");
  await shot(home, "film-queue");
  // The file beside it is taken by itself.
  await home.keyboard.press("k");
  await home.evaluate(async () => (await import("/media.js")).media.seek(3.2));
  await until(async () => (await home.locator("#words").innerText()).includes("Second line"), "subtitles from the file beside it");
  assert.equal(await home.locator("#words span").evaluateAll((all) => all.find((s) => s.textContent === "line")?.style.fontStyle), "italic");
  await shot(home, "film-subtitles");
  const { id } = await home.evaluate(async () => ({ id: new URL(location.href).searchParams.get("id") }));
  await home.keyboard.press("n");
  await until(async () => (await home.locator(".queue [aria-current=true] > span > span").innerText()) === "Test film" && !(await home.url()).includes(id), "the next file");
  near((await entryOf(id)).place, 3.2, 0.1, "the place is kept");
  await home.goto(url("newtab.html#media"));
  await home.locator(".play").first().waitFor();
  await shot(home, "shelf");
  assert.equal(await home.locator(`.play[data-id="${id}"]`).count(), 1);
  await home.locator("#media-shelf .play .open").first().waitFor();
  const page = await play(id);
  assert.ok((await now(page)).time < 3.3);
});

test("keys: seconds, single pictures, speed, a loop, marks", async () => {
  put("pick-media", { "keys.mkv": "h264.mkv" });
  const [{ id }] = await pick("files");
  const page = await play(id);
  await runs(page, 0.1);
  await page.keyboard.press("Space");
  await until(async () => (await now(page)).paused, "pause");
  await page.keyboard.press("5");
  await until(async () => Math.abs((await now(page)).time - 2.5) < 0.05, "the middle");
  const frame = () => page.evaluate(() => new Promise((r) => { const f = document.querySelector("#film"); f.requestVideoFrameCallback((_, m) => r(m.mediaTime)); f.currentTime += 1e-6; }));
  const first = Math.round(await frame() * 25);
  for (const [key, by] of [[".", 1], [".", 2], [".", 3], [",", 2], [",", 1]]) {
    await page.keyboard.press(key);
    await until(async () => Math.floor((await now(page)).time * 25 + 0.01) === first + by, `picture ${by}`);
  }
  await page.keyboard.press("Shift+>");
  assert.equal((await now(page)).rate, 1.25);
  assert.equal(await page.evaluate(() => document.querySelector("#film").preservesPitch), true);
  await page.keyboard.press("b");
  assert.equal((await entryOf(id)).marks.length, 1);
  // From 1 to 1.5 and round again.
  await page.evaluate(() => { document.querySelector("#film").currentTime = 1; });
  await page.keyboard.press("r");
  await page.evaluate(() => { document.querySelector("#film").currentTime = 1.5; });
  await page.keyboard.press("r");
  await page.keyboard.press("k");
  await page.waitForTimeout(1500);
  const { time, paused } = await now(page);
  assert.ok(!paused && time >= 0.95 && time < 1.7, `in the loop: ${time}`);
  await page.keyboard.press("r");
  await page.keyboard.press("?");
  await page.locator("#keys").waitFor();
  await shot(page, "keys");
  await page.keyboard.press("Escape");
  // On a Russian keyboard the same place does the same.
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "ь", code: "KeyM", bubbles: true })));
  assert.equal(await page.evaluate(() => document.querySelector("#film").muted), true);
});

test("chapters, embedded subtitles, the text beside the film, and previews", async () => {
  put("pick-media", { "film.mkv": "h264.mkv" });
  const [{ id }] = await pick("files");
  const page = await play(id, "&at=2.2");
  await page.keyboard.press("k");
  near((await now(page)).time, 2.2, 0.6, "the address leads to a second");
  await page.keyboard.press("c");
  await until(async () => (await page.locator("#words").innerText()).includes("Вторая"), "embedded subtitles");
  if (await page.locator("#side").isHidden()) await page.keyboard.press("q");
  await page.locator("#tab-text").click();
  assert.deepEqual(await page.locator("#text .lines span").allInnerTexts(), ["First line", "Вторая"]);
  await page.locator("#text input").fill("first");
  await page.locator("#text .lines button").click();
  await until(async () => Math.abs((await now(page)).time - 0.5) < 0.05, "a click on a line");
  await page.locator("#tab-places").click();
  assert.deepEqual(await page.locator("#chapters span").allInnerTexts(), ["One", "Two"]);
  await page.keyboard.press("]");
  await until(async () => Math.abs((await now(page)).time - 2) < 0.05, "the next chapter");
  const box = await page.locator("#track").boundingBox();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2);
  await page.locator("#peek canvas[data-drawn]").waitFor();
  const dots = await page.locator("#peek canvas").evaluate((c) => new Set([...new Uint32Array(c.getContext("2d").getImageData(0, 0, c.width, c.height).data.buffer)]).size);
  assert.ok(dots > 20, `a preview with ${dots} colors`);
  assert.equal(await page.locator("#peek small").innerText(), "Two");
  await shot(page, "film-preview");
  // A second kind of text, as a transcript would be.
  await page.evaluate(async () => { const { media } = await import("/media.js"); media.timed.add({ id: "words", title: "Transcript", lines: [{ from: 1, to: 2, text: "<b>said</b>" }, { from: 4, to: 5, text: "later" }] }); media.timed.show("words"); media.seek(4.2); });
  await page.locator("#tab-text").click();
  await until(async () => (await page.locator("#text [aria-current=true] span").innerText()) === "later", "the line that is said");
  assert.ok((await page.locator("#text .lines").innerText()).includes("<b>said</b>"), "text stays text");
});

test("a dropped file is found on the disk, or plays without a memory", async () => {
  const dir = put("drop", { "dropped.mp4": "h264.mp4" });
  const drop = (page, name, bytes, modified) => page.evaluate(([n, data, lastModified]) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.fromBase64(data)], n, { lastModified }));
    document.querySelector("#view").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  }, [name, bytes.toString("base64"), modified]);
  const bytes = readFileSync(join(dir, "dropped.mp4"));
  const page = await b.open(url("media.html"));
  await page.locator("#notice h2").waitFor();
  await shot(page, "player-empty");
  await drop(page, "dropped.mp4", bytes, Math.round(statSync(join(dir, "dropped.mp4")).mtimeMs));
  await page.locator("body[data-ready]").waitFor();
  assert.match(page.url(), /media\.html\?id=[0-9a-f]{32}$/);
  const loose = await b.open(url("media.html"));
  await loose.locator("#notice h2").waitFor();
  await drop(loose, "elsewhere.mp4", bytes, 1);
  await loose.locator("body[data-ready]").waitFor();
  await runs(loose);
  assert.ok(loose.url().endsWith("media.html"));
});

test("a film that has moved says so, and can be found again", async () => {
  const dir = put("pick-media", { "moved.mp4": "h264.mp4" });
  const [{ id }] = await pick("files");
  mkdirSync(join(b.tmp, "data/pick-again"), { recursive: true });
  renameSync(join(dir, "moved.mp4"), join(b.tmp, "data/pick-again/moved here.mp4"));
  const page = await b.open(url(`media.html?id=${id}`));
  await page.locator('[data-do="mediaLookFor"]').click();
  await page.locator("body[data-ready]").waitFor();
  await runs(page);
});

test("films that the browser does not know are repacked or decoded", async () => {
  const kinds = { "a.ts": "h264.ts", "b.avi": "h264.avi", "c.flv": "h264.flv", "d.mkv": "hevc.mkv", "e.avi": "xvid.avi", "f.mpg": "mpeg2.mpg", "g.mov": "prores.mov" };
  put("pick-media", kinds);
  for (const { id, title } of await pick("files")) {
    const page = await play(id);
    await runs(page, 0.4);
    const { way, width, length } = await now(page);
    assert.equal(way, "repack", title);
    assert.equal(width, 160, title);
    assert.ok(await colors(page) > 30, `${title} is not black`);
    near(length, title === "g" ? 1 : 5, 0.5, title);
    // Whether sound comes out can be seen only from its buffer.
    assert.ok(await page.evaluate(() => document.querySelector("#film").webkitAudioDecodedByteCount) > 0, `${title} sounds`);
    if (title !== "g") {
      await page.keyboard.press("k");
      await page.evaluate(() => { document.querySelector("#film").currentTime = 3.5; });
      await until(() => page.evaluate(() => { const f = document.querySelector("#film"); return !f.seeking && f.readyState >= 2; }), `${title} seeks`);
      await page.evaluate(() => { document.querySelector("#film").currentTime = 1; });
      await until(() => page.evaluate(() => { const f = document.querySelector("#film"); return !f.seeking && f.readyState >= 2; }), `${title} seeks back`);
      await page.keyboard.press("k");
      await until(async () => (await now(page)).ended, `${title} plays to its end`);
    }
    await page.close();
  }
});

test("what cannot be played is named", async () => {
  put("pick-media", { "old.wmv": "windows.wmv", "broken.mkv": Buffer.alloc(5000, 7) });
  const films = await pick("files");
  const old = await b.open(url(`media.html?id=${films.find((f) => f.title === "old").id}`));
  await old.locator('[data-do="mediaOnlySound"]').waitFor();
  assert.match(await old.locator("#notice h2").innerText(), /Windows Media/);
  await shot(old, "cannot");
  await old.locator('[data-do="mediaOnlySound"]').click();
  await runs(old);
  const broken = await b.open(url(`media.html?id=${films.find((f) => f.title === "broken").id}`));
  await until(async () => /./.test(await broken.locator("#notice h2").innerText().catch(() => "")), "an explanation");
});

test("photos: the folder, zoom, notes of the camera, pairs, and an edit that leaves the photo alone", async () => {
  // The graphics chip develops RAW pictures, and the computers of GitHub have none.
  const raws = process.env.CI ? {} : { "5.dng": dng(640, 480, [3000, 900, 400]) };
  const dir = put("pick-folder", { ...raws, "1.png": png(300, 200, [200, 40, 40]), "2.png": png(200, 300, [40, 160, 60]), "10.png": png(64, 64, [40, 60, 200]) });
  execFileSync("/usr/bin/sips", ["-s", "format", "heic", join(dir, "1.png"), "--out", join(dir, "3.heic")], { stdio: "ignore" });
  execFileSync("/usr/bin/sips", ["-s", "format", "tiff", join(dir, "2.png"), "--out", join(dir, "4.tiff")], { stdio: "ignore" });
  const hash = () => readdirSync(dir).filter((f) => /^\d+\.\w+$/.test(f)).sort().map((f) => createHash("sha256").update(readFileSync(join(dir, f))).digest("hex")).join();
  const before2 = hash();
  const [{ id, seen }] = await pick("folder");
  assert.equal(seen, "1.png");
  const page = await play(id, `&name=${seen}`);
  const dot = () => page.locator(".pane img").first().evaluate((i) => { const c = new OffscreenCanvas(1, 1).getContext("2d"); c.drawImage(i, 0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => Math.round(v / 40)); });
  const shows = (name) => until(async () => (await page.locator("#title").innerText()) === name && await page.locator('.pane[data-state="ready"]').count() > 0, name);
  await shows("1.png");
  assert.deepEqual(await dot(), [5, 1, 1]);
  await until(async () => await page.locator("#strip img").count() === 5 + Object.keys(raws).length, "all thumbnails");
  for (const name of ["2.png", "3.heic", "4.tiff", ...Object.keys(raws)]) { await page.keyboard.press("ArrowRight"); await shows(name); }
  const raw = await dot();
  if (raws["5.dng"]) assert.ok(raw[0] > raw[2] + 1, `a RAW picture is red: ${raw}`);
  await page.keyboard.press("ArrowRight");
  await shows("10.png");
  await page.keyboard.press("Home");
  await shows("1.png");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
  await shows("3.heic");
  const [r, g] = await dot();
  assert.ok(r >= 4 && g <= 2, "the HEIC has its colors");
  if (await page.locator("#side").isHidden()) await page.keyboard.press("i");
  await until(async () => (await page.locator("#notes").innerText()).includes("300 × 200"), "notes");
  await shot(page, "photo-notes");
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  assert.ok(await page.locator("#gallery.large").count());
  await page.keyboard.press("0");
  await page.keyboard.press("v");
  assert.equal(await page.locator(".pane").count(), 2);
  await shot(page, "photo-pair");
  await page.keyboard.press("v");
  await page.keyboard.press("e");
  await page.locator(".editor[data-drawn]").waitFor();
  await page.locator('[data-lever="saturation"]').fill("-1");
  await page.locator('[data-do="mediaCrop"]').click();
  await page.locator('[data-ratio="1:1"]').click();
  await shot(page, "photo-edit");
  await page.locator('#tools [data-do="save"]').click();
  const edited = await text("mediaEdited");
  await shows(`3 ${edited}.jpg`);
  assert.equal(hash(), before2, "the photos did not change");
  const made = execFileSync("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", join(dir, `3 ${edited}.jpg`)]).toString();
  assert.match(made, /pixelWidth: 200\s+pixelHeight: 200/);
  const [gr, gg, gb] = await dot();
  assert.ok(gr === gg && gg === gb, "grey");
  await page.keyboard.press("e");
  await page.locator(".editor[data-drawn]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".editor").waitFor({ state: "detached" });
});

test("songs: the wave, words, the queue without a gap, playlists", async () => {
  const lrc = "[ti:Tone]\n[00:00.20]First words\n[00:01.00]Second words\n";
  put("pick-media", { "01 a.mp3": "tone.mp3", "01 a.lrc": lrc, "02 b.aiff": "tone.aiff", "03 c.mp3": "tone.mp3" });
  const songs = (await pick("files"));
  const page = await play(songs[0].id);
  assert.equal(await page.locator("#song-title").innerText(), "Tone");
  assert.equal(await page.locator("#song-under").innerText(), "Nobody · Tones");
  await page.locator("#track.waved").waitFor();
  await until(async () => (await page.locator("#verses [aria-current=true]").innerText().catch(() => "")) === "Second words", "the words follow");
  await shot(page, "song");
  // The next one begins in the same stream of sound.
  const before2 = await page.evaluate(() => document.querySelector("#film").src);
  await until(async () => page.url().includes("id=") && !page.url().includes(songs[0].id), "the next song");
  assert.equal(await page.evaluate(() => document.querySelector("#film").src), before2, "without a gap");
  if (await page.locator("#side").isHidden()) await page.keyboard.press("q");
  await page.locator('[data-do="lists"]').click();
  await page.getByRole("menuitem", { name: await text("mediaListSave") }).click();
  await page.locator("#edit input").fill("Evening");
  await page.locator("#edit #save").click();
  await until(async () => (await b.host(home, "media_playlists", { offset: 0 })).lists.length === 1, "a playlist");
  assert.equal((await b.host(home, "media_playlists", { offset: 0 })).lists[0].items.length, 3);
  await page.locator("#sound").click();
  await page.locator('#card [data-value="bass"]').click();
  await shot(page, "equalizer");
  await page.keyboard.press("Escape");
});

test("two languages, a text with its own places, and the picture turned", async () => {
  put("pick-media", { "tracks.mkv": "tracks.mkv" });
  const [{ id }] = await pick("files");
  const page = await play(id);
  await page.keyboard.press("k");
  await page.keyboard.press("c");
  await page.locator('#words [data-row="top"]').getByText("Above").waitFor();
  await page.locator('#words [data-row="bottom"]').getByText("Below").waitFor();
  assert.equal(await page.locator('#words [data-row="bottom"] span').first().evaluate((s) => getComputedStyle(s).color), "rgb(255, 255, 0)");
  await page.keyboard.press("2");
  await page.keyboard.press("a");
  await until(async () => (await now(page)).way === "repack" && Math.abs((await now(page)).time - 1) < 0.1, "the other language, at the same second");
  await page.locator("#sub").click();
  assert.deepEqual(await page.locator("#card .picks").first().locator("button").evaluateAll((all) => all.map((x) => x.ariaChecked)), ["false", "true"]);
  await shot(page, "tracks");
  await page.keyboard.press("Escape");
  await page.keyboard.press("t");
  await until(async () => (await entryOf(id)).tune?.image?.turned === 90, "the turn is kept");
  assert.match(await page.locator("#film").evaluate((f) => f.style.transform), /rotate\(90deg\)/);
  await shot(page, "turned");
  await page.keyboard.press("f");
  await until(() => page.evaluate(() => Boolean(document.fullscreenElement)), "the full screen");
  await page.keyboard.press("f");
  await until(() => page.evaluate(() => !document.fullscreenElement), "and back");
  // Another time it is as it was left.
  await page.close();
  const again = await play(id);
  await until(async () => (await now(again)).way === "repack", "the language is remembered");
  assert.match(await again.locator("#film").evaluate((f) => f.style.transform), /rotate\(90deg\)/);
});

test("an audio book: chapters, the place, and sleep at the end of a chapter", async () => {
  put("pick-media", { "book.m4b": "book.m4b" });
  const [{ id }] = await pick("files");
  const page = await play(id);
  assert.equal(await page.locator("#song-title").innerText(), "A quiet book");
  near((await now(page)).length, 900, 1, "its length");
  if (await page.locator("#side").isHidden()) await page.keyboard.press("q");
  await page.locator("#tab-places").click();
  assert.deepEqual(await page.locator("#chapters span").allInnerTexts(), ["First", "Second", "Third"]);
  await page.keyboard.press("]");
  await until(async () => { const { time, paused } = await now(page); return !paused && time > 300.3 && time < 310; }, "the second chapter sounds");
  await shot(page, "audio-book");
  await page.locator("#speed").click();
  await page.locator('#card [data-value="chapter"]').click();
  await shot(page, "sleep");
  await page.keyboard.press("Escape");
  await page.evaluate(async () => { (await import("/media.js")).media.seek(598.5); });
  await until(async () => (await now(page)).paused, "it falls asleep");
  near((await now(page)).time, 600, 0.6, "at the end of the chapter");
  await until(async () => Math.abs((await entryOf(id)).place - 600) < 1, "the place is kept");
  await page.close();
  near((await now(await play(id))).time, 600, 2, "and it goes on there");
});

test("a frame goes to the board with the way back, and a film into a folder", async () => {
  put("pick-media", { "board.mp4": "h264.mp4" });
  const [{ id }] = await pick("files");
  const page = await play(id, "&at=2");
  await page.keyboard.press("k");
  await page.keyboard.press("d");
  let card;
  await until(async () => (card = (await b.host(home, "card_list", { folder: null, trashed: false, offset: 0 })).cards?.find((c) => c.source?.url.includes(id))), "a card");
  assert.equal(card.art.mime, "image/jpeg");
  assert.match(card.source.url, /&at=\d/);
  const folder = await b.host(home, "folder_create", { name: "Films", parent: null });
  await b.host(home, "item_add_media", { folder: folder.id, media: id });
  const board = await b.open(url("board.html"));
  const link = board.locator(".to-book").first();
  await link.waitFor();
  await shot(board, "board");
  await page.evaluate(() => { document.querySelector("#film").currentTime = 0; });
  await link.click();
  await until(async () => Math.abs((await now(page)).time - 2) < 0.7, "the way back");
  await board.close();
});

test("another page of fnq has the small player for what plays", async () => {
  put("pick-media", { "mini.mkv": "h264.mkv" });
  const [{ id }] = await pick("files");
  const page = await play(id);
  await runs(page, 0.2);
  await page.keyboard.press("r");
  const other = await b.open(url("newtab.html"));
  await other.locator("fnq-player").waitFor({ state: "attached" });
  const order = (mini, what) => other.evaluate(([m, w]) => chrome.runtime.sendMessage({ mini: m, what: w }), [mini, what]);
  await order("pause");
  await until(async () => (await now(page)).paused, "paused from the other page");
  const { ok } = await order("speed", 1.5);
  assert.deepEqual([ok.title, ok.media, ok.speed], ["Test film", true, 1.5]);
  await order("close");
  await other.locator("fnq-player").waitFor({ state: "detached" });
  await other.close();
});

test("a film does not stop itself, and one that begins makes the other stop", async () => {
  put("pick-media", { "one.mkv": "h264.mkv", "two.mkv": "h264.mkv" });
  const films = await pick("files");
  const first = await play(films[0].id);
  await runs(first, 0.2);
  await first.keyboard.press("k");
  await until(async () => (await now(first)).paused, "it stands");
  await first.evaluate(async () => { const f = document.querySelector("#film"); f.loop = true; await f.play(); });
  await first.waitForTimeout(700); // now the page has heard that it plays
  for (let i = 0; i < 5; i++) {
    await first.evaluate(() => { const f = document.querySelector("#film"); f.pause(); return f.play(); });
    await first.waitForTimeout(300);
    assert.equal((await now(first)).paused, false, `it goes on, ${i}`);
  }
  const second = await play(films[1].id);
  await second.evaluate(() => { const f = document.querySelector("#film"); f.loop = true; return f.play(); });
  await until(async () => (await now(first)).paused, "the first one makes room");
  await second.waitForTimeout(500);
  assert.equal((await now(second)).paused, false, "the second one goes on");
  await second.close();
});

test("nothing went wrong on any page", () => assert.deepEqual(problems, []));
