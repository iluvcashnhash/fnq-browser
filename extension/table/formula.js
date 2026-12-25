/**
 * Formulas in plain names of columns, such as `цена ÷ площадь`. A formula becomes a tree of a few known kinds of nodes, and the
 * tree is walked. Nothing is ever run as code. Functions have Russian and English names, and arguments are parted by `;`.
 */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.formula) return;

const LONGEST = 500, DEEPEST = 60;
const DAY = 864e5;
const fault = (code, at, more = {}) => Object.assign(new Error(`formula: ${code}`), { code, at, ...more });

/** Same length as before, so that places stay right. */
const fold = (s) => [...s].map((c) => { const l = c.toLowerCase(); const one = l.length === c.length ? l : c; return one === "ё" ? "е" : /\s/.test(one) ? " " : one; }).join("");

/** `[names, least and most arguments, what it does with numbers]` */
const FUNCTIONS = {
  min: { names: ["мин", "min"], least: 1, most: 20, work: (a) => Math.min(...a) },
  max: { names: ["макс", "max"], least: 1, most: 20, work: (a) => Math.max(...a) },
  sum: { names: ["сумма", "sum"], least: 1, most: 20, work: (a) => a.reduce((x, y) => x + y, 0) },
  avg: { names: ["среднее", "avg"], least: 1, most: 20, work: (a) => a.reduce((x, y) => x + y, 0) / a.length },
  round: { names: ["округл", "round"], least: 1, most: 2, work: ([x, d = 0]) => { const by = 10 ** Math.max(-9, Math.min(9, Math.trunc(d))); return Math.round(x * by) / by; } },
  abs: { names: ["модуль", "abs"], least: 1, most: 1, work: ([x]) => Math.abs(x) },
  if: { names: ["если", "if"], least: 3, most: 3 },
  today: { names: ["сегодня", "today"], least: 0, most: 0 },
};
const FUNCTION = new Map(Object.entries(FUNCTIONS).flatMap(([id, f]) => f.names.map((name) => [name, id])));
const LOGIC = new Map([["и", "and"], ["and", "and"], ["или", "or"], ["or", "or"], ["не", "not"], ["not", "not"]]);
const SIGNS = { "÷": "/", ":": "/", "×": "*", "·": "*", "−": "-", "–": "-", "≤": "<=", "≥": ">=", "≠": "<>", "!=": "<>", "==": "=" };

/* ---------- words ---------- */

function* words(text, names) {
  const low = fold(text);
  const known = names.map((name) => ({ name, low: fold(name) })).filter((n) => n.low.trim()).toSorted((a, b) => b.low.length - a.low.length);
  const letter = (c) => c !== undefined && /[\p{L}\d]/u.test(c);
  for (let at = 0; at < text.length;) {
    if (low[at] === " ") { at++; continue; }
    const from = at;
    const name = known.find((n) => low.startsWith(n.low, at) && !(letter(n.low.at(-1)) && letter(low[at + n.low.length])));
    // A name such as "2" would hide the number, so names that begin like numbers need brackets.
    if (name && /\p{L}/u.test(low[at])) { at += name.low.length; yield { type: "name", name: name.name, from, to: at }; continue; }
    if (text[at] === "[") {
      const end = text.indexOf("]", at);
      if (end < 0) throw fault("bracket", at);
      const word = text.slice(at + 1, end).trim();
      const same = known.find((n) => n.low.trim() === fold(word));
      if (!same) throw missing(word, names, at);
      at = end + 1;
      yield { type: "name", name: same.name, from, to: at };
      continue;
    }
    if (text[at] === '"' || text[at] === "«" || text[at] === "“") {
      const end = text.indexOf({ '"': '"', "«": "»", "“": "”" }[text[at]], at + 1);
      if (end < 0) throw fault("quote", at);
      yield { type: "text", value: text.slice(at + 1, end), from, to: end + 1 };
      at = end + 1;
      continue;
    }
    const number = /^(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+)(?:[.,]\d+)?/u.exec(text.slice(at));
    if (number) { at += number[0].length; yield { type: "number", value: Number(number[0].replace(/[ \u00a0\u202f]/g, "").replace(",", ".")), from, to: at }; continue; }
    const word = /^\p{L}[\p{L}\d_]*/u.exec(low.slice(at));
    if (word) {
      at += word[0].length;
      if (LOGIC.has(word[0])) yield { type: "sign", value: LOGIC.get(word[0]), from, to: at };
      else if (FUNCTION.has(word[0])) yield { type: "function", id: FUNCTION.get(word[0]), from, to: at };
      else throw missing(text.slice(from, at), names, from);
      continue;
    }
    const sign = /^(?:<=|>=|<>|!=|==|[-+*/^()<>=;,%÷×·−–≤≥≠:])/u.exec(text.slice(at));
    if (!sign) throw fault("sign", at);
    at += sign[0].length;
    yield { type: "sign", value: SIGNS[sign[0]] ?? sign[0], from, to: at };
  }
}

