/** Sums and units, worked out here. Returns null for everything that is not clearly one. */
const LONGEST = 200;

/** Dimension, size in the base unit, the sign in Russian and English, and how people write it. */
const UNITS = [
  ["length", 1000, "км", "km", /^(км|километр\p{L}*|km|kilomet(er|re)s?)$/u], ["length", 1, "м", "m", /^(м|метр\p{L}*|m|met(er|re)s?)$/u],
  ["length", 0.01, "см", "cm", /^(см|сантиметр\p{L}*|cm|centimet(er|re)s?)$/u], ["length", 0.001, "мм", "mm", /^(мм|миллиметр\p{L}*|mm|millimet(er|re)s?)$/u],
  ["length", 1609.344, "миль", "mi", /^(мил[яиьюе]|милях|mi|miles?)$/u], ["length", 0.9144, "ярд.", "yd", /^(ярд\p{L}*|yd|yards?)$/u],
  ["length", 0.3048, "фт", "ft", /^(фут\p{L}*|фт|ft|feet|foot)$/u], ["length", 0.0254, "дюйм.", "in", /^(дюйм\p{L}*|in|inch(es)?)$/u],
  ["mass", 1000, "т", "t", /^(т|тонн\p{L}*|t|tonn?es?|tons?)$/u], ["mass", 1, "кг", "kg", /^(кг|килограмм\p{L}*|kg|kilograms?)$/u], ["mass", 0.001, "г", "g", /^(г|грамм\p{L}*|g|grams?)$/u],
  ["mass", 0.45359237, "фунт.", "lb", /^(фунт\p{L}*|lbs?|pounds?)$/u], ["mass", 0.028349523125, "унц.", "oz", /^(унци\p{L}*|oz|ounces?)$/u],
  ["volume", 1, "л", "l", /^(л|литр\p{L}*|l|lit(er|re)s?)$/u], ["volume", 0.001, "мл", "ml", /^(мл|миллилитр\p{L}*|ml|millilit(er|re)s?)$/u], ["volume", 3.785411784, "галл.", "gal", /^(галлон\p{L}*|gal|gallons?)$/u],
  ["speed", 1, "км/ч", "km/h", /^(км\/ч|km\/h|kmh|kph)$/u], ["speed", 1.609344, "миль/ч", "mph", /^(миль\/ч|mph|mi\/h)$/u], ["speed", 3.6, "м/с", "m/s", /^(м\/с|m\/s)$/u],
  ["time", 1, "с", "s", /^(с|сек|секунд\p{L}*|s|sec|seconds?)$/u], ["time", 60, "мин", "min", /^(мин|минут\p{L}*|min|minutes?)$/u], ["time", 3600, "ч", "h", /^(ч|час|час[аоы]\p{L}*|h|hours?)$/u], ["time", 86400, "дн.", "d", /^(день|дн\p{L}*|сут\p{L}*|d|days?)$/u],
  ["heat", 0, "°C", "°C", /^(°?[cс]|цельси\p{L}*|celsius)$/u], ["heat", 1, "°F", "°F", /^(°?[fф]|фаренгейт\p{L}*|fahrenheit)$/u],
];

/** In Russian a comma is the point of a number, in English it stands between thousands. */
function plainNumbers(text, language) {
  let s = text.toLowerCase().replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, "$1");
  if (language === "en") s = s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  return s.replace(/(\d),(?=\d)/g, "$1.").replace(/[−–]/g, "-");
}

function answer(value, language, unit = "") {
  const exact = Number(value.toPrecision(12));
  if (!Number.isFinite(exact)) return null;
  const size = Math.abs(exact);
  const strange = size !== 0 && (size < 1e-4 || size >= 1e15);
  const form = (useGrouping) => (strange ? String(Number(exact.toPrecision(6))).replace(".", language === "ru" ? "," : ".") : exact.toLocaleString(language, { maximumFractionDigits: 4, useGrouping })).replace(/^-0$/, "0");
  return { text: form(true) + (unit && ` ${unit}`), copy: form(false) };
}

function units(text, language) {
  const m = /^(-?\d+(?:\.\d+)?) ?([°\p{L}/]+) (?:в|to|in|into) ([°\p{L}/]+)$/u.exec(text);
  if (!m) return null;
  const sense = (word) => UNITS.filter((u) => u[4].test(word));
  for (const from of sense(m[2])) for (const to of sense(m[3])) {
    if (from[0] !== to[0] || from === to) continue;
    const n = Number(m[1]);
    const value = from[0] === "heat" ? (from[1] ? (n - 32) / 1.8 : n * 1.8 + 32) : (n * from[1]) / to[1];
    return answer(value, language, to[language === "ru" ? 2 : 3]);
  }
  return null;
}

/** A date, a phone or a version: numbers held together by one sign without a space, or with a zero in front. */
const other = (s) => /\d-\d+-\d|\d\/\d+\/\d|(^|[^\d.])0\d/.test(s) || /^24\/7$/.test(s);

function work(s) {
  const parts = s.match(/\d+(?:\.\d+)?|от|of|[-+*/^()%]|[^\s]/g) ?? [];
  let i = 0;
  let worked = false;
  const fail = () => { throw new SyntaxError(s); };
  const take = (part) => parts[i] === part && ++i;
  const done = (v) => { worked = true; return { v }; };
  const atom = () => {
    if (take("(")) { const { v } = sumOf(); return take(")") ? { v } : fail(); }
    const part = parts[i++];
    if (!/^\d/.test(part ?? "")) fail();
    if (!take("%")) return { v: Number(part) };
    return take("от") || take("of") ? done((Number(part) / 100) * signed().v) : { v: Number(part) / 100, share: true };
  };
  const power = () => { const a = atom(); return take("^") ? done(a.v ** signed().v) : a; };
  const signed = () => (take("-") ? { v: -signed().v } : power());
  const product = () => {
    let a = signed();
    for (;;) {
      if (take("*")) a = done(a.v * signed().v);
      else if (take("/")) a = done(a.v / signed().v);
      else return a;
    }
  };
  const sumOf = () => {
    let a = product();
    for (;;) {
      const sign = take("+") ? 1 : take("-") ? -1 : 0;
      if (!sign) return a;
      const b = product();
      a = done(a.v + sign * (b.share ? a.v * b.v : b.v)); // 100 + 10% is 110
    }
  };
  const { v } = sumOf();
  return worked && i === parts.length ? v : fail();
}

export function sum(text, language) {
  text = text.trim().replace(/ ?=$/, ""); // as on a calculator
  if (!/\d/.test(text) || text.length > LONGEST) return null;
  const s = plainNumbers(text, language).replace(/\s+/g, " ");
  const changed = units(s, language);
  if (changed || other(s)) return changed;
  try {
    return answer(work(s.replace(/[×х](?= ?[\d(-])/g, "*").replace(/÷/g, "/")), language);
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}
