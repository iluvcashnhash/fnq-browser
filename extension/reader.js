/** Runs in the hidden page: connects the reader to the speakers and, through the service worker, to the voice. */
import { Reader } from "./lib/reader.js";
import { Aloud } from "./lib/book/aloud.js";
import { NowPlaying } from "./lib/now-playing.js";
import { formulas } from "./lib/math/find.js";

let port, reader, aloud, sound;
let nextCall = 1;
const waiting = new Map();

function call(request) {
  return new Promise((resolve, reject) => {
    const id = nextCall++;
    waiting.set(id, { resolve, reject });
    port.postMessage({ call: id, request });
  });
}

const QUIET = 10_000;
/** The speakers. They open with the first text and rest when nothing has been played for a while. */
async function speakers() {
  const context = new AudioContext({ sampleRate: 24_000, latencyHint: "playback" });
  await context.audioWorklet.addModule("stretch-worklet.js");
  const node = new AudioWorkletNode(context, "stretch", { numberOfInputs: 0, outputChannelCount: [1] });
  node.connect(context.destination);
  node.port.onmessage = ({ data }) => reader.heard(data);
  let rest;
  return {
    push: (samples) => node.port.postMessage({ push: samples }),
    end: () => node.port.postMessage({ end: true }),
    clear: (round) => {
      node.port.postMessage({ clear: round, play: false });
      clearTimeout(rest);
      rest = setTimeout(() => context.suspend(), QUIET);
    },
    speed: (speed) => node.port.postMessage({ speed }),
    play: (play) => {
      clearTimeout(rest);
      node.port.postMessage({ play });
      if (play) context.resume(); else context.suspend();
    },
  };
}

function decode(text) {
  const bytes = Uint8Array.fromBase64?.(text) ?? Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: bytes.byteLength >> 1 }, (_, i) => view.getInt16(2 * i, true) / 32768);
}

/** `book` tells about the book that sounds. Parts that are fetched for it count as preparing. */
function state() {
  if (!aloud?.loading) return { ...reader.state, book: aloud?.about ?? null };
  return { ...reader.state, status: aloud.held ? "paused" : "preparing", error: null, count: 0, book: aloud.about };
}
let called = "fnq"; // the name of a text that is no book. This page has no words of its own.
const system = new NowPlaying({
  // The worker knows the settings. It may be asleep during a pause.
  press: (order) => { if (!port) connect(); port.postMessage({ press: order }); },
  cover: (id) => call({ op: "book_cover", id }),
  book: () => state().book,
  reading: () => called,
});
const tell = () => { aloud?.changed(); const now = state(); system.show(now); port?.postMessage({ state: now }); };

const COUNT_EVERY = 10_000;
let counted = Date.now();
/** Listening counts for the daily goal, wherever the book is. */
setInterval(() => {
  const now = Date.now();
  const since = counted;
  counted = now;
  // A longer time means that the Mac slept.
  if (reader?.status === "playing" && aloud.about && now - since < 3 * COUNT_EVERY) port?.postMessage({ listened: since, book: aloud.about.id });
}, COUNT_EVERY);

/** Formulas are read as words. What knows how is only loaded for a text that has one. */
let texts = 0;
const said = async (text) => (formulas(text).length ? (await import("./lib/math/words.js")).saidText(text) : text);

async function obey({ order, text, name, settings, book, at, what }) {
  if (name) called = name;
  if (!reader) {
    if (order !== "start" && order !== "book") return;
    sound ??= speakers().catch((e) => { sound = undefined; throw e; });
    const audio = await sound;
    reader ??= new Reader({
      audio, tell, now: () => performance.now(),
      say: (sentence) => call({ op: "voice_say", ...sentence }),
      silence: (tickets) => call({ op: "voice_stop", tickets }),
      measured: (power) => port?.postMessage({ power }),
    }, settings);
    aloud ??= new Aloud({ reader, tell, ask: call, now: () => Date.now(), later: (work, ms) => { const timer = setTimeout(work, ms); return () => clearTimeout(timer); } });
  }
  if (["start", "book", "stop"].includes(order)) texts++;
  if (order === "start") {
    const mine = texts;
    const words = await said(text);
    if (mine !== texts) return; // another text or a stop came in between
    await aloud.leave();
    await reader.start(words, settings);
  }
  if (order === "book") { const work = aloud.start(book, at, settings); tell(); await work; }
  if (order === "stop") { await aloud.leave(); await reader.stop(); }
  if (order === "pause") aloud.pause();
  if (order === "resume") await aloud.resume(settings);
  if (order === "back") await aloud.back(settings);
  if (order === "next") reader.move(1);
  if (order === "back15") await aloud.jump(-15, settings);
  if (order === "next15") await aloud.jump(15, settings);
  if (order === "chapter") await aloud.nextChapter(settings);
  if (order === "sleep") { aloud.sleep(what); tell(); }
  if (order === "change") reader.change(settings);
}

function connect() {
  const p = port = chrome.runtime.connect({ name: "reader" });
  p.onMessage.addListener((m) => {
    if (m.answer) {
      const request = waiting.get(m.answer);
      waiting.delete(m.answer);
      if (m.error) request?.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
      else request?.resolve(m.ok);
    } else if (m.ticket !== undefined) reader?.sound(m.ticket, decode(m.pcm));
    else obey(m).catch((e) => { console.warn("fnq:", e.message); const failed = { status: "idle", error: e.code ?? "unknown", count: 0, index: 0, text: "" }; system.show(failed); port?.postMessage({ state: failed }); });
  });
  p.onDisconnect.addListener(() => {
    if (port === p) port = undefined;
    for (const { reject } of waiting.values()) reject(Object.assign(new Error("closed"), { code: "host_stopped" }));
    waiting.clear();
    // Without the worker there is no voice and nobody who keeps the place.
    if (!port && reader && ["playing", "preparing"].includes(reader.status)) connect();
  });
  // A service worker that has just started does not know what is being read.
  if (reader && state().status !== "idle") tell();
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.reader !== "connect") return;
  if (!port) connect();
  respond(reader ? state() : null);
});
connect();
