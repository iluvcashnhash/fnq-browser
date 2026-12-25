/**
 * Finds tables and lists of things that are built alike, and reads their fields. It only looks and changes nothing.
 *
 * A list is `{ kind, box, items, head, ... }`. The box holds the items, and an item is one element or several in turn.
 */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.find) return;
const { clean, column, pieces, read, isPart, numeric } = lib.values;
const say = (key, ...values) => chrome.i18n.getMessage(key, values.map(String)) || key;

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "BUTTON", "SELECT", "TEXTAREA", "INPUT", "OPTION", "IFRAME", "OBJECT", "VIDEO", "AUDIO", "FNQ-VALUE", "HEAD", "LINK", "META"]);
const BLOCK = new Set(["DIV", "P", "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "SECTION", "ARTICLE", "HEADER", "FOOTER", "TABLE", "DL", "DT", "DD", "FIGURE", "FIGCAPTION", "TR", "TD", "TH", "BR"]);
const MOST_COLUMNS = 40, MOST_ROWS = 20_000;

/* ---------- alike ---------- */

/** While the owner points at lists, nothing is looked at twice. */
let memo = null;
const remember = (on) => { memo = on ? new WeakMap() : null; };
/** The tags inside as paths. Classes say too much: one flat is sold, another one is new. */
function shapeOf(el) {
  if (memo?.has(el)) return memo.get(el);
  const out = new Set([el.tagName]);
  memo?.set(el, out);
  let left = 80;
  const walk = (node, path, deep) => {
    for (const child of node.children) {
      if (SKIP.has(child.tagName) && child.tagName !== "BUTTON") continue;
      if (left-- < 0) return;
      const at = `${path}>${child.tagName}`;
      out.add(at);
      if (deep < 5 && !(child instanceof SVGElement)) walk(child, at, deep + 1);
    }
  };
  walk(el, el.tagName, 0);
  return out;
}
function likeness(a, b) {
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / (a.size + b.size - both);
}
const alike = (a, b) => a.values().next().value === b.values().next().value && likeness(a, b) >= .5;

const hidden = (el, live) => el.hidden || el.style?.display === "none" || (live && !el.checkVisibility());
const spoken = (el) => el.getAttribute("aria-hidden") !== "true";

/** All that a person reads in an element, with spaces between its blocks. */
function textOf(el, live = false) {
  let out = "";
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out += child.data;
      else if (child.nodeType === 1 && !SKIP.has(child.tagName) && !(child instanceof SVGElement)) {
        if (hidden(child, live)) continue;
        // Shops write a price twice: once in pieces for the eye, and once as a whole for the ear.
        if (!spoken(child) && [...node.children].some((x) => x !== child && spoken(x) && /\d/.test(x.textContent))) continue;
        const block = BLOCK.has(child.tagName);
        if (block) out += " ";
        walk(child);
        if (block) out += " ";
      }
    }
  };
  walk(el);
  return clean(out);
}
const labelled = (el) => clean(el.getAttribute("aria-label") || (el.tagName === "IMG" ? el.getAttribute("alt") : "") || "");

/* ---------- which elements form a list ---------- */

/** Elements in turn, such as `dt` and `dd`: how many form one row, and where the first one stands. */
function rhythm(kinds) {
  for (let size = 1; size <= 4; size++) {
    for (let from = 0; from < Math.min(3, kinds.length - 3 * size + 1); from++) {
      let good = 0;
      for (let i = from; i + size < kinds.length; i++) if (kinds[i] === kinds[i + size]) good++;
      if (good >= (kinds.length - from - size) * .9 && kinds.length - from >= 3 * size) return { size, from };
    }
  }
  return null;
}

