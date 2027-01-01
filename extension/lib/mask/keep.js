/**
 * The worker's part of masks: which there are, which one is chosen, and the servers their tabs go through.
 * The engine holds a mask to its tabs. Whenever a way out is not there, such a tab gets no network at all, never the usual one.
 */
import { call, onClosed, onNotice } from "../host.js";
import { able } from "./able.js";
import { makeRandom, ready } from "./make.js";
import { kindOf, readServers, unsafe } from "./servers.js";

const area = chrome.storage.local;
const MOST = 50;
const coded = (code, message = code) => Object.assign(new Error(message), { code });
const language = () => chrome.i18n.getUILanguage();
const version = () => Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1]);

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
/** `server` belongs to random masks, and `of` says for each mask that was opened over which server its tabs go. */
const read = async () => ({ list: null, chosen: null, server: null, stay: false, of: {}, ...(await area.get("masks")).masks });
const write = async (change) => area.set({ masks: { ...await read(), ...change } });

/** `real` is what the page that asks knows of this computer: `{ dpr, width, height }`. */
export const state = (real) => inOrder(async () => {
  if (!await able()) return { able: false };
  let kept = await read();
  if (!kept.list) { await write({ list: ready({ ...real, chrome: version() }, { language: language() }).map((m) => ({ ...m, server: null })) }); kept = await read(); }
  const { servers } = await call({ op: "server_list" });
  return { able: true, masks: kept.list, chosen: kept.chosen, server: kept.server, stay: kept.stay, servers };
});

export const choose = (id) => inOrder(async () => {
  const { list } = await read();
  if (id !== null && id !== "random" && !list?.some((m) => m.id === id)) throw coded("not_found");
  await write({ chosen: id });
});
export const stay = (on) => inOrder(() => write({ stay: Boolean(on) }));

/* ---------- ways out ---------- */

/** The address of the way through a server, which starts if it does not run yet. */
async function through(server) {
  if (!server) return null;
  const { port } = await call({ op: "tunnel_open", server }).catch((e) => { throw e.code === "not_found" ? coded("vpn_gone") : e; });
  return `socks5://127.0.0.1:${port}`;
}
/** One open tab for each mask in `ids`. It stands for all tabs with that mask. */
async function worn(ids) {
  const found = new Map();
  for (const tab of await chrome.tabs.query({})) if (tab.fnqMask && ids.includes(tab.fnqMask)) found.set(tab.fnqMask, tab.id);
  return found;
}
/** Tells open tabs their way out. While it is looked for, and if there is none, they wait. */
async function lead(ids, server) {
  for (const tab of (await worn(ids)).values()) {
    const tell = (fnqProxy) => chrome.tabs.update(tab, { fnqProxy });
    try {
      if (server) await tell("wait");
      await tell(await through(server) ?? "none");
    } catch (e) { console.warn("fnq:", e.code, e.message); }
  }
}
/** After a start of the browser, or when a tunnel or fnq's program has ended, the old ports lead nowhere. */
const renew = () => inOrder(async () => {
  if (!await able()) return;
  const { of } = await read();
  const ways = Map.groupBy(Object.keys(of).filter((id) => of[id]), (id) => of[id]);
  await Promise.all([...ways].map(([server, ids]) => lead(ids, server)));
});

export const setServer = (server) => inOrder(async () => {
  const { chosen, list, of } = await read();
  if (chosen === "random" || !chosen) return write({ server });
  await write({ list: list.map((m) => (m.id === chosen ? { ...m, server } : m)), of: { ...of, [chosen]: server } });
  await lead([chosen], server);
});

/** Takes links and files, and says how many could be read. */
export async function addServers(text, name) {
  const { servers, failed } = readServers(text, name);
  if (!servers.length) throw coded(failed[0] ?? "vpn_link");
  const { ids } = await call({ op: "server_add", servers: servers.map(({ name: title, ...server }) => ({ name: title, label: kindOf(server), open: unsafe(server), server })) });
  return { ids, failed };
}
export const removeServer = (id) => inOrder(async () => {
  const { of } = await read();
  await call({ op: "server_remove", id });
  await call({ op: "tunnel_close", server: id });
  // They keep its name, so that nobody goes on without a VPN and does not notice.
  for (const tab of (await worn(Object.keys(of).filter((m) => of[m] === id))).values()) await chrome.tabs.update(tab, { fnqProxy: "wait" });
});

/* ---------- opening ---------- */

const told = ({ server: _, ...mask }, proxy) => JSON.stringify({ ...mask, proxy });
const LOOKS = ["name", "color", "server", "temporary"];
const same = (a, b) => Object.keys(a).every((k) => LOOKS.includes(k) || k === "id" || JSON.stringify(a[k]) === JSON.stringify(b[k]));

/**
 * Opens a site as the chosen mask, or as `as`. Answers false without a mask, and then the page opens it as always.
 * `place` is where the tab goes: `{ windowId, index, active }`.
 */
