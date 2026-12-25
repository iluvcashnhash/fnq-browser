/**
 * Describes a piece of a page by several signs that do not depend on each other, and finds it again when the page
 * looks a little different. If it is not clear which piece it is, that is the answer: a wrong value is worse than none.
 * Needs page-parts.js.
 */
(() => {
const { text, numberIn, visible, struck, above, inside, tagOf, secretive } = globalThis.fnqParts;
const NAMES = ["data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "data-marker", "data-auto", "itemprop", "property", "name", "aria-label", "data-sku", "data-id"];
const ENOUGH = .6;
const AHEAD = .06;
const LONGEST = 500; // characters of a value
const CANDIDATES = 4_000;
const READ = 250; // of them, the likeliest ones

/* ---------- signs ---------- */

/** Names that a build tool makes up change with every release of the site. */
function lasting(name) {
  if (!name || name.length > 60 || /^(css|sc|jsx|jss|emotion|styled|makeStyles)[-_]/i.test(name) || /\d{4,}/.test(name)) return false;
  return !name.split(/[-_]+/).some((part) => part.length >= 5 && ((/\d/.test(part) && /[a-z]/i.test(part)) || (part.match(/[a-z][A-Z]/g)?.length ?? 0) > 2 || /^[^aeiouy]{6,}$/i.test(part)));
}
const classesOf = (el) => [...el.classList].filter(lasting).slice(0, 12);
const wordsOf = (line) => [...new Set(line.toLowerCase().match(/\p{L}{2,}/gu) ?? [])].slice(0, 80);

function agree(a, b) {
  if (!a.length && !b.length) return 1;
  const other = new Set(b);
  return 2 * a.filter((w) => other.has(w)).length / (a.length + b.length);
}

function pathOf(el) {
  const path = [];
  for (let at = el; at && path.length < 12; at = above(at)) path.unshift(tagOf(at).toLowerCase());
  return path;
}
/** How many steps two ways have in common, in order. A wrapper more or less costs one step. */
function sameWay(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (const x of a) for (let j = b.length, old; j > 0; j--) { old = row[j - 1]; row[j] = x === b[j - 1] ? Math.max(row[j], old + 1) : row[j]; }
  return Math.max(...row) / Math.max(a.length, b.length, 1);
}
function placeOf(el) {
  const at = (e) => (e?.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e.tagName).indexOf(e) : 0);
  return [at(el), at(el.parentElement), at(el.parentElement?.parentElement)];
}

/** The words of the smallest part around it that says something of its own. */
function near(el) {
  const own = new Set(wordsOf(text(el)));
  for (let at = above(el), i = 0; at && i < 7 && at !== document.body; at = above(at), i++) {
    const line = text(at);
    if (line.length > 1500) break;
    const words = wordsOf(line).filter((w) => !own.has(w));
    if (words.length >= 2) return words;
  }
  return [];
}

/** Every element, also in open shadow roots, in the order of the page. */
function* everything(root = document.documentElement) {
  yield root;
  for (const child of inside(root)) if (child.nodeType === Node.ELEMENT_NODE) yield* everything(child);
}

/** The headings of the page, to look up the last one before an element. */
function headings() {
  const all = [];
  let now = "";
  for (const el of everything()) {
    if (/^H[1-6]$/.test(tagOf(el)) && visible(el)) now = text(el);
    all.push([el, now]);
  }
  return new Map(all);
}

function before(el) {
  for (let at = el, i = 0; at && i < 4; at = at.parentElement, i++) {
    for (let prev = at.previousElementSibling; prev; prev = prev.previousElementSibling) {
      const words = visible(prev) ? wordsOf(text(prev)) : [];
      if (words.length) return words.slice(-12);
    }
  }
  return [];
}

/** Signs of the element itself are quick to read, those of the words around it are not. */
const own = (el) => ({
  tag: tagOf(el).toLowerCase(), id: lasting(el.id) ? el.id : "", names: Object.fromEntries(NAMES.map((n) => [n, el.getAttribute(n)]).filter(([, v]) => v && v.length < 100)),
  classes: classesOf(el), path: pathOf(el), place: placeOf(el),
});
const around = (el, heads) => ({ near: near(el), before: before(el), heading: wordsOf(heads.get(el) ?? "") });

/** From 0 to 1, with how well the words around agree on their own. */
function score(want, have) {
  let [got, most] = [0, 0];
  const count = (weight, part) => { got += weight * part; most += weight; };
  const names = Object.entries(want.names);
  if (want.id) count(4, want.id === have.id ? 1 : 0);
  if (names.length) count(4, names.filter(([n, v]) => have.names[n] === v).length / names.length);
  if (want.classes.length) count(2, agree(want.classes, have.classes));
  count(1, want.tag === have.tag ? 1 : 0);
  count(2, sameWay(want.path, have.path));
  count(1, want.place.filter((p, i) => p === have.place[i]).length / 3);
  let [context, all] = [0, 0];
  for (const [key, weight] of [["near", 4], ["before", 2], ["heading", 3]]) {
    if (!want[key].length) continue;
    const part = have[key] ? agree(want[key], have[key]) : 1; // not read yet, so it may still be the same
    count(weight, part);
    context += weight * part;
    all += weight;
  }
  const named = (want.id && want.id === have.id) || (names.length > 0 && names.every(([n, v]) => have.names[n] === v));
  // Words that only this one of several alike had, such as the name of the goods, matter more than all others.
  const told = !want.telling?.length || !have.near || want.telling.filter((w) => have.near.includes(w)).length >= want.telling.length / 2;
  return { points: got / most, fits: told && (!all || context / all >= (named ? .25 : .5)) };
}

/* ---------- values ---------- */

/** The page does not let one choose it: a size that is sold out. */
function isOff(el) {
  const words = /(^|[-_ ])(disabled|unavailable|sold-?out|out-?of-?stock|not-?available|no-?stock)([-_ ]|$)/i;
  const says = (e) => e.matches(":disabled, [aria-disabled=true]") || words.test(e.getAttribute("class") ?? "");
  if (says(el) || [...el.querySelectorAll("*")].slice(0, 20).some(says)) return true;
  const input = el instanceof HTMLLabelElement && el.control;
  if (input && says(input)) return true;
  for (let at = above(el), i = 0; at && i < 2; at = above(at), i++) if (at.childElementCount < 2 && says(at)) return true;
  return false;
}

const TRACKING = /^(utm_.*|gclid|fbclid|yclid|ysclid|ref|ref_src|_openstat|position|pos|from|session.*|token)$/i;
function linkOf(entry) {
  const link = entry.matches("a[href]") ? entry : entry.querySelector("a[href]");
  const url = link && URL.parse(link.href);
  if (!url || !/^https?:$/.test(url.protocol)) return "";
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  return url.origin + url.pathname + url.search;
}
/** The first words in it that are no number: mostly its name. */
function lineOf(entry) {
  for (const el of everything(entry)) {
    if (!visible(el)) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join(" ").replace(/\s+/g, " ").trim();
    if (/\p{L}{3}/u.test(own)) return own;
  }
  return text(entry);
}
const KEYS = { link: linkOf, line: lineOf, text: (e) => text(e) };

const alike = (entry, { tag, classes }) => tagOf(entry).toLowerCase() === tag && (!classes.length || classesOf(entry).some((c) => classes.includes(c)));
const entriesOf = (el, entry) => [...el.children].filter((c) => alike(c, entry) && visible(c) && text(c));

/** What the children of a list have in common, if it is one. */
function entryOf(el) {
  const groups = Map.groupBy([...el.children].filter((c) => visible(c) && text(c)), (c) => c.tagName);
  const [most] = [...groups.values()].sort((a, b) => b.length - a.length);
  if (!most || most.length < 3 || most.length < el.childElementCount * .5 || /^(BR|OPTION|SPAN|B|I|EM|STRONG)$/.test(most[0].tagName)) return null;
  const classes = classesOf(most[0]).filter((c) => most.every((e) => e.classList.contains(c)));
  const by = Object.keys(KEYS).find((k) => { const keys = most.map(KEYS[k]); return keys.every(Boolean) && new Set(keys).size >= keys.length * .9; }) ?? "text";
  return { tag: tagOf(most[0]).toLowerCase(), classes, by };
}

/** What the piece says, or null if it has no value of this kind. */
function valueOf(el, piece) {
  if (piece.what === "list") return { what: "list", entries: entriesOf(el, piece.entry).slice(0, 500).map((e) => ({ key: KEYS[piece.entry.by](e), text: text(e).slice(0, LONGEST) })) };
  if (piece.what === "text") {
    const line = text(el).slice(0, LONGEST);
    return line ? { what: "text", text: line, off: isOff(el) } : null;
  }
  const line = text(el, { plain: !piece.struck });
  const number = line.length <= 120 ? numberIn(line) : null;
  return number && { what: "number", ...number, text: line };
}
const same = (a, b) => (a.what === "number" ? a.number === b.number && a.unit === b.unit : a.what === "text" ? a.text === b.text && a.off === b.off : a.entries.length === b.entries.length && a.entries.every((e, i) => e.key === b.entries[i].key));

/* ---------- finding ---------- */

/** Elements that could be it, before any sign is looked at. */
function candidates(piece) {
  const out = new Set();
  const add = (el) => { if (out.size < CANDIDATES) out.add(el); };
  for (const el of everything()) {
    const tag = tagOf(el);
    if (/^(HTML|HEAD|BODY|SCRIPT|STYLE|META|LINK)$/.test(tag)) continue;
    if ((piece.id && el.id === piece.id) || Object.entries(piece.names).some(([n, v]) => el.getAttribute(n) === v)) add(el);
    else if (piece.what === "list") { if ([...el.children].some((c) => alike(c, piece.entry))) add(el); }
    else if (piece.what === "text") { if (tag.toLowerCase() === piece.tag) add(el); }
    else if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && /\d/.test(n.data))) for (let at = el, i = 0; at && i < 4; at = above(at), i++) if (at !== document.body) add(at);
  }
  // A long text is never the value of a piece.
  return [...out].filter((el) => (piece.what === "list" || el.textContent.length < 3_000) && visible(el));
}

