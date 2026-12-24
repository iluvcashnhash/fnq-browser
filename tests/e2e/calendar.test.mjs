/** The calendar in the side panel: events of fnq's own, and those of a stand-in for the calendars of the Mac. */
import assert from "node:assert/strict";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { addDays, addMonths, today } from "../../extension/lib/calendar/days.js";
import { start, until, url } from "./browser.mjs";

let b, page;
const DAY = `${addMonths(today().slice(0, 7), 2)}-10`; // far enough from the ends of a month and from today
const file = () => join(b.tmp, "mac.json");
const mac = () => JSON.parse(readFileSync(file(), "utf8"));
const put = (more) => { writeFileSync(`${file()}.test`, JSON.stringify({ ...mac(), ...more })); renameSync(`${file()}.test`, file()); };
const say = (key, ...values) => page.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values.map(String)]);
const own = async () => (await b.host(page, "event_list", { offset: 0 })).events.sort((x, y) => (x.start < y.start ? -1 : 1));
const press = async (key, inside = "body") => page.locator(inside).getByRole("button", { name: await say(key), exact: true }).click();
const field = (name) => page.locator(`#event [name=${name}]`);
const row = (text) => page.locator("#events button", { hasText: text });
const gone = () => page.locator("#event").waitFor({ state: "detached" });
const day = (d) => page.locator(`#days [data-day="${d}"]`);
const dots = (d) => day(d).locator("i").count();
const go = async (d) => { await page.goto(`${url("calendar.html")}?day=${d}`); await day(d).waitFor(); };
const event = (more) => ({ id: "m0", at: 5, calendar: "home", title: "Dentist", all_day: false, start: `${DAY}T12:00`, end: `${DAY}T13:00`, place: "", note: "Bring the card", repeats: false, can_edit: true, repeat: null, remind: "other", stamp: "7", ...more });

before(async () => {
  b = await start({ answer: () => "<!doctype html><title>Page</title>" });
  writeFileSync(file(), JSON.stringify({ denied: true, news: 0, log: [], calendars: [
    { id: "home", title: "Дом", account: "iCloud", color: "#ff0000", writable: true }, { id: "work", title: "Work", account: "Google", color: "#00ff00", writable: true },
    { id: "days", title: "Holidays", account: "Google", color: "#0000ff", writable: false }],
  events: [event(), event({ id: "m1", calendar: "work", title: "Meeting" }), event({ id: "m2", calendar: "days", title: "Feast", all_day: true, start: DAY, end: DAY, can_edit: false })] }));
  const helper = join(b.tmp, "data/calendar-helper");
  page = await b.open(url("newtab.html"));
  await b.host(page, "folder_list"); // makes the folder with the data
  writeFileSync(helper, `#!/bin/sh\nexec "${process.execPath}" "${resolve(import.meta.dirname, "calendar-mac.mjs")}" "$1" "${file()}"\n`);
  chmodSync(helper, 0o755);
});
after(() => b?.stop());

test("the new tab has a button for it under the robot, and the panel one too", async () => {
  assert.equal(await page.locator("#agents + #calendar").getAttribute("aria-label"), await say("calendar"));
  await page.evaluate(() => { chrome.sidePanel.open = async () => {}; });
  await page.locator("#calendar").click();
  const { show } = await page.evaluate(() => chrome.storage.session.get("show"));
  assert.equal(show.page, "calendar");
  await page.evaluate(() => chrome.storage.session.remove("show"));
  await page.goto(url("panel.html"));
  await page.locator("#calendar").click();
  await page.waitForURL(url("calendar.html"));
  assert.equal(await page.locator("#days [aria-selected=true]").getAttribute("data-day"), today());
  assert.deepEqual(mac().log, []); // the calendars of the Mac are left alone until they are wanted
});

