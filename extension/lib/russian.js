/**
 * Gets a Russian sentence ready for a voice that knows nothing but Russian letters: short words, numbers, signs and
 * English words are written as they are said. Nothing here touches the browser.
 */
import { Line, wordsFor } from "./book/words.js";
import { amount, numerals, roman as ranked } from "./numerals.js";

const pairs = (text) => new Map(text.trim().split(/\s*[;\n]\s*/).map((p) => p.split(/\s*=\s*/)));

/** English words that are common in Russian texts, as people say them. */
const KNOWN = pairs(`
apple=эпл; google=гугл; youtube=ютуб; facebook=фейсбук; instagram=инстаграм; twitter=твиттер; telegram=телеграм; whatsapp=вотсап; microsoft=майкрософт; windows=виндоус; linux=линукс; ubuntu=убунту
macos=макос; ios=айос; iphone=айфон; ipad=айпад; mac=мак; macbook=макбук; imac=аймак; ipod=айпод; airpods=эйрподс; android=андроид; samsung=самсунг; huawei=хуавей; xiaomi=сяоми; sony=сони; intel=интел; amd=эй эм ди; nvidia=энвидиа
github=гитхаб; gitlab=гитлаб; git=гит; docker=докер; kubernetes=кубернетес; python=пайтон; java=джава; javascript=джаваскрипт; typescript=тайпскрипт; rust=раст; swift=свифт; node=ноуд; react=реакт; chrome=хром; chromium=хромиум; safari=сафари; firefox=файрфокс; helium=хелиум; browser=браузер; code=код
openai=опен эй ай; chatgpt=чат джи пи ти; gpt=джи пи ти; claude=клод; anthropic=антропик; gemini=джемини; codex=кодекс; copilot=копайлот; qwen=квен; llama=лама; silero=силеро
amazon=амазон; netflix=нетфликс; spotify=спотифай; tesla=тесла; spacex=спейс икс; uber=убер; paypal=пейпал; visa=виза; mastercard=мастеркард; bitcoin=биткоин; ethereum=эфириум; tiktok=тикток; reddit=реддит; discord=дискорд; slack=слак; zoom=зум; skype=скайп; notion=ноушен; figma=фигма; photoshop=фотошоп; excel=эксель; word=ворд; powerpoint=пауэрпойнт; outlook=аутлук; office=офис; wikipedia=википедия; yandex=яндекс; nike=найк; adidas=адидас; ikea=икеа; starbucks=старбакс; coca=кока; cola=кола
wi-fi=вай фай; wifi=вай фай; bluetooth=блютус; internet=интернет; online=онлайн; offline=офлайн; web=веб; email=имейл; e-mail=имейл; mail=мейл; gmail=джимейл; app=апп; store=стор; play=плей; market=маркет; music=мьюзик; news=ньюс; pro=про; max=макс; plus=плюс; mini=мини; air=эйр; ultra=ультра; premium=премиум; beta=бета; alpha=альфа
ai=эй ай; it=айти; id=айди; ip=айпи; vpn=ви пи эн; usa=ю эс эй; uk=ю кей; eu=и ю; nasa=наса; nato=нато; ok=окей; okay=окей; pdf=пэ дэ эф; html=эйч ти эм эль; css=си эс эс; sql=эс кью эль; json=джейсон; jpeg=джейпег; jpg=джейпег; png=пи эн джи; gif=гиф; url=ю ар эл; usb=ю эс би; api=эй пи ай; cpu=си пи ю; gpu=джи пи ю; ram=рам; ssd=эс эс ди; sms=смс; ceo=си и о; pr=пиар; hr=эйчар; tv=ти ви; dj=диджей; vs=против; etc=и так далее; ru=ру; com=ком; org=орг; net=нет; www=три дабл ю
the=зе; a=э; an=эн; and=энд; of=оф; for=фор; to=ту; in=ин; on=он; at=эт; is=из; are=ар; be=би; by=бай; my=май; we=ви; he=хи; she=ши; you=ю; your=ёр; me=ми; one=уан; two=ту; all=олл; who=ху; what=уот; how=хау; why=уай; when=уэн; where=уэр; this=зис; that=зэт; with=уиз; from=фром; have=хэв; love=лав; new=нью; good=гуд; best=бест; day=дэй; live=лайв; life=лайф; world=уорлд; work=уорк; team=тим; game=гейм; games=геймс; time=тайм; home=хоум; house=хаус; people=пипл; open=опен; source=сорс; machine=машин; learning=лёрнинг; deep=дип; data=дата; science=сайенс; cloud=клауд; smart=смарт; first=фёрст; street=стрит; school=скул; university=юниверсити; business=бизнес; design=дизайн; stop=стоп; start=старт; startup=стартап; style=стайл; ice=айс; fire=файр; blue=блю; black=блэк; white=уайт; red=ред; green=грин; right=райт; night=найт; light=лайт; high=хай; low=лоу; big=биг; small=смол; book=бук; books=букс; read=рид; write=райт; make=мейк; take=тейк; use=юз; user=юзер; free=фри; just=джаст; do=ду; not=нот; no=ноу; yes=йес; hello=хеллоу; bye=бай; thank=сэнк; thanks=сэнкс; sorry=сорри; please=плиз; war=уор; star=стар; wars=уорс; king=кинг; queen=куин; city=сити; bank=банк; service=сёрвис; server=сервер; support=саппорт; manager=менеджер; change=чейндж; edge=эдж; bridge=бридж; language=лэнгвидж; engine=энджин; image=имидж; page=пейдж; pages=пейджес; file=файл; files=файлс; table=тейбл; title=тайтл; money=мани; power=пауэр; water=уотер; flower=флауэр; tower=тауэр; show=шоу; news=ньюс
`);

