/**
 * The worker's part of live tables: puts them into a page after a click of the owner, keeps the setups with the host, and
 * on sites with a remembered setup offers it, if the owner has turned that on. Stored here is only that switch.
 */
import { PAGES } from "./helper.js";

const FILES = ["values", "formula", "sheet", "export", "find", "place", "more", "look", "page"].map((name) => `table/${name}.js`);
const LONGEST = 20_000_000, LONGEST_CARD = 100_000;
const area = chrome.storage.local, session = chrome.storage.session;
const coded = (code) => Object.assign(new Error(code), { code });

/** `asked`, because this is never offered on the new tab: it is worth nothing before a setup is kept. */
export const state = async () => ({ on: false, ...(await area.get("table")).table, asked: true });
export async function turn(on) {
  if (on && !await chrome.permissions.contains(PAGES)) throw coded("helper_access");
  await area.set({ table: { on: Boolean(on) } });
}
/** Told when the switch or a kept setup changes. */
export function onChange(fn) {
  area.onChanged.addListener((c) => { if (c.table) fn(); });
  chrome.runtime.onMessage.addListener((m, sender) => { if (m?.event === "table" && !sender.tab) fn(); });
}

const siteOf = (url) => { const u = URL.parse(url ?? ""); return /^https?:$/.test(u?.protocol) ? u.hostname : null; };

/**
 * `ask` talks to the host, `announce` tells fnq's pages that the setups changed, and `does` holds what else a table may ask
 * for: `clip`, `boards` and `card`. Answers how to open a table in a tab.
 */
export function start({ ask, announce, ...does }) {
  /** Sites with a setup. The names stay in memory only, and are asked for again when the worker has slept. */
  let sites = null;
  const changed = () => { sites = null; announce("table"); };
  const known = async (site) => {
    sites ??= ask({ op: "table_sites" }).then((all) => new Set(all.sites.map((s) => s.site)));
    try { return (await sites).has(site); } catch (e) { sites = null; throw e; }
  };
  async function setupsOf(site) {
    const all = [];
    for (let offset = 0; offset !== null;) { const part = await ask({ op: "table_list", site, offset }); all.push(...part.setups); offset = part.next ?? null; }
    return all;
  }

  /** Puts the table into a page, or takes it away if it is there. With `offer` it only asks, and only where a setup fits. */
  async function open(tab, offer = false) {
    const site = siteOf(tab?.url);
    if (!site) throw coded("page_unreadable");
    // Without the host everything works except remembering.
    const setups = await setupsOf(site).catch((e) => { console.warn("fnq:", e.code, e.message); return []; });
    if (offer && !setups.length) return;
    const target = { tabId: tab.id };
    try {
      await session.set({ [`table:${tab.id}`]: site });
      await chrome.scripting.executeScript({ target, files: FILES });
      await chrome.scripting.executeScript({ target, func: (order) => { globalThis.fnqTable.begin(order); }, args: [{ setups, ask: offer }] });
    } catch (e) { throw Object.assign(new Error(e.message), { code: "page_unreadable" }); }
  }

  const all = {
    // The site comes from the browser, never from the message.
    save: async ({ setup }, { site }) => { const saved = await ask({ op: "table_save", setup: { id: setup.id ?? null, path: setup.path, name: setup.name, spec: setup.spec, site } }); changed(); return { id: saved.id }; },
    forget: async ({ id }, { site }) => { await ask({ op: "table_remove", site, id: String(id) }); changed(); },
    clip: ({ text }) => { if (text.length > LONGEST) throw coded("table_long"); return does.clip(text); },
    boards: (_, { tab }) => does.boards(tab),
    card: ({ to, title, body, columns }, { tab }) => { if (body.length > LONGEST_CARD) throw coded("table_long"); return does.card(to, { title: title.slice(0, 200), body, w: Math.max(230, Math.min(900, 30 + 98 * Number(columns) || 0)), source: { url: tab.url, title: (tab.title || tab.url).slice(0, 300), quote: "" } }); },
  };
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId || !Object.hasOwn(all, message?.table ?? "")) return;
    const site = siteOf(sender.url), key = `table:${sender.tab.id}`;
    (async () => {
      // Only a page into which fnq has put a table may ask, not every page with some other part of fnq.
      if (!site || (await session.get(key))[key] !== site) throw coded("table_stranger");
      return all[message.table](message, { site, tab: sender.tab });
    })().then((ok) => respond({ ok: ok ?? null }), (e) => { console.warn("fnq:", e.code, e.message); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  chrome.tabs.onRemoved.addListener((id) => session.remove(`table:${id}`));
  chrome.tabs.onUpdated.addListener(async (id, { status }, tab) => {
    const site = status === "complete" && siteOf(tab.url);
    if (!site) return;
    try { if ((await state()).on && await known(site)) await open(tab, true); } catch (e) { console.warn("fnq:", e.code, e.message); }
  });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  return { open, forgetSite: async (site) => { await ask({ op: "table_remove", site, id: null }); changed(); } };
}
