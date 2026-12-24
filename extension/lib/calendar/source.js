/**
 * Where the calendar gets its events: from fnq itself and, once the owner has connected them, from the calendars of the Mac.
 * Both come out in one form. `on` or `at` tells which one of a repeat it is.
 */
import { host } from "../ui.js";
import { cut, dayOf, occurrences, split } from "./days.js";

const area = chrome.storage.local;
const NEW = { mac: false, hidden: [], last: null };
export const settings = async () => ({ ...NEW, ...(await area.get("calendar")).calendar });
export const setSettings = async (more) => area.set({ calendar: { ...await settings(), ...more } });
export const onSettings = (fn) => area.onChanged.addListener((change) => { if (change.calendar) fn(); });

/** The usual words for a conflict speak of cards. */
const asking = async (...args) => {
  try { return await host(...args); } catch (e) {
    if (e.code === "conflict") e.code = "calendar_changed";
    throw e;
  }
};

export async function ownEvents() {
  const all = [];
  for (let offset = 0; offset !== null;) {
    const page = await asking("event_list", { offset });
    all.push(...page.events);
    offset = page.next;
  }
  return all;
}
export const ownItems = (events, from, to) => events.flatMap((whole) => occurrences(whole, from, to).map((item) => ({ ...item, whole, own: true, repeats: Boolean(whole.repeat), can_edit: true })));

/** Asks macOS for access. The first time this waits for the owner. */
export const connect = async () => (await asking("mac_open")).state === "granted";
export async function disconnect() {
  await setSettings(NEW);
  await asking("mac_close");
}
export const openSettings = (page) => asking("mac_settings", { page });
export const macCalendars = () => asking("mac_calendars");
export async function macItems(from, to, hidden, calendars) {
  const colors = new Map(calendars.map((c) => [c.id, c]));
  const { events, more } = await asking("mac_events", { from, to, hidden });
  return { more, items: events.map((e) => ({ ...e, own: false, color: colors.get(e.calendar)?.color, from: colors.get(e.calendar)?.title })) };
}

/** Everything about one, for the form. */
export async function details(item) {
  if (!item.own) return { ...item, ...await asking("mac_event", { id: item.id, at: item.at }) };
  const { place, note, repeat, remind } = item.whole;
  return { ...item, place, note, repeat, remind };
}

const TIMES = ["all_day", "start", "end"];
/** Only what the person has changed, so that everything else stays as the calendar has it. */
export function changes(old, now) {
  const differs = (k) => JSON.stringify(old[k] ?? null) !== JSON.stringify(now[k] ?? null);
  const names = ["title", "place", "note", "repeat", "remind"].filter(differs);
  if (TIMES.some(differs)) names.push(...TIMES);
  // A reminder counts from another hour when the event becomes a whole day.
  if (differs("all_day") && now.remind !== "other" && !names.includes("remind")) names.push("remind");
  return Object.fromEntries(names.map((k) => [k, now[k]]));
}

const FRESH = { id: null, rev: null, skip: [] };
/** `calendar` is null for fnq itself. */
export async function create(fields, calendar) {
  if (calendar) await asking("mac_save", { calendar, following: false, fields });
  else await asking("event_change", { save: [{ ...FRESH, ...fields }], remove: [] });
}
export async function change(item, fields, following) {
  if (item.own) return asking("event_change", split(item.whole, item.on, fields, following));
  return asking("mac_save", { id: item.id, at: item.at, stamp: item.stamp, following, fields });
}
export async function remove(item, following) {
  if (item.own) return asking("event_change", cut(item.whole, item.on, following));
  return asking("mac_remove", { id: item.id, at: item.at, stamp: item.stamp, following });
}
export const firstDay = (item) => dayOf(item.start);