/** How the letters are called. */
const NAMES = { a: "эй", b: "би", c: "си", d: "ди", e: "и", f: "эф", g: "джи", h: "эйч", i: "ай", j: "джей", k: "кей", l: "эль", m: "эм", n: "эн", o: "оу", p: "пи", q: "кью", r: "ар", s: "эс", t: "ти", u: "ю", v: "ви", w: "дабл ю", x: "икс", y: "уай", z: "зет" };
const NAMES_RU = { а: "а", б: "бэ", в: "вэ", г: "гэ", д: "дэ", е: "е", ж: "жэ", з: "зэ", и: "и", к: "ка", л: "эл", м: "эм", н: "эн", о: "о", п: "пэ", р: "эр", с: "эс", т: "тэ", у: "у", ф: "эф", х: "ха", ц: "цэ", ч: "че", ш: "ша", щ: "ща", э: "э", ю: "ю", я: "я" };

/** Sounds of English in Russian letters: the first rule that fits wins. "^" stands at the beginning, "$" at the end. */
const SOUNDS = [
  ["^kn", "н"], ["^wr", "р"], ["^wh", "у"], ["^x", "кс"], ["^y", "й"], ["^ps", "пс"], ["^eu", "ю"], ["^e", "э"],
  ["tions$", "шнс"], ["tion$", "шн"], ["sion$", "жн"], ["ture$", "чер"], ["ous$", "ус"], ["ight", "айт"], ["igh", "ай"], ["ough", "о"], ["augh", "о"],
  ["le$", "л"], ["les$", "лс"], ["ey$", "и"], ["ies$", "ис"], ["ie$", "и"], ["y$", "и"], ["ee$", "и"], ["ue$", "ю"], ["oe$", "оу"], ["es$", "ес"], ["ed$", "д"], ["er$", "ер"], ["e$", ""],
  ["tch", "ч"], ["sch", "ш"], ["sh", "ш"], ["ch", "ч"], ["ph", "ф"], ["th", "т"], ["gh", "г"], ["ck", "к"], ["qu", "кв"], ["zh", "ж"], ["dge", "дж"], ["ng", "нг"],
  ["oo", "у"], ["ee", "и"], ["ea", "и"], ["ei", "ей"], ["ey", "ей"], ["ai", "ей"], ["ay", "ей"], ["oa", "оу"], ["oi", "ой"], ["oy", "ой"], ["ou", "ау"], ["ow", "оу"], ["au", "о"], ["aw", "о"], ["ew", "ью"], ["ie", "и"], ["ia", "иа"], ["io", "ио"], ["ue", "ю"],
  ["cc", "к"], ["ce", "се"], ["ci", "си"], ["cy", "си"], ["ge", "дж", "end"], ["ge", "дже"], ["gi", "ги"], ["gy", "джи"],
  ["a", "а"], ["b", "б"], ["c", "к"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"], ["h", "х"], ["i", "и"], ["j", "дж"], ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"], ["q", "к"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["v", "в"], ["w", "в"], ["x", "кс"], ["y", "и"], ["z", "з"],
].map(([from, to]) => ({ begin: from.startsWith("^"), end: from.endsWith("$"), letters: from.replace(/[$^]/g, ""), to }));
/** A silent "e" at the end makes the vowel before it long: "game", "time". */
const LONG = { a: "ей", i: "ай", o: "оу", u: "ю", y: "ай" };

function sounded(word) {
  const long = /^(.*)([aiouy])([bcdfgklmnpstvz])(e|es)$/.exec(word);
  if (long && !/[aeiou]$/.test(long[1])) {
    const [, head, vowel, last, end] = long;
    const close = last === "c" ? "с" : last === "g" ? "дж" : sounded(last);
    return (head ? sounded(`${head}|`) : "") + LONG[vowel] + close + (end === "es" ? "с" : "");
  }
  let out = "";
  const cut = word.endsWith("|"); // more follows, so this is not the end
  if (cut) word = word.slice(0, -1);
  for (let at = 0; at < word.length;) {
    if (word[at] === word[at + 1] && /[bdfgklmnprstvz]/.test(word[at])) { at++; continue; }
    const rule = SOUNDS.find((r) => word.startsWith(r.letters, at) && (!r.begin || at === 0) && (!r.end || (!cut && at > 0 && at + r.letters.length === word.length)));
    out += rule.to;
    at += rule.letters.length;
  }
  return out;
}

const spelled = (word, names) => [...word.toLowerCase()].map((c) => names[c] ?? c).join(" ");
const ROMAN = /^(?=[IVX]{2})X{0,3}(?:IX|IV|V?I{0,3})$/;
const roman = (word) => [...word].reduce((sum, c, i, all) => { const value = { I: 1, V: 5, X: 10 }; return sum + (value[c] < (value[all[i + 1]] ?? 0) ? -value[c] : value[c]); }, 0);

function english(word) {
  const small = word.toLowerCase();
  const known = KNOWN.get(small);
  // "IT" is a branch, "it" a word.
  if (known && !(small === "it" && word !== "IT")) return known;
  if (small === "it") return "ит";
  if (ROMAN.test(word)) return numerals(String(roman(word)));
  if (word.length === 1) return NAMES[small];
  if (/^[A-Z]+$/.test(word) && (word.length <= 3 || !/[AEIOUY]/.test(word))) return spelled(word, NAMES);
  // "MacBook", "OpenAI"
  const parts = word.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g);
  if (parts.length > 1) return parts.map(english).join(" ");
  return sounded(small);
}

