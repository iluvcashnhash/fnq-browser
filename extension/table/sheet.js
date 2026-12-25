/**
 * Rows and columns: what a list says, in which order and which part of it. It knows nothing of pages.
 * A row is `{ id, cells }` with the texts of the page, and stands where the page has it. A column is `{ id, name }`, and
 * one of the owner's has a `formula` or the columns that it `join`s.
 */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.sheet) return;
const { column, numeric, clean } = lib.values;
const { compile, rename, fold } = lib.formula;

const fault = (code, more = {}) => Object.assign(new Error(`table: ${code}`), { code, ...more });
const NONE = { n: null, s: "" };
const same = (a, b) => fold(a).trim() === fold(b).trim();
const byId = (sheet, id) => sheet.columns.find((c) => c.id === id);
const names = (sheet) => sheet.columns.map((c) => c.name);

/** Reads all columns anew. Formulas come last, each after those that it needs. */
function settle(sheet) {
  const { rows, columns, lang, now } = sheet;
  rows.forEach((row, i) => { row.at = i; });
  for (const c of columns) {
    if (c.formula) { c.values = null; continue; }
    const texts = c.join ? rows.map((r) => c.join.map((id) => clean(r.cells[id])).filter(Boolean).join(" ")) : rows.map((r) => clean(r.cells[c.id]));
    const read = column(texts, { lang, now });
    Object.assign(c, { kind: read.kind, unit: read.unit, family: read.family, mixed: read.mixed ?? false, values: read.values.map(({ n }, i) => ({ n, s: texts[i], kind: numeric(read.kind) && n !== null ? read.kind : "text" })) });
  }
  const busy = new Set();
  const work = (c) => {
    if (c.values) return c;
    if (busy.has(c)) throw fault("circle");
    busy.add(c);
    const f = compile(c.formula, names(sheet));
    const used = new Map(f.uses.map((name) => [name, work(columns.find((x) => x.name === name))]));
    const { kind, unit } = f.unit((name) => used.get(name));
    c.values = rows.map((_, i) => { const v = f.run((name) => used.get(name).values[i], { now }); return { n: v.n, s: v.n === null ? v.s : "", kind: v.n === null ? "text" : kind }; });
    Object.assign(c, { kind: kind === "empty" ? "number" : kind, unit, family: "", mixed: false });
    busy.delete(c);
    return c;
  };
  columns.forEach(work);
  sheet.shown = null;
  return sheet;
}

const make = ({ columns, rows, lang = "en", now = Date.now() }) => settle({ lang, now, columns: columns.map((c) => ({ ...c })), rows, sort: [], filters: {}, group: null, totals: {} });
function setRows(sheet, rows) { sheet.rows = rows; return settle(sheet); }

const value = (_, c, row) => c.values?.[row.at] ?? NONE;
/** The text of a cell as a person reads it. */
const text = (sheet, c, row) => { const v = value(sheet, c, row); return c.formula && v.n !== null ? lib.values.show(v.n, c, sheet.lang) : v.s; };

/* ---------- columns ---------- */

function checkName(sheet, name, but) {
  name = clean(name).slice(0, 80).replace(/[[\]]/g, "");
  if (!name) throw fault("empty_name");
  if (sheet.columns.some((c) => c !== but && same(c.name, name))) throw fault("taken");
  return name;
}
let next = 1;
/** Everything stays as it was if `work` fails. */
function attempt(sheet, work) {
  const before = sheet.columns.map((c) => [c, { ...c }]);
  try { const out = work(); settle(sheet); return out; } catch (e) {
    sheet.columns = before.map(([c, old]) => { for (const k of Object.keys(c)) if (!(k in old)) delete c[k]; return Object.assign(c, old); });
    throw e;
  }
}
function insert(sheet, c, after) {
  const at = sheet.columns.findIndex((x) => x.id === after);
  sheet.columns = at < 0 ? [...sheet.columns, c] : sheet.columns.toSpliced(at + 1, 0, c);
  return c;
}
const freeId = (sheet) => { let id; do id = `own${next++}`; while (byId(sheet, id)); return id; };

const add = (sheet, { id = freeId(sheet), name, formula }, after) => attempt(sheet, () => insert(sheet, { id, name: checkName(sheet, name), formula: String(formula) }, after));
const join = (sheet, ids, name, id = freeId(sheet)) => attempt(sheet, () => {
  if (ids.length < 2 || ids.some((x) => !byId(sheet, x) || byId(sheet, x).formula || byId(sheet, x).join)) throw fault("join");
  const c = insert(sheet, { id, name: checkName(sheet, name), join: [...ids] }, ids[0]);
  for (const x of ids) byId(sheet, x).hidden = true;
  return c;
});
const edit = (sheet, id, { name, formula }) => attempt(sheet, () => {
  const c = byId(sheet, id);
  if (name !== undefined && name !== c.name) {
    const fresh = checkName(sheet, name, c), all = names(sheet);
    for (const other of sheet.columns) if (other.formula) other.formula = rename(other.formula, all, c.name, fresh);
    c.name = fresh;
  }
  if (formula !== undefined) c.formula = String(formula);
  return c;
});
function remove(sheet, id) {
  const c = byId(sheet, id);
  const user = sheet.columns.find((x) => x.formula && x !== c && compile(x.formula, names(sheet)).uses.includes(c.name));
  if (user) throw fault("used", { by: user.name });
  for (const x of c.join ?? []) if (byId(sheet, x)) byId(sheet, x).hidden = false;
  sheet.columns = sheet.columns.filter((x) => x !== c);
  sheet.sort = sheet.sort.filter((s) => s.id !== id);
  delete sheet.filters[id];
  delete sheet.totals[id];
  if (sheet.group === id) sheet.group = null;
}

