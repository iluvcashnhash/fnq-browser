/**
 * Counts what the browser's blocker has stopped, by kind. Only numbers per day
 * are kept, on this device. No address is ever written down.
 *
 * The blocker itself does not tell. But the browser reports every request that
 * an extension has stopped or swapped for an empty script, and public lists
 * tell what it was. What they do not name is counted as `other`.
 */
export const KINDS = ["ads", "trackers", "danger", "other", "files"];
export const ACCESS = { permissions: ["webRequest"], origins: ["http://*/*", "https://*/*"] };
const FILTER = { urls: ACCESS.origins };
const KEEP = 400; // days
const area = globalThis.chrome?.storage.local; // the tests read lists without a browser

/* ---------- what kind ---------- */

/** Sites by name, and under `*` the pieces that give an address away on any site. */
export function parse(text) {
  const anywhere = [];
  const names = new Map([["*", anywhere]]);
  let kind = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("[")) kind = line.slice(1, -1);
    else if (line[0] === "*") anywhere.push([line, kind]);
    else if (line && line[0] !== "!") {
      const cut = line.indexOf("/");
      if (cut < 0) names.set(line, { ...names.get(line), kind });
      else {
        const host = line.slice(0, cut);
        const entry = names.get(host) ?? {};
        (entry.paths ??= []).push([line.slice(cut), kind]);
        names.set(host, entry);
      }
    }
  }
  return names;
}

/** From the start of a path. A star stands for anything. */
function starts(path, pattern) {
  const [first, ...rest] = pattern.split("*");
  if (!path.startsWith(first)) return false;
  let at = first.length;
  return rest.every((piece) => { const found = path.indexOf(piece, at); at = found + piece.length; return found >= 0; });
}

/** The nearest name wins, and a path before its whole site. Pieces come last. */
export function kindOf(url, names) {
  const { hostname, pathname, search } = new URL(url);
  const path = pathname + search;
  const isNumber = /^[\d.]+$|^\[/.test(hostname); // and then its parts mean nothing
  for (let host = hostname; host; host = host.includes(".") && !isNumber ? host.slice(host.indexOf(".") + 1) : "") {
    const entry = names.get(host);
    const part = entry?.paths?.filter(([p]) => starts(path, p)).sort((a, b) => b[0].length - a[0].length)[0];
    if (part) return part[1];
    if (entry?.kind) return entry.kind;
  }
  return names.get("*").find(([piece]) => starts(path, piece))?.[1] ?? "other";
}

let lists;
const names = () => (lists ??= fetch(chrome.runtime.getURL("lists/blocked.txt")).then((r) => r.text()).then(parse).catch((e) => { lists = undefined; throw e; }));

/* ---------- counting ---------- */

const empty = () => Object.fromEntries(KINDS.map((k) => [k, 0]));
export const today = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
const read = async () => ({ on: false, since: null, days: {}, total: empty(), ...(await area.get("blocked")).blocked });

let queue = Promise.resolve();
/** One change after another, or two would overwrite each other. */
function change(fn) {
  const done = queue.then(async () => { const now = await read(); fn(now); await area.set({ blocked: now }); });
  queue = done.catch(() => {});
  return done;
}

let fresh = empty();
let timer = null;
export function count(kind) {
  fresh[kind]++;
  // A page can bring a hundred at once, and they are written together.
  timer ??= setTimeout(() => {
    const more = fresh;
    [fresh, timer] = [empty(), null];
    change((now) => {
      if (!now.on) return;
      const day = (now.days[today()] ??= empty());
      for (const k of KINDS) { day[k] += more[k]; now.total[k] += more[k]; }
      for (const old of Object.keys(now.days).sort().slice(0, -KEEP)) delete now.days[old];
    });
  }, 1000);
}

const add = (url) => names().then((n) => kindOf(url, n), () => "other").then(count);
const stopped = (d) => { if (d.error === "net::ERR_BLOCKED_BY_CLIENT") add(d.url); };
/** Some scripts are swapped for an empty one, so that the page does not break. */
const swapped = (d) => { if (d.redirectUrl.startsWith("chrome-extension://")) add(d.url); };

function listen(on) {
  const events = chrome.webRequest;
  if (!events) return;
  for (const [event, fn] of [[events.onErrorOccurred, stopped], [events.onBeforeRedirect, swapped]]) {
    if (on && !event.hasListener(fn)) event.addListener(fn, FILTER);
    if (!on) event.removeListener(fn);
  }
}

/** Called while the worker starts, because the browser only wakes it for listeners added right then. */
export function start() {
  listen(true);
  read().then(({ on }) => { if (!on) listen(false); });
  chrome.permissions.onRemoved.addListener(({ permissions }) => { if (permissions?.includes("webRequest")) turn(false); });
}

export async function turn(on) {
  if (on && !await chrome.permissions.contains(ACCESS)) throw Object.assign(new Error("no access"), { code: "blocked_access" });
  await change((now) => { if (on && !now.on) now.since ??= today(); now.on = on; });
  listen(on);
  if (!on) await chrome.permissions.remove({ permissions: ["webRequest"] }).catch(() => {});
}
export const clear = () => change((now) => { Object.assign(now, { days: {}, total: empty(), since: now.on ? today() : null }); });

/** Both days belong to it, and null stands for no limit. */
export const forget = (from, until) => change((now) => {
  for (const [day, counts] of Object.entries(now.days)) {
    if ((from && day < from) || (until && day > until)) continue;
    for (const k of KINDS) now.total[k] = Math.max(0, now.total[k] - (counts[k] ?? 0));
    delete now.days[day];
  }
  if (!from && !until) Object.assign(now, { total: empty(), since: now.on ? today() : null });
});
export const days = async () => (await read()).days;

/* ---------- for the pages ---------- */

export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.blocked) fn(); });

/** The sums of the last `days`, today included, or of everything. */
export async function sums(days) {
  const { on, since, days: all, total } = await read();
  if (!days) return { on, since, counts: total };
  const first = new Date();
  first.setDate(first.getDate() - days + 1);
  const counts = empty();
  for (const [day, c] of Object.entries(all)) if (day >= today(first)) for (const k of KINDS) counts[k] += c[k] ?? 0;
  return { on, since, counts };
}
