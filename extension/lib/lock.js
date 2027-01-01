/**
 * Locked folders in the browser. The host gives nothing out of a shut folder; here its tabs close when it shuts,
 * the person is asked before it is shown, and five minutes without anybody shut all of them.
 */
import { call, onClosed, onNotice } from "./host.js";
import * as folders from "./folders.js";

const ALARM = "lock-idle";
const IDLE = 5 * 60;
/** Set while a folder is open. A worker that starts anew still knows it. */
const OPEN = "lockOpen";

let request = call;
let announce = () => {};

const opened = async () => (await chrome.storage.session.get(OPEN))[OPEN] === true;
const note = (open) => chrome.storage.session.set({ [OPEN]: open });

let queue = Promise.resolve();
/**
 * Closes what belongs to shut folders, and keeps the sites that were open with each. `held` says that pages of fnq may
 * still show what was open. Without it they are only drawn anew if tabs were closed, because that loses what somebody types.
 */
export function settle(held = true) {
  queue = queue.then(() => close(held)).catch((e) => console.warn("fnq:", e.code, e.message));
  return queue;
}

async function close(held) {
  const { shut, boards } = await call({ op: "lock_state" });
  if (!shut.length) return;
  const named = (await call({ op: "folder_list" })).filter((f) => f.lock !== "shut").map((f) => f.name);
  const closed = await folders.closeShut(shut, boards, named, keep);
  if (closed || held) await redraw();
}

async function keep(sites) {
  for (const [id, tabs] of Object.entries(sites)) {
    // The folder shuts even if its sites could not be remembered.
    await call({ op: "lock_keep", id, tabs }).catch((e) => console.warn("fnq:", e.code, e.message));
  }
}

/** Pages of fnq that hold what they were given until they are drawn anew. */
async function redraw() {
  const held = [chrome.runtime.getURL("flash.html"), chrome.runtime.getURL("newtab.html"), "chrome://newtab/"];
  for (const tab of await chrome.tabs.query({})) {
    if (held.some((page) => tab.url?.startsWith(page))) await chrome.tabs.reload(tab.id).catch(() => {});
  }
}

async function shutAll() {
  await note(false);
  await chrome.alarms.clear(ALARM);
  await request({ op: "lock_shut" });
}

/** What follows a request that changes what is shut. */
export async function after(message, result) {
  if (message.op === "lock_open" && !result?.cancelled) {
    await note(true);
    await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  }
  if (message.op === "lock_shut" || (message.op === "lock_set" && message.on)) await settle();
}

/** Asks the person. `false` means that they did not say who they are. */
export const open = async (id) => !(await request({ op: "lock_open", id })).cancelled;

/** Does what leads into a folder, and asks first if it is shut. A refusal does nothing. */
export async function through(id, work) {
  if (id && (await call({ op: "lock_state" })).shut.some((f) => f.id === id) && !await open(id)) return null;
  return work();
}

/** Opens again what was open when the folder shut. */
async function back(id, windowId) {
  const { tabs } = await request({ op: "lock_tabs", id });
  if (!tabs.length) return 0;
  try {
    await folders.switchTo(id, windowId);
    await folders.openIn(id, windowId, tabs.map((tab) => tab.url));
  } catch (e) {
    await call({ op: "lock_keep", id, tabs }).catch(() => {}); // they were not opened, so they are still to come
    throw e;
  }
  return tabs.length;
}

export const actions = { lock_back: (m) => back(m.folder, m.windowId) };

/** When to look after a start, in milliseconds. */
const LOOKS = [1500, 4000, 10_000, 20_000];
/**
 * A worker that starts anew has a new host, where everything is shut: after an update of fnq too. In a new session the
 * tabs of the last time come back one after another, and the host may not answer at once, so one look is not enough.
 */
async function begin() {
  await settle(await opened());
  await note(false);
  const { lockSettled } = await chrome.storage.session.get("lockSettled");
  if (lockSettled) return;
  for (const wait of LOOKS) setTimeout(() => settle(false), wait);
  setTimeout(() => chrome.storage.session.set({ lockSettled: true }), LOOKS.at(-1));
}

export function start(background) {
  ({ request, announce } = background);
  onNotice((event) => {
    if (event === "folders") settle().then(() => announce("data"));
  });
  // A host that stopped has shut everything, and can no longer say so itself.
  onClosed(async () => {
    if (!await opened()) return;
    await note(false);
    await settle();
    announce("data");
  });
  chrome.alarms.onAlarm.addListener(async ({ name }) => {
    if (name !== ALARM || await chrome.idle.queryState(IDLE) === "active") return;
    await shutAll().catch((e) => console.warn("fnq:", e.code, e.message));
  });
  // Wakes the worker, if the browser tells of its start. Not every browser does.
  chrome.runtime.onStartup.addListener(() => {});
  begin().catch((e) => console.warn("fnq:", e.message));
}
