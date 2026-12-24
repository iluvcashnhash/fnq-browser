/** Choosing the day of a task, and naming it. */
import { el, t } from "./ui.js";
import { showDialog } from "./dialog.js";
import { openMenu } from "./menu.js";
import { addDays, noon, today, weekday } from "./calendar/days.js";

const language = chrome.i18n.getUILanguage();
const inWords = (options) => { const f = new Intl.DateTimeFormat(language, options); return (day) => f.format(noon(day)); };
const short = inWords({ day: "numeric", month: "short" });
const shortWithYear = inWords({ day: "numeric", month: "short", year: "numeric" });
const long = inWords({ weekday: "long", day: "numeric", month: "long" });
const longWithYear = inWords({ day: "numeric", month: "long", year: "numeric" });
const near = (day) => ({ [addDays(today(), -1)]: "yesterday", [today()]: "today", [addDays(today(), 1)]: "tomorrow" })[day];
const sameYear = (day) => day.slice(0, 4) === today().slice(0, 4);

/** "tomorrow", or "Dec 27". */
export const briefDay = (day) => (near(day) ? t(near(day)).toLocaleLowerCase(language) : (sameYear(day) ? short : shortWithYear)(day));
export const nameDay = (day) => (near(day) ? t(near(day)) : (sameYear(day) || day < addDays(today(), 180) ? long : longWithYear)(day));

/** The next one of these days of the week after tomorrow, so that no day is offered twice. */
const coming = (wanted) => { let day = addDays(today(), 2); while (weekday(day) !== wanted) day = addDays(day, 1); return day; };

/** Asks for a day at `button`. `pick` gets it, or null for none. */
export function askDay(button, now, pick) {
  const offer = (label, day) => ({ label, icon: "calendar", hint: short(day), run: () => pick(day) });
  openMenu(button, [
    ...(now === today() ? [] : [offer(t("today"), today())]),
    ...(near(now) === "tomorrow" ? [] : [offer(t("tomorrow"), addDays(today(), 1))]),
    ...[["taskSaturday", 6], ["taskMonday", 1]].map(([name, wanted]) => [coming(wanted), t(name)]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, name]) => offer(name, day)),
    { label: t("taskOtherDay"), icon: "calendar", run: () => otherDay(now, pick) },
    ...(now ? [null, { label: t("taskNoDay"), icon: "close", run: () => pick(null) }] : []),
  ]);
}

function otherDay(now, pick) {
  const field = el("input", { type: "date", required: true, min: today(), max: "9999-12-31", value: now > today() ? now : addDays(today(), 1), "aria-label": t("taskDay") });
  const dialog = el("dialog", { id: "task-day" }, el("h2", {}, t("taskDay")), el("form", { onsubmit: (e) => { e.preventDefault(); dialog.close(); pick(field.value); } }, field,
    el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main" }, t("done")))));
  showDialog(dialog);
  field.focus();
}
