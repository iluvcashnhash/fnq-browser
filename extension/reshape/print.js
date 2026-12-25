/**
 * The signs of a block in a page: how they are taken when the owner points at it, and how the block is found again when
 * the site has changed meanwhile. Nothing here changes a page. Signs are only compared and never run.
 */
(() => {
const HEADINGS = "h1,h2,h3,h4,h5,h6,[role=heading]";
/** Attributes that people give as names. With one of them a block can be told from its neighbors. */
const NAMES = ["id", "data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "data-e2e", "data-component", "data-section", "data-block", "data-widget", "data-module", "data-name", "data-marker", "aria-label"];
const OTHERS = ["role", "itemtype", "name", "data-type", "data-role", "data-zone", "data-region"];
/** What elements only are for a while. */
const STATES = /^(hidden|disabled|open|loading|loaded|active|selected|checked|focused|hovered|expanded|collapsed|visible|dir|lang|tabindex|inert|autofocus|defer-hydration|unresolved)$/;
const MOST = 12;
/** Points that a block needs, see `one`. */
const ENOUGH = 7;

const shadow = (el) => (el instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? el.shadowRoot : null);
const clean = (text) => text.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim();
/** Numbers change all the time: "Comments (12)" is the same title as "Comments (13)". */
const plain = (text) => clean(text).toLocaleLowerCase().replace(/\d+([.,\s]\d+)*/g, "#");
/** Whether the text is the wanted one, which is plain already. Most texts differ in their first letter. */
function same(text, wanted) {
  const first = /^\s*(\p{L})/u.exec(text)?.[1];
  return !(first && first.toLocaleLowerCase()[0] !== wanted[0]) && plain(text) === wanted;
}
const quote = (text) => `"${CSS.escape(text)}"`;
const isWord = (text) => /^[a-z][a-z0-9._:-]{0,63}$/.test(text);

/* ---------- names that last ---------- */

/** Whether a program has made this name up, and will make up another one next time. */
function random(name) {
  return name.split(/[^\p{L}\p{N}]+/u).some((part) => {
    if (/^\d{3,}$/.test(part)) return true;
    if (part.length < 4) return false;
    if (/[a-z]\d+[a-z]|^\d+[a-z]+\d|^\d+[a-z]{2,}/i.test(part)) return true;
    if (part.length < 5 || !/^[a-z0-9]+$/i.test(part)) return false;
    // "articleList" has long parts, "bdVaJa" has short ones.
    const humps = part.split(/(?=[A-Z])/);
    return (humps.length > 1 && part !== part.toUpperCase() && part.length / humps.length < 2.5) || !/[aeiouy]/i.test(part);
  });
}
/** Builders often put something random behind a fixed name: `Aside_root__x8Kd2`. */
function fixedStart(name) {
  const [, start, end] = /^(.*[_-])([A-Za-z0-9+]{4,12})$/.exec(name) ?? [];
  if (!start || !random(end) || random(start)) return null;
  const letters = start.replace(/[^\p{L}]/gu, "");
  return letters.length >= 4 && !/^(svelte|emotion|styled|class|jsx|module)$/i.test(letters) ? start : null;
}

const name = (el) => { for (const key of NAMES) { const value = el.getAttribute(key); if (value && value.length <= 200 && (key === "aria-label" || !random(value))) return value; } return null; };

function attrsOf(el) {
  const out = [];
  const add = (key, value) => { if (out.length < MOST && value !== null && value.length <= 200 && clean(value) === value) out.push([key, value]); };
  for (const key of NAMES) { const value = el.getAttribute(key); if (value && (key === "aria-label" || !random(value))) add(key, value); }
  for (const key of OTHERS) { const value = el.getAttribute(key); if (value && !random(value)) add(key, value); }
  // Elements of a site's own say what they are with switches, such as `is-shorts`.
  if (el.localName.includes("-")) for (const { name: key, value } of el.attributes) if (value === "" && isWord(key) && !STATES.test(key) && !/^(on|aria-|data-fnq|style$|class$)/.test(key)) add(key, value);
  return out;
}
function classesOf(el) {
  const all = [...el.classList].filter((c) => c.length <= 100 && clean(c) === c);
  const root = el.getRootNode();
  const count = new Map(all.map((c) => [c, root.querySelectorAll(`.${CSS.escape(c)}`).length]));
  const rare = (list) => list.sort((a, b) => count.get(a) - count.get(b)).slice(0, 6);
  return { classes: rare(all.filter((c) => !random(c))), starts: [...new Set(rare(all.filter(random)).map(fixedStart).filter(Boolean))], count };
}

/* ---------- what is inside ---------- */

const ownText = (el) => { let text = ""; for (const node of el.childNodes) if (node.nodeType === 3) text += node.data; return text; };
const isHeading = (el) => /^h[1-6]$/.test(el.localName) || el.getAttribute("role") === "heading";
const words = (el) => (isHeading(el) ? el.textContent.slice(0, 400) : ownText(el));
const depth = (inner, outer) => { let n = 0; for (let e = inner; e && e !== outer; e = e.parentElement) n++; return n; };

/** Whether it lies in one of several things of the same kind. Then its words belong to that thing and not to the block. */
function repeated(inner, block) {
  for (let e = inner; e && e !== block; e = e.parentElement) {
    const like = [...(e.parentElement?.children ?? [])].filter((c) => c !== e && c.localName === e.localName && c.className === e.className && (e === inner || c.querySelector(inner.localName)));
    if (like.length && (e !== inner || like.length > 1)) return true;
  }
  return false;
}
/** The words by which a person knows the block. The headline of an article is none, because tomorrow it is another one. */
function titleOf(block) {
  const label = (el, most) => { const text = clean(words(el)); return text.length >= 2 && text.length <= most && text.split(" ").length <= 8 && /\p{L}{2}/u.test(text) && !repeated(el, block) ? { text, tag: el.localName, up: Math.min(30, depth(el, block)) } : null; };
  const heading = block.querySelector(HEADINGS);
  if (heading) return label(heading, 60);
  const small = clean(block.textContent.slice(0, 400)).length <= 40;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let i = 0; i < 40 && walker.nextNode(); i++) {
    const el = walker.currentNode.parentElement;
    if (!clean(walker.currentNode.data) || /^(script|style|template|noscript)$/.test(el.localName)) continue;
    return small || !el.closest("a,button,li,time,p") ? label(el, 40) : null; // only what stands first
  }
  return null;
}
/** Which way most links in the block lead: `/shorts/`. */
function linkOf(block) {
  const links = [...(block.localName === "a" ? [block] : []), ...block.querySelectorAll("a[href]")].slice(0, 60);
  const starts = new Map();
  for (const a of links) {
    const url = URL.parse(a.href);
    const [, first, more] = url?.host === location.host ? url.pathname.split("/") : [];
    if (!first || first.length > 60 || random(first) || clean(first) !== first) continue;
    const start = more === undefined ? `/${first}` : `/${first}/`;
    starts.set(start, [...(starts.get(start) ?? []), a]);
  }
  const [best] = [...starts].sort(([, a], [, b]) => b.length - a.length);
  return best && best[1].length >= links.length * .6 ? { start: best[0], up: Math.min(30, depth(best[1][0], block)) } : null;
}
/** The skeleton: which elements lie in which, three levels deep. */
function shapeOf(block) {
  const out = new Set();
  const visit = (el, before, level) => {
    let n = 0;
    for (const child of el.children) {
      if (++n > 30 || out.size >= 40) return;
      const tag = child.localName.toLowerCase();
      if (!isWord(tag) || /^(script|style|link|template|fnq-)/.test(tag)) continue;
      out.add(before + tag);
      if (level < 3) visit(child, `${before}${tag}>`, level + 1);
    }
  };
  visit(block, "", 1);
  return [...out];
}

/* ---------- where it lies ---------- */

const place = (el) => { let n = 1; for (let e = el.previousElementSibling; e; e = e.previousElementSibling) if (e.localName === el.localName) n++; return n; };
const step = (el) => { const key = name(el); return { tag: el.localName, n: place(el), key: key && clean(key) === key ? key : null }; };
function pathOf(el) {
  const out = [];
  for (let e = el.parentElement; e && e !== document.documentElement && out.length < 32; e = e.parentElement) out.push(step(e));
  return out;
}
function hostsOf(el) {
  const out = [];
  for (let root = el.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) out.unshift(step(root.host));
  return out;
}

/* ---------- taking the signs ---------- */

/** The signs of one block. */
function take(el) {
  const { classes, starts, count } = classesOf(el);
  const attrs = attrsOf(el);
  const title = titleOf(el);
  // Without a name, and with neighbors that look the same, only the place tells it from them.
  const known = title || attrs.some(([key]) => NAMES.includes(key)) || classes.some((c) => count.get(c) === 1);
  return { many: false, tag: el.localName, attrs, classes, starts, title, link: linkOf(el), path: pathOf(el), n: known ? 0 : place(el), shape: shapeOf(el), hosts: hostsOf(el) };
}

/** The signs of everything that is of the same kind as this block: only what they share. */
function takeMany(el) {
  const print = { ...take(el), many: true, title: null, n: 0 };
  print.attrs = print.attrs.filter(([key]) => !["id", "aria-label"].includes(key));
  const near = [...(el.getRootNode().querySelectorAll(el.localName))].slice(0, 3000).filter((e) => e !== el);
  const looks = (e) => overlap(print.shape, shapeOf(e)) >= .5;
  const twin = (e) => (el.className && typeof el.className === "string" ? e.className === el.className : e.parentElement === el.parentElement);
  const like = near.filter((e) => twin(e) && looks(e)).slice(0, 100);
  if (like.length) {
    const most = (test) => like.filter(test).length >= like.length * .5;
    print.attrs = print.attrs.filter(([key, value]) => most((e) => e.getAttribute(key) === value));
    print.classes = print.classes.filter((c) => most((e) => e.classList.contains(c)));
    // In a list of the works of many authors every card leads somewhere else.
    if (print.link && !like.some((e) => leads(print.link, e))) print.link = null;
  }
  print.path = print.path.map((s) => ({ ...s, n: 0 }));
  return print;
}

/* ---------- finding again ---------- */

function overlap(a, b) {
  if (!a.length && !b.length) return 1;
  const other = new Set(b);
  const both = a.filter((x) => other.has(x)).length;
  return both / (a.length + b.length - both);
}
const share = (list, test) => (list.length ? list.filter(test).length / list.length : 0);
/** How much of the way up is the same. A wrapper that was put in or taken out does not spoil the rest. */
function likePath(path, el, exact) {
  if (!path.length) return 1;
  const now = [];
  for (let e = el.parentElement; e && e !== document.documentElement && now.length < 32; e = e.parentElement) now.push(e);
  const alike = (s, e) => (s.key !== null && s.key === name(e)) || (s.tag === e.localName && (!exact || s.n === place(e)));
  let row = new Array(now.length + 1).fill(0);
  for (const s of path) {
    const next = [0];
    for (let j = 0; j < now.length; j++) next.push(alike(s, now[j]) ? row[j] + 1 : Math.max(row[j + 1], next[j]));
    row = next;
  }
  return row[now.length] / Math.max(path.length, now.length);
}
const linkSelectors = new WeakMap();
function linkSelector(link) {
  if (!linkSelectors.has(link)) linkSelectors.set(link, ["", location.origin, `//${location.host}`].map((from) => `a[href^=${quote(from + link.start)}]`).join());
  return linkSelectors.get(link);
}
const leads = (link, el) => el.matches(linkSelector(link)) || Boolean(el.querySelector(linkSelector(link)));

const equal = (key, a, b) => (b !== null && (a === b || (key === "aria-label" && plain(a) === plain(b))));
/** Whether the block has the title: 1, has another one: -1, or has none (yet): 0. `off` tells how much deeper or higher it lies. */
function hasTitle({ text, tag, up }, el) {
  const wanted = plain(text);
  if (up === 0) { const mine = plain(words(el)); return { is: mine ? (mine === wanted ? 1 : -1) : 0, off: 0 }; }
  let other = 0;
  let n = 0;
  for (const e of el.querySelectorAll(/^h[1-6]$/.test(tag) ? HEADINGS : `${tag},${HEADINGS}`)) {
    if (++n > 12) break;
    const now = plain(words(e));
    if (now === wanted) return { is: 1, off: Math.abs(depth(e, el) - up) };
    if (now && e.localName === tag) other = -1;
  }
  return { is: other, off: 0 };
}

/** One block. Signs that agree add up, and another title or another id counts against. */
function one(print, el) {
  let points = 0;
  let named = false;
  let names = 0;
  let other = false; // it says of itself that it is something else
  for (const [key, value] of print.attrs) {
    const agrees = equal(key, value, el.getAttribute(key));
    if (!NAMES.includes(key)) { points += agrees ? 1 : 0; continue; }
    names++;
    if (agrees) { points += 5; named = true; } else if (el.hasAttribute(key) && !random(el.getAttribute(key))) { points -= 6; other = true; }
  }
  if (el.localName !== print.tag && !named) return {};
  const labeled = named;
  const { is: title, off } = print.title ? hasTitle(print.title, el) : { is: 0, off: 0 };
  if (title > 0) { points += 6; named = true; } else if (title < 0) { points -= 6; other = true; }
  const alike = share(print.classes, (c) => el.classList.contains(c));
  const begins = share(print.starts, (s) => [...el.classList].some((c) => c.startsWith(s)));
  const shape = overlap(print.shape, shapeOf(el));
  points += Math.max(4 * alike, 3 * begins) + 2 * shape + (print.link && leads(print.link, el) ? 2 : 0);
  if (print.n) return { fits: place(el) === print.n && likePath(print.path, el, true) >= .9 && (shape >= .4 || alike >= .5) };
  points += 3 * likePath(print.path, el, false);
  // The title of a block is also the first one in all that lies around it. What is alike decides which one is meant.
  if (title > 0) points += off ? 0 : 2;
  if (title > 0 && off && !labeled && alike < .5 && begins < .5 && shape < .4) return { points, other };
  if (!print.title && !names) return { points, fits: Math.max(alike, begins) >= .5 && points >= ENOUGH - (print.link ? 0 : 1) };
  if (alike === 1 && print.classes.length && !named && title === 0) named = true;
  // While the page still arrives, the title may be on its way.
  return { points, other, fits: named && points >= ENOUGH, wait: Boolean(print.title) && title === 0 && points + 6 >= ENOUGH + 2 };
}

/** Everything of a kind. What the blocks shared then, most of it, they have to share now. */
function many(print, el) {
  if (el.localName !== print.tag || (print.link && !leads(print.link, el))) return {};
  if (share(print.attrs, ([key, value]) => equal(key, value, el.getAttribute(key))) < .5 && print.attrs.length) return {};
  let [points, most] = print.tag.includes("-") ? [4, 4] : [0, 0];
  const add = (weight, part) => { most += weight; points += weight * part; };
  if (print.link) add(3, 1);
  if (print.classes.length) add(4, share(print.classes, (c) => el.classList.contains(c)));
  else if (print.starts.length) add(3, share(print.starts, (s) => [...el.classList].some((c) => c.startsWith(s))));
  if (print.shape.length) add(3, Math.min(1, 1.4 * overlap(print.shape, shapeOf(el))));
  if (print.path.length && points < .6 * most + 3) add(3, likePath(print.path, el, false));
  return { fits: points >= .6 * most };
}
const judge = (print, el) => (print.many ? many : one)(print, el);

/** What to ask the browser for, so that only a few elements have to be compared. */
function selectors(print) {
  const { tag, attrs, classes, starts, path, n } = print;
  const at = CSS.escape(tag);
  const own = attrs.filter(([key]) => print.many || NAMES.includes(key)).map(([key, value]) => `${print.many ? at : ""}[${CSS.escape(key)}=${quote(value)}]`);
  own.push(...classes.slice(0, 3).map((c) => `${at}.${CSS.escape(c)}`), ...starts.slice(0, 3).map((s) => `${at}[class*=${quote(s)}]`));
  if (tag.includes("-")) own.push(at);
  if (n) {
    const nth = (s) => `${CSS.escape(s.tag)}:nth-of-type(${s.n})`;
    own.push([...path.slice(0, 3).reverse().map(nth), nth({ tag, n })].join(">"));
  } else if (!own.length && !print.title && !print.link) own.push(path.length ? `${CSS.escape(path[0].tag)}>${at}` : at);
  const title = print.title && (/^h[1-6]$/.test(print.title.tag) ? HEADINGS : `${CSS.escape(print.title.tag)},${HEADINGS}`);
  return { own: own.join(), title, link: print.link && print.many ? linkSelector(print.link) : null };
}
/** Blocks around a title or a link that may be the one. */
function* around(inner, print, up) {
  let e = inner;
  for (let i = 0; e && i <= up + 3; i++, e = e.parentElement) if (e.localName === print.tag && i >= up - 3) yield e;
}
/** Calls `found` with every element in `nodes`, or inside of one of them, that has to be compared. */
function candidates(print, sel, nodes, found) {
  const each = (selector, use) => { for (const node of nodes) { if (node.matches?.(selector)) use(node); for (const e of node.querySelectorAll(selector)) use(e); } };
  if (sel.own) each(sel.own, found);
  if (sel.title) { const wanted = plain(print.title.text); each(sel.title, (e) => { if (same(words(e), wanted)) for (const block of around(e, print, print.title.up)) found(block); }); }
  if (sel.link) each(sel.link, (e) => { for (const block of around(e, print, print.link.up)) found(block); });
}
/** The same for something that has changed: blocks around it may fit now. */
function above(print, sel, el, found) {
  const own = sel.own && el.closest(sel.own);
  if (own) found(own);
  const title = sel.title && el.closest(sel.title);
  if (title && plain(words(title)) === plain(print.title.text)) for (const block of around(title, print, print.title.up)) found(block);
  const link = sel.link && el.closest(sel.link);
  if (link) for (const block of around(link, print, print.link.up)) found(block);
}
/** Without those that lie in another one of them. */
const outermost = (list) => { const all = new Set(list); return list.filter((el) => { for (let e = el.parentElement; e; e = e.parentElement) if (all.has(e)) return false; return true; }); };

globalThis.fnqPrint = { take, takeMany, judge, selectors, candidates, above, outermost, shadow, clean, name, HEADINGS };
})();
