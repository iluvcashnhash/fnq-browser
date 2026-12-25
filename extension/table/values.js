/**
 * Reads what a cell of a page says: a number, money, an area, a share, a rating, a date or just text, as people write it in
 * Russian and English. It knows nothing of pages, and is tested without a browser.
 */
(() => {
// This file comes first. After fnq was loaded anew, its old parts are still in the page, but cannot reach the browser any more.
if (globalThis.fnqTable && !globalThis.fnqTable.alive()) delete globalThis.fnqTable;
const runtime = globalThis.chrome?.runtime;
const lib = (globalThis.fnqTable ??= { alive: () => !runtime || Boolean(runtime.id) });
if (lib.values) return;

/* ---------- words ---------- */

const END = "(?![\\p{L}\\d])";
/** `[pattern, unit, family, factor]`. Within a family the factors bring everything to the same unit. */
const UNITS = [
  ["₽|руб(?:\\.|л(?:ей|я|ь))?|р\\.|р(?=$|\\s*/)|RUB|RUR", "₽", "money"], ["US\\$|\\$|USD|долл(?:\\.|ар(?:ов|а)?)?", "$", "money"], ["€|EUR|евро", "€", "money"], ["£|GBP", "£", "money"],
  ["¥|￥|JPY|CNY|元|円", "¥", "money"], ["₸|KZT|тг|тенге", "₸", "money"], ["₴|UAH|грн\\.?", "₴", "money"], ["Br|BYN|бел\\. ?руб\\.?", "Br", "money"], ["₾|GEL|лари", "₾", "money"],
  ["֏|AMD|драм", "֏", "money"], ["UZS|сум", "сум", "money"], ["₺|TRY|TL", "₺", "money"], ["zł|PLN", "zł", "money"], ["Kč|CZK", "Kč", "money"], ["₹|INR", "₹", "money"], ["₩|KRW", "₩", "money"], ["₪|ILS", "₪", "money"], ["CHF", "CHF", "money"],
  ["%|процент(?:а|ов)?|percent", "%", "percent"],
  ["м²|м2|м\\^2|кв\\.? ?м(?:етр(?:а|ов)?)?\\.?", "м²", "area"], ["m²|m2|m\\^2|sq\\.? ?m(?:eters?)?|sqm", "m²", "area"], ["км²|км2|кв\\.? ?км", "км²", "area", 1e6], ["km²|km2|sq\\.? ?km", "km²", "area", 1e6],
  ["сот(?:\\.|ок|к[аи])?", "сот.", "area", 100], ["га", "га", "area", 1e4], ["ha|hectares?", "ha", "area", 1e4], ["ft²|ft2|sq\\.? ?ft\\.?|sqft|square feet", "ft²", "area", 0.09290304], ["acres?|ac", "ac", "area", 4046.8564],
  ["кг", "кг", "mass"], ["гр?\\.?", "г", "mass", .001], ["мг", "мг", "mass", 1e-6], ["т(?:онн[аы]?)?\\.?", "т", "mass", 1000],
  ["kg", "kg", "mass"], ["g", "g", "mass", .001], ["mg", "mg", "mass", 1e-6], ["lbs?\\.?", "lb", "mass", .45359237], ["oz\\.?", "oz", "mass", .0283495],
  ["км", "км", "length", 1000], ["м", "м", "length"], ["см", "см", "length", .01], ["мм", "мм", "length", .001],
  ["km", "km", "length", 1000], ["m", "m", "length"], ["cm", "cm", "length", .01], ["mm", "mm", "length", .001], ["mi(?:les?)?", "mi", "length", 1609.344], ["ft", "ft", "length", .3048], ["in|″", "in", "length", .0254],
  ["л", "л", "volume"], ["мл", "мл", "volume", .001], ["[lL]", "l", "volume"], ["ml", "ml", "volume", .001],
  ["ТБ", "ТБ", "data", 1024], ["ГБ|Гб", "ГБ", "data"], ["МБ|Мб", "МБ", "data", 1 / 1024], ["КБ|Кб", "КБ", "data", 1 / 1048576], ["TB", "TB", "data", 1024], ["GB", "GB", "data"], ["MB", "MB", "data", 1 / 1024], ["KB|kB", "KB", "data", 1 / 1048576],
  ["дн(?:\\.|ей|я)?|день", "дн.", "time", 1440], ["ч(?:\\.|ас(?:ов|а)?)?", "ч", "time", 60], ["мин(?:\\.|ут[аы]?)?", "мин", "time"], ["с(?:ек(?:\\.|унд[аы]?)?)?", "с", "time", 1 / 60],
  ["days?|d", "d", "time", 1440], ["h(?:ours?|rs?)?", "h", "time", 60], ["min(?:ute)?s?\\.?", "min", "time"], ["s(?:ec(?:ond)?s?)?", "s", "time", 1 / 60],
  ["к(?:омн(?:\\.|ат\\p{L}*)?|\\.)?", "комн.", "rooms"], ["(?:bed)?rooms?|beds?|br|bd", "rooms", "rooms"],
  ["эт(?:\\.|аж(?:а|ей)?)?", "эт.", "floor"], ["floors?|fl\\.?", "floor", "floor"],
].map(([re, unit, family, factor = 1]) => ({ re: new RegExp(`^(?:${re})${/[²%$€£¥₽]$/.test(re) ? "" : END}`, "u"), loose: new RegExp(`^(?:${re})${END}`, "iu"), unit, family, factor }));
// One letter means different things in capitals, and longer words may come in any case.
const unitAt = (s) => {
  let best = null, long = 0;
  for (const u of UNITS) {
    const m = u.re.exec(s) ?? u.loose.exec(s);
    if (m && m[0].length > long && (m[0].length > 1 || u.re.test(s))) [best, long] = [u, m[0].length];
  }
  return best && { ...best, long };
};
const MONEY = new RegExp("(US\\$|[$€£¥₽₸₴₾֏₺₹₩₪]|USD|EUR|GBP|RUB|CHF)\\s*$", "u");
const TIMES = [["тыс(?:\\.|яч[аи]?)?", 1e3], ["млн\\.?|миллион(?:а|ов)?|mln|million", 1e6], ["млрд\\.?|миллиард(?:а|ов)?|bln|bn|billion", 1e9], ["трлн\\.?|trillion", 1e12]].map(([re, by]) => [new RegExp(`^\\s*(?:${re})${END}`, "iu"), by]);
const LETTER = /^([kKкКMМBb])(?![\p{L}\d²2])/u;
const LETTERS = { k: 1e3, K: 1e3, к: 1e3, К: 1e3, M: 1e6, М: 1e6, B: 1e9, b: 1e9 };
const BEFORE = /^(?:(?:от|до|около|примерно|ок\.?|цена|стоимость|всего|итого|площадь|from|up to|about|approx\.?|only|price|total|over|now)(?![\p{L}])|[~≈≤≥<>=№#:\s])*$/iu;
const NOTHING = /^(?:[-–—−.…]+|н\/?д|нет данных|n\/?a|null|none)?$/i;

const GROUPED = "\\d{1,3}(?:[ '’]\\d{3})+(?!\\d)(?:[.,]\\d+)?";
const NUMBER = `(?:${GROUPED}|\\d+(?:[.,]\\d+)*|[.,]\\d+)`;
const FIRST = new RegExp(`(?<![\\p{L}\\d])([-−–+]\\s?)?(${NUMBER})`, "u");
const COMMA = /^(?:ru|uk|be|kk|bg|de|fr|es|it|pt|pl|cs|nl|sv|fi|da|nb|no|tr)\b/;


/** All spaces become plain ones, and nothing that cannot be seen is left. */
const clean = (text) => String(text ?? "").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();

/* ---------- numbers ---------- */

/** `decimal` decides what `1,200` is. Everything else speaks for itself. */
function toNumber(raw, decimal) {
  const spaced = /[ '’]/.test(raw);
  const s = raw.replace(/[ '’]/g, "");
  const signs = s.match(/[.,]/g) ?? [];
  if (!signs.length) return Number(s);
  const last = signs.at(-1);
  let point = null;
  if (signs.length === 1) {
    const [head, tail] = s.split(last);
    point = spaced || tail.length !== 3 || !head || /^0/.test(head) || head.length > 3 || last === decimal ? last : null;
  } else if (signs.some((x) => x !== last)) point = last;
  else if (!s.split(last).slice(1).every((part) => part.length === 3)) return NaN; // 1.2.3
  const parts = point ? [s.slice(0, s.lastIndexOf(point)), s.slice(s.lastIndexOf(point) + 1)] : [s, ""];
  return Number(`${parts[0].replace(/[.,]/g, "") || 0}.${parts[1] || 0}`);
}

/** What the numbers of a column say about their own way of writing, or else what the language does. */
function styleOf(texts, lang = "en") {
  const votes = { ",": 0, ".": 0 };
  let first = false, second = false;
  for (const text of texts) {
    for (const [raw] of clean(text).matchAll(new RegExp(NUMBER, "gu"))) {
      const signs = raw.match(/[.,]/g) ?? [];
      if (!signs.length) continue;
      const last = signs.at(-1);
      const tail = raw.length - raw.lastIndexOf(last) - 1;
      if (new Set(signs).size > 1 || (signs.length === 1 && (tail !== 3 || / /.test(raw)))) votes[last]++;
      else if (signs.length > 1 && tail === 3) votes[last === "," ? "." : ","]++;
    }
    const date = /^(\d{1,2})\/(\d{1,2})\/\d{2,4}/.exec(clean(text));
    if (date) { first ||= date[1] > 12; second ||= date[2] > 12; }
  }
  const usual = COMMA.test(lang) ? "," : ".";
  const decimal = votes[","] === votes["."] ? usual : votes[","] > votes["."] ? "," : ".";
  return { decimal, monthFirst: second || (!first && !COMMA.test(lang)) };
}

/** Reads a number with its unit from the beginning of `s`, after `money` that may have stood before it. */
function amountAt(s, sign, raw, money, decimal) {
  let n = toNumber(raw, decimal);
  if (Number.isNaN(n)) return null;
  let rest = s;
  const times = () => {
    for (const [re, by] of TIMES) { const m = re.exec(rest); if (m) { rest = rest.slice(m[0].length); return by; } }
    const m = LETTER.exec(rest);
    if (m && !(m[1] === "к" && !money && !/^к\s*(?:₽|руб|р\.|отз|голос|просм)/u.test(rest))) { rest = rest.slice(1); return LETTERS[m[1]]; }
    if (money && /^m(?![\p{L}\d])/u.test(rest)) { rest = rest.slice(1); return 1e6; }
    return null;
  };
  let by = times();
  // From five to seven: the lower end counts.
  const range = new RegExp(`^\\s*[-–—−]\\s*(${NUMBER})`, "u").exec(rest);
  if (range && !Number.isNaN(toNumber(range[1], decimal))) {
    const before = rest;
    rest = rest.slice(range[0].length);
    const second = times();
    if (/^[-–—−]\d/.test(rest)) rest = before; // a telephone number
    else by ??= second;
  }
  n *= (by ?? 1) * (/[-−–]/.test(sign ?? "") ? -1 : 1);
  return { n: by ? Number(n.toPrecision(12)) : n, rest };
}

function amount(text, decimal) {
  const m = FIRST.exec(text);
  if (!m) return null;
  let before = text.slice(0, m.index);
  const coin = MONEY.exec(before);
  if (coin) before = before.slice(0, coin.index).replace(/[-−–]\s*$/, (s) => { m[1] ??= s; return ""; });
  if (!BEFORE.test(before)) return null;
  const got = amountAt(text.slice(m.index + m[0].length), m[1], m[2], Boolean(coin), decimal);
  if (!got) return null;
  let { n, rest } = got;
  if (coin) return money(n, unitAt(coin[1]).unit, rest);
  // 5/9 floors
  const of = /^\s?\/\s?\d{1,3}(?=\s?(?:эт|fl))/iu.exec(rest);
  if (of) rest = rest.slice(of[0].length);
  const joined = /^\s?[-‑–]\s?(?=\p{L})/u.exec(rest);
  const tail = rest.slice(joined?.[0].length ?? 0).trimStart();
  const unit = unitAt(tail);
  if (unit?.family === "money") return money(n, unit.unit, tail.slice(unit.long));
  if (unit) {
    let left = tail.slice(unit.long);
    // One hour and twenty minutes.
    if (unit.family === "time") {
      const more = /^\s*(\d+)\s*/.exec(left);
      const next = more && (/^[mм]\s*$/u.test(left.slice(more[0].length)) ? { family: "time", factor: 1, unit: unit.unit, long: 1 } : unitAt(left.slice(more[0].length)));
      if (next?.family === "time" && next.factor < unit.factor && !left.slice(more[0].length + next.long).trim()) return { kind: "number", n: n * unit.factor + more[1] * next.factor, unit: /\p{Script=Cyrillic}/u.test(next.unit) ? "мин" : "min", family: "time", factor: 1 };
    }
    left = left.trim();
    const words = ["rooms", "floor"].includes(unit.family) ? /^[^\d]{0,40}$/ : /^(?:[.,;]|off|скидка|в день|per day|total|общ\p{L}*\.?)?$/iu;
    if (words.test(left)) return { kind: ["percent", "area"].includes(unit.family) ? unit.family : "number", n, unit: unit.unit, family: unit.family, factor: unit.factor };
  }
  if (!rest.trim()) return { kind: "number", n, unit: "", family: "", factor: 1 };
  // 128 reviews
  if (/^(?:\s|[-‑](?=\p{Ll}))\s*[\p{L}][\p{L}.\s-]*$/u.test(rest) && rest.trim().split(" ").length <= 3) return { kind: "number", n, unit: "", family: "", factor: 1 };
  return null;
}
function money(n, unit, rest) {
  const per = /^\s*(?:\/|за|в|per|a|each|p\/)\s*(1 )?([\p{L}²\d.]{0,12})(?:\s*(?:м|метр|m))?\.?$/iu.exec(rest);
  const whole = /кв|sq/i.test(per?.[2] ?? "") ? "м²" : per?.[2].replace(/\.$/, "");
  if (!per && !/^\s*(?:[.,;+*]|and up|или меньше)?\s*$/i.test(rest)) return null;
  return { kind: "money", n, unit, family: "money", factor: 1, ...(whole ? { per: whole.replace(/^м2$/, "м²").replace(/^m2$/, "m²") } : {}) };
}

/* ---------- dates ---------- */

const MONTHS = ["янв|jan", "фев|feb", "мар|mar", "апр|apr", "ма[йя]|may", "июн|jun", "июл|jul", "авг|aug", "сен|sep", "окт|oct", "ноя|nov", "дек|dec"].map((re) => new RegExp(`^(?:${re})`, "i"));
const MONTH = "((?:янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}*)\\.?";
const CLOCK = "(?:,?\\s*(?:в|at)?\\s*(\\d{1,2}):(\\d{2})(?::\\d{2})?)?";
const re = (s) => new RegExp(`^${s}$`, "iu");
const FORMS = {
  iso: /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/,
  dots: re(`(\\d{1,2})([./-])(\\d{1,2})\\2(\\d{4}|\\d{2})(?:\\s*г\\.?)?${CLOCK}`), short: re(`(\\d{2})\\.(\\d{2})${CLOCK}`),
  dayFirst: re(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of )?${MONTH},?(?:\\s*(\\d{4}))?(?:\\s*(?:г|года)\\.?)?${CLOCK}`),
  monthFirst: re(`${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*(\\d{4}))?${CLOCK}`), month: re(`${MONTH},?\\s+(\\d{4})(?:\\s*г\\.?)?`),
  word: re(`(позавчера|вчера|сегодня|завтра|yesterday|today|tomorrow)${CLOCK}`),
  ago: re("(?:(\\d+|an?|one)\\s+)?(\\p{L}+)\\.?\\s+(?:назад|ago)"), now: re("только что|just now"),
};
const WORDS = { позавчера: -2, вчера: -1, сегодня: 0, завтра: 1, yesterday: -1, today: 0, tomorrow: 1 };
const AGO = [["сек|sec", 1e3], ["мин|min", 6e4], ["ч|h", 36e5], ["дн|ден|day", 864e5], ["нед|week", 6048e5], ["мес|month", 2592e6], ["г|лет|year", 31536e6]].map(([p, ms]) => [new RegExp(`^(?:${p})`, "i"), ms]);
const AROUND = /^(?:(?:опубликовано|обновлено|размещено|posted|updated|published|listed)(?: on)?:?\s+)?(?:(?:пн|вт|ср|чт|пт|сб|вс|понедельник|вторник|среда|четверг|пятница|суббота|воскресенье|mon|tue|wed|thu|fri|sat|sun)(?:[a-z]*day)?\.?,?\s+)?/iu;

function dateOf(text, { now = Date.now(), monthFirst = false, lang = "en" }) {
  const s = text.replace(AROUND, "");
  const make = (y, m, d, h = 0, min = 0) => {
    y = Number(y) + (String(y).length === 2 ? 2000 : 0);
    const at = new Date(y, m - 1, Number(d), Number(h), Number(min));
    return at.getMonth() === m - 1 && at.getDate() === Number(d) && h < 24 && min < 60 ? at.getTime() : null;
  };
  /** A day without its year is the nearest one. */
  const near = (m, d, h, min) => {
    const year = new Date(now).getFullYear();
    const all = [year - 1, year, year + 1].map((y) => make(y, m, d, h, min)).filter((x) => x !== null);
    return all.length ? all.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a)) : null;
  };
  const month = (word) => MONTHS.findIndex((x) => x.test(word)) + 1;
  let m;
  if ((m = FORMS.iso.exec(s))) return m[6] ? Date.parse(s) : make(...m.slice(1, 6).map((x) => x ?? 0));
  if ((m = FORMS.dots.exec(s))) {
    const swap = m[2] === "/" && monthFirst;
    return make(m[4], ...(swap ? [Number(m[1]), m[3]] : [Number(m[3]), m[1]]), m[5], m[6]);
  }
  if (COMMA.test(lang) && (m = FORMS.short.exec(s))) return near(Number(m[2]), m[1], m[3], m[4]);
  if ((m = FORMS.dayFirst.exec(s))) return m[3] ? make(m[3], month(m[2]), m[1], m[4], m[5]) : near(month(m[2]), m[1], m[4], m[5]);
  if ((m = FORMS.monthFirst.exec(s))) return m[3] ? make(m[3], month(m[1]), m[2], m[4], m[5]) : near(month(m[1]), m[2], m[4], m[5]);
  if ((m = FORMS.month.exec(s))) return make(m[2], month(m[1]), 1);
  if ((m = FORMS.word.exec(s))) {
    const at = new Date(now);
    return new Date(at.getFullYear(), at.getMonth(), at.getDate() + WORDS[m[1].toLowerCase()], Number(m[2] ?? 0), Number(m[3] ?? 0)).getTime();
  }
  if (FORMS.now.test(s)) return now;
  if ((m = FORMS.ago.exec(s))) {
    const unit = AGO.find(([x]) => x.test(m[2]));
    if (unit) return now - (/^\d/.test(m[1] ?? "") ? Number(m[1]) : 1) * unit[1];
  }
  return null;
}

/* ---------- a cell and a column ---------- */

const RATED = /(?:^|[\s:])(\d{1,3}(?:[.,]\d+)?)\s*(?:из|\/|out of|of)\s*(5|10|100)(?:[.,]0)?(?![\d/])(?:\s*(?:stars?|зв[её]зд\p{L}*|балл\p{L}*))?\s*$/iu;

function readClean(s, how) {
  if (NOTHING.test(s)) return { kind: "empty" };
  if (s.length > 80) return { kind: "text" };
  const stars = /^([★⭐]+)([☆✩]*)$/u.exec(s);
  if (stars) return { kind: "rating", n: [...stars[1]].length, unit: "", family: "rating", factor: 1 };
  if (!/\d/.test(s) && !/назад|ago|now|что|вчера|сегодня|завтра|yesterday|today|tomorrow/i.test(s)) return { kind: "text" };
  const date = dateOf(s, how);
  if (date !== null) return { kind: "date", n: date, unit: "", family: "date", factor: 1 };
  const rated = RATED.exec(s) ?? /^[★⭐]\s*(\d(?:[.,]\d+)?)$/u.exec(s) ?? /^(\d(?:[.,]\d+)?)\s*[★⭐]$/u.exec(s);
  if (rated && toNumber(rated[1], how.decimal) <= Number(rated[2] ?? 5)) return { kind: "rating", n: toNumber(rated[1], how.decimal), unit: "", family: "rating", factor: 1 };
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (time) return { kind: "time", n: time[1] * 60 + Number(time[2]) + (time[3] ?? 0) / 60, unit: "", family: "clock", factor: 1 };
  return amount(s, how.decimal) ?? { kind: "text" };
}

/** Reads one text. `lang` is the language of the page. */
function read(text, how = {}) {
  const s = clean(text);
  return readClean(s, { ...how, ...styleOf([s], how.lang) });
}

/**
 * Reads the texts of a column together, because they explain each other. Answers its `kind`, `unit` and for each text `n`,
 * null where it does not say anything that can be compared with the others. `mixed` warns of several currencies.
 */
function column(texts, how = {}) {
  const all = texts.map(clean);
  const style = { ...how, ...styleOf(all, how.lang) };
  const seen = new Map();
  const cells = all.map((s) => { let v = seen.get(s); if (!v) seen.set(s, v = readClean(s, style)); return v; });
  const count = (key) => {
    const sums = new Map();
    for (const v of cells) if (v.kind !== "empty") { const k = key(v); if (k !== null) sums.set(k, (sums.get(k) ?? 0) + 1); }
    return [...sums].toSorted((a, b) => b[1] - a[1]);
  };
  const full = cells.filter((v) => v.kind !== "empty").length;
  const texty = cells.filter((v) => v.kind === "text").length;
  // A family that is named wins over bare numbers in the same column.
  const families = count((v) => (v.kind === "text" ? null : v.family));
  const [family, many] = families.find(([f, n]) => f && n >= full * .3) ?? families[0] ?? ["", 0];
  const fits = (v) => v.kind !== "text" && v.kind !== "empty" && (v.family === family || (v.family === "" && !["date", "clock"].includes(family)));
  const good = cells.filter(fits).length;
  if (!full || !many || good < full * .6 || texty > full * .4) return { kind: full ? "text" : "empty", unit: "", family: "", values: cells.map(() => ({ n: null })) };
  const named = cells.filter((v) => v.family === family && fits(v));
  const [unit] = [...Map.groupBy(named, (v) => v.unit)].toSorted((a, b) => b[1].length - a[1].length)[0];
  const factor = named.find((v) => v.unit === unit).factor;
  const pers = [...Map.groupBy(named, (v) => v.per ?? "")].toSorted((a, b) => b[1].length - a[1].length)[0][0];
  const other = (v) => family === "money" && v.unit && v.unit !== unit;
  return {
    kind: named[0].kind, family, unit: pers ? `${unit}/${pers}` : unit, mixed: cells.some((v) => fits(v) && other(v)),
    values: cells.map((v) => ({ n: !fits(v) || other(v) ? null : v.family === "" || v.factor === factor ? v.n : Number((v.n * v.factor / factor).toPrecision(12)) })),
  };
}

const ANY = new RegExp(`(?<![\\p{L}\\d.,/])((US\\$|[$€£¥₽₸₴])\\s?)?(${NUMBER})`, "gu");
/** Quantities with units inside a longer text: `{ family, text }`, in the order in which they stand. */
function pieces(text, how = {}) {
  const s = clean(text), out = [];
  for (const m of s.matchAll(ANY)) {
    const end = m.index + m[0].length;
    if (m[2]) { out.push({ family: "money", text: s.slice(m.index, end) }); continue; }
    let rest = s.slice(end), skip = 0;
    const eat = (x) => { const got = x.exec(rest); if (got) { skip += got[0].length; rest = rest.slice(got[0].length); } return got; };
    eat(/^\s?\/\s?\d{1,3}(?=\s?(?:эт|fl))/iu);
    for (const [x] of TIMES) if (eat(x)) break;
    eat(/^(?:\s?[-‑]\s?|\s)(?=\S)/u);
    const unit = unitAt(rest);
    if (!unit || (unit.long === 1 && !"₽$€£%мmгgлк".includes(rest[0]))) continue;
    if (unit.family === "rooms" && !/^\d{1,2}$/.test(m[3])) continue;
    out.push({ family: unit.family, text: s.slice(m.index, end + skip + unit.long) });
  }
  return out;
}

/* ---------- showing ---------- */

const formats = new Map();
const format = (lang, options) => {
  const key = lang + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, options.day ? new Intl.DateTimeFormat(lang, options) : new Intl.NumberFormat(lang, options));
  return formats.get(key);
};
function show(n, { kind, unit = "" }, lang) {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  if (kind === "date") {
    const at = new Date(n), timed = at.getHours() || at.getMinutes();
    return format(lang, { day: "numeric", month: "short", year: "numeric", ...(timed ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(at);
  }
  if (kind === "time") return `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, "0")}`;
  const size = Math.abs(n);
  const digits = Number.isInteger(n) ? 0 : size >= 10_000 || (kind === "money" && size >= 1000 && COMMA.test(lang)) ? 0 : size >= 1 ? 2 : 4;
  const s = format(lang, { maximumFractionDigits: digits, ...(kind === "money" && digits === 2 ? { minimumFractionDigits: 2 } : {}) }).format(n);
  const [coin, ...per] = unit.split("/");
  if (/^[$£¥]$/.test(coin) && !COMMA.test(lang)) return `${n < 0 ? "-" : ""}${coin}${s.replace(/^-/, "")}${per.length ? `/${per.join("/")}` : ""}`;
  return unit ? `${s}\u00a0${unit}` : s;
}

/** Whether a text is only a piece of a value: digits, a sign, a unit, "from". */
function isPart(text) {
  const s = clean(text);
  if (/^[\d\s.,+−–'’()/-]*$/.test(s) || BEFORE.test(s)) return true;
  const rest = TIMES.reduce((r, [x]) => r.replace(x, ""), ` ${s}`).trim();
  return !rest || unitAt(rest)?.long === rest.length || /^(?:\/|за|в|per)\s?[\p{L}²]{1,8}\.?$/u.test(rest);
}

lib.values = { read, isPart, column, pieces, show, clean, styleOf, toNumber, numeric: (kind) => !["text", "empty"].includes(kind) };
})();
