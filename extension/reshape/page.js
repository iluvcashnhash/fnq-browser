/**
 * Applies the owner's changes to a page. Runs only on sites that have rules, before the page is built. It marks the
 * blocks that the rules mean, and `page.css` says what a mark does. Only what is new or has changed is looked at, before
 * the browser paints it.
 */
(() => {
globalThis.fnqReshape?.leave(); // from before fnq was loaded anew
const top = document.documentElement;
if (!(top instanceof HTMLElement)) return;

const P = globalThis.fnqPrint;
const MARK = "data-fnq-reshape";
/** The page stays unpainted for so long at most until its rules are here. */
const PATIENCE = 1000;
const COLUMNS = [480, 560, 640, 720, 800, 960, 1120, 1280, 2400];
const nearest = (list, n) => list.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));

let rules = []; // of this site
let active = []; // those that hold at this address
let original = false; // the owner wants to see the page as it is
let observer;
let watched; // root → what is looked for in it
let roots; // the same roots, to go through them
let late; // elements whose shadow tree is not there yet → since when
let found = new Set(); // rules that have found something at this address
let stopped = false;
/** For shadow trees, which the user's own style does not reach. In a layer it wins over what is important to the page. */
let sheet = null;
const style = (css) => { if (css && !sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(`@layer fnq { ${css} }`); } };

/* ---------- marks ---------- */

/** Element → rule → its marks. */
const marks = new WeakMap();
const mended = new WeakMap();