/** Short names in capitals that are not read as words, although they have a vowel, or that have a way of their own. */
const SPELLED = new Set("МГУ КГУ ЛГУ ВГУ НГУ СПБГУ РГГУ ТПУ ЦРУ ПВО СВО ВСУ ВСО НПО НКО МФО НЛО ФСО БТИ ГТО ЧПУ ГПУ БПЛА ВШЭ ИНН ОМС ОПГ УВД АТС АПК ЕАЭС ЕСПЧ ООН ОЭСР ИВЛ УПК ВТО ПМЭФ ЭДО ЭЦП ИК".split(" "));
const SHORT = pairs("США=сэ шэ а; ЕГЭ=е гэ э; ОГЭ=о гэ э; АО=а о; ОАО=о а о; ПАО=па о; ООО=о о о; ЕС=е эс; ИП=и пэ; ИИ=и и; ИТ=ай ти; АЭС=а эс; АЗС=а зэ эс; УК=у ка; АН=а эн; ФБР=фэ бэ эр; ФРГ=фэ эр гэ; СПИД=спид; СНИЛС=снилс; СМИ=сми; СНГ=эс эн гэ; ЦСКА=цэ эс ка; КНДР=ка эн дэ эр; ОБЖ=о бэ жэ; ЭВМ=э вэ эм; ЭКГ=э ка гэ; УЗИ=узи; ЮАР=ю а эр; ОРВИ=орви");
function capitals(word) {
  const known = SHORT.get(word);
  if (known) return known;
  // "ФСБ" has no vowel. "МИД" is a word, and so is "ЧТО" in a sentence that raises its voice.
  return !/[АЕЁИОУЫЭЮЯ]/.test(word) || SPELLED.has(word) ? spelled(word, NAMES_RU) : null;
}

/** Units that `words.js` does not know. Many of them are called like one: "5 гигабайт". */
const UNITS = pairs("КБ=килобайт; МБ=мегабайт; ГБ=гигабайт; ТБ=терабайт; Кб=килобит; Мб=мегабайт; Гб=гигабайт; KB=килобайт; MB=мегабайт; GB=гигабайт; TB=терабайт; Гц=герц; кГц=килогерц; МГц=мегагерц; ГГц=гигагерц; Hz=герц; kHz=килогерц; MHz=мегагерц; GHz=гигагерц; Вт=ватт; кВт=киловатт; МВт=мегаватт; В=вольт");
const HOUSE = { "кв": "квартира", "д": "дом", "корп": "корпус", "тел": "телефон", "эт": "этаж" };