function missing(word, names, at) {
  const far = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = next; }
    return row[b.length];
  };
  const low = fold(word).slice(0, 60);
  const [near] = names.map((name) => ({ name, d: far(low, fold(name).slice(0, 60)) })).filter(({ d, name }) => d <= Math.max(1, name.length / 3)).toSorted((a, b) => a.d - b.d);
  return fault("name", at, { word, near: near?.name });
}

/* ---------- the tree ---------- */

function parse(text, names) {
  if (text.length > LONGEST) throw fault("long", LONGEST);
  const all = [...words(text, names)];
  if (!all.length) throw fault("empty", 0);
  let i = 0, deep = 0;
  const is = (...signs) => all[i]?.type === "sign" && signs.includes(all[i].value);
  const need = (sign) => { if (!is(sign)) throw fault(all[i] ? (sign === ")" ? "sign" : "bracket") : "bracket", all[i]?.from ?? text.length); i++; };
  const inside = (work) => { if (++deep > DEEPEST) throw fault("deep", all[i]?.from ?? 0); const out = work(); deep--; return out; };
  const chain = (next, ...signs) => () => { let left = next(); while (is(...signs)) { const { value } = all[i++]; left = { type: "two", sign: value, left, right: next() }; } return left; };

  const power = () => {
    let left = one();
    while (is("%")) { i++; left = { type: "two", sign: "/", left, right: { type: "number", value: 100 } }; }
    if (is("^")) { i++; return { type: "two", sign: "^", left, right: inside(minus) }; }
    return left;
  };
  const minus = () => (is("-", "+") ? (all[i++].value === "-" ? { type: "minus", of: inside(minus) } : inside(minus)) : power());
  const times = chain(minus, "*", "/");
  const plus = chain(times, "+", "-");
  const compare = () => { const left = plus(); if (!is("<", ">", "<=", ">=", "=", "<>")) return left; const { value } = all[i++]; return { type: "two", sign: value, left, right: plus() }; };
  const not = () => (is("not") ? (i++, { type: "not", of: inside(not) }) : compare());
  const and = chain(not, "and");
  const whole = chain(and, "or");

  function one() {
    const word = all[i];
    if (!word) throw fault("end", text.length);
    i++;
    if (word.type === "number" || word.type === "text" || word.type === "name") return word;
    if (word.type === "sign" && word.value === "(") { const out = inside(whole); need(")"); return out; }
    if (word.type !== "function") throw fault("sign", word.from);
    const { least, most } = FUNCTIONS[word.id];
    const args = [];
    if (is("(")) {
      i++;
      if (!is(")")) { args.push(inside(whole)); while (is(";", ",")) { i++; args.push(inside(whole)); } }
      need(")");
    }
    if (args.length < least || args.length > most) throw fault("arguments", word.from, { least, most });
    return { type: "call", id: word.id, args };
  }

  const tree = whole();
  if (i < all.length) throw fault("sign", all[i].from);
  return { tree, all };
}

