import { attempt, el, explain, host, offerUpdate, onEvent, send, t, toast, translate } from "./lib/ui.js";
import { confirmThat } from "./lib/dialog.js";
import { openMenu } from "./lib/menu.js";
import { KINDS as STOPS } from "./lib/blocked.js";
import { firstWeekday, noon, today } from "./lib/calendar/days.js";
import { bars, columns } from "./lib/stats/chart.js";
import { answers, csv, goalLines, goals, KINDS, passed, periodOf, screenAverage, screenChange, step, stopped, streak, sum } from "./lib/stats/sums.js";

const $ = (s) => document.querySelector(s);
const language = chrome.i18n.getUILanguage();
const first = firstWeekday(language);
const inWords = (options) => { const f = new Intl.DateTimeFormat(language, options); return (day) => f.format(noon(day)); };
const fullDay = inWords({ weekday: "short", day: "numeric", month: "long" });
const dayAndYear = inWords({ day: "numeric", month: "long", year: "numeric" });
const shortWeekday = inWords({ weekday: "short" });
const shortMonth = inWords({ month: "short" });
const monthAlone = inWords({ month: "long" });
const weekFormat = new Intl.DateTimeFormat(language, { day: "numeric", month: "short" });
const number = new Intl.NumberFormat(language);
const brief = new Intl.NumberFormat(language, { notation: "compact" });
const percent = new Intl.NumberFormat(language, { style: "percent" });
const signed = new Intl.NumberFormat(language, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 });
const MOST_BOOKS = 8;
const LABELLED = new Set([1, 5, 10, 15, 20, 25, 30]);

/** Without the "г." that Russian puts after a year. */
const monthOf = (day) => `${monthAlone(day)} ${day.slice(0, 4)}`;
function time(seconds) {
  const all = Math.floor(seconds / 60);
  if (all < 60) return t("minutes", all);
  return all % 60 ? t("statsHoursMinutes", number.format(Math.floor(all / 60)), all % 60) : t("statsHours", number.format(all / 60));
}

const kept = (await chrome.storage.local.get("statsPeriod")).statsPeriod;
const place = { kind: KINDS.includes(kept) ? kept : "week", day: today() };
let days = [];
let books = {};

/* ---------- loading ---------- */

let asking = 0;
async function load() {
  const mine = ++asking;
  try {
    await send({ action: "stats_hand" }); // what was counted until now
    const found = [];
    for (let offset = 0; offset !== null;) {
      const page = await host("stat_list", { offset });
      found.push(...page.days);
      offset = page.next;
    }
    const titles = await host("stat_books");
    if (mine !== asking) return;
    [days, books] = [found, titles.books];
    $("#problem").hidden = true;
    $("#all").hidden = false;
    draw();
  } catch (e) {
    if (mine !== asking) return;
    console.warn("fnq:", e.code, e.message);
    // Right after an update the worker or the local part can be older than this page.
    const old = /unknown (variant|field)|no answer/.test(e.message);
    if (old) offerUpdate();
    $("#problem").replaceChildren(old ? t("statsOld") : explain(e));
    $("#problem").hidden = false;
  }
}

/* ---------- drawing ---------- */

const nameOf = ({ kind, day }, { from, until }) => ({
  week: () => weekFormat.formatRange(noon(from), noon(until)), month: () => monthOf(day), year: () => day.slice(0, 4), all: () => t("stats_all"),
})[kind]();
const partName = (unit, part) => ({ day: () => fullDay(part.from), month: () => monthOf(part.from), year: () => part.key })[unit]();
function partLabel(unit, part, period) {
  if (unit === "year") return part.key;
  if (unit === "month") return place.kind === "year" ? shortMonth(part.from).replace(".", "") : part.key.endsWith("-01") || part === period.parts[0] ? part.key.slice(0, 4) : "";
  if (period.parts.length === 7) return shortWeekday(part.from);
  const day = Number(part.from.slice(8));
  return LABELLED.has(day) ? String(day) : "";
}
const go = (kind, day) => { Object.assign(place, { kind, day }); chrome.storage.local.set({ statsPeriod: kind }); draw(); };

const block = (id, title, note, ...inside) => el("section", { id }, el("header", {}, el("h2", {}, title), note ? el("p", {}, note) : null), ...inside);
const fact = (name, value, note = "") => el("div", {}, el("dt", {}, name), el("dd", {}, value), note ? el("small", {}, note) : null);
const nothing = () => el("p", { class: "muted" }, t("statsNothing"));