function cardsIn(box, child, live) {
  const children = [...box.children].filter((c) => !SKIP.has(c.tagName) && !(c instanceof SVGElement));
  if (children.length < 3 || !children.includes(child)) return [];
  const shapes = children.map(shapeOf), mine = shapes[children.indexOf(child)];
  const out = [];
  const style = live ? getComputedStyle(box) : null;
  const across = style && /grid/.test(style.display) ? style.gridTemplateColumns.split(" ").filter((s) => /^[\d.]/.test(s)).length : 0;
  const plain = (c) => shapes[children.indexOf(c)].size <= 3 && c.childElementCount <= 1 && !c.querySelector("img");
  // Cells that lie flat in a grid. They are rows if some columns hold numbers and others do not.
  if (across >= 2 && children.length >= across * 3 && children.length % across === 0 && children.every(plain)) {
    const rows = chunk(children, across, 0);
    const kinds = Array.from({ length: across }, (_, i) => numeric(column(rows.slice(1, 60).map((r) => textOf(r[i], live)), { lang: langOf(box) }).kind));
    if (new Set(kinds).size > 1) out.push({ kind: "flat", box, items: rows, size: across });
  }
  const same = children.filter((_, i) => alike(mine, shapes[i]));
  if (same.length >= 3) out.push({ kind: "cards", box, items: same.map((c) => [c]), size: 1, shape: common(same.slice(0, 30).map((c) => shapes[children.indexOf(c)])) });
  if (same.length < children.length * .8) {
    const kinds = [];
    const known = [];
    for (const s of shapes) { let k = known.findIndex((x) => alike(x, s)); if (k < 0) k = known.push(s) - 1; kinds.push(k); }
    const beat = rhythm(kinds);
    if (beat && beat.size > 1) out.unshift({ kind: "turns", box, items: chunk(children, beat.size, beat.from), size: beat.size, shape: shapes[beat.from] });
  }
  return out;
}
const chunk = (all, size, from) => Array.from({ length: Math.floor((all.length - from) / size) }, (_, i) => all.slice(from + i * size, from + (i + 1) * size));
/** The paths that most of these have. */
function common(shapes) {
  const count = new Map();
  for (const s of shapes) for (const p of s) count.set(p, (count.get(p) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n >= shapes.length / 2).map(([p]) => p));
}

function tableOf(table) {
  const grid = gridOf(table);
  return grid.rows.length >= 2 && grid.width >= 2 ? { kind: "table", box: table, items: grid.rows.map((r) => [r.tr]), grid, size: 1 } : null;
}

/** Lays the cells of a table on a grid, so that a joined cell stands in every row and column that it covers. */
function gridOf(table) {
  const all = [...table.rows].filter((tr) => tr.closest("table") === table);
  const lines = all.map(() => []);
  all.forEach((tr, y) => {
    let x = 0;
    for (const cell of tr.cells) {
      if (cell.getAttribute("data-fnq") === "own") continue;
      while (lines[y][x]) x++;
      const down = Math.min(cell.rowSpan || all.length, all.length - y), over = Math.min(cell.colSpan, 100);
      for (let i = 0; i < down; i++) {
        // A joined cell ends with its part of the table.
        if (all[y + i].parentNode !== tr.parentNode) break;
        for (let j = 0; j < over; j++) lines[y + i][x + j] = cell;
      }
      x += over;
    }
  });
  const width = Math.max(0, ...lines.map((l) => l.length));
  const whole = (l) => l.length > 0 && new Set(l).size === 1 && width > 1;
  let first = all.findIndex((tr) => tr.parentNode.localName !== "thead");
  if (first < 0) first = all.length;
  while (first < all.length - 1 && [...all[first].cells].length && [...all[first].cells].every((c) => c.localName === "th") && !whole(lines[first])) first++;
  const rows = all.slice(first).map((tr, i) => ({ tr, cells: lines[first + i] })).filter((r) => r.tr.parentNode.localName !== "tfoot" && r.cells.length && !whole(r.cells));
  let heads = lines.slice(0, first).filter((l) => !whole(l));
  // Many tables have no real header, but a first row that only names what is below.
  if (!heads.length && rows.length > 2 && looksLikeHead(rows.map((r) => r.cells.map((c) => (c ? textOf(c) : ""))), langOf(table))) heads = [rows.shift().cells];
  return { heads, rows, width, joined: rows.some((r) => r.cells.some((c) => c?.rowSpan !== 1)), all };
}
/** The first row has words where the others have numbers. */
function looksLikeHead(rows, lang) {
  const [first, ...rest] = rows;
  const some = rest.slice(0, 40);
  let turns = 0;
  for (let i = 0; i < first.length; i++) {
    if (numeric(read(first[i], { lang }).kind)) return false;
    if (numeric(column(some.map((r) => r[i] ?? ""), { lang }).kind)) turns++;
  }
  return turns > 0 && first.filter(Boolean).length >= first.length / 2;
}
const langOf = (el) => (el.closest("[lang]")?.lang || (/[а-яё]/i.test(el.textContent.slice(0, 4000)) ? "ru" : "en")).toLowerCase();

