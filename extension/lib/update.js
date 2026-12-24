/**
 * After fnq's files change, the browser reads new pages from disk but keeps the old worker, even after a restart.
 * This notices the difference and loads the extension again.
 */
const area = chrome.storage.local;
const TEXTS = ["manifest.json", "_locales/en/messages.json", "_locales/ru/messages.json"];
// A page that neither belongs to fnq nor needs the network. fnq's own tabs would close with the old worker.
const WAITING = "chrome://version/";
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function read(path) {
  const answer = await fetch(chrome.runtime.getURL(path), { cache: "no-store" });
  if (!answer.ok) throw new Error(`cannot read ${path}`);
  return answer.text();
}

/** A fingerprint of the files on disk that the browser reads only once: the worker with its imports, the manifest, the texts. */
async function onDisk() {
  const files = new Map();
  const visit = async (path) => {
    if (files.has(path)) return;
    files.set(path, null);
    const text = await read(path);
    files.set(path, text);
    if (!path.endsWith(".js")) return;
    const imports = [...text.matchAll(/^(?:import|export)\b[^"';]*"(\.[^"]+)"/gm)];
    await Promise.all(imports.map(([, to]) => visit(new URL(to, chrome.runtime.getURL(path)).pathname.slice(1))));
  };
  await Promise.all(["background.js", ...TEXTS].map(visit));
  const all = JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(all))).toHex();
}

/** The fingerprint of new files, or nothing. Files that did not help once are not tried again, or fnq would go round in circles. */
async function news() {
  const { updateRunning, updateTried } = await area.get(["updateRunning", "updateTried"]);
  const now = await onDisk().catch(() => null); // files that are being replaced right now may not fit together
  return updateRunning && now !== updateRunning && now !== updateTried ? now : null;
}

export const ready = async () => Boolean(await news());

/** Loads the new files. Returns false if there are none, or if a tab does not want to be left. */
export async function update() {
  const found = await news();
  if (!found) return false;
  await pause(1000);
  if (await news() !== found) return false;
  return reload(() => area.set({ updateTried: found }));
}

/** Starts fnq and its program anew. Its tabs come back afterwards. Returns false if one of them does not want to be left. */
export async function reload(before = async () => {}) {
  const isOwn = (url = "") => url.startsWith(chrome.runtime.getURL("")) || url.startsWith("chrome://newtab");
  const tabs = () => chrome.tabs.query({ windowType: "normal" });
  const updateTabs = (await tabs()).map(({ id, url, pendingUrl }) => ({ id, url: pendingUrl || url })).filter(({ url }) => isOwn(url));
  await area.set({ updateTabs });
  await Promise.all(updateTabs.map(({ id }) => chrome.tabs.update(id, { url: WAITING }).catch(() => {})));
  // A tab that is only about to leave still closes, so `url` counts here and not `pendingUrl`.
  for (let i = 0; (await tabs()).some(({ url }) => isOwn(url)); i++) {
    if (i === 30) { await giveBack(); return false; }
    await pause(100);
  }
  await before();
  chrome.runtime.reload();
  return true;
}

/** Puts fnq's tabs back where they were. */
async function giveBack() {
  const { updateTabs = [] } = await area.get("updateTabs");
  await area.remove("updateTabs");
  await Promise.all(updateTabs.map(async ({ id, url }) => {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if ((tab?.pendingUrl || tab?.url) === WAITING) await chrome.tabs.update(id, { url });
  }));
}

export function start() {
  // Comes only when the browser really loads the worker from disk, and not when it wakes the one it has kept.
  self.addEventListener("install", (event) => event.waitUntil(onDisk().then((updateRunning) => area.set({ updateRunning }))));
  const work = async () => {
    await giveBack();
    // The session begins anew with the browser. Later an update waits for a click, because it stops whatever fnq is doing.
    const { updateLooked } = await chrome.storage.session.get("updateLooked");
    await chrome.storage.session.set({ updateLooked: true });
    if (!updateLooked) await update();
  };
  work().catch((e) => console.warn("fnq:", e.message));
}