/* ---------- the value ---------- */

const NONE = { n: null, s: "" };
const num = (n, kind = "number") => (n === null || !Number.isFinite(n) ? NONE : { n: Number(n.toPrecision(15)), s: "", kind });
const truth = (yes) => ({ n: yes ? 1 : 0, s: "", kind: "number" });
const same = (s) => fold(String(s)).trim();

function value(node, get, now) {
  switch (node.type) {
    case "number": return { n: node.value, s: "", kind: "number" };
    case "text": return { n: null, s: node.value, kind: "text" };
    case "name": return get(node.name) ?? NONE;
    case "minus": { const { n } = value(node.of, get, now); return n === null ? NONE : num(-n); }
    case "not": { const { n } = value(node.of, get, now); return n === null ? NONE : truth(!n); }
    case "call": {
      if (node.id === "today") { const at = new Date(now); return { n: new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime(), s: "", kind: "date" }; }
      if (node.id === "if") { const { n } = value(node.args[0], get, now); return n === null ? NONE : value(node.args[n ? 1 : 2], get, now); }
      const args = node.args.map((a) => value(a, get, now));
      return args.some((a) => a.n === null) ? NONE : num(FUNCTIONS[node.id].work(args.map((a) => a.n)), ["min", "max"].includes(node.id) ? args[0].kind : "number");
    }
  }
  const a = value(node.left, get, now), b = value(node.right, get, now);
  if (node.sign === "and") return a.n === null || b.n === null ? NONE : truth(a.n && b.n);
  if (node.sign === "or") return a.n === null || b.n === null ? NONE : truth(a.n || b.n);
  if (["=", "<>"].includes(node.sign) && (a.kind === "text" || b.kind === "text")) return truth((same(a.s) === same(b.s)) === (node.sign === "="));
  if (a.n === null || b.n === null) return NONE;
  const dates = (a.kind === "date") + (b.kind === "date");
  switch (node.sign) {
    case "+": return dates === 1 ? num(a.kind === "date" ? a.n + b.n * DAY : b.n + a.n * DAY, "date") : num(a.n + b.n);
    // A day more or less by the clock change is no day.
    case "-": return dates === 2 ? num(Math.round((a.n - b.n) / DAY * 24) / 24) : a.kind === "date" ? num(a.n - b.n * DAY, "date") : num(a.n - b.n);
    case "*": return num(a.n * b.n);
    case "/": return num(a.n / b.n);
    case "^": return num(a.n ** b.n);
    case "<": return truth(a.n < b.n);
    case ">": return truth(a.n > b.n);
    case "<=": return truth(a.n <= b.n);
    case ">=": return truth(a.n >= b.n);
    case "=": return truth(a.n === b.n);
    default: return truth(a.n !== b.n);
  }
}

/** What the result is, told by the units of the columns: roubles by square metres are roubles for a square metre. */
function unit(node, of) {
  const PLAIN = { kind: "number", unit: "" };
  const clear = (u) => ({ kind: u.kind === "area" || u.kind === "percent" || u.kind === "rating" ? "number" : u.kind, unit: u.unit ?? "" });
  switch (node.type) {
    case "text": return { kind: "text", unit: "" };
    case "name": { const u = of(node.name) ?? PLAIN; return { kind: u.kind, unit: u.unit ?? "" }; }
    case "minus": return unit(node.of, of);
    case "call": return node.id === "today" ? { kind: "date", unit: "" } : unit(node.args[node.id === "if" ? 1 : 0], of);
    case "two": break;
    default: return PLAIN;
  }
  const a = unit(node.left, of), b = unit(node.right, of);
  if (node.sign === "+" || node.sign === "-") {
    if (a.kind === "date" && b.kind === "date") return PLAIN;
    if (a.kind === "date" || b.kind === "date") return { kind: "date", unit: "" };
    return a.unit === b.unit || !b.unit ? a : !a.unit ? b : PLAIN;
  }
  if (node.sign === "*") {
    if (!a.unit) return clear(b);
    if (!b.unit) return clear(a);
    return a.unit.endsWith(`/${b.unit}`) ? { kind: a.kind, unit: a.unit.slice(0, -b.unit.length - 1) } : PLAIN;
  }
  if (node.sign === "/") {
    if (a.unit === b.unit || !a.unit) return PLAIN;
    return b.unit ? { kind: a.kind === "money" ? "money" : "number", unit: `${a.unit}/${b.unit}` } : clear(a);
  }
  return PLAIN;
}