/* ---------- which rows, and in which order ---------- */

const collators = new Map();
const collator = (lang) => { if (!collators.has(lang)) collators.set(lang, new Intl.Collator(lang, { numeric: true, sensitivity: "base" })); return collators.get(lang); };

/** Numbers first, then texts, and what is empty always comes last. */
function comparer(sheet, { id, down }) {
  const { values } = byId(sheet, id), { compare } = collator(sheet.lang), way = down ? -1 : 1;
  return (a, b) => {
    const x = values[a.at], y = values[b.at];
    if (x.n !== null || y.n !== null) return x.n === null ? 1 : y.n === null ? -1 : (x.n - y.n) * way;
    if (!x.s || !y.s) return x.s ? -1 : y.s ? 1 : 0;
    return compare(x.s, y.s) * way;
  };
}

const active = (f) => Boolean(f && (f.text?.trim() || f.values || Number.isFinite(f.from) || Number.isFinite(f.to)));
function passes(sheet) {
  const tests = Object.entries(sheet.filters).filter(([id, f]) => active(f) && byId(sheet, id)).map(([id, f]) => {
    const c = byId(sheet, id);
    const parts = fold(f.text ?? "").split(" ").filter(Boolean);
    const set = f.values && new Set(f.values);
    return (row) => {
      const { n } = c.values[row.at];
      if (Number.isFinite(f.from) && !(n !== null && n >= f.from)) return false;
      if (Number.isFinite(f.to) && !(n !== null && n <= f.to)) return false;
      if (!parts.length && !set) return true;
      const s = text(sheet, c, row);
      return (!set || set.has(s)) && (!parts.length || parts.every((p) => fold(s).includes(p)));
    };
  });
  return (row) => tests.every((test) => test(row));
}

const SUMS = {
  sum: (n) => n.reduce((a, b) => a + b, 0), avg: (n) => n.reduce((a, b) => a + b, 0) / n.length,
  min: (n) => n.reduce((a, b) => Math.min(a, b)), max: (n) => n.reduce((a, b) => Math.max(a, b)),
};
function totals(sheet, rows) {
  const out = {};
  for (const [id, how] of Object.entries(sheet.totals)) {
    const c = byId(sheet, id);
    if (!c) continue;
    if (how === "count") { out[id] = rows.filter((r) => c.values[r.at].n !== null || c.values[r.at].s).length; continue; }
    const n = rows.map((r) => c.values[r.at].n).filter((x) => x !== null);
    out[id] = n.length && SUMS[how] ? Number(SUMS[how](n).toPrecision(15)) : null;
  }
  return out;
}

/** The rows that are wanted in their order, `{ rows, groups, totals }`. Groups come in the order of their names, or of the sort by that column. */
function view(sheet) {
  const rules = sheet.sort.filter((s) => byId(sheet, s.id));
  const by = rules.map((rule) => comparer(sheet, rule));
  const compare = (a, b) => { for (const f of by) { const d = f(a, b); if (d) return d; } return a.at - b.at; };
  let rows = sheet.rows.filter(passes(sheet)).sort(compare);
  let groups = null;
  const c = sheet.group && byId(sheet, sheet.group);
  if (c) {
    const first = comparer(sheet, rules.find((r) => r.id === c.id) ?? { id: c.id, down: false });
    groups = [...Map.groupBy(rows, (r) => text(sheet, c, r))].map(([name, list]) => ({ name, rows: list, totals: totals(sheet, list) })).sort((a, b) => first(a.rows[0], b.rows[0]));
    rows = groups.flatMap((g) => g.rows);
  }
  return { rows, groups, totals: totals(sheet, rows) };
}

/** What a column says and how often, the most frequent first. */
function valuesOf(sheet, id) {
  const c = byId(sheet, id), { compare } = collator(sheet.lang);
  return [...Map.groupBy(sheet.rows, (r) => text(sheet, c, r))].map(([v, rows]) => ({ value: v, count: rows.length })).sort((a, b) => b.count - a.count || compare(a.value, b.value));
}

lib.sheet = { make, setRows, value, text, add, join, edit, remove, view, valuesOf, byId, active, settle };
})();
