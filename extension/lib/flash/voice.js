/**
 * Says a side of a flashcard with the voices of reading aloud, straight from the host, so a book that is being read
 * keeps its place. Without them a voice of this Mac speaks. Nothing goes to the network.
 */
import { host, onEvent, send } from "../ui.js";
import { sentences } from "../speech.js";
import { russian } from "../russian.js";
import { hush } from "./sound.js";

/** Tickets from here on belong to flashcards. The service worker sends their sound to this page. */
const OURS = 2 ** 31;
const RATE = 24_000;
const LONGEST = 1_500; // letters

let context, at, round = 0;
let ticket = OURS + Math.floor(Math.random() * 2 ** 30);
let flying = new Set();
let sources = new Set();

onEvent((event, { ticket: of, pcm }) => {
  if (event !== "card_sound" || !flying.has(of)) return;
  const bytes = Uint8Array.from(atob(pcm), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const buffer = context.createBuffer(1, Math.max(1, bytes.length >> 1), RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bytes.length >> 1; i++) data[i] = view.getInt16(2 * i, true) / 32768;
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(context.destination);
  at = Math.max(at, context.currentTime + 0.05);
  source.start(at);
  at += buffer.duration;
  sources.add(source);
  source.onended = () => sources.delete(source);
});

export function silence() {
  round++;
  if (flying.size) host("voice_stop", { tickets: [...flying] }).catch(() => {});
  flying = new Set();
  for (const source of sources) source.stop();
  sources = new Set();
  speechSynthesis.cancel();
  hush(false);
}

/** The Russian voice knows no digits and no English letters. */
const spoken = (text) => { const said = russian(text).slice(0, 4000); return /[а-яё]/iu.test(said) ? said : text; };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Ends when all is said, or when something else is said instead. */
export async function say(text) {
  silence();
  const mine = round;
  const list = sentences(text.slice(0, LONGEST));
  if (!list.length) return;
  const [voices, { settings }] = await Promise.all([host("voice_status"), send({ action: "reading", order: "state" })]);
  if (mine !== round) return;
  const able = voices.supported && list.every((s) => (s.lang === "russian" && voices.russian) || voices.installed);
  hush(true);
  try {
    if (!able) return await byMac(list, settings.speed, () => mine === round);
    context ??= new AudioContext();
    await context.resume();
    at = context.currentTime;
    for (const { text: sentence, lang, rest } of list) {
      const own = lang === "russian" && voices.russian;
      const id = ticket = ticket + 1 >= 2 ** 32 ? OURS : ticket + 1;
      flying.add(id);
      await host("voice_say", { ticket: id, model: own ? "russian" : "fast", text: own ? spoken(sentence) : sentence, lang, voice: own ? settings.russian : settings.english });
      if (mine !== round) return;
      at += rest;
    }
    await wait(150); // the last sound may come right after the answer
    while (mine === round && at > context.currentTime) await wait(100);
  } finally { if (mine === round) { flying = new Set(); hush(false); } }
}

function byMac(list, speed, current) {
  const own = speechSynthesis.getVoices().filter((v) => v.localService);
  return new Promise((resolve) => {
    const speak = (i) => {
      if (i === list.length || !current()) return resolve();
      const language = list[i].lang === "russian" ? "ru" : "en";
      const said = new SpeechSynthesisUtterance(list[i].text);
      const voice = own.find((v) => v.lang.startsWith(language));
      if (!voice) return resolve(); // a voice from the network is never asked
      Object.assign(said, { voice, lang: voice.lang, rate: Math.min(2, speed), onend: () => speak(i + 1), onerror: () => resolve() });
      speechSynthesis.speak(said);
    };
    speak(0);
  });
}