function draw() {
  const now = today();
  const period = periodOf(place.kind, place.day, { first, days, today: now });
  const { from, until, unit } = period;
  const total = sum(days, from, until);
  const parts = period.parts.map((part) => ({
    ...part, sums: sum(days, part.from, part.until), name: partName(unit, part), label: partLabel(unit, part, period),
    open: unit === "day" ? null : () => go(unit === "month" ? "month" : "year", part.from),
  }));
  $("#kinds").replaceChildren(...KINDS.map((kind) => el("button", { type: "button", data: { kind }, "aria-pressed": kind === place.kind, onclick: () => { go(kind, place.day > now ? now : place.day); $(`#kinds [data-kind=${kind}]`).focus(); } }, t(`stats_${kind}`))));
  $("#name").textContent = nameOf(place, period);
  $("#before").hidden = $("#after").hidden = place.kind === "all";
  $("#before").disabled = !days.length || days[0].day >= from;
  $("#after").disabled = until >= now;

  const row = streak(days, now);
  const goal = goals(days, from, until, now);
  const over = passed(days, from, until, now);
  $("#all").replaceChildren(
    el("dl", { id: "facts" },
      fact(t("statsRead"), time(total.read)),
      fact(t("statsAverage"), time(over ? total.read / over : 0)),
      goal.of ? fact(t("statsGoal"), t("statsOf", goal.done, goal.of), t("statsGoalDays")) : null,
      fact(t("statsStreak"), number.format(row.now), t("statsBest", row.best)),
      days.some((d) => d.screen) ? fact(t("statsScreen"), time(total.screen), t("statsInBrowser", time(total.browser))) : null),
    ...[drawReading(parts, period, total), drawScreen(parts, period, total)].filter(Boolean),
    el("div", { class: "pair" }, ...[drawBooks(total), drawBlocked(total)].filter(Boolean)),
    ...[drawCards(parts, total), drawTable(parts, unit)].filter(Boolean));
}

function drawReading(parts, { unit, from }, total) {
  const most = Math.max(...parts.map((p) => p.sums.read));
  const lines = unit === "day" ? goalLines(days, from, parts).map(({ goal, at, to }) => ({ at, to, value: goal * 60, name: t("statsGoalLine", goal) })) : [];
  const each = Math.max(most, ...lines.map((l) => l.value)) > 7200 ? 3600 : 60;
  return block("reading", t("statsReading"), null, total.read ? columns({
    title: t("statsReading"), each, show: time, axis: (n) => t(each === 3600 ? "statsHours" : "minutes", number.format(n / each)),
    lines,
    parts: parts.map((p) => ({ ...p, value: p.sums.read, more: unit === "day" && p.sums.goal ? [t("statsGoalLine", p.sums.goal)] : [] })),
  }) : nothing());
}

/** Time at the computer, and the browser's part of it. */
function drawScreen(parts, { from, until }, total) {
  if (!days.some((d) => d.screen)) return null;
  if (!total.screen) return block("screen", t("statsScreen"), null, nothing());
  const at = { first, days, today: today() };
  const change = screenChange(place.kind, place.day, at);
  const note = [t("statsScreenAverage", time(screenAverage(days, from, until, at.today))), ...(change === null ? [] : [t(`statsScreenThan_${place.kind}`, signed.format(change))])];
  const each = Math.max(...parts.map((p) => p.sums.screen)) > 7200 ? 3600 : 60;
  return block("screen", t("statsScreen"), note.join(" · "), columns({
    title: t("statsScreen"), each, show: time, axis: (n) => t(each === 3600 ? "statsHours" : "minutes", number.format(n / each)),
    legend: [t("statsBrowser"), t("statsOtherPrograms")],
    parts: parts.map((p) => ({ ...p, value: p.sums.screen, inner: p.sums.browser, more: p.sums.screen ? [t("statsInBrowser", time(p.sums.browser))] : [] })),
  }));
}

function drawBooks(total) {
  const list = Object.entries(total.books).map(([id, value]) => ({ name: books[id] ?? t("statsBookGone"), value })).sort((a, b) => b.value - a.value);
  const rest = list.splice(MOST_BOOKS);
  if (rest.length) list.push({ name: t("statsMoreBooks", rest.length), value: rest.reduce((a, r) => a + r.value, 0) });
  // Before there was a count for each book, and seconds are rounded.
  const apart = total.read - list.reduce((a, r) => a + r.value, 0);
  if (apart >= 60) list.push({ name: t("statsNoBook"), value: apart });
  return list.length ? block("by-book", t("statsBooks"), null, bars(list, time)) : null;
}