/** All lists that hold this element, from the narrowest to the widest. */
function around(el, live = true) {
  const out = [];
  for (let n = el; n?.parentElement && n !== n.ownerDocument.body; n = n.parentElement) {
    if (["TD", "TH", "TBODY", "THEAD", "TFOOT", "CAPTION", "COLGROUP"].includes(n.tagName)) continue;
    if (n.tagName === "TR" || n.tagName === "TABLE") {
      const table = n.closest("table");
      if (n.tagName === "TR" && table && !out.some((l) => l.box === table)) { const l = tableOf(table); if (l) out.push(l); }
      if (n.tagName === "TR") continue;
    }
    if (n instanceof SVGElement || SKIP.has(n.tagName)) continue;
    out.push(...cardsIn(n.parentElement, n, live).filter((l) => l.items.some((i) => i.some((e) => e.textContent.trim()))));
  }
  return out;
}

/** The lists of the whole page, the most important first. */
function survey(doc = document, live = true) {
  const found = [];
  for (const table of doc.querySelectorAll("table")) { const l = tableOf(table); if (l) found.push(l); }
  for (const box of doc.body?.querySelectorAll("*") ?? []) {
    if (box.childElementCount < 3 || box.closest("table, svg, select, head")) continue;
    // The most frequent kind of child stands for the list.
    const groups = Map.groupBy([...box.children].slice(0, 60), (c) => c.tagName);
    const [, most] = [...groups].toSorted((a, b) => b[1].length - a[1].length)[0];
    if (most.length < 3 && box.childElementCount < 6) continue;
    const [list] = cardsIn(box, most[Math.min(1, most.length - 1)], live);
    if (list) found.push(list);
  }
  const score = (l) => {
    const some = l.items.slice(0, 5);
    const fields = some.reduce((n, item) => n + item.reduce((m, el) => m + leaves(el, live).length, 0), 0) / some.length;
    const digits = some.filter((item) => item.some((el) => /\d/.test(el.textContent))).length / some.length;
    let size = 1;
    if (live) { const r = l.box.getBoundingClientRect(); size = Math.max(0, r.width) * Math.min(Math.max(0, r.height), 4000) / 1e5; }
    return size * Math.min(fields, 8) * (1 + digits) * Math.log2(l.items.length + 1);
  };
  return found.map((l) => ({ l, s: score(l) })).filter(({ s }) => s > 0).toSorted((a, b) => b.s - a.s).map(({ l }) => l);
}

/* ---------- the fields of a card ---------- */

const MARKS = ["itemprop", "data-testid", "data-test", "data-qa", "data-marker", "data-name", "data-field"];
const mark = (el) => { for (const m of MARKS) { const v = el.getAttribute(m); if (v && !/\d{3}/.test(v)) return `[${v.slice(0, 40)}]`; } return ""; };
const signOf = (el) => el.tagName.toLowerCase() + (mark(el) || (el.classList.length ? `.${[...el.classList].slice(0, 6).toSorted().join(".")}` : ""));

/** The pieces of text of a card: `{ el, key, loose, text }`. The key names classes, and `loose` only places. */
function leaves(root, live, labels = null) {
  const out = [];
  const add = (el, key, loose, text, more) => { if (text) out.push({ el, key, loose, text: text.slice(0, 2000), ...more }); };
  const walk = (el, key, loose) => {
    const parts = [];
    let own = "";
    for (const child of el.childNodes) {
      if (child.nodeType === 3) own += child.data;
      else if (child.nodeType === 1 && !SKIP.has(child.tagName)) parts.push(child);
    }
    const seen = parts.filter((c) => !(c instanceof SVGElement) && !hidden(c, live) && (spoken(c) || !parts.some((x) => x !== c && spoken(x) && /\d/.test(x.textContent))));
    const full = seen.filter((c) => c.textContent.trim());
    if (el.tagName === "TIME" && el.dateTime && read(textOf(el, live)).kind !== "date") return add(el, key, loose, read(el.dateTime).kind === "date" ? el.dateTime : textOf(el, live));
    if (/[\p{L}\d]/u.test(own) && !full.some((c) => BLOCK.has(c.tagName) && c.tagName !== "BR")) return add(el, key, loose, textOf(el, live));
    if (!full.length && !own.trim()) {
      // Stars and signs often speak only to screen readers.
      const told = labelled(el) || parts.map(labelled).find(Boolean);
      if (told && !el.querySelector("img[alt]") && /\d/.test(told)) return add(el, key, loose, told);
    }
    if (full.length > 1 && full.length <= 6 && full.every((c) => !BLOCK.has(c.tagName) && isPart(c.textContent))) {
      const whole = textOf(el, live);
      if (whole.length <= 40 && numeric(read(whole).kind)) return add(el, key, loose, whole);
    }
    if (/[\p{L}\d]/u.test(own)) add(el, `${key}>#`, `${loose}>#`, clean([...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data).join(" ")), { bare: true });
    // Two things of which the first one is a known name: a label and its value.
    if (full.length === 2 && labels) {
      const name = textOf(full[0], live).replace(/\s*:$/, "");
      if (labels.has(name)) return add(full[1], `=${name}`, `=${name}`, textOf(full[1], live), { label: name });
    }
    const counts = new Map(), tags = new Map();
    for (const [i, child] of parts.entries()) {
      const sign = signOf(child), tag = child.tagName;
      const n = counts.get(sign) ?? 0, m = tags.get(tag) ?? 0;
      counts.set(sign, n + 1);
      tags.set(tag, m + 1);
      if (child instanceof SVGElement || !seen.includes(child)) continue;
      if (labels && child.tagName === "DT" && parts[i + 1]?.tagName === "DD") { const name = textOf(child, live).replace(/\s*:$/, ""); add(parts[i + 1], `=${name}`, `=${name}`, textOf(parts[i + 1], live), { label: name }); continue; }
      if (labels && child.tagName === "DD" && parts[i - 1]?.tagName === "DT") continue;
      walk(child, `${key}>${sign}${n ? `:${n}` : ""}`, `${loose}>${tag}${m ? `:${m}` : ""}`);
    }
  };
  walk(root, signOf(root).split(".")[0], root.tagName);
  return out;
}

