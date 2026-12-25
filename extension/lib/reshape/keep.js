/**
 * The worker's part of reshaping sites. The rules lie encrypted in fnq-host. A copy stays in the memory of the browser,
 * so that a page can have its rules before it is painted. The scripts are registered only for sites that have rules.
 */
import { today } from "../calendar/days.js";
import { call } from "../host.js";
import { READY } from "./ready.js";
import { accessTo, bare, kindOf, originsOf, siteOf, WHOLE } from "./site.js";

const JS = ["reshape/print.js", "reshape/page.js"];
const CSS = "reshape/page.css";
const ID = { ids: ["reshape"] };
const session = chrome.storage.session;
/** So many visits to a page where a rule was at work, and it finds nothing: then it counts as lost. */
const LOST = 3;

const coded = (code) => Object.assign(new Error(code), { code });
const warn = (e) => console.warn("fnq:", e.code, e.message);
let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
let tell = () => {};

/* ---------- the rules ---------- */

let kept;
const all = () => (kept ??= read().catch((e) => { kept = undefined; throw e; }));
async function read() {
  const { reshape } = await session.get("reshape");
  return reshape ?? fetchAll();
}
async function fetchAll() {
  const rules = [];
  for (let offset = 0; offset !== null;) {
    const page = await call({ op: "reshape_list", offset });
    rules.push(...page.rules);
    offset = page.next;
  }
  await session.set({ reshape: rules });
  return rules;
}
const of = async (site) => (await all()).filter((r) => r.site === site);
/** Only a rule that leads into a shadow tree needs the text of the style, see `page.js`. */
const css = async (rules) => (rules.some((r) => r.print?.hosts.length) ? (await fetch(chrome.runtime.getURL(CSS))).text() : null);
const forPage = (rules) => rules.filter((r) => r.on).map(({ id, reach, change, print }) => ({ id, reach, change, print }));