function drawBlocked(total) {
  if (!days.some(stopped)) return null;
  const count = stopped(total);
  return block("stopped", t("statsBlocked"), count ? number.format(count) : null, count
    ? bars(STOPS.map((kind) => ({ name: t(`blocked_${kind}`), title: t(`blockedHow_${kind}`), value: total.blocked[kind] ?? 0 })), number.format) : nothing());
}

function drawCards(parts, total) {
  if (!days.some((d) => answers(d).count)) return null;
  const { count, repeated, learned, right } = answers(total);
  if (!count) return block("cards", t("statsCards"), null, nothing());
  const share = (sums) => { const a = answers(sums); return a.count ? [t("statsRight", percent.format(a.right / a.count))] : []; };
  return block("cards", t("statsCards"), [t("statsRight", percent.format(right / count)), t("statsRepeated", number.format(repeated)), t("statsLearned", number.format(learned))].join(" · "),
    columns({ title: t("statsCards"), show: (n) => t("statsAnswers", number.format(n)), axis: brief.format, parts: parts.map((p) => ({ ...p, value: answers(p.sums).count, more: share(p.sums) })) }));
}

function drawTable(parts, unit) {
  const rows = parts.filter(({ sums }) => sums.read || sums.screen || answers(sums).count || stopped(sums));
  if (!rows.length) return null;
  const head = [t(`statsUnit_${unit}`), t("statsReading"), ...(unit === "day" ? [t("statsGoal")] : []), t("statsScreen"), t("statsBrowser"), t("statsCards"), t("statsRightShort"), t("statsBlocked")];
  return el("details", { id: "table", open: $("#table")?.open ?? false }, el("summary", {}, t("statsTable")), el("div", { class: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...head.map((text) => el("th", { scope: "col" }, text)))),
    el("tbody", {}, ...rows.map(({ name, sums }) => {
      const a = answers(sums);
      return el("tr", {}, ...[name, time(sums.read), ...(unit === "day" ? [sums.goal ? t("minutes", sums.goal) : "–"] : []), time(sums.screen), time(sums.browser), number.format(a.count), a.count ? percent.format(a.right / a.count) : "–", number.format(stopped(sums))].map((text) => el("td", {}, text)));
    })))));
}

/* ---------- what can be done ---------- */

$("#home").addEventListener("click", () => location.assign("newtab.html"));
$("#before").addEventListener("click", () => go(place.kind, step(place.kind, place.day, -1)));
$("#after").addEventListener("click", () => { const day = step(place.kind, place.day, 1); go(place.kind, day > today() ? today() : day); });
$("#save").addEventListener("click", attempt(async () => {
  if (!days.length) return toast(t("statsNothing"));
  const minutes = t("statsInMinutes");
  const text = csv(days, books, {
    day: t("statsUnit_day"), read: `${t("statsReading")}, ${minutes}`, goal: `${t("statsGoal")}, ${minutes}`, screen: `${t("statsScreen")}, ${minutes}`, browser: `${t("statsScreen")}: ${t("statsBrowser")}, ${minutes}`, minutes, book: t("statsBookGone"),
    cards: ["Again", "Hard", "Good", "Easy"].map((g) => `${t("statsCards")}: ${t(`stats${g}`)}`), learn: [t("statsLearnWrong"), t("statsLearnRight")],
    blocked: Object.fromEntries(STOPS.map((kind) => [kind, `${t("statsBlocked")}: ${t(`blocked_${kind}`)}`])),
  });
  const href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  el("a", { href, download: `fnq ${t("stats")} ${today()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}));
$("#more").addEventListener("click", (e) => {
  const period = periodOf(place.kind, place.day, { first, days, today: today() });
  const name = nameOf(place, period);
  const remove = (title, text, range) => () => confirmThat({ title, text, ok: t("statsDelete"), run: async () => { await send({ action: "stats_clear", ...range }); toast(t("statsDeleted")); } });
  openMenu(e.currentTarget, [
    ...(place.kind === "all" ? [] : [{ label: t("statsDeletePeriod", name), icon: "trash", run: remove(t("statsDeletePeriod", name), t("statsDeletePeriodNote"), { from: period.from, until: period.until }) }]),
    { label: t("statsDeleteAll"), icon: "trash", danger: true, run: remove(t("statsDeleteAll"), t("statsDeleteAllNote"), {}) },
  ]);
});

onEvent((event) => { if (event === "stats") load(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
translate();
await load();
if (days.length) $("#about").textContent = `${t("statsSince", dayAndYear(days[0].day).replace(/\sг\.$/, ""))} ${t("statsAbout")}`;
