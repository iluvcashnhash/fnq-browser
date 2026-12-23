/**
 * Signing in from a field and saving what was typed: the worker's part.
 * Stored are only the switch and the sites that are never asked about.
 */
import { onClosed } from "./host.js";

export const PAGES = { origins: ["http://*/*", "https://*/*"] };
const FILES = ["login-fields.js", "login-page.js"];
const SCRIPT = { id: "login", js: FILES, matches: PAGES.origins, allFrames: false, runAt: "document_idle" };
const area = chrome.storage.local;

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
const read = async () => ({ on: false, never: [], ...(await area.get("login")).login });
const write = async (change) => area.set({ login: { ...await read(), ...change } });

export const state = () => inOrder(read);
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.login) fn(); });

/** The browser forgets the script when fnq is loaded anew. Pages that are open already get it at once. */
async function appear() {
  if ((await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT.id] })).length) return;
  await chrome.scripting.registerContentScripts([SCRIPT]);
  const tabs = await chrome.tabs.query({ url: PAGES.origins, discarded: false });
  // Some pages belong to the browser and refuse.
  await Promise.all(tabs.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES }).catch(() => {})));
}

export const turn = (on) => inOrder(async () => {
  if (on && !await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "helper_access" });
  await write({ on });
  if (on) await appear();
  else {
    await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
    await hands.request({ op: "vault_drop", offer: null }).catch(() => {}); // without the host there is nothing to forget
    await forgetAll();
  }
});
export const allow = (site) => inOrder(async () => write({ never: (await read()).never.filter((s) => s !== site) }));

/* ---------- what fnq remembers about a tab ---------- */

const REMEMBER = 10 * 60_000; // a filled-in login, for its code and for the next step
let hands; // what the worker lends: request, fill, small, focus

let changes = Promise.resolve();
const logins = async () => (await chrome.storage.session.get("logins")).logins ?? {};
/** In memory only, and never a password. */
const about = async (tab) => (await logins())[tab] ?? {};
function note(tab, part) {
  changes = changes.then(async () => {
    const all = await logins();
    if (part) all[tab] = { ...all[tab], ...part }; else delete all[tab];
    await chrome.storage.session.set({ logins: all });
  }).catch((e) => console.warn("fnq:", e.message));
  return changes;
}
const recent = (at, long) => { const age = Date.now() - at; return age >= 0 && age < long; };
const bare = (origin) => origin.replace("://www.", "://");
const coded = (code) => Object.assign(new Error(code), { code });

/** Called whenever a login was filled in, from the window or from the panel. */
export async function filled(tab, id, site) {
  if (!(await state()).on) return;
  let sites = [site];
  for (let offset = 0; offset !== null;) {
    const page = await hands.request({ op: "vault_names", offset });
    sites = page.logins.find((l) => l.id === id)?.sites ?? sites;
    offset = page.next;
  }
  const otp = (await hands.request({ op: "vault_for_site", site })).logins.some((l) => l.id === id && l.otp);
  await note(tab, { used: { id, sites, otp, at: Date.now() } });
}
const hasCode = ({ used }, site) => Boolean(used?.otp && recent(used.at, REMEMBER) && used.sites.some((s) => bare(s) === bare(site)));

/* ---------- the window ---------- */

const SIZE = { width: 360, height: 440 };
const pageOf = (tab, offer) => `login.html?tab=${tab}${offer ? "&offer=1" : ""}`;
const setPopup = (tabId, popup) => chrome.action.setPopup({ tabId, popup }).catch(() => {}); // the tab may be gone
async function isOpen(tab) {
  const addresses = [pageOf(tab), pageOf(tab, true)].map((page) => chrome.runtime.getURL(page));
  return (await chrome.runtime.getContexts({ contextTypes: ["POPUP", "TAB"] })).some((c) => addresses.includes(c.documentUrl));
}

/** At the toolbar, where no page can draw over it, or as a small window of its own. */
async function show(tab) {
  const { windowId } = await chrome.tabs.get(tab);
  const { focused } = await chrome.windows.get(windowId);
  // The browser shows a popup only in the window with the focus.
  if (!focused) await chrome.windows.update(windowId, { focused: true });
  try {
    await setPopup(tab, pageOf(tab));
    await chrome.action.openPopup({ windowId });
  } catch {
    await restore(tab);
    await small(pageOf(tab), windowId);
  }
  changed(); // it may have been open for something else
}
async function small(page, windowId) {
  const [old] = (await chrome.tabs.query({ windowType: "popup" })).filter((x) => x.url === chrome.runtime.getURL(page));
  if (old) await chrome.windows.update(old.windowId, { focused: true });
  else await hands.small(page, windowId, SIZE);
}
/** Tells the open window to look again. */
const changed = () => { chrome.runtime.sendMessage({ event: "login" }).catch(() => {}); };
/** What a click on fnq's button does when the window is closed: the waiting offer, or else the side panel. */
const restore = async (tab) => ((await about(tab)).offer?.state === "ready" ? mark(tab) : setPopup(tab, ""));