/** Words that stand in front of values in many cards, such as "Area". */
function labelsOf(items, live) {
  const count = new Map();
  for (const item of items.slice(0, 60)) {
    const mine = new Set();
    for (const root of item) for (const box of [root, ...root.querySelectorAll("*")]) {
      if (box.childElementCount !== 2) continue;
      const [a, b] = box.children;
      if (SKIP.has(a.tagName) || SKIP.has(b.tagName) || (!a.nextSibling || clean([...box.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("")))) continue;
      const name = textOf(a, live);
      if (/^\p{L}[\p{L}\s.,()-]{1,40}:?$/u.test(name) && textOf(b, live)) mine.add(name);
    }
    for (const name of mine) count.set(name, (count.get(name) ?? 0) + 1);
  }
  const most = Math.min(60, items.length);
  return new Set([...count].filter(([name, n]) => n >= Math.max(3, most * (name.endsWith(":") ? .1 : .3))).map(([name]) => name.replace(/\s*:$/, "")));
}

/** What a card leads to: itself, its heading, or the link with the most words. */
function linkOf(item) {
  let best = null, long = -1;
  for (const root of item) {
    const outer = root.tagName === "A" ? [root] : [];
    for (const a of [...outer, ...root.querySelectorAll("a[href]")]) {
      const size = a.textContent.trim().length + (a === root || a.closest("h1, h2, h3, h4, h5, h6") || a.querySelector("h1, h2, h3, h4") ? 1000 : 0);
      if (size > long && a.getAttribute("href") && !/^\s*(?:#|javascript:|mailto:|tel:)/i.test(a.getAttribute("href"))) [best, long] = [a, size];
    }
  }
  return best;
}
const address = (href, base) => { const u = URL.parse(href ?? "", base); return u && /^https?:$/.test(u.protocol) ? u.href : ""; };

/** Tells a row from others, also when the page has drawn it anew. */
function keyOf(row, cells) {
  const u = row.href && URL.parse(row.href);
  return u && u.pathname !== "/" ? `${u.host}${u.pathname}${u.search}` : `=${Object.values(cells).join("|").slice(0, 400)}`;
}

/* ---------- names ---------- */

const CLASSES = [
  ["old", /old|was|strike|before|crossed|stara/i, "money"], ["price", /price|cost|amount|cena|tsena|stoimost/i, "money"], ["area", /area|square|ploshad|sqm/i, "area"], ["title", /title|name|heading|header|nazvanie/i],
  ["date", /date|time|publish|posted/i, "date"], ["reviews", /review|feedback|votes|otzyv/i, "number"], ["rating", /rating|score|stars/i, "rating"], ["place", /address|location|geo|city|district|metro|adres/i], ["author", /author|seller|user|owner|agent/i],
  ["brand", /brand|company|vendor|maker/i], ["floor", /floor|etazh/i], ["rooms", /rooms?\b|bedroom/i], ["about", /desc|about|text|snippet|summary/i], ["status", /status|badge|label|tag/i], ["group", /category|section|genre/i],
];
function nameOf(c) {
  if (c.label) return c.label;
  const family = c.kind === "number" ? c.family : c.kind === "time" ? "clock" : c.kind;
  const last = c.key.split(">").slice(-2).reverse();
  if (c.kind === "money") {
    if (last.some((s) => CLASSES[0][1].test(s)) || c.crossed) return say("tableName_old");
    const [, per] = (c.unit ?? "").split("/");
    return per ? say("tableName_per", say("tableName_price"), per) : say("tableName_price");
  }
  for (const s of last) for (const [name, re, kind] of CLASSES) if (re.test(s.replace(/^\w+/, "")) && (!kind || kind === c.kind)) return say(`tableName_${name}`);
  if (family && !["text", "empty", ""].includes(family)) return say(`tableName_${family}`);
  if (c.heading) return say("tableName_title");
  return null;
}

/* ---------- a list as rows and columns ---------- */

/** Reads all items. `known` keeps what was read before, by the first element of an item. */
function readItems(list, known, live, base) {
  const lang = list.lang ??= langOf(list.box);
  const rows = [];
  if (list.kind === "table") {
    for (const { tr, cells } of list.grid.rows.slice(0, MOST_ROWS)) {
      let row = known?.get(tr);
      if (!row) {
        const said = Object.fromEntries(Array.from({ length: list.grid.width }, (_, i) => [`c${i}`, cells[i] ? cellText(cells[i], live && !tr.hidden) : ""]));
        row = { els: [tr], said, href: address(linkOf([tr])?.getAttribute("href"), base), img: pictureOf([tr], base) };
        known?.set(tr, row);
      }
      rows.push(row);
    }
    return { rows, lang };
  }
  const labels = list.kind === "flat" ? null : (list.labels ??= labelsOf(list.items, live));
  for (const item of list.items.slice(0, MOST_ROWS)) {
    let row = known?.get(item[0]);
    if (!row || row.els.length !== item.length || row.els.some((el, i) => el !== item[i])) {
      const fields = item.flatMap((el, i) => (list.kind === "flat" ? [{ el, key: `c${i}`, loose: `c${i}`, text: textOf(el, live) }]
        : leaves(el, live && el.checkVisibility(), labels).map((f) => (item.length > 1 ? { ...f, key: `${i}/${f.key}`, loose: `${i}/${f.loose}` } : f))));
      row = { els: item, fields, href: address(linkOf(item)?.getAttribute("href"), base), img: pictureOf(item, base) };
      known?.set(item[0], row);
    }
    rows.push(row);
  }
  return { rows, lang };
}
const cellText = (cell, live) => {
  const s = textOf(cell, live);
  if (s) return s;
  const told = labelled(cell) || [...cell.querySelectorAll("[aria-label], img[alt]")].map(labelled).find(Boolean) || "";
  return told || (cell.querySelector("input[type=checkbox]") ? (cell.querySelector("input").checked ? "✓" : "") : "");
};
function pictureOf(item, base) {
  for (const el of item) { const img = el.tagName === "IMG" ? el : el.querySelector("img[src]"); if (img) return address(img.currentSrc || img.getAttribute("src"), base); }
  return "";
}

/** Decides which columns there are: `{ id, key, loose, name, hidden }`. */
function columnsOf(list, rows, lang) {
  const now = Date.now();
  let cols;
  if (list.kind === "table" || list.kind === "flat") {
    let heads = list.kind === "table" ? list.grid.heads.map((l) => l.map((c) => (c ? textOf(c) : ""))) : [];
    const width = list.kind === "table" ? list.grid.width : list.size;
    if (list.kind === "flat" && looksLikeHead(rows.map((r) => r.fields.map((f) => f.text)), lang)) { heads = [rows[0].fields.map((f) => f.text)]; list.head = rows.shift().els; }
    cols = Array.from({ length: width }, (_, i) => {
      const label = [...new Set(heads.map((l) => l[i]).filter(Boolean))].join(" / ").slice(0, 80);
      return { id: `c${i}`, key: label ? `=${label}` : `c${i}`, loose: `c${i}`, label };
    });
    if (list.kind === "flat") for (const r of rows) r.said = Object.fromEntries(r.fields.map((f) => [f.key, f.text]));
  } else {
    if (list.kind === "cards" && !list.head) headOfRows(list, rows, lang);
    cols = align(rows, list.head ? list.names : null);
  }
  const texts = (c) => rows.map((r) => r.said[c.id] ?? "");
  const seen = new Set();
  const out = [];
  for (const c of cols) {
    let all = texts(c);
    const some = all.filter(Boolean);
    if (!some.length && !(list.kind === "table" && c.label)) continue;
    // "Area: 45 m²" in every card.
    const front = !c.label && /^(\p{L}[\p{L}\s.]{1,30}):\s*\S/u.exec(some[0])?.[1];
    if (front && some.every((s) => s.startsWith(`${front}:`))) { c.label = front; c.cut = front.length + 1; }
    if (c.cut) all = all.map((s) => clean(s.slice(c.cut)));
    const print = all.join("\u0001");
    if (list.kind !== "table" && seen.has(print)) continue;
    seen.add(print);
    const { kind, unit, family } = column(all, { lang, now });
    const flat = new Set(some);
    Object.assign(c, { kind, unit, family, heading: false, average: some.reduce((n, s) => n + s.length, 0) / some.length });
    if (list.kind === "cards" || list.kind === "turns") c.hidden = (flat.size === 1 && rows.length > 3) || some.length < rows.length * .1;
    out.push(c);
    if (kind !== "text" || list.kind === "flat") continue;
    // Quantities inside a text get columns of their own.
    const found = all.map((s) => (s.length > 300 ? [] : pieces(s, { lang })));
    const many = new Map();
    for (const f of found) for (const family of new Set(f.map((p) => p.family))) many.set(family, (many.get(family) ?? 0) + 1);
    for (const [family, n] of many) if (n >= Math.max(2, some.length * .5)) out.push({ id: `${c.id}~${family}`, key: `${c.key}~${family}`, loose: `${c.loose}~${family}`, from: c.id, cutOut: family, ...(({ kind, unit, family }) => ({ kind, unit, family }))(column(found.map((f) => f.find((p) => p.family === family)?.text ?? ""), { lang, now })) });
  }
  // What a text only repeats from a column of its own is left out.
  const kept = out.filter((c) => !c.cutOut || !out.some((x) => x !== c && !x.cutOut && !x.hidden && x.kind === c.kind && x.unit === c.unit && x.family === c.family)).slice(0, MOST_COLUMNS);
  if (!kept.some((c) => /title|name/i.test(c.key.split(">").at(-1)))) {
    const [title] = kept.filter((c) => c.kind === "text" && !c.hidden).toSorted((a, b) => (/>h\d/.test(b.key) - />h\d/.test(a.key)) || (/>a\b/.test(b.key) - />a\b/.test(a.key)) || a.average > 200 || b.average - a.average);
    if (title) title.heading = true;
  }
  const taken = new Set();
  let field = 0;
  for (const c of kept) {
    const base = clean((nameOf(c) ?? say("tableName_field", ++field)).replace(/[[\]]/g, "")) || say("tableName_field", ++field);
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    taken.add(name.toLowerCase());
    c.name = name;
  }
  return kept.map(({ id, key, loose, name, hidden, cut, from, cutOut }) => ({ id, key, loose, name, ...(hidden ? { hidden } : {}), ...(cut ? { cut } : {}), ...(from ? { from, cutOut } : {}) }));
}

/** Rows of `div`s often have a first one that names the columns. */
function headOfRows(list, rows, lang) {
  if (rows.length < 4 || list.items[0].length !== 1) return;
  const [first] = rows;
  const cells = rows.slice(0, 40).map((r) => r.fields.map((f) => f.text));
  const spoken = list.items[0][0].querySelector("[role=columnheader]");
  if (cells[0].length < 2 || cells.slice(1).filter((c) => c.length === cells[0].length).length < (cells.length - 1) * .7) return;
  if (!spoken && !looksLikeHead(cells.filter((c) => c.length === cells[0].length), lang)) return;
  list.head = first.els;
  list.names = cells[0];
  rows.shift();
}

/** Brings the fields of all cards into columns and writes `said` into the rows. */
function align(rows, names) {
  const keys = new Map();
  rows.forEach((row, i) => row.fields.forEach((f, at) => {
    let k = keys.get(f.key);
    if (!k) keys.set(f.key, k = { key: f.key, loose: f.loose, rows: new Set(), places: new Set(), at: 0, label: f.label ?? "", is: sortOf(f.text), crossed: Boolean(f.el.closest("s, del, strike")) });
    k.rows.add(i);
    k.places.add(f.loose);
    k.at += at;
  }));
  const join = (home, k) => { home.keys.push(...k.keys); home.rows = home.rows.union(k.rows); home.places = home.places.union(k.places); home.at += k.at; home.crossed &&= k.crossed; };
  /** Two things that no card has both, and that `fit`, are one. */
  const merge = (all, fit) => {
    const kept = [];
    for (const c of all.toSorted((a, b) => b.rows.size - a.rows.size)) {
      const home = kept.find((j) => j.rows.isDisjointFrom(c.rows) && fit(j, c));
      if (home) join(home, c); else kept.push(c);
    }
    return kept;
  };
  // A price and a lowered price differ by a class that was only added. Others have the same place, and say the same kind of thing.
  let cols = merge([...keys.values()].map((k) => ({ ...k, keys: [k.key] })), (j, c) => j.keys.some((k) => addsTo(k, c.key)));
  cols = merge(cols, (j, c) => j.is === c.is && c.places.size === 1 && (j.is === "text" ? j.places.size === 1 && j.loose === c.loose : c.places.isSubsetOf(j.places)));
  const wanted = cols.filter((c) => c.rows.size >= Math.max(2, rows.length * .04)).toSorted((a, b) => b.rows.size - a.rows.size).slice(0, MOST_COLUMNS)
    .toSorted((a, b) => a.at / a.rows.size - b.at / b.rows.size);
  const out = wanted.map((c, i) => ({ id: `f${i}`, key: c.key, keys: c.keys, loose: c.loose, is: c.is, crossed: c.crossed, label: c.label || (names && names.length === wanted.length ? names[i] : "") }));
  sayAll(rows, out);
  return out;
}
const sortOf = (text) => { const { kind } = read(text); return numeric(kind) ? kind : "text"; };
/** Whether two paths differ only by classes that one of them has in addition. */
function addsTo(a, b) {
  const [x, y] = [a, b].map((k) => k.split(">"));
  return x.length === y.length && x.every((part, i) => {
    if (part === y[i]) return true;
    const [[s, ...m], [t, ...n]] = [part, y[i]].map((p) => p.replace(/:\d+$/, "").split("."));
    return s === t && !/\[/.test(part) && m.length && n.length && (m.every((c) => n.includes(c)) || n.every((c) => m.includes(c)));
  });
}
/** Fills `said` by the columns that are known already. */
function sayAll(rows, cols) {
  const byKey = new Map(cols.flatMap((c) => (c.keys ?? [c.key]).map((k) => [k, c.id])));
  const byPlace = new Map(cols.map((c) => [c.loose, c]));
  for (const row of rows) {
    if (!row.fields || (row.said && row.saidBy === cols)) continue;
    row.said = {};
    row.saidBy = cols;
    const rest = [];
    for (const f of row.fields) { const id = byKey.get(f.key); if (id && !(id in row.said)) row.said[id] = f.text; else if (!id) rest.push(f); }
    // Something with a class that no card had so far.
    for (const f of rest) {
      let c = cols.find((x) => x.keys && !(x.id in row.said) && x.keys.some((k) => addsTo(k, f.key)));
      if (c) c.keys.push(f.key); // so the next one is found at once
      else { c = byPlace.get(f.loose); if (!c || c.id in row.said || c.is && c.is !== sortOf(f.text)) continue; }
      row.said[c.id] = f.text;
    }
  }
}

/**
 * Reads a list as `{ rows, columns, lang }`. A row is `{ id, key, cells, href, img, els }`. With `before`, an earlier answer
 * for the same list, the columns stay, and only what is new or in `stale` is read.
 */
function readList(list, { before = null, stale = null, live = true, base = document.baseURI } = {}) {
  const known = before?.known ?? new WeakMap();
  for (const el of stale ?? []) known.delete(el);
  const { rows, lang } = readItems(list, known, live, base);
  let columns = before?.columns;
  if (!columns) {
    const found = columnsOf(list, rows, lang);
    columns = found;
    list.map = rows[0]?.saidBy ?? null;
  } else {
    if (list.kind === "flat") for (const r of rows) r.said = Object.fromEntries(r.fields.map((f) => [f.key, f.text]));
    else if (list.kind !== "table") sayAll(rows, before.map);
    if (list.head) { const at = rows.findIndex((r) => r.els[0] === list.head[0]); if (at >= 0) rows.splice(at, 1); }
  }
  for (const row of rows) {
    if (row.cells && row.cellsBy === columns) continue;
    row.cells = {};
    row.cellsBy = columns;
    for (const c of columns) {
      if (c.from) { const s = row.said[c.from] ?? ""; row.cells[c.id] = pieces(s.slice(0, 300), { lang }).find((p) => p.family === c.cutOut)?.text ?? ""; }
      else row.cells[c.id] = c.cut ? clean((row.said[c.id] ?? "").slice(c.cut)) : row.said[c.id] ?? "";
    }
    row.key = keyOf(row, row.cells);
  }
  const twice = new Map();
  for (const row of rows) { const n = twice.get(row.key) ?? 0; twice.set(row.key, n + 1); row.id = n ? `${row.key}#${n}` : row.key; }
  return { rows, columns, lang, known, map: before?.map ?? list.map, head: before?.head ?? list.head?.map((el) => textOf(el)) };
}

/* ---------- the same list again ---------- */

/** What is needed to find a list again after the site has drawn it anew, on another page or on another day. */
const tokenOf = (list) => ({ kind: list.kind, size: list.size, tag: list.box.tagName, sign: signOf(list.box).slice(0, 200), shape: [...(list.shape ?? shapeOf(list.items[0]?.[0] ?? list.box))].slice(0, 80), width: list.grid?.width ?? list.size });

function again(token, doc = document, live = true) {
  const shape = new Set(token.shape);
  let best = null, most = 0;
  const offer = (list, score) => { if (list && list.items.length && score > most) [best, most] = [list, score]; };
  if (token.kind === "table") {
    for (const table of doc.querySelectorAll("table")) {
      const l = tableOf(table) ?? tableWithOne(table);
      if (l && l.grid.width === token.width) offer(l, l.items.length + (signOf(table) === token.sign ? 1000 : 0));
    }
    return best;
  }
  for (const box of doc.querySelectorAll(token.tag)) {
    if (!box.childElementCount) continue;
    const near = signOf(box) === token.sign ? 1000 : 0;
    const children = [...box.children].filter((c) => !SKIP.has(c.tagName) && !(c instanceof SVGElement));
    if (token.kind === "flat") { if (near && children.length % token.size === 0) offer({ kind: "flat", box, items: chunk(children, token.size, 0), size: token.size }, near + children.length); continue; }
    const fits = children.map((c) => c.tagName === token.shape[0] && likeness(shape, shapeOf(c)) >= .4);
    const count = fits.filter(Boolean).length;
    if (!count || (!near && count < 3)) continue;
    if (token.kind === "turns") { const from = fits.indexOf(true); offer({ kind: "turns", box, items: chunk(children, token.size, from), size: token.size, shape }, near + count); }
    else offer({ kind: "cards", box, items: children.filter((_, i) => fits[i]).map((c) => [c]), size: 1, shape }, near + count);
  }
  return best;
}
const tableWithOne = (table) => { const grid = gridOf(table); return grid.rows.length && grid.width > 1 ? { kind: "table", box: table, items: grid.rows.map((r) => [r.tr]), grid, size: 1 } : null; };

/** How many things a row of this list says, by its first rows. */
const fieldsIn = (l) => { const some = l.items.slice(0, 3); return some.reduce((n, item) => n + item.reduce((m, el) => m + leaves(el, true).length, 0), 0) / some.length; };
/** In a list that was drawn anew, the row with the names of the columns is known by what it says. */
function headAgain(list, before) {
  const names = before.head?.join("|");
  const at = names ? list.items.findIndex((i) => i.map((el) => textOf(el)).join("|") === names) : -1;
  if (at >= 0) list.head = list.items[at];
}

/** The items that the box of a list holds now, with those that the site has added. */
function renew(list) {
  const { box } = list;
  if (list.kind === "table") { const grid = gridOf(box); return { ...list, grid: { ...grid, heads: list.grid.heads }, items: grid.rows.map((r) => [r.tr]) }; }
  const children = [...box.children].filter((c) => !SKIP.has(c.tagName) && !(c instanceof SVGElement));
  if (list.kind === "flat") return { ...list, items: chunk(children, list.size, 0) };
  const known = list.judged ??= new WeakMap(list.items.flat().map((el) => [el, true]));
  const fits = (c) => { if (!known.has(c)) known.set(c, alike(list.shape, shapeOf(c)) || likeness(list.shape, shapeOf(c)) >= .4 && c.tagName === list.items[0]?.[0].tagName); return known.get(c); };
  if (list.kind === "turns") { const from = children.findIndex(fits); return { ...list, items: chunk(children, list.size, Math.max(0, from % list.size)) }; }
  return { ...list, items: children.filter(fits).map((c) => [c]) };
}

lib.find = { around, survey, readList, tokenOf, again, renew, headAgain, fieldsIn, remember, textOf, address, say };
})();
