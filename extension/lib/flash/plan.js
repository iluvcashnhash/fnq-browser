/** What learning asks next, and how. Nothing here touches the browser. */
import { gapIn, plainText } from "./check.js";

export const LEARNED = 3;
export const KINDS = ["choice", "truth", "card", "blank", "written"];
/** Recognizing first, then remembering a part, then all of it. */
const STAGES = [["choice", "truth", "card"], ["blank", "choice", "truth"], ["written", "blank"]];
export const FIRST = {
  length: 7, answer: "back", starred: false, shuffle: true, kinds: KINDS,
  smart: true, retype: false, override: true,
  effects: true, music: "", volume: 0.4, speak: false, minutes: 0,
};

export function shuffled(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length; i > 1;) { const j = Math.floor(random() * i--); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Cards that were missed come first, then those that were begun. New ones always get a part of the round. */
export function pickRound(cards, { length, shuffle }, { missed = new Set(), last = new Set() } = {}, random = Math.random) {
  const open = cards.filter((c) => c.level < LEARNED);
  const weight = (c) => (missed.has(c.id) ? 0 : last.has(c.id) ? 2 : 1);
  const begun = open.filter((c) => c.level || missed.has(c.id)).sort((a, b) => weight(a) - weight(b));
  const fresh = open.filter((c) => !c.level && !missed.has(c.id));
  const old = Math.max(Math.min(begun.length, Math.ceil(length * 0.6)), length - fresh.length);
  const chosen = new Set([...begun.slice(0, old), ...fresh].slice(0, length));
  return shuffle ? shuffled([...chosen], random) : cards.filter((c) => chosen.has(c));
}

const same = (a, b) => plainText(a).toLocaleLowerCase() === plainText(b).toLocaleLowerCase();
/** Wrong answers from other cards. Those of the same set and of a similar length are harder to tell apart. */
export function lures(card, side, pool, count, random = Math.random) {
  const size = plainText(card[side]).length;
  const far = (c) => Math.abs(Math.log((plainText(c[side]).length + 4) / (size + 4))) + (c.set === card.set ? 0 : 1) + random() * 0.8;
  const out = [];
  // Another card with the same question may have a right answer too.
  const other = side === "back" ? "front" : "back";
  for (const [, text] of pool.filter((c) => c.id !== card.id && !same(c[other], card[other])).map((c) => [far(c), c[side]]).sort(([a], [b]) => a - b)) {
    if (out.length === count) break;
    if (!same(text, card[side]) && !out.some((t) => same(t, text))) out.push(text);
  }
  return out;
}

/** The question for a card. `before` is the kind that this card had the last time. */
export function questionFor(card, options, pool, before = null, random = Math.random) {
  const want = options.answer === "both" ? (random() < 0.5 ? "back" : "front") : options.answer;
  const ask = want === "back" ? "front" : "back";
  const base = { card, ask, want, prompt: card[ask], right: card[want] };
  const make = {
    choice() { const wrong = lures(card, want, pool, 3, random); return wrong.length ? { options: shuffled([card[want], ...wrong], random) } : null; },
    truth() {
      const [wrong] = lures(card, want, pool, 1, random);
      if (!wrong) return null;
      const truth = random() < 0.5;
      return { truth, shown: truth ? card[want] : wrong };
    },
    card: () => ({}),
    blank() { const gap = gapIn(card[want], card[ask], random); return gap && { gap }; },
    written: () => ({}),
  };
  const stage = Math.min(card.level, STAGES.length - 1);
  // The own stage first, then harder ones, then easier ones.
  for (const at of [stage, ...STAGES.keys().filter((s) => s > stage), ...STAGES.keys().filter((s) => s < stage).toArray().reverse()]) {
    const kinds = shuffled(STAGES[at].filter((k) => options.kinds.includes(k)), random).sort((a, b) => (a === before) - (b === before));
    for (const kind of kinds) { const more = make[kind](); if (more) return { ...base, kind, ...more }; }
  }
  return { ...base, kind: "card" }; // there is nothing to choose from
}

/** One round. A missed card comes back after two others, until it is known. Only its first answer changes its level. */
export class Round {
  constructor(cards) {
    this.queue = [...cards];
    this.size = cards.length;
    this.missed = [];
    this.tried = new Set();
  }
  get card() { return this.queue[0] ?? null; }
  get done() { return this.size - this.queue.length; }
  /** Answers the new level of the card, or null if that stays. */
  answer(right) {
    const card = this.queue.shift();
    const first = !this.tried.has(card.id);
    this.tried.add(card.id);
    if (!right) {
      this.queue.splice(2, 0, card);
      if (first) this.missed.push(card);
    }
    if (!first) return null;
    const level = Math.max(0, Math.min(LEARNED, card.level + (right ? 1 : -1)));
    return level === card.level ? null : level;
  }
}

/* ---------- the way to the exam ---------- */

const midnight = (day) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const daysUntil = (exam, today) => Math.round((midnight(exam) - midnight(today)) / 86_400_000);
export const stepsLeft = (cards) => cards.reduce((sum, c) => sum + LEARNED - c.level, 0);
/** Rounds for today, so that all is learned the day before the exam. Nothing after the exam. */
export function roundsToday(cards, length, exam, today) {
  const days = daysUntil(exam, today);
  return days < 0 ? 0 : Math.ceil(Math.ceil(stepsLeft(cards) / length) / Math.max(1, days));
}

export const XP = 20;
const XP_LEVEL = 100;
export const rank = (xp) => ({ level: 1 + Math.floor(xp / XP_LEVEL), have: xp % XP_LEVEL, of: XP_LEVEL });