function write(el) {
  const words = [...new Set([...(marks.get(el)?.values() ?? [])].flat())].join(" ");
  if (words === (el.getAttribute(MARK) ?? "")) return;
  if (words) el.setAttribute(MARK, words);
  else el.removeAttribute(MARK);
  const root = el.getRootNode();
  if (words && sheet && root instanceof ShadowRoot && !root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}
function mark(el, id, words) {
  if (!marks.has(el)) marks.set(el, new Map());
  if (words) marks.get(el).set(id, words);
  else marks.get(el).delete(id);
  write(el);
}
const marked = (id) => [...roots].flatMap((ref) => { const root = ref.deref(); return root ? [...root.querySelectorAll(`[${MARK}]`)] : []; }).filter((el) => marks.get(el)?.has(id));
const clear = (id) => { for (const el of [top, ...marked(id)]) if (marks.get(el)?.has(id)) mark(el, id, null); };
/** The page has changed a mark, or has copied an element together with its mark. */
function mend(el) {
  const times = mended.get(el) ?? 0;
  if (times > 50) return; // it would go on forever
  mended.set(el, times + 1);
  write(el);
}

/* ---------- what a change does ---------- */

const rect = (el) => el.getBoundingClientRect();
/** A pinned block without a color of its own would let the page shine through. */
function ground(el) {
  const color = (e) => getComputedStyle(e).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
  if ((color(el)[3] ?? 1) > .5) return [];
  for (let e = el.parentElement; e; e = e.parentElement) {
    const [r, g, b, a = 1] = color(e);
    if (a > .5) return [r * .3 + g * .6 + b * .1 < 128 ? "on-dark" : "on-light"];
  }
  return [matchMedia("(prefers-color-scheme: dark)").matches && /dark/.test(getComputedStyle(top).colorScheme) ? "on-dark" : "on-light"];
}
/** A block sticks only as long as its parent reaches, and not inside of something that scrolls or clips. */
function sticks(el) {
  const parent = el.parentElement;
  if (!parent || rect(parent).height < rect(el).height + innerHeight) return false;
  for (let e = parent; e && e !== document.body && e !== top; e = e.parentElement) if (!/^(visible|clip)$/.test(getComputedStyle(e).overflowY)) return false;
  return true;
}
/** Boxes around the block that are as narrow as itself would hold it back. */
function widen(el, id, until = (box, inner) => rect(box).width > rect(inner).width * 1.25) {
  for (let inner = el, box = el.parentElement; box && box !== document.body && box !== top && !until(box, inner); inner = box, box = box.parentElement) mark(box, id, ["wide", "wide-full"]);
}
const does = {
  hide: (el, id) => mark(el, id, ["hide"]),
  dim: (el, id) => mark(el, id, ["dim"]),
  size: (el, id, { percent }) => mark(el, id, [`size-${Math.round(percent / 10) * 10}`]),
  wide: (el, id) => { widen(el, id); mark(el, id, ["wide", "wide-full"]); },
  pin: (el, id) => { mark(el, id, null); mark(el, id, [sticks(el) ? "pin" : "pin-float", ...ground(el)]); },
};

/* ---------- the whole site ---------- */

/** The element that holds most of the text. */
function textBox() {
  const boxes = new Map();
  for (const p of [...document.querySelectorAll("p")].slice(0, 2000)) {
    const { length } = p.textContent;
    if (length > 60 && p.parentElement) boxes.set(p.parentElement, (boxes.get(p.parentElement) ?? 0) + length);
  }
  const [best] = [...boxes].sort(([, a], [, b]) => b - a);
  return best?.[1] >= 300 ? best[0] : null;
}
function setColumn({ id, change }) {
  const box = textBox();
  if (!box || box === document.body || (marks.get(box)?.has(id) && box.isConnected)) return;
  clear(id);
  const px = nearest(COLUMNS, change.px);
  widen(box, id, (b) => rect(b).width >= Math.min(px, innerWidth * .97));
  mark(box, id, ["column", `column-${px}`]);
}

const started = new WeakSet(); // by the owner
const paused = new WeakMap();
/** Only what the owner starts may play. */
function onPlay({ target: media }) {
  if (!(media instanceof HTMLMediaElement) || !calm()) return;
  if (navigator.userActivation.isActive || started.has(media)) return started.add(media);
  const times = paused.get(media) ?? 0;
  if (times > 10) return; // the page insists
  paused.set(media, times + 1);
  media.pause();
}
const calm = () => (original ? null : active.find((r) => r.change.kind === "calm"));
/** Bars across the page scroll away with it. A choice about cookies and dialogs stay where they are. */
function loosen() {
  const rule = calm();
  if (!rule) return;
  for (const y of [3, innerHeight - 4]) for (const x of [.08, .5, .92]) {
    for (let el = document.elementFromPoint(innerWidth * x, y); el && el !== document.body && el !== top; el = el.parentElement) {
      const { position } = getComputedStyle(el);
      if (position !== "fixed" && position !== "sticky") continue;
      const { width, height, top: at } = rect(el);
      if (width < innerWidth * .5 || height > innerHeight * .4 || /\bpin/.test(el.getAttribute(MARK) ?? "") || el.closest("dialog,[role=dialog],[aria-modal=true]") || /cookie|consent|gdpr|куки/i.test(`${el.id} ${el.className} ${el.textContent.slice(0, 600)}`)) break;
      mark(el, rule.id, [position === "fixed" && at < innerHeight / 2 ? "loose-top" : "loose"]);
      break;
    }
  }
}

/* ---------- looking ---------- */

/** A rule for one block means only one of several that lie in each other: the one that is most like it. */
function isBest(rule, el, points) {
  const others = [...el.querySelectorAll(`[${MARK}]`)];
  for (let e = el.parentElement; e; e = e.parentElement) others.push(e);
  const rivals = others.filter((e) => rule.points.has(e) && marks.get(e)?.has(rule.id));
  if (rivals.some((e) => rule.points.get(e) >= points)) return false;
  if (rivals.length && rule.change.kind === "wide") clear(rule.id);
  for (const e of rivals) mark(e, rule.id, null);
  rule.points.set(el, points);
  return true;
}

function hit(rule, el) {
  if (el === top || el === document.body || el === document.head || el.localName.startsWith("fnq-")) return;
  const before = marks.get(el);
  if (before?.has(rule.id)) return;
  const { fits, wait, points = 0 } = P.judge(rule.print, el);
  const waits = `${rule.id} wait`;
  if (before?.has(waits)) mark(el, waits, null);
  if (fits && (rule.print.many || isBest(rule, el, points))) { found.add(rule.id); does[rule.change.kind](el, rule.id, rule.change); }
  else if (wait && rule.change.kind === "hide" && document.readyState === "loading") mark(el, waits, ["wait"]);
}
/** The first steps of a rule lead through shadow trees, the last one to its block. */
function look({ rule, level }, nodes) {
  const host = rule.print.hosts[level];
  if (!host) return P.candidates(rule.print, rule.sel, nodes, (el) => hit(rule, el));
  const tag = CSS.escape(host.tag);
  for (const node of nodes) for (const el of [...(node.matches?.(tag) ? [node] : []), ...node.querySelectorAll(tag)]) {
    const root = P.shadow(el);
    if (root) watch(root, { rule, level: level + 1 });
    else if (!late.has(el)) { late.set(el, { since: performance.now(), tasks: new Set() }); later(); }
    if (!root) late.get(el).tasks.add({ rule, level: level + 1 });
  }
}
function watch(root, task) {
  if (!watched.has(root)) {
    watched.set(root, []);
    roots.add(new WeakRef(root));
    observer.observe(root, options());
  }
  const tasks = watched.get(root);
  if (tasks.some((t) => t.rule === task.rule && t.level === task.level)) return;
  tasks.push(task);
  look(task, [root]);
}
/** A site's own elements get their shadow trees when its scripts run, and nothing tells of it. */
let frame;
function later() {
  if (frame || !late.size) return;
  const young = [...late.values()].some(({ since }) => performance.now() - since < 3000);
  const run = () => {
    frame = null;
    for (const [el, { since, tasks }] of late) {
      const root = P.shadow(el);
      if (root || !el.isConnected || performance.now() - since > 60_000) late.delete(el);
      if (root) for (const task of tasks) watch(root, task);
    }
    later();
  };
  frame = young ? requestAnimationFrame(run) : setTimeout(run, 400);
}
const options = () => {
  const names = new Set([MARK, ...active.flatMap(({ print }) => (print ? [...print.attrs.map(([key]) => key), ...(print.classes.length || print.starts.length ? ["class"] : []), ...(print.link ? ["href"] : [])] : []))]);
  return { childList: true, subtree: true, attributes: true, attributeFilter: [...names], characterData: active.some((r) => r.print?.title) };
};

const again = new Set();
/** Sites use their elements anew for other things. What does not fit any more comes back. */
function recheck() {
  for (const el of again) for (const id of [...(marks.get(el)?.keys() ?? [])]) {
    const rule = active.find((r) => r.id === id);
    if (!rule?.print || rule.print.n || !["hide", "dim", "size"].includes(rule.change.kind)) continue;
    const { fits, other } = P.judge(rule.print, el);
    if (!fits && (rule.print.many || other)) mark(el, id, null);
  }
  again.clear();
}

function changed(records) {
  const added = new Set();
  const touched = new Set();
  for (const { type, target, addedNodes, attributeName } of records) {
    if (type === "childList") {
      for (const node of addedNodes) if (node.nodeType === 1) added.add(node);
      if (target.nodeType === 1) touched.add(target);
    } else if (attributeName === MARK) { if ((target.getAttribute(MARK) ?? "") !== [...new Set([...(marks.get(target)?.values() ?? [])].flat())].join(" ")) mend(target); }
    else if (type === "attributes") touched.add(target);
    else if (target.parentElement) touched.add(target.parentElement);
  }
  // What lies in something that is new as well is found from there.
  const news = Map.groupBy([...added].filter((node) => !added.has(node.parentNode) && node.isConnected), (node) => node.getRootNode());
  for (const [root, nodes] of news) {
    for (const node of nodes) for (const el of [...(node.hasAttribute(MARK) ? [node] : []), ...node.querySelectorAll(`[${MARK}]`)]) if (!marks.has(el)) mend(el);
    for (const task of watched.get(root) ?? []) look(task, nodes);
  }
  for (const el of touched) {
    if (added.has(el) || !el.isConnected) continue;
    for (const { rule, level } of watched.get(el.getRootNode()) ?? []) {
      if (level < rule.print.hosts.length) continue;
      P.above(rule.print, rule.sel, el, (block) => hit(rule, block));
    }
    const block = el.closest(`[${MARK}]`);
    if (block && block !== top) { if (!again.size) requestAnimationFrame(recheck); again.add(block); }
  }
  const column = active.find((r) => r.change.kind === "column");
  if (column && added.size) soon(column);
}
let measuring;
const soon = (rule) => { measuring ??= requestAnimationFrame(() => { measuring = null; if (active.includes(rule)) setColumn(rule); }); };

/* ---------- which rules hold ---------- */

const parts = (path) => path.replace(/\/+$/, "").split("/");
function holds({ reach }) {
  if (reach.kind === "site") return true;
  const [now, wanted] = [parts(location.pathname), parts(reach.path)];
  if (now.length !== wanted.length || !wanted.every((part, i) => (part === "*" && reach.kind === "like" ? now[i] : part === now[i]))) return false;
  const query = new URLSearchParams(location.search);
  return reach.kind === "like" || Object.entries(reach.query).every(([key, value]) => query.get(key) === value);
}

function begin() {
  observer?.disconnect();
  observer = new MutationObserver(changed);
  watched = new WeakMap();
  roots = new Set([new WeakRef(document)]);
  late = new Map();
}
/** Looks which rules hold now. Those that do so already keep their blocks. */
function apply() {
  const next = original ? [] : rules.filter((r) => (r.id === "preview" || holds(r)));
  for (const old of active) if (!next.includes(old)) clear(old.id);
  active = next;
  begin();
  if (!active.length) return;
  watched.set(document, []);
  observer.observe(document, options());
  for (const rule of active) {
    if (rule.print) watch(document, { rule, level: 0 });
    else if (rule.change.kind === "font") mark(top, rule.id, [`size-${Math.round(rule.change.percent / 10) * 10}`]);
    else if (rule.change.kind === "calm") { mark(top, rule.id, ["calm"]); loosen(); }
    else if (rule.change.kind === "column") setColumn(rule);
  }
}
const prepared = (rule) => ({ ...rule, sel: rule.print && P.selectors(rule.print), points: new WeakMap() });
function load(list) {
  const known = new Map(rules.map((r) => [r.id, r]));
  // A rule that has not changed stays the same object, so its blocks do not come back for a moment.
  rules = list.map((r) => { const old = known.get(r.id); return old && JSON.stringify([old.reach, old.change, old.print]) === JSON.stringify([r.reach, r.change, r.print]) ? old : prepared(r); });
  apply();
}

/* ---------- telling fnq ---------- */

const alive = () => Boolean(chrome.runtime?.id);
let telling;
/** Once for every address, when the page has come to rest. */
function report() {
  clearTimeout(telling);
  telling = setTimeout(() => {
    if (original || !alive() || document.readyState !== "complete") return;
    const mine = active.filter((r) => r.print && r.id !== "preview").map((r) => r.id);
    if (mine.length) chrome.runtime.sendMessage({ reshape: "report", found: mine.filter((id) => found.has(id)), missed: mine.filter((id) => !found.has(id)) }).catch(() => {});
  }, 3000);
}
const state = () => ({ original, rules: rules.filter((r) => r.id !== "preview").map((r) => ({ id: r.id, holds: active.includes(r), count: r.print && active.includes(r) ? P.outermost(marked(r.id)).length : null })) });

let address = location.href.split("#")[0];
function moved() {
  const now = location.href.split("#")[0];
  if (now === address) return;
  address = now;
  found = new Set();
  apply();
  report();
}
let scrolled;
const onScroll = () => { if (calm()) scrolled ??= setTimeout(() => { scrolled = null; loosen(); }, 150); };
/** Sizes are only known now. */
function settle() {
  for (const el of document.querySelectorAll(`[${MARK}~=wait]`)) for (const id of [...(marks.get(el)?.keys() ?? [])]) if (id.endsWith(" wait")) mark(el, id, null);
  for (const rule of active) {
    if (rule.change.kind === "pin") for (const el of marked(rule.id)) does.pin(el, rule.id);
    if (rule.change.kind === "column") setColumn(rule);
  }
  loosen();
  if (document.readyState === "complete") report();
}

const ask = () => chrome.runtime.sendMessage({ reshape: "rules" }).then((answer) => { if (!stopped && Array.isArray(answer?.rules)) { style(answer.css); load(answer.rules); } });
const answers = {
  load: ({ rules: list, css }) => { style(css); load(list); report(); },
  state: () => state(),
  original: ({ on }) => { original = on === true; apply(); return state(); },
};
function onMessage(message, sender, respond) {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(answers, message?.reshape ?? "")) return;
  respond(answers[message.reshape](message) ?? {});
}
const onShow = (e) => { if (e.persisted && alive()) ask().catch(() => {}); }; // the rules may have changed while the page was put away

