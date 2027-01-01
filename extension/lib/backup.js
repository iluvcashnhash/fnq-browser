/**
 * The worker's part of backups. fnq-host makes them and knows the places. The browser knows when it is open,
 * and it keeps fnq's settings, which go along.
 */
const area = chrome.storage.local;
const ALARM = "backup";
const EVERY = 30; // minutes
const DAY = 86_400_000;
const PATIENCE = 3 * DAY; // so long a place may fail before anybody is told
/** What belongs to this browser alone or is out of date tomorrow. Whom the owner has let in is asked anew on another Mac. */
const STAYS = new Set(["agents", "agentGrants", "agentLog", "agentAsks", "updateTabs", "updateRunning", "updateTried", "checks", "pendingChecks", "homeSeen", "news", "skyWeather", "skyFailed", "calendarBell", "listening", "backupTold"]);

let call;
const goesAlong = ([key]) => !STAYS.has(key);
export const settings = async () => Object.fromEntries(Object.entries(await area.get(null)).filter(goesAlong));

export const run = async (now) => call({ op: "backup_run", settings: await settings(), now });

/** Looks at the clock only while backups are on, so that nobody else pays for them. */
async function look(on) {
  if (!on) return chrome.alarms.clear(ALARM);
  if (!await chrome.alarms.get(ALARM)) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: EVERY });
}

/** Whatever the host answers about backups may tell whether they are on. */
export async function arm(state) {
  if (typeof state?.on !== "boolean") return;
  if (((await area.get("backupOn")).backupOn ?? false) === state.on) return;
  await area.set({ backupOn: state.on });
  await look(state.on);
}

/** Tells once a day about places that have failed for days. */
export async function complain(state, now = Date.now()) {
  const late = ["folder", "icloud", "drive"].filter((place) => state.on && state[place]?.on && state[place].failing && now - state[place].failing > PATIENCE);
  if (!late.length) return area.remove("backupTold");
  const { backupTold = 0 } = await area.get("backupTold");
  if (now - backupTold < DAY) return;
  await area.set({ backupTold: now });
  const t = chrome.i18n.getMessage;
  await chrome.notifications.create(ALARM, {
    type: "basic", iconUrl: chrome.runtime.getURL("icons/fnq-128.png"), title: t("backupLate"),
    message: late.map((place) => `${t(`backup_${place}`)}: ${t(`error_${state[place].error}`) || t("backupLateUnknown")}`).join("\n"),
  });
}

/** Brings everything back that the opened backup holds, and starts fnq anew. */
export async function restore() {
  const { settings: kept } = await call({ op: "backup_restore" });
  await area.remove(Object.keys(await settings()));
  await area.set(Object.fromEntries(Object.entries(kept ?? {}).filter(goesAlong)));
  // The page that asked is one of those that close now, so it cannot wait for the end.
  setTimeout(() => reload().catch((e) => console.warn("fnq:", e.message)), 300);
  return true;
}

let reload;
export function start(ask, again) {
  [call, reload] = [ask, again];
  chrome.alarms.onAlarm.addListener(async ({ name }) => {
    if (name !== ALARM) return;
    try {
      await run(false).catch((e) => { if (e.code !== "backup_busy") throw e; });
      await complain(await call({ op: "backup_state" }));
    } catch (e) { console.warn("fnq:", e.code, e.message); }
  });
  chrome.notifications.onClicked.addListener((id) => {
    if (id !== ALARM) return;
    chrome.notifications.clear(id);
    chrome.tabs.create({ url: chrome.runtime.getURL("newtab.html#backup") });
  });
  area.get("backupOn").then(({ backupOn }) => look(backupOn)).catch((e) => console.warn("fnq:", e.message));
}
