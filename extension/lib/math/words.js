/** Formulas as words for the voice, and as plain signs for comparing answers. Nothing here touches the browser. */
import { parted } from "./find.js";
import { treeOf } from "./tree.js";

const list = (text) => new Map(text.trim().split(/\s*[;\n]\s*/).map((p) => p.split(/\s*=>\s*/)));
const RU = {
  letters: list("a=>а; b=>бэ; c=>цэ; d=>дэ; e=>е; f=>эф; g=>жэ; h=>аш; i=>и; j=>жи; k=>ка; l=>эль; m=>эм; n=>эн; o=>о; p=>пэ; q=>ку; r=>эр; s=>эс; t=>тэ; u=>у; v=>вэ; w=>дубль вэ; x=>икс; y=>игрек; z=>зэт"),
  greek: list("α=>альфа; β=>бета; γ=>гамма; δ=>дельта; ε=>эпсилон; ϵ=>эпсилон; ζ=>дзета; η=>эта; θ=>тета; ϑ=>тета; ι=>йота; κ=>каппа; λ=>лямбда; μ=>мю; ν=>ню; ξ=>кси; π=>пи; ρ=>ро; ϱ=>ро; σ=>сигма; ς=>сигма; τ=>тау; υ=>ипсилон; φ=>фи; ϕ=>фи; χ=>хи; ψ=>пси; ω=>омега"),
  names: list("sin=>синус; cos=>косинус; tan=>тангенс; tg=>тангенс; cot=>котангенс; ctg=>котангенс; arcsin=>арксинус; arccos=>арккосинус; arctan=>арктангенс; arctg=>арктангенс; arcctg=>арккотангенс; sh=>гиперболический синус; ch=>гиперболический косинус; ln=>натуральный логарифм; lg=>десятичный логарифм; log=>логарифм; exp=>экспонента; lim=>предел; max=>максимум; min=>минимум; sup=>супремум; inf=>инфимум; det=>определитель; const=>константа; div=>дивергенция; rot=>ротор; grad=>градиент"),
  signs: list("==>равно; +=>плюс; −=>минус; -=>минус; ±=>плюс-минус; ∓=>минус-плюс; ⋅=>умножить на; ·=>умножить на; ×=>умножить на; ∗=>умножить на; *=>умножить на; ÷=>делить на; /=>делить на; ≠=>не равно; ≈=>примерно равно; ≃=>примерно равно; ∼=>порядка; ≡=>тождественно равно; ≅=>конгруэнтно; ∝=>пропорционально; <=>меньше; >=>больше; ≤=>меньше или равно; ⩽=>меньше или равно; ≥=>больше или равно; ⩾=>больше или равно; ≪=>много меньше; ≫=>много больше; →=>стремится к; ⟶=>стремится к; ⇒=>следовательно; ⟹=>следовательно; ⇐=>следует из; ⇔=>равносильно; ⟺=>равносильно; ↦=>переходит в; ⇌=>обратимо; ↔=>взаимно; ∈=>принадлежит; ∉=>не принадлежит; ⊂=>содержится в; ⊆=>содержится в; ∪=>объединение; ∩=>пересечение; ∖=>без; ∅=>пустое множество; ∀=>для любого; ∃=>существует; ¬=>не; ∧=>и; ∨=>или; ∞=>бесконечность; ∂=>дэ; ∇=>набла; ∠=>угол; ⊥=>перпендикулярно; ∥=>параллельно; △=>треугольник; ℏ=>аш с чертой; !=>факториал; %=>процентов; ∣=>при условии; …=>и так далее; ⋯=>и так далее; ′=>штрих; ″=>два штриха; ‴=>три штриха"),
  big: list("∑=>сумма; ∏=>произведение; ∫=>интеграл; ∬=>двойной интеграл; ∭=>тройной интеграл; ∮=>интеграл по контуру; ⋃=>объединение; ⋂=>пересечение; lim=>предел; max=>максимум; min=>минимум; sup=>супремум; inf=>инфимум"),
  over: list("→=>вектор; ⃗=>вектор; ¯=>среднее; ‾=>среднее; ^=>с крышкой; ˆ=>с крышкой; ~=>с тильдой; ˜=>с тильдой; ˙=>с точкой; .=>с точкой; ¨=>с двумя точками; ..=>с двумя точками"),
  before: new Set(["вектор", "среднее"]),
  from: "от", to: "до", by: "при", along: "по", toward: (text) => text.replace("стремится к", "стремящемся к"), tidy: (text) => text.replace(/(от|до|к|минус|плюс) бесконечность/g, "$1 бесконечности"), over_: "делить на", part: "дробь: числитель", under: "знаменатель", end: "конец дроби", root: "корень из", cube: "кубический корень из", nth: (n) => `корень степени ${n} из`,
  square: "в квадрате", third: "в кубе", power: "в степени", degree: "градусов", minusOne: "в минус первой степени", system: "система", matrix: "матрица", row: "строка", large: "большое", choose: "по", module: "модуль",
};
const EN = {
  letters: new Map(), greek: list("α=>alpha; β=>beta; γ=>gamma; δ=>delta; ε=>epsilon; ϵ=>epsilon; ζ=>zeta; η=>eta; θ=>theta; ϑ=>theta; ι=>iota; κ=>kappa; λ=>lambda; μ=>mu; ν=>nu; ξ=>xi; π=>pi; ρ=>rho; ϱ=>rho; σ=>sigma; ς=>sigma; τ=>tau; υ=>upsilon; φ=>phi; ϕ=>phi; χ=>chi; ψ=>psi; ω=>omega"),
  names: list("sin=>sine; cos=>cosine; tan=>tangent; tg=>tangent; cot=>cotangent; ctg=>cotangent; arcsin=>arc sine; arccos=>arc cosine; arctan=>arc tangent; ln=>natural log; lg=>log; log=>log; exp=>exponential; lim=>limit; max=>maximum; min=>minimum; sup=>supremum; inf=>infimum; det=>determinant; const=>constant; div=>divergence; rot=>curl; grad=>gradient"),
  signs: list("==>equals; +=>plus; −=>minus; -=>minus; ±=>plus or minus; ∓=>minus or plus; ⋅=>times; ·=>times; ×=>times; ∗=>times; *=>times; ÷=>divided by; /=>divided by; ≠=>is not equal to; ≈=>is about; ≃=>is about; ∼=>is of the order of; ≡=>is identical to; ≅=>is congruent to; ∝=>is proportional to; <=>is less than; >=>is greater than; ≤=>is at most; ⩽=>is at most; ≥=>is at least; ⩾=>is at least; ≪=>is much less than; ≫=>is much greater than; →=>goes to; ⟶=>goes to; ⇒=>implies; ⟹=>implies; ⇐=>follows from; ⇔=>is equivalent to; ⟺=>is equivalent to; ↦=>maps to; ⇌=>in balance with; ↔=>both ways; ∈=>in; ∉=>not in; ⊂=>is a subset of; ⊆=>is a subset of; ∪=>union; ∩=>intersection; ∖=>without; ∅=>the empty set; ∀=>for all; ∃=>there is; ¬=>not; ∧=>and; ∨=>or; ∞=>infinity; ∂=>partial; ∇=>nabla; ∠=>angle; ⊥=>is perpendicular to; ∥=>is parallel to; △=>triangle; ℏ=>h bar; !=>factorial; %=>percent; ∣=>given; …=>and so on; ⋯=>and so on; ′=>prime; ″=>double prime; ‴=>triple prime"),
  big: list("∑=>the sum; ∏=>the product; ∫=>the integral; ∬=>the double integral; ∭=>the triple integral; ∮=>the contour integral; ⋃=>the union; ⋂=>the intersection; lim=>the limit; max=>the maximum; min=>the minimum; sup=>the supremum; inf=>the infimum"),
  over: list("→=>vector; ⃗=>vector; ¯=>bar; ‾=>bar; ^=>hat; ˆ=>hat; ~=>tilde; ˜=>tilde; ˙=>dot; .=>dot; ¨=>double dot; ..=>double dot"),
  before: new Set(["vector"]),
  from: "from", to: "to", by: "as", along: "over", toward: (text) => text, tidy: (text) => text, over_: "over", part: "the fraction", under: "over", end: "end of fraction", root: "the square root of", cube: "the cube root of", nth: (n) => `the root of degree ${n} of`,
  square: "squared", third: "cubed", power: "to the power of", degree: "degrees", minusOne: "to the minus one", system: "the system", matrix: "the matrix", row: "row", large: "capital", choose: "choose", module: "the absolute value of",
};

