/**
 * Writes out what a voice stumbles over: short words, units, signs, centuries, addresses. Russian needs the right case,
 * which mostly follows from the word before. Where it does not, the text stays as it is. Nothing here touches the browser.
 */

/** A text that remembers where in the book each of its letters stands. */
export class Line {
  text = "";
  from = [];
  to = [];

  /** Adds words that stand in the book from the place `at` on. */
  add(words, at) {
    this.text += words;
    for (let i = 0; i < words.length; i++) { this.from.push(at + i); this.to.push(at + i + 1); }
    return this;
  }
  /** Adds words that are not in the book. They belong to the letter before them. */
  put(words) {
    const at = this.to.at(-1) ?? 0;
    this.text += words;
    for (let i = 0; i < words.length; i++) { this.from.push(at); this.to.push(at); }
    return this;
  }
  join({ text, from, to }) {
    this.text += text;
    for (let i = 0; i < from.length; i++) { this.from.push(from[i]); this.to.push(to[i]); }
    return this;
  }
  cut(start, end = this.text.length) {
    const line = new Line();
    line.text = this.text.slice(start, end);
    line.from = this.from.slice(start, end);
    line.to = this.to.slice(start, end);
    return line;
  }
  /** Replaces what `pattern` finds by `make(match, before, after)`. Null leaves it alone. */
  swap(pattern, make) {
    let out = null;
    let last = 0;
    for (const m of this.text.matchAll(pattern)) {
      const end = m.index + m[0].length;
      const words = make(m, this.text.slice(Math.max(0, m.index - AROUND), m.index), this.text.slice(end, end + AROUND));
      if (words === null || words === undefined || words === m[0] || !m[0]) continue;
      out ??= new Line();
      out.join(this.cut(last, m.index));
      const [from, to] = [this.from[m.index], this.to[end - 1]];
      out.text += words;
      for (let i = 0; i < words.length; i++) { out.from.push(from); out.to.push(to); }
      last = end;
    }
    if (!out) return;
    out.join(this.cut(last));
    Object.assign(this, { text: out.text, from: out.from, to: out.to });
  }
}
const AROUND = 40;

/** The language that most letters are written in, or null without letters. */
export function tongue(text) {
  const count = (script) => text.match(script)?.length ?? 0;
  const [cyrillic, latin] = [count(/\p{Script=Cyrillic}/gu), count(/\p{Script=Latin}/gu)];
  return cyrillic + latin === 0 ? null : cyrillic >= latin ? "ru" : "en";
}

/* ---------- small helpers ---------- */

