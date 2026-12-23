/**
 * What the antivirus said about recent files. The list lives in memory only
 * and is gone when the browser closes; the quarantine itself is kept by the host.
 *
 * Only the service worker may call the functions that change something. Pages
 * read, and send it a message for the rest.
 */
const KEEP = 30;
const TRIES = 3;
const area = chrome.storage.session;
let queue = Promise.resolve();

export const recent = async () => (await area.get("checks")).checks ?? [];
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.checks) fn(c.checks.newValue ?? []); });
export const needsLook = (check) => !check.seen && check.verdict && check.verdict !== "clean";

/** Changes run one after another, so that two downloads cannot overwrite each other. */
function inTurn(fn) {
  const done = queue.then(fn);
  queue = done.catch(() => {});
  return done;
}
/** Old entries go, but never a warning that nobody has seen, or a check that still runs. */
const change = (fn) => inTurn(async () =>
  area.set({ checks: fn(await recent()).filter((c, i) => i < KEEP || !c.verdict || needsLook(c)) }));
export const add = (check) => change((all) => [check, ...all.filter((c) => c.id !== check.id)]);
export const update = (id, fields) => change((all) => all.map((c) => (c.id === id ? { ...c, ...fields } : c)));
export const markSeen = (ids) => change((all) => all.map((c) => (ids.includes(c.id) ? { ...c, seen: true } : c)));

/* Checks that are not finished are also written to disk, because closing the
   browser in the middle of one must not leave a file that nobody has looked at. */
const pending = async () => (await chrome.storage.local.get("pendingChecks")).pendingChecks ?? [];
const setPending = (fn) => inTurn(async () => chrome.storage.local.set({ pendingChecks: fn(await pending()) }));
export const begin = (check) => setPending((all) => [...all, { ...check, tries: 1 }]);
export const finish = (id) => setPending((all) => all.filter((c) => c.id !== id));

/** Takes the checks that were cut short. A file that keeps ending them is given up on. */
export async function unfinished() {
  let left = [];
  await setPending((all) => {
    left = all;
    return all.filter((c) => c.tries < TRIES).map((c) => ({ ...c, tries: c.tries + 1 }));
  });
  return left.map((c) => ({ ...c, giveUp: c.tries >= TRIES }));
}
