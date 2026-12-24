/**
 * The worker's part of the clean uploads: whether and where they are on, and the way of the bytes to fnq-host and back.
 * Stored are only the switch and the names of the sites where it is off.
 */
import { call } from "./host.js";
import { PAGES } from "./helper.js";

const ALL = { matches: PAGES.origins, allFrames: true, runAt: "document_start", matchOriginAsFallback: true };
const SCRIPTS = [{ id: "upload-page", js: ["upload-page.js"], ...ALL }, { id: "upload-main", js: ["upload-main.js"], world: "MAIN", ...ALL }];
const IDS = { ids: SCRIPTS.map((s) => s.id) };
const area = chrome.storage.local;

let queue = Promise.resolve();
/** One after another, or two changes would overwrite each other. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
const read = async () => ({ on: false, hidden: [], ...(await area.get("upload")).upload });
const write = async (change) => area.set({ upload: { ...await read(), ...change } });

export const state = () => inOrder(read);
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.upload) fn(); });

/** The browser forgets the scripts when fnq is loaded anew. Pages that are open already get them at once. */
async function appear() {
  if ((await chrome.scripting.getRegisteredContentScripts(IDS)).length === SCRIPTS.length) return;
  await chrome.scripting.unregisterContentScripts(IDS).catch(() => {});
  await chrome.scripting.registerContentScripts(SCRIPTS);
  const tabs = await chrome.tabs.query({ url: PAGES.origins, discarded: false });
  // Not awaited: a tab that never finishes loading would hold up everything after this. Some pages belong to the browser and refuse.
  for (const tab of tabs) for (const { js, world = "ISOLATED" } of SCRIPTS) {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: js, world, injectImmediately: true }).catch(() => {});
  }
}

export const turn = (on) => inOrder(async () => {
  if (on) {
    if (!await chrome.permissions.contains(PAGES)) throw Object.assign(new Error("no access"), { code: "upload_access" });
    // The switch must not promise what this computer cannot do. An older host does not know the question.
    await call({ op: "clean_ready" }).catch((e) => { throw Object.assign(e, { code: /^host_/.test(e.code) ? e.code : "upload_host" }); });
  }
  await write({ on });
  if (on) await appear();
  else await chrome.scripting.unregisterContentScripts(IDS).catch(() => {});
});
const hide = (site) => inOrder(async () => write({ hidden: [...new Set([...(await read()).hidden, site])] }));
export const show = (site) => inOrder(async () => write({ hidden: (await read()).hidden.filter((s) => s !== site) }));

/** One file of a page. Its messages are answered in their order. */
function serve(port) {
  let id;
  let work = Promise.resolve();
  const open = async () => { id ??= (await call({ op: "clean_open" })).id; return id; };
  const does = {
    put: async (data) => { await call({ op: "clean_put", id: await open(), data }); return {}; },
    run: async () => call({ op: "clean_run", id: await open() }),
    get: async (offset) => call({ op: "clean_get", id: await open(), offset }),
  };
  port.onMessage.addListener((message) => {
    const [name] = Object.keys(message ?? {});
    if (!Object.hasOwn(does, name ?? "")) return port.disconnect();
    work = work.then(() => does[name](message[name])).then((ok) => port.postMessage({ ok }), (e) => port.postMessage({ error: e.code ?? "unknown" })).catch(() => {}); // the page has gone
  });
  port.onDisconnect.addListener(() => { work.then(() => { if (id) return call({ op: "clean_drop", id }); }).catch(() => {}); });
}

/** What a page may ask for besides cleaning. A frame that is too small shows its card in the page around it. */
const asks = {
  card: ({ spec }, { tab }) => chrome.tabs.sendMessage(tab.id, { upload: "card", spec }, { frameId: 0 }),
  answer: ({ id, value }, { tab }) => chrome.tabs.sendMessage(tab.id, { upload: "answer", id, value }),
  next: ({ on }, { tab }) => chrome.tabs.sendMessage(tab.id, { upload: "next", on: on === true }),
  hide: (_, { tab }) => hide(new URL(tab.url).hostname),
};

export function start() {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === "upload" && port.sender?.id === chrome.runtime.id && port.sender.tab) serve(port);
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !sender.tab || !Object.hasOwn(asks, message?.upload ?? "")) return;
    Promise.resolve(asks[message.upload](message, sender)).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  });
  chrome.permissions.onRemoved.addListener(async () => { if ((await state()).on && !await chrome.permissions.contains(PAGES)) await turn(false); });
  inOrder(async () => { if ((await read()).on) await appear(); }).catch((e) => console.warn("fnq:", e.message));
}
