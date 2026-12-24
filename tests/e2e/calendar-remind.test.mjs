/** Reminders of own events, on a clock that stands still, with stand-ins for the browser. */
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

let data, alarms, shown, events, broken;
const on = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); } });
globalThis.chrome = {
  i18n: { getUILanguage: () => "en-GB", getMessage: (key) => key },
  runtime: { getURL: (path) => `x://${path}`, onStartup: on(), onInstalled: on() },
  storage: { local: { get: async (k) => (k in data ? { [k]: data[k] } : {}), set: async (more) => { Object.assign(data, more); }, remove: async (k) => { delete data[k]; } } },
  alarms: { onAlarm: on(), create: async (name, { when }) => { alarms[name] = when; }, clear: async (name) => { delete alarms[name]; } },
  notifications: { onClicked: on(), create: async (id, options) => { shown.push([options.title, options.message]); } },
};
const { look, start } = await import("../../extension/lib/calendar/remind.js");
const call = async () => { if (broken) throw Object.assign(new Error("no"), { code: "host_stopped" }); return { events, next: null }; };
start(call);

const at = (time) => new Date(time).getTime();
const event = (more) => ({ id: "a", rev: 1, title: "Exam", all_day: false, start: "2026-12-23T18:00", end: "2026-12-23T19:00", place: "", note: "", repeat: null, remind: 10, skip: [], ...more });
beforeEach(() => {
  data = {}; alarms = {}; shown = []; events = []; broken = false;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: at("2026-12-23T12:00") });
  mock.method(console, "warn", () => {});
});
const go = (time) => { mock.timers.setTime(at(time)); return look(); };
const HALF = 30 * 60_000; // the longest sleep

test("one alarm waits for the next reminder, and it comes once", async () => {
  events = [event({ place: "Room 7" }), event({ id: "b", title: "Later", start: "2026-12-24T09:00", end: "2026-12-24T10:00", remind: 60 })];
  await look();
  assert.deepEqual([alarms.calendar, shown], [Date.now() + HALF, []]);
  await go("2026-12-23T17:30");
  assert.deepEqual([alarms.calendar, shown], [at("2026-12-23T17:50"), []]);
  await go("2026-12-23T17:50");
  assert.deepEqual(shown, [["Exam", "18:00\nRoom 7"]]);
  await look();
  assert.equal(shown.length, 1);
});

test("a repeat reminds each time, and a whole day at nine", async () => {
  events = [event({ repeat: { every: "day", until: null }, skip: ["2026-12-24"] }), event({ id: "b", title: "Holiday", all_day: true, start: "2026-12-31", end: "2027-01-01", remind: 1440 })];
  await go("2026-12-24T17:45");
  assert.equal(alarms.calendar, Date.now() + HALF); // that day is left out
  await go("2026-12-25T17:45");
  assert.equal(alarms.calendar, at("2026-12-25T17:50"));
  await go("2026-12-30T08:59");
  assert.equal(alarms.calendar, at("2026-12-30T09:00"));
  shown = [];
  await go("2026-12-30T09:00");
  assert.deepEqual(shown, [["Holiday", "Thursday 31 December, allDay"]]);
});

test("what was missed comes later, unless the event is over", async () => {
  events = [event(), event({ id: "b", title: "Lunch", start: "2026-12-23T13:00", end: "2026-12-23T14:00" }), event({ id: "c", title: "Call", start: "2026-12-23T18:00", end: "2026-12-23T18:00", remind: 0 })];
  await look();
  await go("2026-12-23T18:05");
  assert.deepEqual(shown.map(([title]) => title), ["Exam", "Call"]);
});

test("without reminders nothing waits and the start of the browser asks nothing", async () => {
  events = [event()];
  await look();
  events = [event({ remind: null })];
  await look();
  assert.deepEqual([alarms, data], [{}, {}]);
  broken = true;
  for (const fn of chrome.runtime.onStartup.listeners) await fn();
  assert.deepEqual(alarms, {});
  await look(); // the host does not answer
  assert.equal(alarms.calendar, Date.now() + HALF);
});

test("a Mac that travels reminds by the clock of the new place", async () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "Europe/Berlin";
    events = [event()];
    await go("2026-12-23T09:00");
    process.env.TZ = "Asia/Tokyo"; // where it is 17:30 when it wakes
    mock.timers.setTime(alarms.calendar);
    await look();
    assert.equal(alarms.calendar, at("2026-12-23T17:50"));
    await go("2026-12-23T17:50");
    assert.equal(shown.length, 1);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test("an hour before is an hour, also in the night when the clocks change", async () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "Europe/Berlin";
    events = [event({ start: "2027-03-28T03:30", end: "2027-03-28T04:00", remind: 60 })];
    await go("2027-03-28T01:15");
    assert.equal(alarms.calendar, at("2027-03-28T03:30") - 60 * 60_000);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
