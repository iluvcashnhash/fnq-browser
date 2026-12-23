/**
 * Signing in from a field and saving what was typed: the worker's part.
 * Stored are only the switch and the sites that are never asked about.
 */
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
  else await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {});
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
const pageOf = (tab) => `login.html?tab=${tab}`;
const setPopup = (tabId, popup) => chrome.action.setPopup({ tabId, popup }).catch(() => {}); // the tab may be gone
async function isOpen(tab) {
  const address = chrome.runtime.getURL(pageOf(tab));
  return (await chrome.runtime.getContexts({ contextTypes: ["POPUP", "TAB"] })).some((c) => c.documentUrl === address);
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
    await setPopup(tab, "");
    const [old] = (await chrome.tabs.query({ windowType: "popup" })).filter((x) => x.url === chrome.runtime.getURL(pageOf(tab)));
    if (old) await chrome.windows.update(old.windowId, { focused: true });
    else await hands.small(pageOf(tab), windowId, SIZE);
  }
  chrome.runtime.sendMessage({ event: "login" }).catch(() => {}); // it may have been open for something else
}

const isThere = (tabId, document) => chrome.scripting.executeScript({ target: { tabId, documentIds: [document] }, func: () => true }).then(() => true, () => false);

/** What the window has to show. */
export async function look(tab) {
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

/* ---------- what a page may say. The answers hold nothing about the vault. ---------- */

const heard = {
  star: async ({ what }, { tab, documentId, origin }) => { await ask(tab.id, { document: documentId, site: origin, what: what === "code" ? "code" : "login" }); },
  name: async () => {},
  sent: async () => {},
  /** Tells only a site that has just got a login whether a code can follow. */
  fields: async (_, { tab, origin }) => ({ code: hasCode(await about(tab.id), origin) }),
};

export function start(lent) {
  hands = lent;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    // Only the script in the top page, never a frame.
    if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !/^https?:/.test(sender.origin ?? "") || !Object.hasOwn(heard, message?.login ?? "")) return;
    heard[message.login](message, sender).then((ok) => respond({ ok: ok ?? {} }), (e) => { console.warn("fnq:", e.code, e.message); respond({ error: { code: e.code ?? "unknown" } }); });
    return true;
  });
  // The window holds this open. When it closes, the button opens the panel again.
  chrome.runtime.onConnect.addListener((port) => {
    const tab = Number(/^login:(\d+)$/.exec(port.name)?.[1]);
    if (tab && port.sender?.url?.startsWith(chrome.runtime.getURL("login.html"))) port.onDisconnect.addListener(() => setPopup(tab, ""));
  });
  chrome.tabs.onRemoved.addListener((tab) => { note(tab, null); });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