/** After every change: the scripts for the sites that have rules now, and the rules for their open pages. */
async function renew(sites) {
  kept = fetchAll();
  const rules = await all();
  await register(rules);
  for (const site of new Set(sites)) await push(site, rules);
  tell();
}
async function register(rules) {
  const matches = [...new Set(rules.filter((r) => r.on).map((r) => r.site))].sort().flatMap(originsOf);
  const [now] = await chrome.scripting.getRegisteredContentScripts(ID);
  if (now && String(now.matches) === String(matches) && String(now.js) === String(JS)) return;
  if (now) await chrome.scripting.unregisterContentScripts(ID);
  if (matches.length) await chrome.scripting.registerContentScripts([{ id: "reshape", js: JS, css: [CSS], matches, runAt: "document_start" }]);
}
const tabsOf = async (site) => (await chrome.tabs.query({ discarded: false })).filter((tab) => siteOf(tab.url) === site);
const toPage = (tabId, message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
async function push(site, rules) {
  const list = forPage(rules.filter((r) => r.site === site));
  const message = { reshape: "load", rules: list, css: await css(list) };
  // Not awaited: a tab that never finishes loading would hold up everything after this.
  for (const { id } of await tabsOf(site)) toPage(id, message).catch(() => { if (list.length) return enter(id); }).catch(() => {});
}
/** As the user's own style it wins over whatever the page says. */
const dress = (target) => chrome.scripting.insertCSS({ target, files: [CSS], origin: "USER" });
async function enter(tabId) {
  await dress({ tabId });
  await chrome.scripting.executeScript({ target: { tabId }, files: JS, injectImmediately: true });
}

const change = (sites, work) => inOrder(async () => { const result = await work(); await renew(sites); return result; });
const add = (rules) => change(rules.map((r) => r.site), async () => (await call({ op: "reshape_add", rules })).rules);
const byId = async (ids) => (await all()).filter((r) => ids.includes(r.id));

/* ---------- pointing ---------- */

const pointing = async () => (await session.get("reshapePoint")).reshapePoint ?? {};
const setPointing = (tabId, value) => inOrder(async () => {
  const now = await pointing();
  if (value) now[tabId] = value; else delete now[tabId];
  await session.set({ reshapePoint: now });
  tell();
});

/** After "Keep" only the way back is still open in the page. */
const isPointing = async (tabId) => { const now = (await pointing())[tabId]; return Boolean(now && !now.kept); };

/** Starts pointing in a tab. With `again` the rule with this id gets a new block. */
export async function point(tab, again = null) {
  const site = siteOf(tab.url);
  if (!site) throw coded("reshape_page");
  // Asked first of all, because the browser allows it only straight from a click. The panel has asked already.
  const asked = await chrome.permissions.request(accessTo(site)).catch(() => chrome.permissions.contains(accessTo(site)));
  if (!asked) throw coded("reshape_access");
  const here = await toPage(tab.id, { reshape: "original", on: false }).catch(() => null);
  try {
    if (!here) await enter(tab.id);
    else await dress({ tabId: tab.id });
    await setPointing(tab.id, { site, again, made: [] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["reshape/point.js"], injectImmediately: true });
  } catch (e) {
    await setPointing(tab.id, null);
    console.warn("fnq:", e.message);
    throw coded("page_unreadable");
  }
}

/** What a page may ask for. It gets only the rules of its own site, and adds one only while the owner is pointing there. */
const asks = {
  async rules({ tab, documentId, url }) {
    const rules = forPage(await of(siteOf(url)));
    if (rules.length) await dress({ tabId: tab.id, documentIds: [documentId] }).catch(warn);
    return { rules, css: await css(rules) };
  },
  async report({ tab }, { found, missed }) {
    const [mine, day] = [await of(siteOf(tab.url)), today()];
    for (const rule of mine.filter((r) => found.includes(r.id) && (r.seen !== day || r.lost))) await mind(rule, day, false);
    // Where the block has never been, nobody misses it.
    const kind = kindOf(new URL(tab.url).pathname);
    const gone = mine.filter((r) => missed.includes(r.id) && !r.lost && r.at === kind);
    const { reshapeMissed = {} } = await session.get("reshapeMissed");
    for (const id of found) delete reshapeMissed[id];
    for (const rule of gone) {
      reshapeMissed[rule.id] = (reshapeMissed[rule.id] ?? 0) + 1;
      if (reshapeMissed[rule.id] >= LOST) await mind(rule, null, true);
    }
    await session.set({ reshapeMissed });
    return {};
  },
  async point({ tab }) {
    const now = (await pointing())[tab.id];
    if (!now) throw coded("reshape_over");
    const [again] = now.again ? await byId([now.again]) : [];
    return { again: again ?? null, kind: kindOf(new URL(tab.url).pathname), css: await (await fetch(chrome.runtime.getURL(CSS))).text() };
  },
  async keep({ tab }, { rule }) {
    const now = (await pointing())[tab.id];
    const site = siteOf(tab.url);
    if (!now || now.site !== site) throw coded("reshape_over");
    const { reach, change: what, name, at, print } = rule;
    if (WHOLE.includes(what?.kind)) throw coded("invalid");
    const made = bare({ site, reach, change: what, name, at, print, on: true, ready: null });
    const id = now.again ? now.again : null;
    const done = await change([site], () => (id ? call({ op: "reshape_change", id, rule: made }) : call({ op: "reshape_add", rules: [made] }).then((r) => r.rules[0])));
    await setPointing(tab.id, { site, again: null, made: id ? [] : [done.id], kept: true });
    return {};
  },
  /** Only what was made just now, and here. */
  async undo({ tab }) {
    const now = (await pointing())[tab.id];
    if (!now?.made.length) throw coded("reshape_over");
    await change([now.site], () => call({ op: "reshape_remove", ids: now.made }));
    await setPointing(tab.id, { ...now, made: [] });
    return {};
  },
  async left({ tab }) { await setPointing(tab.id, null); return {}; },
};
const mind = (rule, day, lost) => inOrder(async () => {
  await call({ op: "reshape_seen", id: rule.id, day, lost });
  Object.assign(rule, { lost, seen: day ?? rule.seen });
  await session.set({ reshape: await all() });
  tell();
});

/* ---------- for the pages of fnq ---------- */

export const actions = {
  /** Everything about the site of a tab. */
  async reshape({ tabId }) {
    const tab = await chrome.tabs.get(tabId);
    const site = siteOf(tab.url);
    if (!site) return { site };
    const rules = await of(site);
    const page = rules.some((r) => r.on) ? await toPage(tabId, { reshape: "state" }).catch(() => null) : null;
    return { site, rules, page, access: await chrome.permissions.contains(accessTo(site)), pointing: await isPointing(tabId),
      offers: READY.filter((o) => o.site === site && !rules.some((r) => r.ready === o.ready)).map(({ ready, title }) => ({ ready, title })), known: READY.map(({ ready, title }) => ({ ready, title })) };
  },
  reshape_all: async () => ({ rules: await all(), offers: READY.map(({ ready, title, site }) => ({ ready, title, site })) }),
  reshape_point: async ({ tabId, again }) => { await point(await chrome.tabs.get(tabId), again); },
  reshape_stop: async ({ tabId }) => { await toPage(tabId, { reshapePoint: "stop" }).catch(() => {}); await setPointing(tabId, null); },
  reshape_original: ({ tabId, on }) => toPage(tabId, { reshape: "original", on }),
  reshape_turn: async ({ ids, on }) => {
    const rules = await byId(ids);
    await change(rules.map((r) => r.site), async () => { for (const id of ids) await call({ op: "reshape_turn", id, on }); });
  },
  reshape_remove: async ({ ids }) => { const rules = await byId(ids); await change(rules.map((r) => r.site), () => call({ op: "reshape_remove", ids })); },
  reshape_add: async ({ rules }) => { await add(rules.map(bare)); },
  /** From a file of anybody. It goes on just as it is, so that the host refuses what it does not know. */
  reshape_import: async ({ rules }) => { await add(rules).catch((e) => { throw e.code === "invalid" ? coded("reshape_file") : e; }); },
  reshape_ready: async ({ ready }) => {
    const offer = READY.find((o) => o.ready === ready);
    await add(offer.rules.map((r) => ({ site: offer.site, reach: { kind: "site" }, change: { kind: "hide" }, on: true, ready, at: null, ...r })));
  },
  /** Width and size of the text and calm: one of each for a site. Without a change it goes. */
  reshape_whole: async ({ site, kind, change: what }) => {
    const old = (await of(site)).filter((r) => r.change.kind === kind).map((r) => r.id);
    await change([site], async () => {
      const rule = what && { site, reach: { kind: "site" }, change: what, name: "", on: true, ready: null, at: null, print: null };
      if (rule && old.length) await call({ op: "reshape_change", id: old[0], rule });
      else if (rule) await call({ op: "reshape_add", rules: [rule] });
      if (old.length > (rule ? 1 : 0)) await call({ op: "reshape_remove", ids: old.slice(rule ? 1 : 0) });
    });
  },
};

export function start(announce) {
  tell = () => announce("reshape");
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !siteOf(sender.url) || !Object.hasOwn(asks, message?.reshape ?? "")) return;
    asks[message.reshape](sender, message).then(respond, (e) => { warn(e); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  chrome.tabs.onRemoved.addListener(async (id) => { if (id in await pointing()) setPointing(id, null); });
  // The scripts go when a page is left, and the pointing with them.
  chrome.tabs.onUpdated.addListener(async (id, { status }) => { if (status === "loading" && id in await pointing() && !await toPage(id, { reshapePoint: "there" }).catch(() => false)) setPointing(id, null); });
  // Access that was given later, for rules from a file or after it was taken away.
  chrome.permissions.onAdded.addListener(() => inOrder(async () => { const rules = await all(); for (const site of new Set(rules.map((r) => r.site))) await push(site, rules); tell(); }));
  // The browser forgets the scripts when fnq is loaded anew. Pages that are open already get them at once.
  inOrder(async () => {
    const rules = await all();
    const [before] = await chrome.scripting.getRegisteredContentScripts(ID);
    await register(rules);
    if (!before) for (const site of new Set(rules.map((r) => r.site))) await push(site, rules);
  }).catch(warn);
}