/** Fails with a `code` and the place `at` which it is about. `run(get)` asks for the value `{ n, s, kind }` of a column. */
function compile(text, names) {
  const { tree, all } = parse(String(text), names);
  return {
    uses: [...new Set(all.filter((w) => w.type === "name").map((w) => w.name))],
    run: (get, { now = Date.now() } = {}) => value(tree, get, now),
    unit: (of) => unit(tree, of),
  };
}

/* ---------- writing ---------- */

const bare = (name) => /^\p{L}[\p{L}\d ²³]*$/u.test(name) && !fold(name).split(" ").some((w) => LOGIC.has(w) || FUNCTION.has(w));
/** How a name is written in a formula. */
const written = (name) => (bare(name) ? name : `[${name}]`);

/** The same formula after a column got another name. */
function rename(text, names, from, to) {
  let out = "", at = 0;
  for (const w of words(text, names)) if (w.type === "name" && w.name === from) { out += text.slice(at, w.from) + written(to); at = w.to; }
  return out + text.slice(at);
}

/** What could be meant at the caret: `{ text, from, to, kind }`. */
function suggest(text, caret, names, lang = "ru") {
  const before = fold(text.slice(0, caret));
  const own = lang.startsWith("ru") ? 0 : 1;
  const calls = Object.values(FUNCTIONS).map((f) => ({ all: f.names, text: `${f.names[own]}${f.most ? "(" : ""}` }));
  const starts = [...before.matchAll(/(?<![\p{L}\d])[[\p{L}]/gu)].map((m) => m.index);
  for (const from of starts) {
    const part = before.slice(from).replace(/^\[/, "");
    const hits = names.filter((n) => fold(n).startsWith(part) || (part.length > 1 && fold(n).includes(` ${part}`)));
    const found = [...hits.map((n) => ({ text: written(n), from, to: caret, kind: "name" })),
      ...calls.filter((c) => c.all.some((n) => n.startsWith(part)) && part).map((c) => ({ text: c.all.find((n) => n.startsWith(part)) + (c.text.endsWith("(") ? "(" : ""), from, to: caret, kind: "function" }))];
    if (found.length) return found.slice(0, 8);
  }
  if (before.trim() && !/[-+*/^(;,<>=÷×·−:]\s*$|(?<![\p{L}])(?:и|или|не|and|or|not)\s+$/u.test(before)) return [];
  return [...names.map((n) => ({ text: written(n), from: caret, to: caret, kind: "name" })), ...calls.map((c) => ({ text: c.text, from: caret, to: caret, kind: "function" }))];
}

/** Whole formulas that make sense for the columns that are there. */
function ideas(columns) {
  const of = (...kinds) => columns.filter((c) => kinds.includes(c.kind) && !c.formula);
  const out = [];
  const [price, other] = of("money").filter((c) => !c.unit?.includes("/"));
  const [area] = of("area");
  if (price && area) out.push(`${written(price.name)} ÷ ${written(area.name)}`);
  const size = columns.find((c) => c.kind === "number" && !c.formula && ["mass", "volume", "data", "length"].includes(c.family));
  if (price && size) out.push(`${written(price.name)} ÷ ${written(size.name)}`);
  if (price && other && price.unit === other.unit) out.push(`${written(other.name)} − ${written(price.name)}`);
  const [first, second] = of("date");
  if (first && second) out.push(`${written(second.name)} − ${written(first.name)}`);
  return out;
}

lib.formula = { compile, rename, suggest, ideas, written, fold };
})();
