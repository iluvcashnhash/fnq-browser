/**
 * Writes numbers as Russian words, for a voice that knows no digits. The case comes from the word before and the noun
 * after. Where neither tells, it is the first one. Nothing here touches the browser.
 */

/* Cases in this order everywhere: who, of whom, to whom, whom, by whom, about whom. */
const NOM = 0, GEN = 1, DAT = 2, ACC = 3, INS = 4, PRE = 5;
const M = 0, F = 1, N = 2, MANY = 3;

const row = (words) => words.split(" ");
const ONE = [row("один одного одному один одним одном"), row("одна одной одной одну одной одной"), row("одно одного одному одно одним одном")];
const TWO = row("два двух двум два двумя двух"), TWO_F = ["две", "двух", "двум", "две", "двумя", "двух"];
const SMALL = { 3: row("три трёх трём три тремя трёх"), 4: row("четыре четырёх четырём четыре четырьмя четырёх"), 8: row("восемь восьми восьми восемь восемью восьми") };
const SOFT = { 5: "пят", 6: "шест", 7: "сем", 9: "девят", 10: "десят", 11: "одиннадцат", 12: "двенадцат", 13: "тринадцат", 14: "четырнадцат", 15: "пятнадцат", 16: "шестнадцат", 17: "семнадцат", 18: "восемнадцат", 19: "девятнадцат", 20: "двадцат", 30: "тридцат" };
for (const [n, stem] of Object.entries(SOFT)) SMALL[n] = ["ь", "и", "и", "ь", "ью", "и"].map((end) => stem + end);
const TENS = { 5: "десят", 6: "десят", 7: "десят", 8: "десят" };
for (const n of Object.keys(TENS)) SMALL[n * 10] = SMALL[n].map((w, c) => w + ["десят", "десяти", "десяти", "десят", "десятью", "десяти"][c]);
SMALL[40] = row("сорок сорока сорока сорок сорока сорока");
SMALL[90] = row("девяносто девяноста девяноста девяносто девяноста девяноста");
SMALL[100] = row("сто ста ста сто ста ста");
SMALL[200] = row("двести двухсот двумстам двести двумястами двухстах");
SMALL[300] = row("триста трёхсот трёмстам триста тремястами трёхстах");
SMALL[400] = row("четыреста четырёхсот четырёмстам четыреста четырьмястами четырёхстах");
for (const n of [5, 6, 7, 8, 9]) SMALL[n * 100] = SMALL[n].map((w, c) => w + ["сот", "сот", "стам", "сот", "стами", "стах"][c]);

/** One, a few, many, each in all cases. */
const noun = (stem, one, many) => [one.map((e) => stem + e), many.map((e) => stem + e)];
const LARGE = [
  [1e12, M, ...noun("триллион", ["", "а", "у", "", "ом", "е"], ["ы", "ов", "ам", "ы", "ами", "ах"])],
  [1e9, M, ...noun("миллиард", ["", "а", "у", "", "ом", "е"], ["ы", "ов", "ам", "ы", "ами", "ах"])],
  [1e6, M, ...noun("миллион", ["", "а", "у", "", "ом", "е"], ["ы", "ов", "ам", "ы", "ами", "ах"])],
  [1e3, F, ...noun("тысяч", ["а", "и", "е", "у", "ей", "е"], ["и", "", "ам", "и", "ами", "ах"])],
];

/** 0 for "1 рубль", 1 for "3 рубля", 2 for "5 рублей". */
export const amount = (n) => (n % 100 >= 11 && n % 100 <= 14 ? 2 : n % 10 === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 ? 1 : 2);

function below(n, form, gender) {
  const out = [];
  if (n >= 100) { out.push(SMALL[n - (n % 100)][form]); n %= 100; }
  if (n > 20 && n % 10) { out.push(SMALL[n - (n % 10)][form]); n %= 10; }
  if (n === 1) out.push(ONE[gender === MANY ? M : gender][form]);
  else if (n === 2) out.push((gender === F ? TWO_F : TWO)[form]);
  else if (n) out.push(SMALL[n][form]);
  return out;
}