const HIDDEN = /[\u2061-\u2064\u200b\u2009\u200a]/g;
const textIn = (part) => (typeof part === "string" ? part : part.tag === "mphantom" ? "" : part.kids.map(textIn).join(""));
/** A letter in a special face is the same letter: "ℝ", "𝐅". */
const same = (text) => text.replace(HIDDEN, "").normalize("NFKC").replace("−", "-");
const solid = (kids) => kids.filter((k) => typeof k !== "string" && !["mspace", "mphantom"].includes(k.tag) && (k.kids.length || k.tag === "none"));
const only = (part) => { while (typeof part !== "string" && ["mrow", "mstyle", "mpadded", "math"].includes(part.tag) && solid(part.kids).length === 1) [part] = solid(part.kids); return part; };
const isPlain = (part) => { const p = only(part); return ["mi", "mn", "mtext"].includes(p.tag) || (["mover", "msub", "msup"].includes(p.tag) && p.kids.every(isPlain)); };

const BARS = new Set(["|", "∣", "∥", "‖"]);

function speaker(w) {
  const letter = (text) => {
    const c = same(text);
    if (w.names.has(c)) return w.names.get(c);
    const low = c.toLowerCase();
    return w.letters.get(low) ?? w.greek.get(low) ?? w.signs.get(text) ?? c;
  };
  const sign = (text) => { const c = text.replace(HIDDEN, "").trim(); return w.big.get(c) ?? w.signs.get(c) ?? (/^[()[\]{}|‖⟨⟩.]*$/.test(c) ? "" : c); };
  const all = (kids) => row(solid(kids));
  const say = (part) => (typeof part === "string" ? part : (KINDS[part.tag] ?? (({ kids }) => all(kids)))(part));
  const isBig = (part) => { const p = only(part); return w.big.get(textIn(p).replace(HIDDEN, "").trim()); };
  /** The words between two bars are the size of a thing. */
  function row(kids) {
    const out = [];
    for (let i = 0; i < kids.length; i++) {
      const text = textIn(kids[i]).trim();
      if (BARS.has(text)) {
        const end = kids.findIndex((k, n) => n > i + 1 && textIn(k).trim() === text);
        if (end > 0) { out.push(w.module, row(kids.slice(i + 1, end))); i = end; continue; }
      }
      out.push(say(kids[i]));
    }
    return out.filter((s) => s.trim()).join(" ");
  }
  const power = (part) => {
    const text = same(textIn(part)).trim();
    if (text === "2") return w.square;
    if (text === "3") return w.third;
    if (text === "-1") return w.minusOne;
    if (["∘", "°", "º"].includes(textIn(part).trim())) return w.degree;
    if (/^[′″‴']+$/.test(textIn(part).trim())) return w.signs.get(textIn(part).trim().normalize("NFKC").length > 1 ? "″" : "′");
    if (/^[*∗+]$/.test(text)) return text === "+" ? w.signs.get("+") : "";
    return `${w.power} ${say(part)}`;
  };
  const limits = (base, low, high) => {
    const big = isBig(base);
    if (/^(?:lim|max|min|sup|inf)$/.test(textIn(base).replace(HIDDEN, "").trim())) return low ? `${big} ${w.by} ${w.toward(say(low))},` : big;
    const parts = low ? solid(low.tag === "mrow" ? low.kids : [low]) : [];
    const at = parts.findIndex((k) => k.tag === "mo" && textIn(k).trim() === "=");
    // "i = 1" under a sum: over i from 1.
    const from = at > 0 ? `${w.along} ${row(parts.slice(0, at))} ${w.from} ${row(parts.slice(at + 1))}` : low && `${high ? w.from : w.along} ${say(low)}`;
    return [big, from, high && `${w.to} ${say(high)}`].filter(Boolean).join(" ");
  };
  const KINDS = {
    mi: ({ kids }) => letter(textIn({ kids })), mn: ({ kids }) => same(textIn({ kids })), mtext: ({ kids }) => { const text = textIn({ kids }).trim(); return w.names.get(text) ?? (/^\p{L}$/u.test(text) ? letter(text) : text); },
    mo: ({ kids }) => sign(textIn({ kids })), mspace: () => "", mphantom: () => "", none: () => "",
    mfrac({ kids: [up, down], attrs }) {
      if (parseFloat(attrs.linethickness) === 0) return `${say(up)} ${w.choose} ${say(down)}`;
      return isPlain(up) && isPlain(down) ? `${say(up)} ${w.over_} ${say(down)}` : `${w.part} ${say(up)}, ${w.under} ${say(down)},`;
    },
    msqrt: ({ kids }) => `${w.root} ${all(kids)}`,
    mroot: ({ kids: [base, degree] }) => `${textIn(degree).trim() === "3" ? w.cube : w.nth(say(degree))} ${say(base)}`,
    msup: ({ kids: [base, up] }) => (isBig(base) ? limits(base, null, up) : `${say(base)} ${power(up)}`),
    msub: ({ kids: [base, low] }) => (isBig(base) ? limits(base, low, null) : `${say(base)} ${say(low)}`),
    msubsup: ({ kids: [base, low, up] }) => (isBig(base) ? limits(base, low, up) : `${say(base)} ${say(low)} ${power(up)}`),
    munderover: ({ kids: [base, low, up] }) => (isBig(base) ? limits(base, low, up) : `${say(base)} ${say(low)} ${say(up)}`),
    munder: ({ kids: [base, low] }) => (isBig(base) ? limits(base, low, null) : /^[⏟_‾̲\s]*$/.test(textIn(low)) ? say(base) : `${say(base)}, ${say(low)},`),
    mover({ kids: [base, up] }) {
      const mark = w.over.get(textIn(up).trim());
      if (isBig(base)) return limits(base, null, up);
      if (!mark) return /^[⏞\s]*$/.test(textIn(up)) ? say(base) : `${say(base)} ${say(up)}`;
      return w.before.has(mark) ? `${mark} ${say(base)}` : `${say(base)} ${mark}`;
    },
    mtable: ({ kids }) => kids.map((r) => solid(r.kids).map(say).filter((s) => s.trim()).join(", ")).filter(Boolean).join("; "),
    mrow({ kids }) {
      const inside = solid(kids);
      const at = inside.findIndex((k) => k.tag === "mtable");
      // Brackets around a table tell what it is.
      if (at === 1 && inside[0].tag === "mo") return `${textIn(inside[0]).trim() === "{" ? w.system : w.matrix}: ${inside.slice(1).map(say).filter((s) => s.trim()).join(" ")}.`;
      return row(inside);
    },
  };
  return (tree) => w.tidy(say(tree).replace(/\s+/g, " ").replace(/ ([,.;:])/g, "$1").replace(/([,;:])(?=[,.;:])/g, "").replace(/[,;]\s*$/, "").trim());
}
const SPEAKERS = { ru: speaker(RU), en: speaker(EN) };

/** The words of one formula in "ru" or "en". One with a mistake is read without its signs. */
export function saidFormula({ tex, block }, language) {
  const tree = treeOf(tex, block);
  return tree ? SPEAKERS[language](tree) : tex.replace(/\\[a-zA-Z]+|[\\${}^_&]/g, " ").replace(/\s+/g, " ").trim();
}
/** A text for the voice. Its formulas are said in the language of the words around them, or in `fallback` if there are none. */
export function saidText(text, fallback = "ru") {
  const parts = parted(text);
  if (parts.every((p) => typeof p === "string")) return text;
  const around = parts.map((p) => (typeof p === "string" ? p : p.tex.match(/\p{Script=Cyrillic}+/gu)?.join(" ") ?? "")).join(" ");
  const [cyrillic, latin] = [around.match(/\p{Script=Cyrillic}/gu)?.length ?? 0, around.match(/\p{Script=Latin}/gu)?.length ?? 0];
  const language = cyrillic + latin === 0 ? fallback : cyrillic >= latin ? "ru" : "en";
  return parts.map((p, i) => {
    if (typeof p === "string") return p;
    const words = saidFormula(p, language);
    // A block is a sentence of its own.
    return p.block && !/[.!?]$/.test(words) && !/^\s*[.,;:]/.test(parts[i + 1] ?? "") ? ` ${words}. ` : words;
  }).join("");
}

/* ---------- plain signs ---------- */

/** Brackets only where the line would mean something else without them. `simple` is what needs none. */
const wrap = (part, simple = /^[\p{N}.,]+$|^\p{L}\p{M}*$/u) => { const text = plain(part); return [...text].length > 1 && !simple.test(text) ? `(${text})` : text; };
const UPPER = /^[^+−±∓=<>≤≥,;]*$/u, LOWER = /^\p{N}+$|^\p{L}+\p{M}*$/u;
const ALONE = { mover: ([base, up]) => (/^[→⃗]$/u.test(textIn(up).trim()) && [...plain(base)].length === 1 ? `${plain(base)}\u20d7` : plain(base)), munder: ([base, low]) => (/^[⏟_‾̲\s]*$/.test(textIn(low)) ? plain(base) : `${plain(base)}_${wrap(low)}`) };
function plain(part) {
  if (typeof part === "string") return part.replace(HIDDEN, "");
  const { tag, kids } = part;
  if (tag === "mspace" || tag === "mphantom") return tag === "mspace" && parseFloat(part.attrs.width) > 0.1 ? " " : "";
  if (ALONE[tag]) return ALONE[tag](kids);
  if (tag === "mfrac" && parseFloat(part.attrs.linethickness) === 0) return `${plain(kids[0])} ${plain(kids[1])}`;
  if (tag === "mfrac") return `${wrap(kids[0], UPPER)}/${wrap(kids[1])}`;
  if (tag === "msqrt") return `√${wrap({ tag: "mrow", kids })}`;
  if (tag === "mroot") return `${plain(kids[1])}√${wrap(kids[0])}`;
  if (tag === "msup") return /^[′″‴∘°]+$/.test(textIn(kids[1])) ? `${plain(kids[0])}${textIn(kids[1]).replace("∘", "°")}` : `${plain(kids[0])}^${wrap(kids[1])}`;
  if (tag === "msub") return `${plain(kids[0])}_${wrap(kids[1], LOWER)}`;
  if (tag === "msubsup" || tag === "munderover") return `${plain(kids[0])}_${wrap(kids[1], LOWER)}^${wrap(kids[2])}`;
  if (tag === "mtable") return kids.map((r) => r.kids.map(plain).filter(Boolean).join(" ")).join("; ");
  if (tag === "mo" && /^[=<>≤≥≠≈→⇒⇔+−±×⋅∈]$/.test(textIn(part)) && part.attrs.form !== "prefix") return ` ${textIn(part)} `;
  return kids.map(plain).join("");
}
/** A formula in one line of signs: "R⃗ = 0", "x^2", "a/b". One with a mistake stays as it is. */
export function plainFormula({ source, tex, block }) {
  const tree = treeOf(tex, block);
  return tree ? plain(tree).normalize("NFKC").replace(/\s+/g, " ").trim() : source;
}