test("an event is added, changed and deleted", async () => {
  await go(DAY);
  await page.locator("#free").waitFor();
  await page.locator("#new").click();
  assert.equal(await field("calendar").count(), 0);
  await field("title").fill("Exam <b>");
  await field("start_time").fill("18:00");
  await field("start_time").blur();
  assert.equal(await field("end_time").inputValue(), "19:00"); // the length stays
  await field("end_time").fill("17:00");
  await page.locator("#save").click();
  assert.equal(await field("end_time").evaluate((n) => n.validationMessage), await say("eventEndsFirst"));
  await field("start_time").fill("16:00"); // the end moves along, and the form can be sent again
  await field("start_time").blur();
  await field("start_time").fill("18:00");
  await field("start_time").blur();
  await field("end_time").fill("19:30");
  await field("place").fill("Room 7");
  await page.locator("#save").click();
  await gone();
  await row("Exam <b>").waitFor();
  assert.equal(await dots(DAY), 1);

  await row("Exam").click();
  await field("all_day").check();
  await field("end_day").fill(addDays(DAY, 2));
  await page.locator("#save").click();
  await gone();
  await until(async () => await dots(addDays(DAY, 2)) === 1, "it is on all of its days");
  const [saved] = await own();
  assert.deepEqual([saved.title, saved.all_day, saved.start, saved.end, saved.place, saved.rev], ["Exam <b>", true, DAY, addDays(DAY, 2), "Room 7", 2]);

  await row("Exam").click();
  await press("deleteEvent", "#event");
  await press("cancel", "#which");
  assert.equal((await own()).length, 1); // one click deletes nothing
  await press("deleteEvent", "#event");
  await press("deleteEvent", "#which");
  await gone();
  await until(async () => await dots(DAY) === 0, "it is gone");
  assert.deepEqual(await own(), []);
});

test("a repeat asks whether one is meant or all that follow", async () => {
  await go(DAY);
  await page.locator("#new").click();
  await field("title").fill("Lecture");
  await field("repeat").selectOption(JSON.stringify("day"));
  await field("until").fill(addDays(DAY, 4));
  await page.locator("#save").click();
  await gone();
  await until(async () => await dots(addDays(DAY, 4)) === 1 && await dots(addDays(DAY, 5)) === 0, "it repeats until the last day");

  await day(addDays(DAY, 1)).click();
  await row("Lecture").click();
  await field("title").fill("Seminar");
  await page.locator("#save").click();
  await press("onlyThis", "#which");
  await gone();
  await row("Seminar").waitFor();
  assert.equal(await row("Lecture").count(), 0);

  await day(addDays(DAY, 3)).click();
  await row("Lecture").click();
  await field("title").fill("Practice");
  await page.locator("#save").click();
  await press("cancel", "#which");
  assert.equal((await own()).length, 2); // turned back, and the form is still there
  await page.locator("#save").click();
  await press("thisAndNext", "#which");
  await gone();
  await day(addDays(DAY, 4)).click();
  await row("Practice").click();
  await press("deleteEvent", "#event");
  await press("thisAndNext", "#which");
  await gone();
  await until(async () => await dots(addDays(DAY, 4)) === 0, "the last one is gone");
  assert.deepEqual(await Promise.all([0, 1, 2, 3].map((n) => dots(addDays(DAY, n)))), [1, 1, 1, 1]);
  for (const { id, rev } of await own()) await b.host(page, "event_change", { save: [], remove: [{ id, rev }] });
  await until(async () => await dots(DAY) === 0, "the open page hears of it");
});

test("one of a repeat can go past its end, and the others stay", async () => {
  await go(DAY);
  const lesson = { title: "Lesson", all_day: false, start: `${DAY}T09:00`, end: `${DAY}T10:00`, place: "", note: "", repeat: { every: "day", until: addDays(DAY, 2) }, remind: null, skip: [] };
  await b.host(page, "event_change", { save: [{ id: null, rev: null, ...lesson }], remove: [] });
  await row("Lesson").click();
  await field("start_day").fill(addDays(DAY, 5));
  await page.locator("#save").click();
  await press("thisAndNext", "#which"); // all of them cannot begin after the end
  const wrong = await say("repeatEndsFirst");
  await until(() => field("until").evaluate((n, text) => n.validationMessage === text && document.activeElement === n, wrong), "the form says why");
  assert.equal((await own()).length, 1);
  await page.locator("#save").click();
  await press("onlyThis", "#which");
  await gone();
  assert.deepEqual((await own()).map((e) => [e.start.slice(0, 10), e.repeat?.until ?? null, e.skip]), [[DAY, addDays(DAY, 2), [DAY]], [addDays(DAY, 5), null, []]]);
  for (const { id, rev } of await own()) await b.host(page, "event_change", { save: [], remove: [{ id, rev }] });
});

