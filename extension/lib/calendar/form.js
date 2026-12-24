/** The form for one event, and the question what a change of a repeat is meant for. */
import { attempt, el, icon, t } from "../ui.js";
import { showDialog } from "../dialog.js";
import { addDays, addMinutes, between, dayOf, minutes } from "./days.js";
import * as source from "./source.js";

const REPEATS = [null, "day", "week", "month", "year"];
/** Minutes before the start, and for whole days before nine in the morning. */
const TIMED = [null, 0, 5, 10, 15, 30, 60, 120, 1440, 10_080];
const WHOLE = [null, 0, 1440, 2880, 10_080];
const HOUR = 60;

function inWords(remind, whole) {
  if (remind === null) return t("remindNever");
  if (remind === "other") return t("remindOther");
  const span = (n, unit) => new Intl.NumberFormat(chrome.i18n.getUILanguage(), { style: "unit", unit, unitDisplay: "long" }).format(n);
  const text = remind % 1440 === 0 && remind ? span(remind / 1440, "day") : remind % 60 === 0 && remind ? span(remind / 60, "hour") : span(remind, "minute");
  if (whole) return remind ? t("remindDaysBefore", text) : t("remindSameDay");
  return remind ? t("remindBefore", text) : t("remindStart");
}

/** Asks which one is meant. Answers nothing when the person turns back. */
const choose = (title, about, list, danger = false) => new Promise((done) => {
  const button = ([label, answer]) => el("button", { type: "button", class: `button${danger ? " danger" : ""}`, onclick: () => { done(answer); dialog.close(); } }, t(label));
  const dialog = el("dialog", { id: "which", onclose: () => done(undefined) }, el("h2", {}, title), el("div", { class: "stack" }, about ? el("p", { class: "muted" }, about) : null,
    ...list.map(button), el("button", { type: "button", class: "button", autofocus: danger, onclick: () => dialog.close() }, t("cancel"))));
  showDialog(dialog);
});
const EITHER = [["onlyThis", false], ["thisAndNext", true]];

/** Deletes after a question. Answers whether it is gone. */
async function removeItem(item) {
  const about = item.own ? null : t("deleteEventMac", item.from ?? "");
  const following = item.repeats ? await choose(t("deleteWhich"), about, EITHER, true)
    : await choose(t("deleteEventTitle", item.title || t("eventUntitled")), about, [["deleteEvent", false]], true);
  if (following === undefined) return false;
  await source.remove(item, following);
  return true;
}

/**
 * `item` is an event with all its details, or a new one without an id. `calendars` are those of the Mac that take new events.
 * `done` hears the day of what was saved.
 */