const isThere = (tabId, document) => chrome.scripting.executeScript({ target: { tabId, documentIds: [document] }, func: () => true }).then(() => true, () => false);

/** What the window has to show. */
export async function look(tab, offer) {
  if (offer) return lookAtOffer(tab);
  const { asked, used } = await about(tab);
  if (!asked || !await isThere(tab, asked.document)) return { mode: "gone" };
  const { exists, unlocked, touch } = await hands.request({ op: "vault_status" });
  const seen = { mode: asked.what, site: asked.site, exists, locked: !unlocked, touch, logins: [] };
  if (!unlocked) return seen;
  const { logins: all } = await hands.request({ op: "vault_for_site", site: asked.site });
  seen.logins = asked.what === "code" ? all.filter((l) => l.otp) : all;
  const first = used && recent(used.at, REMEMBER) ? used.id : null;
  seen.logins.sort((a, b) => (b.id === first) - (a.id === first));
  return seen;
}

/** The work goes on here even if Touch ID has closed the window. */
export async function unlock(tab) {
  const { cancelled } = await hands.request({ op: "vault_unlock" });
  if (!cancelled && !await isOpen(tab)) await show(tab);
  return { cancelled: Boolean(cancelled) };
}

export async function pick(tab, id) {
  const { asked } = await about(tab);
  if (!asked) throw coded("page_unreadable");
  await hands.fill(tab, id, { document: asked.document, code: asked.what === "code" });
}

/** Writes the code of the login that was just filled in. False when the window has to help. */
async function straight(tab, { used }, document) {
  const { unlocked, touch } = await hands.request({ op: "vault_status" });
  if (!unlocked) {
    if (!touch) return false;
    if ((await hands.request({ op: "vault_unlock" })).cancelled) return true;
  }
  return hands.fill(tab, used.id, { document, code: true }).then(() => true, () => false);
}

/** The key does the same as the star. */
export async function fromKey(tab) {
  const target = { tabId: tab.id };
  let seen;
  try {
    await chrome.scripting.executeScript({ target, files: ["login-fields.js"] });
    [seen] = await chrome.scripting.executeScript({ target, func: () => ({ site: location.origin, what: fnqFields.login({ loose: true }) ? "login" : fnqFields.code() ? "code" : null }) });
  } catch { throw coded("page_unreadable"); }
  if (!seen.result.what) throw coded("no_form");
  await ask(tab.id, { ...seen.result, document: seen.documentId });
}
async function ask(tab, asked) {
  const before = await about(tab);
  await note(tab, { asked });
  if (asked.what === "code" && hasCode(before, asked.site) && await straight(tab, before, asked.document)) return;
  await show(tab);
}

/* ---------- offers to save ---------- */

// The password waits in fnq-host and nowhere else. Here is only its number.
const HOLD = 5 * 60_000; // as long as the host keeps it
const JUDGE = 30_000; // a sign-in that shows no success by then has failed
const GONE = 1000; // the password field has to stay away for this long
const HIDDEN = 5000; // a field that is still in the page may only be hidden while the site thinks
const CLOSES = 5000; // a sign-in window that closes itself does so right after sending
const FRESH = 3000; // a new password is asked about even if the form stays

const timers = new Map();
const calm = (tab) => { clearTimeout(timers.get(tab)); timers.delete(tab); };
const later = (tab, ms, work) => { calm(tab); timers.set(tab, setTimeout(() => { inLine(tab, work).catch((e) => console.warn("fnq:", e.code, e.message)); }, ms)); };

/** What a tab reports is handled one after another: the next page may speak before the host has the password. */
const lines = new Map();
function inLine(tab, work) {
  const result = (lines.get(tab) ?? Promise.resolve()).then(work);
  const end = result.catch(() => {}).then(() => { if (lines.get(tab) === end) lines.delete(tab); });
  lines.set(tab, end);
  return result;
}

async function mark(tabId) {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: "#5b6fe0" }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: "?" }).catch(() => {});
  await setPopup(tabId, pageOf(tabId, true));
}
async function forget(tab, id) {
  const { offer } = await about(tab);
  if (!offer || (id && offer.id !== id)) return;
  calm(tab);
  await note(tab, { offer: undefined });
  await chrome.action.setBadgeText({ tabId: tab, text: null }).catch(() => {});
  await setPopup(tab, "");
  changed();
}
const forgetAll = async () => { for (const tab of Object.keys(await logins())) await forget(Number(tab)); };
/** The site did not take the password after all. An open window just closes. */
async function fail(tab) {
  await note(tab, { failed: true });
  await wipe(tab);
}
/** Also takes the password out of the host's memory. */
async function wipe(tab) {
  const { offer } = await about(tab);
  if (!offer) return;
  await hands.request({ op: "vault_drop", offer: offer.id }).catch(() => {});
  await forget(tab, offer.id);
}