test("what was changed elsewhere is not overwritten", async () => {
  await go(DAY);
  const mine = { title: "Shared", all_day: false, start: `${DAY}T09:00`, end: `${DAY}T10:00`, place: "", note: "", repeat: null, remind: null, skip: [] };
  await b.host(page, "event_change", { save: [{ id: null, rev: null, ...mine }], remove: [] });
  await row("Shared").click();
  await field("title").fill("Mine");
  const [{ id, rev }] = await own();
  await b.host(page, "event_change", { save: [{ id, rev, ...mine, title: "Theirs" }], remove: [] });
  await page.locator("#save").click();
  await page.locator(".toast.show", { hasText: await say("error_calendar_changed") }).waitFor();
  assert.equal(await field("title").inputValue(), "Mine");
  assert.equal((await own())[0].title, "Theirs");
  await press("cancel", "#event");
});

test("the keyboard moves through the days", async () => {
  await go(`${DAY.slice(0, 7)}-01`);
  await page.locator("#days [aria-selected=true]").focus();
  const at = () => page.evaluate(() => document.activeElement.dataset.day);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await at(), addDays(`${DAY.slice(0, 7)}-01`, -1));
  for (const [key, to] of [["ArrowRight", `${DAY.slice(0, 7)}-01`], ["ArrowDown", `${DAY.slice(0, 7)}-08`], ["PageDown", `${addMonths(DAY.slice(0, 7), 1)}-08`]]) {
    await page.keyboard.press(key);
    assert.equal(await at(), to, key);
  }
  await page.locator("#now").click();
  assert.equal(await page.locator("#days [aria-current=date]").getAttribute("aria-selected"), "true");
});

test("without permission own events stay and the page says what to do", async () => {
  await go(DAY);
  await page.locator("#connect-mac").click();
  await page.locator("#problem", { hasText: await say("error_calendar_denied") }).waitFor();
  assert.equal(await row("Theirs").count(), 1);
  assert.equal(await page.locator("#calendars").evaluate((d) => d.open), false);
  await press("calendarAllow", "#problem");
  put({ denied: false });
});

test("the calendars of the Mac are connected, chosen and changed", async () => {
  await press("tryAgain", "#problem");
  await page.locator("#calendars[open]").waitFor();
  assert.deepEqual(await page.locator("#calendar-list h3").allInnerTexts(), ["iCloud", "Google"]);
  await page.locator("#calendar-list").getByLabel("Work").uncheck();
  await until(() => mac().log.at(-1).hidden?.includes("work"), "the page asks without the hidden calendar");
  assert.equal(await page.evaluate(() => document.activeElement.value), "work"); // drawn anew, and the keyboard stays where it was
  await page.locator("#calendars-close").click();
  await until(async () => await row("Meeting").count() === 0 && await row("Dentist").count() === 1, "a hidden calendar goes");
  assert.deepEqual(await page.locator("#events b").allInnerTexts(), ["Feast", "Theirs", "Dentist"]);
  assert.equal(await row("Dentist").evaluate((n) => getComputedStyle(n, "::before").backgroundColor), "rgb(255, 0, 0)");

  await row("Dentist").click();
  assert.equal(await field("note").inputValue(), "Bring the card");
  await field("title").fill("Dentist, again");
  await page.locator("#save").click();
  await gone();
  await row("Dentist, again").waitFor();
  const change = mac().log.findLast((r) => r.op === "mac_save");
  assert.deepEqual([change.fields, change.stamp, change.following], [{ title: "Dentist, again" }, "7", false]); // the rest stays as it is

  await row("Feast").click();
  assert.equal(await field("title").isDisabled(), true);
  assert.equal(await page.locator("#save").count(), 0);
  await press("close", "#event");
});

