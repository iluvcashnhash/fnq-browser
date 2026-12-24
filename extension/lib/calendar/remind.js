/**
 * Reminds of the owner's own events while the browser is open. Of those in the calendars of the Mac the Mac reminds.
 * The service worker runs this. It sleeps most of the time, and one alarm wakes it for the next reminder.
 */
import { addDays, addMinutes, dayOf, noon, occurrences, today } from "./days.js";

const ALARM = "calendar";
const LONGEST = 28; // days before the start
const REST = 30 * 60_000; // the longest sleep, because the Mac may travel to another time zone meanwhile
const LATE = 10 * 60_000; // even an event without a length is still news then
const PAGE = "calendar.html";

const ms = (time) => new Date(time).getTime();
const DAY = 1440;
/**
 * Nobody wants to hear of a whole day at midnight, so its reminders count from nine in the morning.
 * "A day before" is the same time on the clock, and "an hour before" is an hour, also when the clocks change.
 */
const bell = ({ all_day, start, remind }) => (all_day || remind % DAY === 0 ? ms(addMinutes(all_day ? `${start}T09:00` : start, -remind)) : ms(start) - remind * 60_000);
const over = (event) => (event.all_day ? ms(`${addDays(event.end, 1)}T00:00`) : ms(event.end));

/** What to show now and when to look again. Reminders up to `last` have had their turn. */
export function next(events, last, now) {
  const all = events.filter((e) => e.remind !== null)
    .flatMap((e) => occurrences(e, today(new Date(Math.min(last, now))), addDays(today(new Date(now)), LONGEST + 3)))
    .map((event) => ({ event, when: bell(event) }));
  return {
    due: all.filter(({ event, when }) => when > last && when <= now && (over(event) > now || now - when < LATE)).map(({ event }) => event),
    when: Math.min(now + REST, ...all.filter(({ when }) => when > now).map(({ when }) => when)),
  };
}

function show(event) {
  const day = dayOf(event.start);
  const words = (options, date) => new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), options).format(date);
  const when = [day === today() ? null : words({ weekday: "long", day: "numeric", month: "long" }, noon(day)),
    event.all_day ? chrome.i18n.getMessage("allDay") : words({ hour: "2-digit", minute: "2-digit" }, new Date(event.start))];
  return chrome.notifications.create(`${ALARM} ${day} ${event.id}`, {
    type: "basic", iconUrl: chrome.runtime.getURL("icons/fnq-128.png"), title: event.title,
    message: [when.filter(Boolean).join(", "), event.place].filter(Boolean).join("\n"),
  });
}

let call;
async function run() {
  const now = Date.now();
  const { calendarBell: last = now } = await chrome.storage.local.get("calendarBell");
  const events = [];
  for (let offset = 0; offset !== null;) {
    const page = await call({ op: "event_list", offset });
    events.push(...page.events);
    offset = page.next;
  }
  if (!events.some((e) => e.remind !== null)) {
    await chrome.storage.local.remove("calendarBell");
    return chrome.alarms.clear(ALARM);
  }
  const { due, when } = next(events, last, now);
  // Written down first: a reminder that comes twice is worse than one that a crash takes along.
  await chrome.storage.local.set({ calendarBell: now });
  await chrome.alarms.create(ALARM, { when });
  await Promise.all(due.map(show));
}

let running = Promise.resolve();
/** Shows what is due and sets the next alarm. */
export function look() {
  running = running.then(run).catch(async (e) => {
    console.warn("fnq:", e.code, e.message);
    await chrome.alarms.create(ALARM, { when: Date.now() + REST });
  });
  return running;
}

/** Without reminders nothing is asked for when the browser starts. */
const lookIfAny = async () => { if ("calendarBell" in await chrome.storage.local.get("calendarBell")) await look(); };

export function start(ask) {
  call = ask;
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) look(); });
  chrome.runtime.onStartup.addListener(lookIfAny);
  chrome.runtime.onInstalled.addListener(lookIfAny); // the browser drops alarms when fnq is loaded anew
  chrome.notifications.onClicked.addListener(async (id) => {
    const [kind, day] = id.split(" ");
    if (kind !== ALARM) return;
    chrome.notifications.clear(id);
    const { id: windowId } = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    await chrome.windows.update(windowId, { focused: true });
    await chrome.tabs.create({ windowId, url: chrome.runtime.getURL(`${PAGE}?day=${day}`) });
  });
}