/** Every word that a number can consist of. */
const NUMBERS = new Set([...ONE, TWO, TWO_F, ...Object.values(SMALL), ...LARGE.flatMap(([, , one, many]) => [one, many])].flat());

/** "двадцать один". For whole numbers under a quadrillion. */
export function cardinal(n, form = NOM, gender = M) {
  if (n === 0) return row("ноль нуля нулю ноль нулём нуле")[form];
  const out = [];
  for (const [size, kind, one, many] of LARGE) {
    const count = Math.floor(n / size);
    if (!count) continue;
    n %= size;
    // "тысяча", and not "одна тысяча".
    if (count > 1) out.push(...below(count, form, kind));
    const sort = amount(count);
    const direct = form === NOM || form === ACC;
    out.push(sort === 0 ? one[form] : !direct ? many[form] : sort === 1 ? one[GEN] : many[GEN]);
  }
  return [...out, ...below(n, form, gender)].join(" ");
}

const STEMS = { 1: "перв", 2: "втор", 4: "четвёрт", 5: "пят", 6: "шест", 7: "седьм", 8: "восьм", 9: "девят", 40: "сороков", 90: "девяност", 100: "сот", 200: "двухсот", 300: "трёхсот", 400: "четырёхсот" };
for (const n of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 30]) STEMS[n] = SOFT[n];
for (const n of [50, 60, 70, 80]) STEMS[n] = `${SMALL[n / 10][GEN]}десят`;
for (const n of [500, 600, 700, 800, 900]) STEMS[n] = `${SMALL[n / 100][GEN]}сот`;
const ENDINGS = [row("ый ого ому ый ым ом"), row("ая ой ой ую ой ой"), row("ое ого ому ое ым ом"), row("ые ых ым ые ыми ых")];
const THIRD = [row("ий ьего ьему ий ьим ьем"), row("ья ьей ьей ью ьей ьей"), row("ье ьего ьему ье ьим ьем"), row("ьи ьих ьим ьи ьими ьих")];

/** "двадцать первый". */
export function ordinal(n, form = NOM, gender = M) {
  if (n === 0) return `нулев${gender === M && (form === NOM || form === ACC) ? "ой" : ENDINGS[gender][form]}`;
  for (const [size, , one, many] of LARGE) {
    if (n % size) continue;
    // "двухтысячный", "миллионный"
    const count = n / size;
    if (count > 999) return `${cardinal(n - (n % (size * 1000)))} ${ordinal(n % (size * 1000), form, gender)}`.trim();
    return (count === 1 ? "" : joined(count)) + (size === 1000 ? many[GEN] : one[NOM]) + "н" + ENDINGS[gender][form];
  }
  const last = n % 100 === 0 ? n % 1000 : n % 100 <= 20 || n % 10 === 0 ? n % 100 : n % 10;
  const head = n - last ? `${cardinal(n - last)} ` : "";
  if (last === 3) return `${head}трет${THIRD[gender][form]}`;
  const hard = gender === M && (form === NOM || form === ACC) && [2, 6, 7, 8, 40].includes(last);
  return head + STEMS[last] + (hard ? "ой" : ENDINGS[gender][form]);
}

/** The first part of a long word: "двадцатипяти|летний". */
function joined(n) {
  if (n === 1) return "одно";
  if (n === 1000) return "тысяче";
  const whole = { 90: "девяносто", 100: "сто" };
  const parts = [n - (n % 100), n % 100 > 20 && n % 10 ? (n % 100) - (n % 10) : n % 100, n % 100 > 20 && n % 10 ? n % 10 : 0].filter(Boolean);
  return parts.map((p) => whole[p] ?? (p === 1 ? "одно" : p === 2 ? "двух" : SMALL[p][GEN])).join("");
}