const events = [[document, "DOMContentLoaded", settle], [window, "load", settle], [window, "scroll", onScroll], [window, "popstate", moved], [window, "pageshow", onShow], [document, "play", onPlay], [globalThis.navigation, "currententrychange", moved]];
for (const [target, name, fn] of events) target?.addEventListener(name, fn, { capture: true, passive: true });
chrome.runtime.onMessage.addListener(onMessage);

function leave() {
  stopped = true;
  original = true;
  apply();
  mark(top, "hold", null);
  clearTimeout(telling);
  for (const [target, name, fn] of events) target?.removeEventListener(name, fn, { capture: true });
  if (alive()) chrome.runtime.onMessage.removeListener(onMessage);
}

/** Shows what a rule would do, without keeping it. Returns the blocks that it hits. */
function preview(rule) {
  original = false;
  rules = rules.filter((r) => r.id !== "preview" && r.id !== rule?.without);
  if (rule) rules.push(prepared({ ...rule, id: "preview" }));
  apply();
  return rule?.print ? P.outermost(marked("preview")).filter((el) => marks.get(el).get("preview")) : [];
}

globalThis.fnqReshape = { leave, preview, style };
begin();
mark(top, "hold", ["hold"]);
const show = () => mark(top, "hold", null);
const timer = setTimeout(show, PATIENCE);
ask().catch((e) => console.warn("fnq:", e.message)).finally(() => { clearTimeout(timer); show(); if (document.readyState === "complete") settle(); });
})();