export const open = ({ url, real, as, place = {} }) => inOrder(async () => {
  if (!/^https?:/.test(url)) return false;
  const kept = await read(), id = as === undefined ? kept.chosen : as;
  if (!id || !await able()) return false;
  const now = version();
  const mask = id === "random" ? { ...makeRandom({ ...real, chrome: now }, { language: language() }), server: kept.server } : kept.list?.find((m) => m.id === id);
  if (!mask) throw coded("not_found");
  const proxy = await through(mask.server);
  const create = (m) => chrome.tabs.create({ ...place, url, fnqMask: told(m, proxy) });
  // A mask from before an update of the browser names the old version. Tabs that wear it already keep it that way.
  await (mask.chrome === now ? create(mask) : create({ ...mask, chrome: now }).catch(() => create(mask)));
  const open = new Set((await chrome.tabs.query({})).map((tab) => tab.fnqMask));
  const of = Object.fromEntries(Object.entries({ ...kept.of, [mask.id]: mask.server }).filter(([m]) => m === mask.id || open.has(m) || kept.list?.some((l) => l.id === m)));
  await write({ of, ...(as === undefined && !kept.stay ? { chosen: null } : {}) });
  return true;
});

/* ---------- own masks ---------- */

/** Saves a mask. One that says something else than before is another person, so it gets another id and with it other cookies. */
export const save = (mask) => inOrder(async () => {
  const { list, chosen } = await read(), old = list.find((m) => m.id === mask.id);
  const next = { ...mask, temporary: false, server: old?.server ?? mask.server ?? null };
  if (!old && list.length >= MOST) throw coded("mask_many");
  if (!old || !same(old, next)) next.id = `m-${crypto.randomUUID()}`;
  await write({ list: old ? list.map((m) => (m === old ? next : m)) : [...list, next], chosen: old && chosen !== old.id ? chosen : next.id });
});
export const remove = (id) => inOrder(async () => {
  const { list, chosen } = await read();
  await write({ list: list.filter((m) => m.id !== id), chosen: chosen === id ? null : chosen });
});

/* ---------- the menu of a link ---------- */

const MENU = "mask-link", PAGES = ["http://*/*", "https://*/*"];
const words = (key) => chrome.i18n.getMessage(key);
const drawMenu = () => inOrder(async () => {
  await chrome.contextMenus.remove(MENU).catch(() => {});
  if (!await able()) return;
  const { list } = await read();
  const add = (item) => chrome.contextMenus.create({ contexts: ["link"], targetUrlPatterns: PAGES, ...item }, () => chrome.runtime.lastError);
  add({ id: MENU, title: words("maskLink") });
  for (const [id, title] of [["random", words("maskRandom")], ...(list ?? []).map((m) => [m.id, m.name])]) add({ id: `${MENU} ${id}`, parentId: MENU, title: title.replaceAll("&", "&&") });
});
/** The worker does not see the window, so the screen of the computer has to do. */
export async function fromMenu({ menuItemId, linkUrl }, tab) {
  const [, as] = /^mask-link (.+)$/.exec(menuItemId) ?? [];
  if (!as) return;
  const { width, height } = await chrome.windows.get(tab.windowId);
  await open({ url: linkUrl, as, real: { dpr: (await area.get("maskDpr")).maskDpr ?? 2, width, height }, place: { windowId: tab.windowId, index: tab.index + 1, active: true, openerTabId: undefined } });
}

export function start({ announce }) {
  let drawn;
  area.onChanged.addListener((change) => {
    if (!change.masks) return;
    announce("masks");
    const shown = JSON.stringify(change.masks.newValue?.list?.map((m) => [m.id, m.name]));
    if (shown !== drawn) { drawn = shown; drawMenu().catch((e) => console.warn("fnq:", e.message)); }
  });
  const again = () => renew().catch((e) => console.warn("fnq:", e.code, e.message));
  onNotice((event) => { if (event === "tunnel") again(); });
  onClosed(() => setTimeout(again, 500));
  // Not every start of the browser is told as one. So the worker looks once in each session, whatever has woken it.
  chrome.runtime.onStartup.addListener(() => {});
  chrome.storage.session.get("masksLed").then(async ({ masksLed }) => {
    if (masksLed) return;
    await chrome.storage.session.set({ masksLed: true });
    again();
    await drawMenu();
  }).catch((e) => console.warn("fnq:", e.message));
}

export const actions = {
  masks: (m) => state(m.real),
  mask_choose: (m) => choose(m.id),
  mask_stay: (m) => stay(m.on),
  mask_server: (m) => setServer(m.server),
  mask_open: (m) => open(m),
  mask_save: (m) => save(m.mask),
  mask_remove: (m) => remove(m.id),
  server_put: async (m) => addServers(m.text, m.name),
  server_drop: (m) => removeServer(m.id),
};