/* ---------- the words around ---------- */

const among = (words) => { const all = new Set(row(words)); return (w) => all.has(w); };
const OF = among("до от около более менее больше меньше свыше порядка без из после для с со кроме против у среди ото безо старше младше выше ниже дольше течение течении протяжении возрасте размере количестве ни возле вокруг половины большинства");
const TO = among("к ко благодаря согласно");
const BY = among("между над перед");
const ABOUT = among("в во о об при на");
const lastWord = (before) => /([а-яё-]+)[\s«"(]*$/iu.exec(before)?.[1].toLowerCase() ?? "";
const nextWords = (after) => /^\s*((?:[а-яё-]+\s*){0,3})/iu.exec(after)?.[1].toLowerCase().trim().split(/\s+/) ?? [];
/** The noun that is counted: adjectives before it are passed over. */
function counted(after) {
  const words = nextWords(after);
  const adjective = words.find((w) => /(?:ых|их|ые|ие|ыми|ими|ым|им|ый|ий|ой|ая|яя|ую|юю|ое|ее)$/u.test(w)) === words[0] ? words[0] : "";
  return { noun: (adjective ? words[1] : words[0]) ?? "", adjective };
}

/* A number before one of these, in the singular, tells which one and not how many: "на 3 этаже", "5 класс". */
const RANKS = [
  [M, "этаж класс курс квартал век подъезд этап тур съезд раунд сезон том ряд вагон корпус отдел канал период тайм месяц разряд созыв размер конгресс фестиваль чемпионат сет гейм матч", { "": NOM, "а": GEN, "у": DAT, "ом": INS, "ем": INS, "е": PRE }],
  [M, "уров д", { "ень": NOM, "ня": GEN, "ню": DAT, "нем": INS, "нём": INS, "не": PRE }],
  [F, "минут секунд глав групп школ палат", { "а": NOM, "ы": GEN, "е": PRE, "у": ACC, "ой": INS }],
  [F, "недел", { "я": NOM, "и": GEN, "е": PRE, "ю": ACC, "ей": INS }],
  [N, "мест", { "о": NOM, "а": GEN, "у": DAT, "ом": INS, "е": PRE }],
];
const NOUNS = new Map(RANKS.flatMap(([gender, stems, ends]) => row(stems).flatMap((stem) => Object.entries(ends).map(([end, form]) => [stem + end, { gender, form, stem }]))));
/** With these even "1" and "21" tell which one: "21 век", "1 место". */
const ALWAYS = among("этаж класс курс квартал век подъезд этап тур съезд мест конгресс фестиваль чемпионат");
const TIME = among("минут секунд недел");

/** "3" in "на 3 этаже": its case and gender, or null when it counts. */
function rank(n, before, after) {
  const found = NOUNS.get(nextWords(after)[0]);
  if (!found || n < 1 || n > 999) return null;
  const { form, stem, gender } = found;
  // "дом 5 корпус 2"
  if (/(?:^|[^а-яё])(?:дома?|квартир[аы]|номер)\s+$/iu.test(before)) return null;
  const many = amount(n);
  // "в 1 минуте ходьбы", "21 минуту"
  if (many === 0 && !ALWAYS(stem) && (form === NOM || form === ACC || TIME(stem) && n === 1)) return null;
  // "3 этажа", "2 минуты" are counted, but "с 3 этажа" and "ученики 3 класса" are not.
  if (many === 1 && form === GEN && !(gender === M && (OF(lastWord(before)) || /^(?:учени|студент|выпускни|учебни|программ|родител|жител|итог|результат|показател|начал|кон[е]?ц)/u.test(lastWord(before))))) return null;
  // "дня", "месяца" after "1"
  if (many === 0 && form === GEN && !ALWAYS(stem)) return null;
  return { form, gender };
}

const ADJECTIVES = [[/(?:ая|яя)$/u, NOM, F], [/(?:ую|юю)$/u, ACC, F], [/(?:ой|ей)$/u, GEN, F], [/(?:ый|ий)$/u, NOM, M], [/(?:ого|его)$/u, GEN, M], [/(?:ому|ему)$/u, DAT, M], [/(?:ом|ем|ём)$/u, PRE, M], [/(?:ым|им)$/u, INS, M], [/(?:ое|ее)$/u, NOM, N], [/(?:ые|ие)$/u, NOM, MANY], [/(?:ых|их)$/u, GEN, MANY]];
const ENDS = [[/ия$/u, NOM, F], [/ии$/u, GEN, F], [/ию$/u, ACC, F], [/ией$/u, INS, F], [/[бвгджзйклмнпрстфхцчшщ]$/u, NOM, M]];
/** A Roman number before a noun: "II Мировая", "IX симфония". Null when the noun does not tell. */
export function roman(n, after) {
  const word = nextWords(after)[0];
  const noun = NOUNS.get(word);
  if (noun) return ordinal(n, noun.form, noun.gender);
  const [, form, gender] = (word.length > 4 && !/(?:ами|ями|ов|ев)$/u.test(word) && [...ADJECTIVES, ...ENDS].find(([end]) => end.test(word))) || [];
  return form === undefined ? null : ordinal(n, form, gender);
}

function caseOf(before, after) {
  const word = lastWord(before);
  const { noun } = counted(after);
  if (/(?:ами|ями|ьми)$/u.test(noun)) return INS;
  if (/(?:ах|ях)$/u.test(noun) && ABOUT(word)) return PRE;
  if (/(?:ам|ям)$/u.test(noun) && (TO(word) || word === "по")) return DAT;
  if (OF(word)) return GEN;
  if (word === "о" || word === "об") return PRE;
  if (TO(word)) return DAT;
  if (BY(word)) return INS;
  // "Подождите 1 минуту": the noun tells it alone.
  return ["в", "во", "на", "за", "через", "по"].includes(word) || /[ую]$/u.test(noun) ? ACC : NOM;
}

/** Men whose names end like women's, and the second case of men and things after "1". */
const HE = /^(?:мужчин|юнош|судь|дедушк|дяд|пап|коллег|глав(?=ы? государств))[аыияйе]$/u;
const OF_HIM = /^(?:года|рубля|доллара|часа|дня|месяца|процента|метра|\p{L}{2,5}метра|человека|литра|\p{L}*грамма|градуса|раза|случая|\p{L}*(?:тника|рника|дника|чика|щика|теля|ента|анта|иста|ора))$/u;

function genderOf(n, form, after) {
  if (![1, 2].includes(n % 10) || [11, 12].includes(n % 100)) return M;
  const { noun, adjective } = counted(after);
  if (/^(?:евро|кофе)$/u.test(noun) || HE.test(noun) || OF_HIM.test(noun)) return M;
  if (n % 10 === 2) return /(?:ы|и)$/u.test(noun) || /(?:ые|ие)$/u.test(adjective) ? F : M;
  if (/(?:ая|яя|ую|юю)$/u.test(adjective)) return F;
  if (form === NOM || form === ACC) return /[аяую]$/u.test(noun) ? F : /[ое]$/u.test(noun) ? N : M;
  return /(?:ы|и|ой|ей)$/u.test(noun) ? F : M;
}

/** Digits one after another, in groups that can be followed. */
const digits = (text) => text.match(/\d{1,3}/g).map((g) => [...g].map((d) => cardinal(Number(d))).join(" ")).join(", ");
/** "05" is "ноль пять". */
const group = (text) => (/^0\d/.test(text) ? `ноль ${group(text.slice(1))}` : cardinal(Number(text)));

function whole(text, form, gender) {
  if (/^0\d/.test(text) || text.length > 15) return text.length > 3 ? digits(text) : group(text);
  return cardinal(Number(text), form, gender);
}

function decimal(units, part, form) {
  if (part.length > 3) return `${whole(units, NOM, M)} запятая ${digits(part)}`;
  const of = form === GEN;
  const say = (n, one, one2, many) => (amount(n) === 0 ? `${cardinal(n, of ? GEN : NOM, F)} ${of ? one2 : one}` : `${cardinal(n, of ? GEN : NOM, F)} ${many}`);
  const name = ["десят", "сот", "тысячн"][part.length - 1];
  return `${say(Number(units), "целая", "целой", "целых")} ${say(Number(part), `${name}ая`, `${name}ой`, `${name}ых`)}`;
}

/* ---------- the rules ---------- */

const START = String.raw`(?<![\p{L}\p{N}]|\d[.,:/])`;
const END = String.raw`(?![\p{L}\p{N}])`;
const re = (source, flags = "giu") => new RegExp(source, flags);
const MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
const MONTH = MONTHS.join("|");
const YEAR = String.raw`(?:1\d{3}|20\d\d)`;
const DASH = String.raw`\s?[–—-]\s?`;

/** The 23rd of a month. Mostly it tells when something happened: "двадцать третьего". */
function day(n, before, after = "") {
  // "1 сентября — День знаний"
  if (/(?:^|[.!?…»:]\s*)$/u.test(before) && /^\s*[–—]/u.test(after)) return ordinal(n, NOM, N);
  const word = lastWord(before);
  if (["на", "по", "за"].includes(word)) return ordinal(n, ACC, N);
  if (TO(word)) return ordinal(n, DAT, N);
  if (["перед", "между"].includes(word)) return ordinal(n, INS, N);
  return /(?:сегодня|завтра|вчера|это|наступило)\s*[–—-]?\s*$/iu.test(before) ? ordinal(n, NOM, N) : ordinal(n, GEN, N);
}
const isDay = (n) => n >= 1 && n <= 31;

/** Case and number of "5-й", "5-го", "90-х". */
function ending(n, end, before, after) {
  const word = lastWord(before);
  // "5-й и 6-й этажи": the noun stands after the last one.
  after = after.replace(/^(?:\s*(?:и|или|,|[–—-])\s*\d{1,4}-\p{L}{1,3}){1,5}/u, "");
  const { noun } = counted(after);
  if (/^(?:й|ый|ий|ой)$/.test(end) && /^(?:этаж|класс|курс|квартал|век|подъезд|раунд|сезон|тур|том|ряд|год|раз|день|дн|месяц)/u.test(noun)) return ordinal(n);
  if (/^(?:ти|и|ми)$/.test(end) && n > 4) return cardinal(n, end === "ми" ? INS : GEN);
  if (n >= 2 && n <= 4 && /^(?:х|ёх|ех|м|ём|мя|ух|ум)$/.test(end) && !(end === "м" && /(?:е|у|ом|ем)$/u.test(noun))) return cardinal(n, end === "мя" ? INS : /м$/.test(end) ? DAT : GEN);
  if (/^(?:й|ый|ий|ой)$/.test(end)) return /(?:е|и|ы|ой|ей)$/u.test(noun) && noun !== "" ? ordinal(n, PRE, F) : ordinal(n);
  if (/^(?:го|ого|его)$/.test(end)) return ordinal(n, GEN);
  if (/^(?:му|ому|ему)$/.test(end)) return ordinal(n, DAT);
  if (/^(?:м|ом|ем|ым|им)$/.test(end)) return ordinal(n, /^[ыи]м$/.test(end) || !ABOUT(word) ? INS : PRE);
  if (/^(?:я|ая|ья)$/.test(end)) return ordinal(n, NOM, F);
  if (/^(?:ю|ую|ью)$/.test(end)) return ordinal(n, ACC, F);
  if (/^(?:е|ое|ье|ые|ие|ьи)$/.test(end)) return ordinal(n, NOM, /^[ыи]е$|^ьи$/.test(end) || n >= 10 && n % 10 === 0 && !/(?:о|е)$/u.test(noun) ? MANY : N);
  if (/^(?:х|ых|их)$/.test(end)) return ordinal(n, GEN, MANY);
  if (/^(?:ми|ыми|ими)$/.test(end)) return ordinal(n, INS, MANY);
  return null;
}

/** The case of a year, from the word after it. */
function yearCase(form, before) {
  const word = lastWord(before);
  return { "": NOM, "а": GEN, "у": ABOUT(word) ? PRE : DAT, "ом": INS, "е": PRE, "ы": NOM, "ов": GEN, "ам": DAT, "ами": INS, "ах": PRE }[form];
}
const FREE = /^\s*(?:$|[.,;:!?…)»"—–]|(?:и|а|но|он|она|они|мы|я|был|была|было|были|стал|стала|стало|стали|не|уже|году?)(?![\p{L}]))/iu;

const RULES = [
  // Telephone numbers go by their groups.
  [/(?<![\p{L}\p{N}.,])(\+\d{1,3}|8)[\s-]?\(?(\d{3})\)?[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})(?![\p{L}\p{N}])/gu, ([, code, ...rest]) => `${code[0] === "+" ? "плюс " : ""}${group(code.replace("+", ""))}, ${rest.map(group).join(", ")}`],
  // Dates.
  [re(`${START}(\\d{1,2}(?=\\.\\d{1,2}\\.\\d{4})|\\d\\d)\\.(\\d{1,2}(?=\\.\\d{4})|\\d\\d)\\.(${YEAR}|\\d\\d)(?:\\s(?:года|г\\.))?${END}`), (m, before) => dated(m[3].length === 2 ? 2000 + Number(m[3]) : m[3], m[2], m[1], before)],
  [re(`${START}(${YEAR})-(\\d\\d)-(\\d\\d)${END}`), (m, before) => dated(m[1], m[2], m[3], before)],
  [re(`${START}(с|со|от)\\s(\\d{1,2})(\\s(?:по|до)\\s)(\\d{1,2}\\s(?:${MONTH}))${END}`), (m) => (isDay(Number(m[2])) ? `${m[1]} ${ordinal(Number(m[2]), GEN, N)}${m[3]}${m[4]}` : null)],
  [re(`${START}(\\d{1,2})(${DASH})(\\d{1,2})\\s(${MONTH})${END}`), (m, before) => (isDay(Number(m[1])) && isDay(Number(m[3])) ? `${day(Number(m[1]), before)} – ${day(Number(m[3]), before)} ${m[4]}` : null)],
  // "5 и 6 мая"
  [re(`${START}((?:\\d{1,2}(?:, | и | или )){1,6})(?=\\d{1,2}\\s(?:${MONTH})${END})`), (m, before) => (m[1].match(/\d+/g).every((n) => isDay(Number(n))) ? m[1].replace(/\d+/g, (n) => day(Number(n), before)) : null)],
  [re(`${START}(\\d{1,2})\\s(${MONTH})(?:\\s(${YEAR})(?!\\s?\\d)(?!\\sгод))?${END}`), (m, before, after) => (isDay(Number(m[1])) ? `${day(Number(m[1]), before, after)} ${m[2]}${m[3] ? ` ${ordinal(Number(m[3]), GEN)} года` : ""}` : null)],
  // "15.03", because a part of a number is written after a comma.
  [re(`${START}(\\d{1,2})\\.(0[1-9]|1[0-2])(?!\\.?\\d)(?=\\s*(?:$|[.,;:!?…)»–—-]|(?:до|и|по|в)(?!\\p{L})))`), (m, before) => (isDay(Number(m[1])) && !/(?<!\p{L})(?:в|во|с|со|до|к|ко|после|около|верси\p{L}{1,3}|\p{Script=Latin}+)\s+$/iu.test(before) ? `${day(Number(m[1]), before)} ${MONTHS[Number(m[2]) - 1]}` : null)],
  // Years.
  [re(`${START}(с|со|от)\\s(${YEAR})\\s(по|до)\\s(${YEAR})(?:\\s(год|года))?${END}(?![.,]\\d)`), (m) => `${m[1]} ${ordinal(Number(m[2]), GEN)} ${m[3]} ${ordinal(Number(m[4]), m[3].toLowerCase() === "по" ? ACC : GEN)}${m[5] ? ` ${m[3].toLowerCase() === "по" ? "год" : "года"}` : ""}`],
  [re(`${START}(${YEAR}(?:(?:, | и | или )${YEAR}){1,8})(\\sгод(ы|ов|ам|ами|ах))${END}`), (m, before) => m[1].replace(/\d+/g, (year) => ordinal(Number(year), yearCase(m[3], before))) + m[2]],
  // "в 988 году". "81 год" and "2 года" are counted.
  [re(`${START}(\\d{1,3})(\\sгод(а|у|ом))${END}`), (m, before) => (m[3] === "а" && amount(Number(m[1])) < 2 ? null : ordinal(Number(m[1]), yearCase(m[3], before)) + m[2])],
  [re(`${START}(${YEAR})(${DASH})(${YEAR})(\\sгод(ы|ов|ам|ами|ах|а))?${END}`), (m, before) => { const form = m[4] ? yearCase(m[5] === "а" ? "ы" : m[5], before) : NOM; return `${ordinal(Number(m[1]), form)} – ${ordinal(Number(m[3]), form)}${m[4] ?? ""}`; }],
  [re(`${START}(${YEAR})(\\sгод(а|у|ом|е|ы|ов|ам|ами|ах|))${END}`), (m, before) => ordinal(Number(m[1]), yearCase(m[3], before)) + m[2]],
  [re(`(?<![\\p{L}])(в|к|с|до|от|после|по)\\s((?:19|20)\\d\\d)(?![\\p{L}\\p{N}]|[.,:]\\d|\\s\\d)`), (m, _, after) => (FREE.test(after) ? `${m[1]} ${ordinal(Number(m[2]), { "в": PRE, "к": DAT, "по": ACC }[m[1].toLowerCase()] ?? GEN)}` : null)],
  // "5-й", "25-летний"
  [re(`${START}(\\d{1,12})-?(?:(?<=-)|(?=(?:й|го|му|ый|ой|ая|ое|ые|ых)${END}))(\\p{Script=Cyrillic}{1,3})${END}`), (m, before, after) => ending(Number(m[1]), m[2].toLowerCase(), before, after)],
  [re(`${START}(\\d{1,4})-(\\p{Script=Cyrillic}{4,})`), (m) => (Number(m[1]) > 0 && Number(m[1]) <= 1000 ? joined(Number(m[1])) + m[2] : null)],
  // Times.
  [re(`${START}([01]?\\d|2[0-3]):([0-5]\\d)(?::([0-5]\\d))?${END}(?!:)`), (m, before) => { const form = OF(lastWord(before)) ? GEN : TO(lastWord(before)) ? DAT : NOM; return m.slice(1).filter((p) => p !== undefined).map((p, i) => (i && p === "00" ? "ноль ноль" : i && p[0] === "0" ? `ноль ${cardinal(Number(p), form)}` : cardinal(Number(p), form))).join(" "); }],
  // "в 19.00", "с 9.30 до 18.00", but not "в 2.50 раза"
  [re(`(?<=(?<!\\p{L})(в|во|с|со|до|к|ко|после|около|на)\\s)([01]?\\d|2[0-3])\\.([0-5]\\d)(?!\\.?\\d)(?=\\s*(?:$|[.,;:!?…)»–—-]|(?:до|и|по|в|на|утра|вечера|дня|ночи|мск|состо\\p{L}+|начн\\p{L}+)(?!\\p{L})))`), (m) => { const form = OF(m[1].toLowerCase()) ? GEN : TO(m[1].toLowerCase()) ? DAT : NOM; return `${cardinal(Number(m[2]), form)} ${m[3] === "00" ? "ноль ноль" : m[3][0] === "0" ? `ноль ${cardinal(Number(m[3]), form)}` : cardinal(Number(m[3]), form)}`; }],
  // Versions, addresses and other numbers with several full stops.
  [/(?<![\p{N}.])\d{1,15}(?:\.\d{1,15}){2,20}(?![\p{N}])/gu, ([all]) => all.split(".").map(group).join(" точка ")],
  // Halves and quarters.
  [re(`${START}(\\d{1,3})\\/(\\d{1,3})${END}(?!\\/)`), (m, before, after) => { const [a, b] = [Number(m[1]), Number(m[2])]; const form = caseOf(before, after); return a && b > 1 && a < b && b <= 100 ? `${cardinal(a, form, F)} ${amount(a) === 0 ? ordinal(b, form, F) : ordinal(b, form === NOM || form === ACC ? GEN : form, MANY)}` : `${group(m[1])} дробь ${group(m[2])}`; }],
  // Below zero.
  [/(?<=^|[\s(])[-−–](?=\d)/gu, () => "минус "],
  // Everything else. The numbers of a range share their case.
  [/(?<!\d)(\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,4}(?!\d)|\d+)(?:([.,])(\d+)(?![.,]?\d))?/gu, (m, before, after) => {
    const [, big, , part] = m;
    const text = big.replace(/\D/g, "");
    const found = /(?:^|[^\d\p{L}])([а-яё]+)\s(?:[а-яё]+\s){0,12}([а-яё]+)\s?[–—-]\s?$/iu.exec(before);
    const range = found && NUMBERS.has(found[2].toLowerCase()) ? found : null; // and not "из Ту-154"
    const rest = after.replace(/^\s?[–—-]\s?\d[\d \u00a0]*/u, " ");
    const which = part || range || rest !== after || text.length > 3 ? null : rank(Number(text), before, after);
    if (which) return ordinal(Number(text), which.form, which.gender);
    let form = caseOf(range ? range[1] : before, rest);
    // "1 года", "31 участника"
    if (!part && rest === after && amount(Number(text.slice(-2))) === 0 && form === NOM && OF_HIM.test(counted(rest).noun)) form = GEN;
    // "в 1 случае"
    if (amount(Number(text.slice(-2))) === 0 && ABOUT(lastWord(before)) && /е$/u.test(counted(after).noun)) form = PRE;
    if (part) return decimal(text, part, form);
    // "1–2 минуты", where the noun belongs to the second number
    const gender = rest !== after && amount(Number(text.slice(-2))) === 0 ? (/[ыи]$/u.test(counted(rest).noun) && !HE.test(counted(rest).noun) ? F : M) : genderOf(Number(text.slice(-2)), form, rest);
    return whole(text, form, gender);
  }],
];

function dated(year, month, n, before) {
  const name = MONTHS[Number(month) - 1];
  return name && isDay(Number(n)) ? `${day(Number(n), before)} ${name} ${ordinal(Number(year), GEN)} года` : null;
}

/** `text` with every number in words. */
export function numerals(text) {
  if (!/\d/.test(text)) return text;
  for (const [pattern, make] of RULES) {
    let out = "", last = 0;
    for (const m of text.matchAll(pattern)) {
      const end = m.index + m[0].length;
      // What was written before counts, so that a range knows its first number.
      let words = make(m, (out + text.slice(last, m.index)).slice(-160), text.slice(end, end + 80));
      if (words === null) continue;
      if (/[\p{L}\p{N}]$/u.test(out + text.slice(last, m.index)) && /^\p{L}/u.test(words)) words = ` ${words}`;
      if (/^[\p{L}\p{N}]/u.test(text.slice(end)) && /\p{L}$/u.test(words)) words += " ";
      out += text.slice(last, m.index) + words;
      last = end;
    }
    text = out + text.slice(last);
  }
  return text;
}