/** A login was typed and sent. Whether it was right shows later. */
async function sent({ username, password, fresh }, { tab, origin, documentId }) {
  const { on, never } = await state();
  if (!on || never.includes(new URL(origin).hostname)) return;
  const { name } = await about(tab.id);
  const before = name && name.site === origin && recent(name.at, REMEMBER) ? name.username : "";
  await wipe(tab.id);
  const { offer: id } = await hands.request({ op: "vault_hold", site: origin, username: String(username || before), password: String(password), fresh: Boolean(fresh) });
  const own = (await chrome.windows.get(tab.windowId)).type === "popup";
  await note(tab.id, { failed: false, offer: { id, site: origin, fresh: Boolean(fresh), document: documentId, at: Date.now(), state: "waiting", opener: own ? tab.openerTabId ?? await lastTab() : null } });
  expire(tab.id, id, HOLD);
  if (fresh) later(tab.id, FRESH, () => ready(tab.id, id)); else later(tab.id, JUDGE, () => wipe(tab.id));
}
const expire = (tab, id, ms) => { setTimeout(() => inLine(tab, () => forget(tab, id)), ms); };
const lastTab = async () => {
  const { id } = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => ({}));
  return id === undefined ? null : (await chrome.tabs.query({ windowId: id, active: true }))[0]?.id ?? null;
};

/** The fields of a page tell whether a sign-in has worked. In doubt it has not: a wrong password must not replace a good one. */
async function judge(tab, documentId, { password, hidden, code }) {
  const { offer } = await about(tab);
  if (!offer || offer.fresh) return;
  const same = offer.document === documentId;
  if (offer.state === "ready") { if (password && same) await fail(tab); return; }
  if (password) { if (offer.gone || !same) await fail(tab); return; }
  await note(tab, { offer: { ...offer, gone: true } });
  if (code) calm(tab); // the site is not done yet
  else later(tab, hidden && same ? HIDDEN : GONE, () => ready(tab, offer.id));
}

async function ready(tab, id) {
  const { offer } = await about(tab);
  if (offer?.id !== id || offer.state !== "waiting") return;
  calm(tab);
  let ask;
  try { ({ ask } = await hands.request({ op: "vault_offer", offer: id })); } catch { return forget(tab, id); }
  if (ask === "none") return wipe(tab);
  await note(tab, { offer: { ...offer, state: "ready" } });
  await mark(tab);
  await openOffer(tab);
}

/** Opens by itself only once, and only where the person is. Until then the button has a mark. */
async function openOffer(tab) {
  const { offer } = await about(tab);
  if (offer?.state !== "ready" || offer.shown) return;
  const { active, windowId } = await chrome.tabs.get(tab);
  if (!active || !(await chrome.windows.get(windowId)).focused) return;
  await note(tab, { offer: { ...offer, shown: true } });
  try { await chrome.action.openPopup({ windowId }); } catch (e) {
    if (/toolbar/i.test(e.message)) await small(pageOf(tab, true), windowId);
    else await note(tab, { offer });
  }
  changed(); // it may have been open for an earlier one
}
const isHere = (tab) => openOffer(tab).catch((e) => console.warn("fnq:", e.message));

async function lookAtOffer(tab) {
  const { offer, failed } = await about(tab);
  if (!offer) return { mode: failed ? "gone" : "late" };
  try {
    const asks = await hands.request({ op: "vault_offer", offer: offer.id });
    const { exists, touch } = await hands.request({ op: "vault_status" });
    return { mode: "offer", id: offer.id, ...asks, exists, touch };
  } catch (e) {
    if (e.code !== "not_found") throw e;
    await forget(tab, offer.id);
    return { mode: "late" };
  }
}

/** The offer that the window has shown. By now there may be another one. */
async function shown(tab, id) {
  const { offer } = await about(tab);
  if (!offer || offer.id !== id) throw coded("offer_late");
  return offer;
}

/**
 * Saves as new, or into `login`. The work goes on here even if Touch ID has closed the window.
 * `username` is the name for a new login, or the one that the window showed for `login`.
 * `again` means that the open vault knows more, so there is another question.
 */