const related = (a, b) => a.contains(b) || b.contains(a);

/** Those that agree so far, by what is quick to read. */
const likelyOnes = (piece) => candidates(piece).map((el) => ({ el, have: own(el) })).map((c) => ({ ...c, most: score(piece, c.have).points }))
  .filter((c) => c.most >= ENOUGH).sort((a, b) => b.most - a.most).slice(0, READ);

/** `{ el, seen }`, or `{ trouble }` with the reason. */
function find(piece) {
  const heads = headings();
  const likely = likelyOnes(piece);
  const rate = (check) => likely.flatMap(({ el, have }) => {
    const seen = valueOf(el, piece);
    if (!seen || !check(seen) || (piece.own && seen.text !== piece.own) || struck(el) !== piece.struck) return [];
    const { points, fits } = score(piece, { ...have, ...around(el, heads) });
    return fits && points >= ENOUGH ? [{ el, seen, points }] : [];
  }).sort((a, b) => b.points - a.points);
  const all = rate((seen) => piece.what !== "number" || seen.unit === piece.unit);
  const [best] = all;
  if (!best) return { trouble: piece.what === "number" && rate(() => true).length ? "unit" : "gone" };
  // Another place that would do as well, and says something else.
  if (all.some((c) => best.points - c.points < AHEAD && !same(c.seen, best.seen) && !(related(c.el, best.el) && piece.what === "text"))) return { trouble: "unsure" };
  if (piece.what === "list" && !best.seen.entries.length) return { trouble: "empty" };
  return best;
}