const NUMBER = String.raw`\d[\d \u00a0]*(?:[.,]\d+)?`;
const LARGE = String.raw`(?:\s?(?:тыс|млн|млрд|трлн)(?![\p{L}]))?`;
const COINS = { "$": "долларов",  "€": "евро", "£": "фунтов", "₽": "рублей", "¥": "иен" };
const NEAR = { "қ": "к", "ә": "а", "ү": "у", "ұ": "у", "ң": "н", "ғ": "г", "һ": "х", "ө": "о", "ј": "й", "љ": "ль", "њ": "нь", "ћ": "ч", "ђ": "дж", "џ": "дж", "і": "и", "ї": "и", "є": "е", "ґ": "г", "ў": "у", "І": "И", "Ї": "И", "Є": "Е", "Ґ": "Г", "Ў": "У" };
const HALVES = { "½": "одна вторая", "⅓": "одна третья", "¼": "одна четвёртая", "¾": "три четвёртых", "⅔": "две третьих" };

/** The full stop of a short word, when a sentence ends there too. */
const ending = (all, at, whole) => (all.endsWith(".") && /^\s*(?:$|[«"(]?\p{Lu})/u.test(whole.slice(at + all.length)) ? "." : "");
const MONEY = new RegExp(String.raw`([$€£₽¥])\s?(${NUMBER})(\s?[–—-]\s?${NUMBER})?(${LARGE})`, "gu");

/** The sentence as Russian letters and marks alone. */
export function russian(text) {
  const line = new Line().add(text
    // "r²", while a small number after a whole word belongs to a note.
    .replace(/(?<!\p{L})((?!м)\p{L}|\d)([²³])/giu, (_, base, power) => `${base} в ${power === "²" ? "квадрате" : "кубе"} `)
    // "$1,299" is more than a thousand, and not one with a part.
    .replace(/(?<=\$\s?)\d{1,3}(?:,\d{3})+(?![\d,])/gu, (sum) => sum.replaceAll(",", ""))
    .replace(/(?<![\p{L}\p{N}])(кв|д|корп|тел|эт)\.:?\s?(?=[\d+])/giu, (_, short) => `${HOUSE[short.toLowerCase()]} `)
    .replace(MONEY, (all, coin, first, to, large) => {
      if (coin === "$" && !to && !large) return all; // `words.js` knows the case
      const sum = `${first}${to ?? ""}`;
      return `${sum.trimEnd()}${large ?? ""} ${COINS[coin]}${!large && sum.endsWith(" ") ? " " : ""}`;
    })
    // "10 млн. человек" has a full stop that ends nothing.
    .replace(/(?<=\d\s?(?:тыс|млн|млрд|трлн))\.(?=\s+\p{Ll})/gu, "")
    .replace(/(?<=\d\s?)л\.\s?с\.(?!\p{L})/gu, (all, at, whole) => `лошадиных сил${ending(all, at, whole)}`)
    .replace(/(?<=(?<!\d)(\d{1,3}(?:[.,/]\d{1,2})?)\s?)(ч|ст)\.\s?л\.?(?!\p{L})/gu, (all, n, spoon, at, whole) => `${spoon === "ч" ? "чайн" : "столов"}${/\D/.test(n) ? "ой ложки" : ["ая ложка", "ые ложки", "ых ложек"][amount(Number(n))]}${ending(all, at, whole)}`)
    .replace(/(?<=\d\s?к?м)[23](?![\p{L}\p{N}])/gu, (n) => (n === "2" ? "²" : "³"))
    .replace(/(?<=\d\s?)л\/100(?!\d)/gu, "л на 100")
    .replace(/π/gu, "пи").replace(/(?<!\p{L})Ул\.\s?(?=\p{Lu})/gu, "Улица ")
    // "9,58 с."
    .replace(/(?<=\d\s?)с(?=\.?\s*(?:$|[,;)]|\p{Lu}))/gu, "сек")
    .replace(/(?<!\p{L})кв\.\s?(к?м|см)(?!\p{L})\.?/gu, (all, unit, at, whole) => `${{ "м": "квадратных метров", "км": "квадратных километров", "см": "квадратных сантиметров" }[unit]}${ending(all, at, whole)}`)
    .replace(/(?<=\d\s?)р\./gu, (all, at, whole) => `руб${ending(all, at, whole)}`)
    .replace(/\/\s?м³/gu, " на кубический метр").replace(/\/\s?м²/gu, " на квадратный метр")
    // "в 5 км от города"
    .replace(/(?<=(?<!\p{L})во?\s\d{1,4}\s)(км|м|километр|метр|шаг|минут|час)(?:а|ов|ы|)(?=\s(?:от|к|езды|ходьбы|пути|южнее|севернее|западнее|восточнее)(?!\p{L}))/giu, (_, word) => `${{ "км": "километр", "м": "метр" }[word] ?? word}ах`)
    .replace(/((?:по сравнению|наряду|вместе|в сравнении)\sс\s(?:19|20)\d\d)\s?г\./giu, "$1 годом")
    .replace(/(?<![\p{L}\p{N}])A(?=[0-8](?![\p{L}\p{N}]))/gu, "А "), 0);
  wordsFor(line, "ru", true);
  // A name in capitals stands out only among small letters.
  const mixed = /\p{Ll}/u.test(line.text);
  let out = line.text
    .replace(/(\d+)\s?(\p{L}{1,3})(?![\p{L}\p{N}])/gu, (all, n, short, at, whole) => (UNITS.has(short) && (short !== "В" || !/\s/.test(all) || /^\s*(?:$|[.,;)])/u.test(whole.slice(at + all.length))) ? `${n} ${UNITS.get(short)}${amount(Number(n.slice(-2))) === 1 ? "а" : ""}` : all))
    .replace(/\u0301/gu, "")
    .replace(/[\u2160-\u216b]/gu, (c) => c.normalize("NFKC"))
    .replace(/[іїєґўІЇЄҐЎқәүұңғһөјљњћђџ]/giu, (c) => NEAR[c] ?? NEAR[c.toLowerCase()])
    .replace(/[½⅓¼¾⅔]/gu, (c) => ` ${HALVES[c]} `)
    .replace(/(?<![\p{L}\p{N}])[А-ЯЁ]{2,5}(?![\p{L}\p{N}])/gu, (word) => (mixed ? capitals(word) ?? word : word));
  out = out.replace(/(?<![\p{L}\p{N}])([IVX]{1,6})(?![\p{L}\p{N}'’-])(?=\s\p{L})/gu, (word, _, at, all) => (word.length === 1 || ROMAN.test(word) ? ranked(roman(word), all.slice(at + word.length, at + 60)) ?? word : word));
  out = numerals(out.replace(/(?<=\p{Script=Latin})-(?=\d)/gu, " "));
  // Letters like "é" lose their signs, and an ending after an apostrophe belongs to the word: "iPhone'ом".
  out = out.replace(/(?<=\p{Script=Latin})é(?!\p{L})/gu, "е").replace(/\p{Script=Latin}/gu, (c) => c.normalize("NFD").replace(/\p{M}/gu, "")).replace(/(?<=[a-z])['’](?=[а-яё])/giu, "").replace(/(?<=[a-z])['’](?=[a-z])/giu, "")
    .replace(/(?<![a-z])(?:wi-fi|e-mail)(?![a-z])/giu, (w) => KNOWN.get(w.toLowerCase()))
    .replace(/[a-z]+/giu, english)
    .replace(/\p{Script=Latin}/gu, "");
  return out
    // A range is said in one breath, and the voice looks for stress in each part of "пять-семь".
    .replace(/(?<=\p{L})\s?[–—](?=\p{L})/gu, "-")
    .replace(/%/g, " процентов ").replace(/@/g, " собака ").replace(/#(?=\p{L})/gu, "хештег ").replace(/№/g, " номер ").replace(/&/g, " и ").replace(/±/g, " плюс минус ").replace(/[×✕]/gu, " на ").replace(/=/g, " равно ").replace(/\+/g, " плюс ")
    // Brackets are heard as a short rest.
    .replace(/\s*[([{]\s*/gu, ", ").replace(/\s*[)\]}]\s*(?=[\p{L}«"])/gu, ", ").replace(/[)\]}]/gu, "").replace(/\s*(?:→|\/)\s*|(?<=\p{L}):(?=\p{L})/gu, " ")
    .replace(/^[\s,]+/u, "").replace(/\s+/gu, " ").replace(/\s+(?=[,.;:!?…])/gu, "").replace(/,(?:\s*,)+/gu, ",").trim();
}