test("a new event goes to the chosen calendar, and news from the Mac show up", async () => {
  await page.locator("#new").click();
  assert.deepEqual([await field("calendar").inputValue(), await field("calendar").locator("option").count()], ["home", 2]);
  await field("title").fill("Gym");
  await field("remind").selectOption("30");
  await page.locator("#save").click();
  await gone();
  await row("Gym").waitFor();
  const { calendar, fields } = mac().log.findLast((r) => r.op === "mac_save");
  assert.deepEqual([calendar, fields.remind, fields.start], ["home", 30, `${DAY}T09:00`]);
  assert.equal((await own()).length, 1);

  const { events } = mac();
  put({ events: [...events, event({ id: "m9", title: "From the phone", start: `${DAY}T20:00`, end: `${DAY}T21:00` })], news: 1 });
  await row("From the phone").waitFor();
  const linked = await b.host(page, "mac_linked", { ids: ["m9", "m1", "nobody"], hidden: ["work"] });
  assert.deepEqual(linked.events.map((e) => [e.id, e.state, e.title]), [["m9", "found", "From the phone"], ["m1", "hidden", undefined], ["nobody", "missing", undefined]]);
});

test("the form does not touch what the person has not changed", async () => {
  const address = "Apple Park\nCupertino";
  put({ events: [...mac().events, event({ id: "m10", title: "Visit", place: address, note: "one\r\ntwo ", guests: true }),
    event({ id: "m11", title: "Course", repeats: true, repeat: { every: "week", until: null } }), event({ id: "m12", title: "Long", note: "x", cut: ["note"] })], news: 2 });
  const last = (op) => mac().log.findLast((r) => r.op === op);
  const saves = () => mac().log.filter((r) => r.op === "mac_save").length;
  const count = saves();
  await row("Visit").click();
  assert.equal(await field("place").inputValue(), address);
  assert.equal(await page.locator("#event", { hasText: await say("eventGuests") }).count(), 1);
  await page.locator("#save").click();
  await gone();
  assert.equal(saves(), count); // nothing changed, nothing sent
  await row("Visit").click();
  await field("title").fill("Visit, later");
  await page.locator("#save").click();
  await gone();
  assert.deepEqual(last("mac_save").fields, { title: "Visit, later" });
  assert.equal(mac().events.find((e) => e.id === "m10").place, address);

  await row("Long").click();
  assert.deepEqual([await field("note").getAttribute("readonly"), await field("place").getAttribute("readonly")], ["", null]);
  await press("cancel", "#event");

  await row("Course").click();
  await field("start_time").fill("14:00");
  await page.locator("#save").click();
  await press("thisAndNext", "#which");
  await gone();
  assert.deepEqual([last("mac_save").following, last("mac_save").fields], [true, { all_day: false, start: `${DAY}T14:00`, end: `${DAY}T15:00` }]);
});

test("an event of the Mac that was changed elsewhere stays, and deleting asks first", async () => {
  await row("Visit, later").click();
  await page.locator("#event").waitFor(); // until then the stand-in may still write what it was asked
  put({ events: mac().events.map((e) => (e.id === "m10" ? { ...e, stamp: "new" } : e)) });
  await press("deleteEvent", "#event");
  assert.equal(await page.locator("#which", { hasText: await say("deleteEventMac", "Дом") }).count(), 1);
  await press("deleteEvent", "#which");
  await page.locator(".toast.show", { hasText: await say("error_calendar_changed") }).waitFor();
  assert.equal(mac().events.some((e) => e.id === "m10"), true);
  await press("cancel", "#event");
  await row("Visit, later").click();
  await press("deleteEvent", "#event");
  await press("deleteEvent", "#which");
  await gone();
  await until(async () => await row("Visit, later").count() === 0, "it is gone");
  await row("Course").click();
  await press("deleteEvent", "#event");
  await press("onlyThis", "#which");
  await gone();
  assert.deepEqual(mac().log.filter((r) => r.op === "mac_remove").map((r) => [r.id, r.following]), [["m10", false], ["m10", false], ["m11", false]]);
});

test("a helper that dies is reported and started again", async () => {
  put({ crash: true });
  await page.reload();
  await page.locator("#problem", { hasText: await say("error_calendar_stopped") }).waitFor();
  assert.equal(await row("Theirs").count(), 1);
  put({ crash: false });
  await press("tryAgain", "#problem");
  await row("Dentist, again").waitFor();
});

test("disconnecting takes them out of fnq and deletes nothing", async () => {
  const before = mac().events;
  await page.locator("#calendars-open").click();
  await page.locator("#disconnect").click();
  await until(async () => await page.locator("#events b").count() === 1, "only the own event is left");
  assert.equal(await page.locator("#connect").isVisible(), true);
  assert.deepEqual(mac().events, before);
});