/**
 * Describes an element in every way in which it can be watched: as a number, as words, as a list.
 * Each way was tried at once, and only those stay in which the piece is found again.
 */
function describe(el) {
  const base = { ...own(el), ...around(el, headings()), struck: struck(el) };
  const ways = {};
  const entry = entryOf(el);
  for (const what of ["number", "text", "list"]) {
    if (what === "list" && !entry) continue;
    let piece = { ...base, what, ...(what === "list" ? { entry } : {}) };
    const seen = valueOf(el, piece);
    if (!seen) continue;
    if (what === "number") piece.unit = seen.unit;
    // A row around another price has all names in it, so only its equals count.
    const others = likelyOnes(piece).filter((c) => !related(c.el, el) && c.have.path.join() === piece.path.join()).map((c) => new Set(near(c.el)));
    piece.telling = others.length ? piece.near.filter((w) => others.filter((o) => o.has(w)).length <= others.length / 10) : [];
    let found = find(piece);
    if (what === "text" && (found.trouble === "unsure" || (found.seen && !same(found.seen, seen)))) {
      // One size among others is known by its own words only.
      piece = { ...piece, own: seen.text };
      found = find(piece);
    }
    if (found.seen && same(found.seen, seen)) ways[what] = { piece, seen };
  }
  return ways;
}

/* ---------- a visit ---------- */

/** What else the page may be when the piece is not there. */
function insteadOf(trouble) {
  const status = performance.getEntriesByType("navigation")[0]?.responseStatus ?? 0;
  const shown = (query) => [...document.querySelectorAll(query)].some((e) => e.checkVisibility({ visibilityProperty: true }) && e.offsetHeight > 30);
  const words = (document.body?.innerText ?? "").slice(0, 3_000);
  const test = /captcha|are you (a )?(human|robot)|not a robot|unusual traffic|verify (that )?you are|just a moment|капч|не робот|вы человек|необычн\S+ (трафик|запрос)/i;
  if (/captcha|\/sorry\//i.test(location.pathname) || test.test(document.title) || (words.length < 1_500 && test.test(words))
    || shown("iframe[src*='recaptcha/api2/bframe'], iframe[src*='hcaptcha.com'], iframe[src*='challenges.cloudflare.com'], iframe[src*='captcha-delivery.com'], iframe[src*='arkoselabs.com'], iframe[src*='smartcaptcha']")) return "captcha";
  if (status === 401 || secretive() === "password") return "signin";
  if (status === 403 || status === 429) return "refused";
  return status >= 500 ? "offline" : trouble;
}

/** Waits until the page shows the piece and its value holds still. Pages drawn by scripts take their time. */
async function look(piece, patience) {
  const until = Date.now() + patience;
  let last;
  for (;;) {
    const found = document.readyState === "loading" ? { trouble: "slow" } : find(piece);
    if (found.seen && last?.seen && same(found.seen, last.seen)) return { seen: found.seen };
    last = found;
    if (Date.now() > until) return { trouble: insteadOf(found.seen ? "slow" : found.trouble) };
    await new Promise((r) => setTimeout(r, 700));
  }
}

globalThis.fnqPiece = { describe, find, look, entryOf, valueOf };
})();