export async function keep(tab, id, login, username) {
  const offer = await shown(tab, id);
  let answer;
  const { unlocked, touch } = await hands.request({ op: "vault_status" });
  if (!unlocked) {
    if (!touch) throw coded("vault_locked");
    if ((await hands.request({ op: "vault_unlock" })).cancelled) return { cancelled: true };
    const now = await hands.request({ op: "vault_offer", offer: offer.id });
    if (login === null && username.trim() === now.username) {
      if (now.ask === "none") { await wipe(tab); answer = { done: "same" }; }
      else if (now.ask !== "save") answer = { again: true };
    }
  }
  answer ??= await hands.request({ op: "vault_keep", offer: offer.id, login, username });
  if (answer.done) {
    await forget(tab, offer.id);
    hands.badge(Promise.resolve());
  } else if (!await isOpen(tab)) {
    await chrome.windows.update((await chrome.tabs.get(tab)).windowId, { focused: true });
    await note(tab, { offer: { ...offer, shown: false } });
    await openOffer(tab);
  }
  return answer;
}
export async function drop(tab, id) {
  await shown(tab, id);
  await wipe(tab);
}
export async function never(tab, id) {
  const offer = await shown(tab, id);
  const site = new URL(offer.site).hostname;
  await inOrder(async () => write({ never: [...new Set([...(await read()).never, site])] }));
  await wipe(tab);
}
/** The vault was locked or the host has stopped. Some passwords may be gone with it. */
export async function check() {
  for (const [tab, { offer }] of Object.entries(await logins())) if (offer) await lookAtOffer(Number(tab)).catch(() => {});
}

/** A sign-in window that closes itself has done its work, and the page that opened it goes on. */
async function gone(tab) {
  const { offer } = await about(tab);
  const opener = offer?.opener != null && await chrome.tabs.get(offer.opener).catch(() => null);
  // A person who gives up after a wrong password closes the window as well.
  const worked = offer && (offer.gone || offer.left || Date.now() - offer.at < CLOSES);
  if (!opener || !worked) await wipe(tab);
  else {
    calm(tab);
    await wipe(opener.id);
    await note(opener.id, { offer: { ...offer, state: "waiting", opener: null } });
    expire(opener.id, offer.id, HOLD - (Date.now() - offer.at));
    await ready(opener.id, offer.id);
  }
  await note(tab, null);
}

/* ---------- what a page may say. The answers hold nothing about the vault. ---------- */

const heard = {
  star: async ({ what }, { tab, documentId, origin }) => { await ask(tab.id, { document: documentId, site: origin, what: what === "code" ? "code" : "login" }); },
  name: async ({ username }, { tab, origin }) => { await note(tab.id, { name: { username: String(username).slice(0, 300), site: origin, at: Date.now() } }); },
  sent: async (message, sender) => { await sent(message, sender); },
  /** Tells only a site that has just got a login whether a code can follow. */
  fields: async (now, { tab, origin, documentId }) => (await judge(tab.id, documentId, now), { code: hasCode(await about(tab.id), origin) }),
};

export function start(lent) {
  hands = lent;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    // Only the script in the top page, never a frame.
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !/^https?:/.test(sender.origin ?? "") || !Object.hasOwn(heard, message?.login ?? "")) return;
    const work = () => heard[message.login](message, sender);
    // A click on the star may wait for Touch ID and must not hold up the rest.
    (message.login === "star" ? work() : inLine(sender.tab.id, work)).then((ok) => respond({ ok: ok ?? {} }), (e) => { console.warn("fnq:", e.code, e.message); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  // The window holds this open. When it closes, the button opens the panel again.
  chrome.runtime.onConnect.addListener((port) => {
    const tab = Number(/^login:(\d+)$/.exec(port.name)?.[1]);
    if (tab && port.sender?.url?.startsWith(chrome.runtime.getURL("login.html"))) port.onDisconnect.addListener(() => restore(tab));
  });
  chrome.tabs.onRemoved.addListener((tab) => { inLine(tab, () => gone(tab)).catch((e) => console.warn("fnq:", e.message)); });
  // The browser forgets the mark when the tab moves on.
  chrome.tabs.onUpdated.addListener((tab, { status }) => {
    if (status) inLine(tab, async () => {
      const { offer } = await about(tab);
      if (offer?.state === "ready") await mark(tab);
      else if (offer && status === "loading" && !offer.left) await note(tab, { offer: { ...offer, left: true } });
    }).catch((e) => console.warn("fnq:", e.message));
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => isHere(tabId));
  chrome.windows.onFocusChanged.addListener(async (windowId) => {
    if (windowId < 0) return;
    const [tab] = await chrome.tabs.query({ windowId, active: true });
    if (tab) isHere(tab.id);
  });
  onClosed(forgetAll);
  forgetAll(); // offers from before this worker started have lost their host
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
