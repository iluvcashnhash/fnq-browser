/** Splits text for the voice, and picks the model that can keep up. Nothing here touches the browser. */

/** A longer piece makes the voice lose its rhythm, and it cannot be stopped or repeated in small steps. */
const LONGEST = 300;
const SHORTEST = 20;
export const MAX_TEXT = 100_000;
/** Letters that are read in a second, roughly. */
const PACE = 14;
export const seconds = (text) => text.length / PACE;
/** Seconds of silence after a sentence, after the last one of a paragraph, and where a sentence had to be cut. The voice itself leaves almost none. */
const REST = { sentence: 0.4, paragraph: 0.75, cut: 0.1 };

// Sentences do not end after these, whatever letter follows.
const ABBREVIATION = /(?:^|[\s("«])(?:\p{Lu}|[Mm]rs?|[Mm]s|[Dd]r|[Pp]rof|[Ss]t|vs|e\.g|i\.e|etc|[Ff]ig|[Nn]o|г|гг|в|вв|им|ул|стр|рис|см|ср|др|проф|акад|тыс|млн|млрд|руб|коп|т\.\s?[екдпн])\.\s*$/u;

function language(text) {
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (cyrillic + latin === 0) return /\p{L}/u.test(text) ? "auto" : null;
  const other = text.match(/\p{L}/gu).length - cyrillic - latin;
  if (other > cyrillic + latin) return "auto";
  // Names are often longer than the words around them: "Купил MacBook Air". The Russian voice can say them, the other one cannot say Russian.
  if (cyrillic >= latin) return "russian";
  // But a Russian name or a quotation in an English sentence is not enough.
  const own = text.replace(/\([^)]*\)|«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]/gu, " ");
  // "Я люблю Counter-Strike: Global Offensive" begins in Russian and goes on so.
  const share = /^[^\p{L}(«"“„]*\p{Script=Cyrillic}/u.test(text) ? 5 : 2;
  return cyrillic * share >= latin && /(?<!\p{L})\p{Script=Cyrillic}*\p{Ll}(?!\p{Script=Latin})/u.test(own.replace(/\p{Script=Latin}+/gu, " ")) ? "russian" : "english";
}

/** Cuts at the last good place before the limit: after a comma, else at a space, else anywhere. */
function shorten(text) {
  const parts = [];
  while (text.length > LONGEST) {
    const head = text.slice(0, LONGEST);
    const comma = Math.max(...[",", ";", ":", "—", "–"].map((c) => head.lastIndexOf(`${c} `)));
    let at = comma > LONGEST / 3 ? comma + 1 : head.lastIndexOf(" ");
    if (at < LONGEST / 3) at = LONGEST;
    // Never through the middle of an emoji or another double character.
    if (/[\uD800-\uDBFF]/.test(text[at - 1])) at--;
    parts.push(text.slice(0, at).trim());
    text = text.slice(at).trim();
  }
  return text ? [...parts, text] : parts;
}

/** Returns `[{ text, lang, rest }]`, where `rest` is the silence after it in seconds. Pieces without a letter or a digit are left out, because they have no sound. */
export function sentences(text) {
  const found = [];
  const lines = text.slice(0, MAX_TEXT).toWellFormed().replace(/\r\n?/g, "\n").replace(/\u00ad/g, "")
    // A line that goes on in small letters was only wrapped.
    .replace(/([^\s.!?…:;])[ \t]*\n[ \t]*(?=\p{Ll})/gu, "$1 ").split("\n");
  for (const line of lines) {
    let open = "";
    const own = [];
    for (const { segment } of new Intl.Segmenter("ru", { granularity: "sentence" }).segment(line.replace(/\s+/g, " ").trim())) {
      open += segment;
      // Only the end matters, and a piece this long is cut anyway. Both keep strange texts quick.
      if (open.length <= LONGEST && (ABBREVIATION.test(open.slice(-24)) || open.trim().length < SHORTEST)) continue;
      own.push(open.trim());
      open = "";
    }
    if (open.trim()) {
      if (own.length && open.trim().length < SHORTEST) own[own.length - 1] += ` ${open.trim()}`;
      else own.push(open.trim());
    }
    const pieces = own.flatMap((s) => shorten(s).map((text, i, all) => ({ text, rest: i < all.length - 1 ? REST.cut : REST.sentence }))).filter((s) => /[\p{L}\p{N}]/u.test(s.text));
    if (pieces.length) pieces.at(-1).rest = REST.paragraph;
    found.push(...pieces);
  }
  const list = found.map((s) => ({ ...s, lang: language(s.text) }));
  // Numbers alone are read in the language around them.
  let last = list.find((s) => s.lang)?.lang ?? "russian";
  for (const s of list) last = s.lang ??= last;
  return list;
}

/** The good model makes about this much speech in the time in which the fast one makes 1. */
const SHARE = 0.75;
/** How much quicker than listening the good model has to be. With less, every long sentence is waited for. */
const MARGIN = 1.3;
const RETURN = 1.5;
const SETTLE = 30_000;
const WAIT = 2;
/** The Russian voice is a small program of its own. It made 11 to 26 seconds in a second on an M3, so this leaves room for a slow Mac. */
const RUSSIAN = 6;

/**
 * Chooses between "good" and "fast". Load slows both alike, so measuring the one that works
 * tells enough about the other.
 */
export class Router {
  #recent = [];
  #current = null;
  #switched = -Infinity;
  /** `power` is how many seconds of speech the fast model makes in one second. */
  constructor(quality = "auto", power = 2.2) {
    this.quality = quality;
    this.power = power;
  }

  /** Seconds of speech made in a second, by two sentences together. */
  rate(model) { return model === "russian" ? RUSSIAN : model === "good" ? this.power * SHARE : this.power; }

  measured(model, speech, work) {
    if (!(speech > 0 && work > 0)) return;
    this.#recent = [...this.#recent, { speech: model === "good" ? speech / SHARE : speech, work }].slice(-4);
    const sum = (key) => this.#recent.reduce((all, r) => all + r[key], 0);
    this.power = Math.min(20, Math.max(0.05, sum("speech") / sum("work")));
  }

  /** The person changed the speed, or a new text begins: choose without regard to the past. */
  reset() { this.#current = null; }

  /** `need` is the playback speed; `remaining` and `buffered` are seconds of speech; `now` is in milliseconds. */
  choose({ need, remaining, buffered, now }) {
    if (this.quality !== "auto") return this.quality;
    const good = this.rate("good");
    const wait = remaining / good - (remaining + buffered) / need;
    let next = good >= need * MARGIN || wait <= WAIT ? "good" : "fast";
    if (this.#current === "fast" && next === "good" && !(good >= need * RETURN && now - this.#switched >= SETTLE)) next = "fast";
    if (next !== this.#current) this.#switched = now;
    return this.#current = next;
  }
}