/** The word right before, in small letters. An empty string at the beginning, and a sign if there is one. */
const wordBefore = (before) => /(\p{L}+|[^\s\p{L}])\s*$/u.exec(before)?.[1].toLowerCase() ?? "";
const any = (words) => { const all = new Set(words.split(" ")); return (word) => all.has(word); };
/** A short word that took its full stop along gives it back when the sentence ends there. */
const stop = (word, after) => (/^\s*$|^\s+[«"„“(]?\p{Lu}/u.test(after) ? `${word}.` : word);
const like = (sample, word) => (/^\p{Lu}/u.test(sample) ? word[0].toUpperCase() + word.slice(1) : word);
const START = String.raw`(?<![\p{L}\p{N}])`;
const END = String.raw`(?![\p{L}\p{N}])`;
const re = (source, flags = "gu") => new RegExp(source, flags);

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };
/** The number, or null if these letters are none. */
function roman(letters) {
  const list = [...letters.replaceAll("Х", "X").replaceAll("І", "I")].map((c) => ROMAN[c]);
  const sum = list.reduce((n, v, i) => n + (v < (list[i + 1] ?? 0) ? -v : v), 0);
  return written(sum) === letters.replaceAll("Х", "X").replaceAll("І", "I") ? sum : null;
}
const written = (n) => [["C", 100], ["XC", 90], ["L", 50], ["XL", 40], ["X", 10], ["IX", 9], ["V", 5], ["IV", 4], ["I", 1]]
  .reduce(([text, rest], [sign, value]) => [text + sign.repeat(Math.floor(rest / value)), rest % value], ["", n])[0];
// Limited in length, and begun only at its beginning, so that pages full of digits stay quick.
const NUMBER = String.raw`\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,6}(?:[.,]\d{1,12})?|\d{1,15}(?:[.,]\d{1,12})?`;
const BEGIN = String.raw`(?<!\d|\d[.,])`;

/* ---------- Russian ---------- */

const ORDINALS = "перв втор трет четвёрт пят шест седьм восьм девят десят одиннадцат двенадцат тринадцат четырнадцат пятнадцат шестнадцат семнадцат восемнадцат девятнадцат двадцат".split(" ");
const MALE = { nom: "ый", gen: "ого", dat: "ому", ins: "ым", pre: "ом" }, FEMALE = { nom: "ая", acc: "ую", gen: "ой", dat: "ой", ins: "ой", pre: "ой" };
const THIRD = { nom: "ий", gen: "ьего", dat: "ьему", ins: "ьим", pre: "ьем" }, THIRD_FEMALE = { nom: "ья", acc: "ью", gen: "ьей", dat: "ьей", ins: "ьей", pre: "ьей" };
/** "девятнадцатого": the 19th, in the case that is asked for. Null for numbers that no century and no ruler has. */
function ordinal(n, form, female = false) {
  if (!n || n > 29) return null;
  if (n > 20) return `двадцать ${ordinal(n - 20, form, female)}`;
  if (n === 3) return ORDINALS[2] + (female ? THIRD_FEMALE : THIRD)[form];
  const ending = !female && form === "nom" && [2, 6, 7, 8].includes(n) ? "ой" : (female ? FEMALE : MALE)[form];
  return ORDINALS[n - 1] + ending;
}
const capital = (word) => word && word.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

/** Words that ask for the second case: "до 5 килограммов". */
const OF = any("до от около более менее больше меньше свыше порядка без из после для с со кроме против");
const IN = any("в во о об при");
const ON = any("на за по через");
const TO = any("к ко");
const NOTHING = (word) => !word || /^[^\p{L}\d]$/u.test(word); // the beginning, or a sign like "("

const yearWord = (word) => (IN(word) || TO(word) ? "году" : ON(word) || NOTHING(word) ? "год" : "года");
const yearsWord = (word) => (IN(word) ? "годах" : TO(word) ? "годам" : ON(word) || NOTHING(word) ? "годы" : "годов");

/** One, a few, many: "1 рубль, 3 рубля, 5 рублей". */
function counted(number, [one, few, many], before = "") {
  const clean = number.replace(/[\s\u00a0\u202f]/g, "");
  if (/[.,]/.test(clean)) return few;
  const [ten, last] = [Number(clean.slice(-2)), Number(clean.slice(-1))];
  const single = last === 1 && ten !== 11;
  if (OF(wordBefore(before))) return single ? few : many;
  return single ? one : last >= 2 && last <= 4 && !(ten >= 12 && ten <= 14) ? few : many;
}
const UNITS_RU = {
  "км/ч": ["километр в час", "километра в час", "километров в час"], "м/с": ["метр в секунду", "метра в секунду", "метров в секунду"],
  "км²": ["квадратный километр", "квадратных километра", "квадратных километров"], "м²": ["квадратный метр", "квадратных метра", "квадратных метров"], "см²": ["квадратный сантиметр", "квадратных сантиметра", "квадратных сантиметров"], "м³": ["кубический метр", "кубических метра", "кубических метров"],
  "км": ["километр", "километра", "километров"], "см": ["сантиметр", "сантиметра", "сантиметров"], "мм": ["миллиметр", "миллиметра", "миллиметров"], "м": ["метр", "метра", "метров"],
  "кг": ["килограмм", "килограмма", "килограммов"], "мг": ["миллиграмм", "миллиграмма", "миллиграммов"], "г": ["грамм", "грамма", "граммов"], "мл": ["миллилитр", "миллилитра", "миллилитров"], "л": ["литр", "литра", "литров"], "га": ["гектар", "гектара", "гектаров"],
  "ч": ["час", "часа", "часов"], "мин": ["минута", "минуты", "минут"], "сек": ["секунда", "секунды", "секунд"],
  "тыс": ["тысяча", "тысячи", "тысяч"], "млн": ["миллион", "миллиона", "миллионов"], "млрд": ["миллиард", "миллиарда", "миллиардов"], "трлн": ["триллион", "триллиона", "триллионов"],
  "руб": ["рубль", "рубля", "рублей"], "₽": ["рубль", "рубля", "рублей"], "коп": ["копейка", "копейки", "копеек"], "долл": ["доллар", "доллара", "долларов"], "$": ["доллар", "доллара", "долларов"], "€": ["евро", "евро", "евро"],
  "%": ["процент", "процента", "процентов"], "°C": ["градус Цельсия", "градуса Цельсия", "градусов Цельсия"], "°": ["градус", "градуса", "градусов"],
};
const escaped = (units) => Object.keys(units).map((u) => u.replace(/[$/]/g, "\\$&")).join("|");

/** "стр. 5": the word before tells the case. In order: who, about whom, whom, of whom, to whom. */
const PLACES = { "стр": "страница странице страницу страницы странице", "рис": "рисунок рисунке рисунок рисунка рисунку", "табл": "таблица таблице таблицу таблицы таблице", "гл": "глава главе главу главы главе", "п": "пункт пункте пункт пункта пункту", "ст": "статья статье статью статьи статье", "с": "страница странице страницу страницы странице" };
const LOOK = any("смотри через за");
const PLAIN_RU = { "т\\.\\s?е": "то есть", "т\\.\\s?д": "так далее", "т\\.\\s?п": "тому подобное", "т\\.\\s?к": "так как", "напр": "например", "и\\s+др": "и другие", "и\\s+пр": "и прочее", "см": "смотри", "ср": "сравни", "н\\.\\s?э": "нашей эры", "им": "имени", "проф": "профессор", "акад": "академик" };
/** Only these can end a sentence. */
const LAST = /далее|подобное|другие|прочее|эры/;

const MEN = "Чарльз|Пётр|Петр|Александр|Людовик|Павел|Павл|Иван|Карл|Генрих|Фридрих|Вильгельм|Георг|Эдуард|Наполеон|Франциск|Филипп|Иоанн|Фёдор|Федор|Рамзес|Ричард|Сигизмунд|Леопольд|Густав|Якоб|Яков";
const SOFT = "Никола|Васили|Алексе|Пи|Юли|Григори|Климент"; // "Николай", "Николая"
const WOMEN = "Екатерин|Елизавет|Анн|Маргарит";
const CASES = { "": "nom", "а": "gen", "у": "dat", "ом": "ins", "е": "pre", "й": "nom", "я": "gen", "ю": "dat", "ем": "ins", "и": "pre" };
const HER = { "а": "nom", "ы": "gen", "е": "dat", "у": "acc", "ой": "ins" };
const X = "[IVXХІ]";
const AGE = { "": ["nom", "век"], "а": ["gen", "века"], "у": ["dat", "веку"], "ом": ["ins", "веком"], "е": ["pre", "веке"], "ов": ["gen", "веков"], "ам": ["dat", "векам"], "ах": ["pre", "веках"], "ами": ["ins", "веками"] };

/** Which case a century has when only "в." is written. */
function age(word, many) {
  if (IN(word)) return many ? ["pre", "веках"] : ["pre", "веке"];
  if (TO(word)) return many ? ["dat", "векам"] : ["dat", "веку"];
  if (ON(word) || NOTHING(word)) return many ? ["nom", "века"] : ["nom", "век"];
  return many ? ["gen", "веков"] : ["gen", "века"];
}

const YEAR = String.raw`(?:1\d{3}|20\d\d)`;
const RUSSIAN = [
  // Years. Grams are never written with a full stop after a number that looks like a year.
  [re(String.raw`${START}(\d{3,4}\s?[–—-]\s?\d{2,4})\s?гг?(?:\.|${END})`), (m, before, after) => stopped(m, `${m[1]} ${yearsWord(wordBefore(before))}`, after)],
  [re(String.raw`${START}(\d{1,4}-?(е|х|ые|ых|м|ми|ым|ыми))\s?гг?(?:\.|${END})`), (m, before, after) => stopped(m, `${m[1]} ${/х$/.test(m[2]) ? (IN(wordBefore(before)) ? "годах" : "годов") : /е$/.test(m[2]) ? "годы" : "годам"}`, after)],
  [re(String.raw`${START}(\d{3,4})\s?гг\.`), (m, before, after) => stop(`${m[1]} ${yearsWord(wordBefore(before))}`, after)],
  [re(String.raw`${START}(?:(\d{3,4})\s?г\.|(${YEAR})\s?г${END})`), (m, before, after) => stopped(m, `${m[1] ?? m[2]} ${yearWord(wordBefore(before))}`, after)],
  // Towns.
  [re(String.raw`(?<![\p{L}\p{N}]|\d\s)г\.\s?(?=\p{Lu}\p{Ll})`), (_, before) => { const w = wordBefore(before); return `${IN(w) ? "городе" : TO(w) || w === "по" ? "городу" : OF(w) || w === "у" ? "города" : "город"} `; }],
  // Centuries.
  [re(String.raw`${START}(${X}{1,6})(?:(\s?[–—-]\s?)(${X}{1,6}))?\s?(?:(вв?)\.|век(а|у|ом|е|ов|ам|ах|ами|)${END})`), (m, before, after) => {
    const [, first, dash, second, short, ending] = m;
    const word = wordBefore(before);
    const [form, noun] = short ? age(word, Boolean(second) || short === "вв") : second && ending === "а" ? ["nom", "века"] : AGE[ending];
    const words = [first, second].filter(Boolean).map((l) => ordinal(roman(l), form));
    if (words.includes(null)) return null;
    return stopped({ 0: short ? "." : "" }, `${words.join(dash ?? "")} ${noun}`, after);
  }],
  // Rulers.
  [re(String.raw`${START}(${MEN})(а|у|ом|е|)\s+([IVX]{1,5})${END}`), (m) => ruler(m, CASES[m[2]])],
  [re(String.raw`${START}(${SOFT})(й|я|ю|ем|и|е)\s+([IVX]{1,5})${END}`), (m) => ruler(m, CASES[m[2]])],
  [re(String.raw`${START}(${WOMEN})(а|ы|е|у|ой)\s+([IVX]{1,5})${END}`), (m) => ruler(m, HER[m[2]], true)],
  // Numbers of chapters.
  [re(String.raw`${START}((?:глав|част|том|раздел|книг|акт|сцен|песн|действи|класс|приложени)\p{L}{0,3}\s+)([IVXLC]{1,7})${END}`, "giu"), (m) => number(m)],
  [/^(\s*)([IVXLC]{1,7})(?=\.?\s*$)/gu, (m) => number(m)],
  // Short words that are always the same.
  ...Object.entries(PLAIN_RU).map(([short, whole]) => [re(String.raw`(?<![\p{L}\p{N}]|\d\s)${short}\.`, "giu"), (m, _, after) => { const word = like(m[0], whole); return LAST.test(whole) ? stop(word, after) : word; }]),
  [re(String.raw`${START}г-(н|на|ну|ном|не|жа|жи|жу|жой|же)${END}`), (m) => `госп${{ "н": "один", "на": "одина", "ну": "одину", "ном": "одином", "не": "одине", "жа": "ожа", "жи": "ожи", "жу": "ожу", "жой": "ожой", "же": "оже" }[m[1]]}`],
  [re(String.raw`${START}(стр|рис|табл|гл|п|ст|с)\.\s?(?=\d)`, "giu"), (m, before) => {
    const word = wordBefore(before);
    const short = m[1].toLowerCase();
    // One letter alone may be anything.
    if (short === "с" && !["(", "[", ","].includes(word)) return null;
    const whole = PLACES[short].split(" ")[IN(word) || word === "на" ? 1 : LOOK(word) || word === "и" && /смотри/i.test(before) ? 2 : OF(word) ? 3 : TO(word) || word === "по" ? 4 : 0];
    return `${like(m[0], whole)} `;
  }],
  [re(String.raw`${START}ул\.\s?(?=\p{Lu})`), (_, before) => { const w = wordBefore(before); return `${IN(w) || w === "на" || w === "по" || TO(w) ? "улице" : OF(w) ? "улицы" : "улица"} `; }],
  // Numbers and what they count.
  [re(String.raw`\$\s?(${NUMBER})(\s?(?:тыс|млн|млрд|трлн)\.?)?`), (m) => `${m[1]}${m[2] ? `${m[2]} $` : " $"}`],
  [re(String.raw`${BEGIN}(${NUMBER})\s?(${escaped(UNITS_RU)})(\.?)(?![\p{L}\p{N}²³])`), (m, before, after) => {
    if (m[2] === "г" && m[3]) return null;
    return stopped({ 0: m[3] }, `${m[1]} ${counted(m[1], UNITS_RU[m[2]], before)}`, after);
  }],
  [re(String.raw`(?<=(?:тысяч\p{L}?|миллион\p{L}{0,2}|миллиард\p{L}{0,2}|триллион\p{L}{0,2})\s)(${escaped(UNITS_RU)})(\.?)(?![\p{L}\p{N}])`), (m, _, after) => stopped({ 0: m[2] }, UNITS_RU[m[1]][2], after)],
  [/№№\s?(?=\d)/gu, () => "номера "],
  [/№\s?(?=\d)/gu, () => "номер "],
  [/§\s?(?=\d)/gu, () => "параграф "],
];
const stopped = (m, words, after) => (m[0].endsWith(".") ? stop(words, after) : words);
const number = (m) => { const n = roman(m[2]); return n === null ? null : m[1] + n; };
function ruler(m, form, female) {
  const word = capital(ordinal(roman(m[3]), form, female));
  return word ? `${m[1]}${m[2]} ${word}` : null;
}

/* ---------- English ---------- */

const NTH = "First Second Third Fourth Fifth Sixth Seventh Eighth Ninth Tenth Eleventh Twelfth Thirteenth Fourteenth Fifteenth Sixteenth Seventeenth Eighteenth Nineteenth Twentieth".split(" ");
const nth = (n) => (!n || n > 29 ? null : n > 20 ? `Twenty-${NTH[n - 21].toLowerCase()}` : NTH[n - 1]);
const RULERS = "Elizabeth|Charles|James|George|Henry|Edward|William|Richard|Napoleon|Nicholas|Peter|Alexander|Catherine|Francis|Philip|Louis|Frederick|Mary|John";
const UNITS_EN = { "km/h": ["kilometer per hour", "kilometers per hour"], "mph": ["mile per hour", "miles per hour"], "km²": ["square kilometer", "square kilometers"], "m²": ["square meter", "square meters"], "km": ["kilometer", "kilometers"], "cm": ["centimeter", "centimeters"], "mm": ["millimeter", "millimeters"], "m": ["meter", "meters"], "kg": ["kilogram", "kilograms"], "mg": ["milligram", "milligrams"], "g": ["gram", "grams"], "lbs": ["pound", "pounds"], "lb": ["pound", "pounds"], "°C": ["degree Celsius", "degrees Celsius"], "°F": ["degree Fahrenheit", "degrees Fahrenheit"], "°": ["degree", "degrees"], "%": ["percent", "percent"] };
const COINS = { "$": ["dollar", "dollars"], "€": ["euro", "euros"], "£": ["pound", "pounds"] };
const PLAIN_EN = { "e\\.\\s?g": "for example", "i\\.\\s?e": "that is", "etc": "et cetera", "vs": "versus", "approx": "approximately" };
const PLACES_EN = { "pp": "pages", "p": "page", "figs": "figures", "fig": "figure", "ch": "chapter", "vol": "volume", "sec": "section", "no": "number", "nos": "numbers", "eq": "equation" };

const ENGLISH = [
  [re(String.raw`${START}((?:Chapter|Part|Book|Volume|Act|Scene|Section|War|Appendix|Figure|Table|Type|Class|Phase|Title|Article)\s+)([IVXLC]{1,7})${END}`, "giu"), (m) => number(m)],
  [/^(\s*)([IVXLC]{1,7})(?=\.?\s*$)/gu, (m) => number(m)],
  [re(String.raw`${START}(?:(${RULERS})\s+([IVX]{1,5})|(\p{Lu}\p{Ll}{2,20})\s+([IVX]{2,5}))${END}`), (m) => { const word = nth(roman(m[2] ?? m[4])); return word && `${m[1] ?? m[3]} the ${word}`; }],
  ...Object.entries(PLAIN_EN).map(([short, whole]) => [re(String.raw`${START}${short}\.`, "giu"), (m, _, after) => stop(like(m[0], whole), after)]),
  // "figure" is written small in a sentence, however the short word was.
  [re(String.raw`${START}(pp|p|figs|fig|ch|vol|sec|nos|no|eq)\.\s?(?=\d)`, "giu"), (m, before) => `${NOTHING(wordBefore(before)) && !/[(,]\s*$/.test(before) ? like(m[0], PLACES_EN[m[1].toLowerCase()]) : PLACES_EN[m[1].toLowerCase()]} `],
  [re(String.raw`([$€£])\s?(${NUMBER.replaceAll("[.,]", "[.]").replace(String.raw`[ \u00a0\u202f]`, "[,]")})(\s(?:thousand|million|billion|trillion)${END})?`), (m) => `${m[2]}${m[3] ?? ""} ${COINS[m[1]][m[2] === "1" && !m[3] ? 0 : 1]}`],
  [re(String.raw`${BEGIN}(\d{1,15}(?:[.,]\d{1,12}){0,6})\s?(${escaped(UNITS_EN)})(?![\p{L}\p{N}²³])`), (m) => `${m[1]} ${UNITS_EN[m[2]][m[1] === "1" ? 0 : 1]}`],
  [/§\s?(?=\d)/gu, () => "section "],
];

/* ---------- both ---------- */

const SITE = /(?:https?:\/\/|(?<![\p{L}\p{N}.])www\.)(?:www\.)?([\p{L}\p{N}.-]{1,253})(?:[/?#:][^\s<>«»"“”]*)?/giu;
const SIGNS = { ru: [" и ", " равно ", " плюс ", "минус ", "примерно ", " точка "], en: [" and ", " equals ", " plus ", "minus ", "about ", " dot "] };

/** Signs that no voice can say, whatever the language. */
const CLEAN = [
  [/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\uffff\ue000-\uf8ff]+/gu, () => ""],
  [/\s?\[\d{1,3}(?:\s?[,–-]\s?\d{1,3})*\]/gu, () => ""], // the number of a note
  [/(?<=[\p{L}\p{P}])[¹²³⁰⁴-⁹]+(?=[\s\p{P}]|$)/gu, (m, before) => (/(?:^|[^\p{L}])(?:км|м|см|мм|km|m|cm|mm)$/u.test(before) ? null : "")],
  [/(?<=\p{L}[.,;:!?]?)\*{1,3}(?!\p{L})|[•▪◦●■►□◆★☆]+|_{2,}|={3,}|[-–—]{3,}/gu, () => ""],
  [/\.{4,}|…{2,}|(?:\. ){3,}\.?/gu, () => "…"],
  [/\|/gu, () => ","],
];

/** Changes a line in place, so that it can be said. `lang` is used when the line itself does not tell, or always when it is `sure`. */
export function wordsFor(line, lang = "ru", sure = false) {
  const run = (rules) => { for (const [pattern, make] of rules) line.swap(pattern, make); };
  run(CLEAN);
  const own = (sure ? null : tongue(line.text.replace(SITE, ""))) ?? lang;
  const [and, equal, plus, minus, about, dot] = SIGNS[own];
  line.swap(SITE, (m) => { const end = /[.,;:!?)\]]+$/.exec(m[0])?.[0] ?? ""; const name = m[1].replace(/[.-]+$/, ""); return name && name.replaceAll(".", dot) + end; });
  run([
    [/(\S)\s?&\s?(?=\S)/gu, (m) => (/\s/.test(m[0]) ? m[1] + and : null)],
    [/(?<=[\p{L}\d)]\s?)=(?=\s?[\p{L}\d(−-])/gu, () => equal],
    [/(?<=\d\s?)\+(?=\s?\d)/gu, () => plus],
    [/(?<![\p{L}\d)–—-]|\d\s)−\s?(?=\d)/gu, () => minus],
    [/[≈~]\s?(?=\d)/gu, () => about],
  ]);
  run(own === "ru" ? RUSSIAN : ENGLISH);
  // A title in capitals would be spelled letter by letter.
  if (!/\p{Ll}/u.test(line.text)) {
    let first = true;
    line.swap(/\p{Lu}{4,}/gu, ([word]) => { const [head, ...rest] = word; const out = (first ? head : head.toLowerCase()) + rest.join("").toLowerCase(); first = false; return /[аеёиоуыэюяaeiouy]/i.test(word) ? out : null; });
  }
}
