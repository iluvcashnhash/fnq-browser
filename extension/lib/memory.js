/**
 * The worker's part of "what changed": which pages may be remembered, and what is new in the one that is open.
 * Texts go to the host, which keeps them encrypted. A page never hears whether fnq knows it.
 */
import { PAGES } from "./helper.js";
import { redact } from "./redact.js";

const SCRIPT = { id: "memory", js: ["page-parts.js", "page-read.js"], matches: PAGES.origins, runAt: "document_idle" };
const local = chrome.storage.local;
const session = chrome.storage.session;
const COLOR = "#8a6414";

let call;
let tell;
let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
/** `used` stays true once something may be stored, so that nobody else wakes the host for it. */
const read = async () => ({ on: false, used: false, ...(await local.get("memory")).memory });

export async function state() {
  const { on, used } = await read();
  if (!used) return { on, pages: 0, bytes: 0, rules: [] };
  // The settings must open even if the host is not there.
  const [{ pages, bytes }, { rules }] = await Promise.all([call({ op: "memory_state", url: null }), call({ op: "memory_rules" })]).catch(() => [{ pages: 0, bytes: 0 }, { rules: [] }]);
  return { on, pages, bytes, rules };
}

async function appear() {
  if ((await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] })).length) return;
  await chrome.scripting.registerContentScripts([SCRIPT]);
  const tabs = await chrome.tabs.query({ url: PAGES.origins, discarded: false });
  // Not awaited: a tab that never finishes loading would hold up everything after this.
  for (const tab of tabs) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT.js }).catch(() => {});
}

export const turn = (on) => inOrder(async () => {
  if (on && !await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "helper_access" });
  await local.set({ memory: { on, used: on || (await read()).used } });
  if (on) return appear();
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
  for (const key of Object.keys(await session.get(null))) if (key.startsWith("news:")) await forgetTab(Number(key.slice(5)));
});

/* ---------- one tab ---------- */

const keyOf = (tabId) => `news:${tabId}`;
async function put(tabId, news) {
  await session.set({ [keyOf(tabId)]: news });
  const count = news.found === "everything" ? "•" : news.found === "changes" ? String(news.changes.length + news.more) : "";
  // On the button of the browser, where no page can look.
  await chrome.action.setBadgeBackgroundColor({ tabId, color: COLOR }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: count || null }).catch(() => {});
  tell("news", { tab: tabId });
}
async function forgetTab(tabId) {
  await session.remove(keyOf(tabId));
  await chrome.action.setBadgeText({ tabId, text: null }).catch(() => {});
}

const tidy = (blocks) => blocks.map(({ kind, text }) => ({ kind: String(kind), text: redact(String(text)) }));

/** The address of this very page was found fine before. */
const judged = async ({ id, url }) => { const news = (await session.get(keyOf(id)))[keyOf(id)]; return news?.url === url && news.left === null; };

const does = {
  /** The only question of a page that gets an answer, and it is the same whether the page is known or not. */
  async may({ tab }) {
    const { left } = await call({ op: "memory_may", url: tab.url });
    await put(tab.id, { url: tab.url, left });
    return { left };
  },
  left: ({ tab }, { why }) => put(tab.id, { url: tab.url, left: String(why).slice(0, 20) }),
  async here({ tab }, { blocks }) {
    if (!await judged(tab)) return;
    const sent = tidy(blocks);
    const found = await call({ op: "memory_here", url: tab.url, blocks: sent });
    // Where a secret was cut out, the places no longer fit, so the whole block is marked.
    for (const change of found.changes ?? []) {
      const whole = String(blocks[change.at]?.text ?? "");
      if (change.spans.length && sent[change.at].text !== whole) change.spans = [[0, whole.length]];
    }
    await put(tab.id, { url: tab.url, left: null, ...found });
  },
  async read({ tab }, { blocks, title, lang, seconds, reach }) {
    if (!await judged(tab)) return;
    const { left } = await call({ op: "memory_read", url: tab.url, title: String(title).slice(0, 300), lang: String(lang).slice(0, 35), blocks: tidy(blocks), seconds, reach });
    const old = (await session.get(keyOf(tab.id)))[keyOf(tab.id)];
    await session.set({ [keyOf(tab.id)]: { ...old, url: tab.url, left, kept: left === null } });
    tell("news", { tab: tab.id });
  },
};

/* ---------- the panel ---------- */

/** Everything that the panel says about the page in front. */
export async function pageState(tabId) {
  const { on, used } = await read();
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url ?? "")) return { on, web: false };
  const news = (await session.get(keyOf(tabId)))[keyOf(tabId)];
  const fresh = news?.url === tab.url ? news : null;
  const page = used ? (await call({ op: "memory_state", url: tab.url })).page : null;
  return { on, web: true, url: tab.url, page, news: fresh };
}

export async function show(tabId, go) {
  const { news } = await pageState(tabId);
  if (news?.found !== "changes") return false;
  const list = news.changes.map(({ at, spans, what }) => ({ at, spans, what }));
  const answer = await chrome.tabs.sendMessage(tabId, { marks: "show", url: news.url, list, go }, { frameId: 0 }).catch(() => null);
  return Boolean(answer?.found);
}
export const hide = (tabId) => chrome.tabs.sendMessage(tabId, { marks: "hide" }, { frameId: 0 }).catch(() => {});

/** After something was erased, the numbers on open tabs are out of date. */
export async function erased() {
  for (const key of Object.keys(await session.get(null))) if (key.startsWith("news:")) { const id = Number(key.slice(5)); await hide(id); await forgetTab(id); }
  tell("news");
}

export function start({ ask, announce }) {
  [call, tell] = [ask, announce];
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !Object.hasOwn(does, message?.memory ?? "")) return;
    // The browser says which page it is. If the page has moved on, its words belong to nothing.
    if (message.url !== sender.tab.url) return;
    const work = inOrder(async () => ((await read()).on ? does[message.memory](sender, message) : { left: "off" })).catch((e) => { console.warn("fnq:", e.code, e.message); return { left: "failed" }; });
    if (message.memory !== "may") return;
    work.then(respond);
    return true;
  });
  chrome.tabs.onUpdated.addListener((id, change) => { if (change.status === "loading") inOrder(() => forgetTab(id)); });
  chrome.tabs.onRemoved.addListener((id) => session.remove(keyOf(id)));
  chrome.permissions.onRemoved.addListener(async () => { if ((await read()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