export function openForm({ item, calendars = [], chosen = null, done }) {
  const fresh = !item.id;
  const locked = !fresh && !item.can_edit;
  const whole = item.all_day;
  const other = item.repeat?.every === "other";
  const field = (label, ...inside) => el("label", {}, t(label), ...inside);
  const time = (value, back) => el("input", { type: "time", required: true, value: value.slice(11) || back });
  const day = (value) => el("input", { type: "date", required: true, min: "1900-01-01", max: "2999-12-31", value: dayOf(value) });
  const choice = (list, now, words) => el("select", {}, ...list.map((v) => el("option", { value: JSON.stringify(v), selected: v === now }, words(v))));

  const title = el("input", { name: "title", required: true, maxLength: 300, autocomplete: "off", value: item.title, placeholder: t("eventTitle"), "aria-label": t("eventTitle") });
  const days = el("input", { type: "checkbox", name: "all_day", checked: whole });
  const [startDay, startTime] = [day(item.start), time(item.start, "09:00")];
  const [endDay, endTime] = [day(item.end), time(item.end, "10:00")];
  startDay.name = "start_day"; startTime.name = "start_time"; endDay.name = "end_day"; endTime.name = "end_time";
  startTime.ariaLabel = `${t("eventStart")}, ${t("eventTime")}`; endTime.ariaLabel = `${t("eventEnd")}, ${t("eventTime")}`;
  const calendar = el("select", { name: "calendar" }, el("option", { value: "" }, t("calendarOwn")), ...calendars.map((c) => el("option", { value: c.id, selected: c.id === chosen }, c.title)));
  const repeat = choice(other ? ["other"] : REPEATS, item.repeat?.every ?? null, (v) => t(v ? `repeat_${v}` : "repeatNever"));
  repeat.name = "repeat"; repeat.disabled = other;
  const until = el("input", { type: "date", name: "until", max: "2999-12-31", value: item.repeat?.until ?? "" });
  const untilField = field("repeatUntil", until);
  const remind = el("select", { name: "remind" });
  // Places from Apple have an address on lines of its own, which a field of one line would drop.
  const place = el(/[\r\n]/.test(item.place) ? "textarea" : "input", { name: "place", maxLength: 1000, autocomplete: "off", value: item.place });
  const note = el("textarea", { name: "note", rows: 3, maxLength: 20_000, value: item.note });
  for (const input of [title, place, note]) input.readOnly = Boolean(item.cut?.includes(input.name)); // only a part of it is here

  let bell = item.remind;
  function drawRemind() {
    const list = [...(days.checked ? WHOLE : TIMED)];
    if (!list.includes(bell)) list.push(bell);
    if (item.remind === "other" && !list.includes("other")) list.push("other");
    remind.replaceChildren(...list.map((v) => el("option", { value: JSON.stringify(v), selected: v === bell }, inWords(v, days.checked))));
  }
  remind.addEventListener("change", () => { bell = JSON.parse(remind.value); });
  function follow() {
    startTime.hidden = endTime.hidden = days.checked;
    startTime.disabled = endTime.disabled = days.checked;
    untilField.hidden = until.disabled = !JSON.parse(repeat.value) || other;
    if (startDay.value) endDay.min = startDay.value;
  }
  const times = () => (days.checked ? [startDay.value, endDay.value] : [`${startDay.value}T${startTime.value}`, `${endDay.value}T${endTime.value}`]);
  let [start, end] = times();
  /** The end moves along with the start, so the event keeps its length. */
  function shift() {
    if (!startDay.value || (!days.checked && !startTime.value)) return;
    const [now] = times();
    if (days.checked) endDay.value = addDays(now, Math.max(0, between(dayOf(start), dayOf(end))));
    else {
      const next = addMinutes(now, Math.max(0, start.length === end.length && start.length === 16 ? minutes(start, end) : HOUR));
      [endDay.value, endTime.value] = [dayOf(next), next.slice(11)];
    }
    [start, end] = times();
    follow();
  }
  startDay.addEventListener("change", shift);
  startTime.addEventListener("change", shift);
  for (const input of [endDay, endTime]) input.addEventListener("change", () => { if (endDay.value && (days.checked || endTime.value)) [start, end] = times(); });
  days.addEventListener("change", () => { bell = bell === "other" ? bell : null; drawRemind(); follow(); [start, end] = times(); if (end < start) { endDay.value = startDay.value; shift(); } });
  repeat.addEventListener("change", follow);

  function typed() {
    const every = JSON.parse(repeat.value);
    const [from, to] = times();
    return {
      title: title.value.trim(), all_day: days.checked, start: from, end: to, place: place.value.trim(), note: note.value,
      repeat: other ? item.repeat : every && { every, until: until.value || null }, remind: bell,
    };
  }
  /** Says what is wrong with a field. The next try begins without these words, or the form could not be sent any more. */
  function complain(input, key) {
    input.setCustomValidity(t(key));
    input.reportValidity();
  }
  const forget = () => [until, endDay, endTime].forEach((input) => input.setCustomValidity(""));
  /** A repeat that ends before it begins would be nowhere. */
  function endsFirst({ start: from, repeat: rule }) {
    if (!rule?.until || rule.until >= dayOf(from)) return false;
    complain(until, "repeatEndsFirst");
    return true;
  }
  let before; // what the fields made of the event, because they change some texts on their own
  async function save() {
    const now = typed();
    if (!now.title) { title.value = ""; return title.reportValidity(); }
    if (now.end < now.start) return complain(days.checked ? endDay : endTime, "eventEndsFirst");
    if (fresh) {
      if (endsFirst(now)) return;
      const at = calendar.value || null;
      await source.create(now, at);
      if (calendars.length) await source.setSettings({ last: at });
    } else {
      const fields = source.changes(before, now);
      if (Object.keys(fields).length) {
        // Another rule can only be meant for more than this one.
        const following = !item.repeats ? false : "repeat" in fields ? true : await choose(t("changeWhich"), null, EITHER);
        if (following === undefined) return;
        if ((following || "repeat" in fields) && endsFirst(now)) return;
        await source.change(item, fields, following);
      }
    }
    dialog.close();
    done(dayOf(now.start));
  }

  let busy = false;
  const once = (work) => attempt(async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try { await work(); } finally { busy = false; }
  });
  const dialog = el("dialog", { id: "event" }, el("h2", {}, t(fresh ? "newEvent" : "event")), el("form", { onsubmit: once(save) },
    locked ? el("p", { class: "muted" }, t("eventLocked", item.from ?? "")) : item.guests ? el("p", { class: "muted" }, t("eventGuests")) : null,
    el("fieldset", { disabled: locked }, title,
      el("label", { class: "check" }, days, t("allDay")),
      el("div", { class: "when" }, field("eventStart", startDay), startTime, field("eventEnd", endDay), endTime),
      fresh && calendars.length ? field("calendar", calendar) : null,
      el("div", { class: "pair" }, field("eventRepeat", repeat), untilField),
      field("eventRemind", remind), field("eventPlace", place), field("eventNote", note)),
    el("div", { class: "row end" },
      fresh || locked ? null : el("button", { type: "button", class: "square danger first", title: t("deleteEvent"), "aria-label": t("deleteEvent"), onclick: once(async () => { if (await removeItem(item)) { dialog.close(); done(null); } }) }, icon("trash")),
      el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t(locked ? "close" : "cancel")),
      locked ? null : el("button", { class: "button main", id: "save", onclick: forget }, t("save")))));
  drawRemind();
  follow();
  before = typed();
  showDialog(dialog);
  if (fresh) title.focus();
}
