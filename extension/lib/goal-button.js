/** The reading time of today, next to the shelf's button. It is there only for those who want it. */
import { attempt, el, icon, t } from "./ui.js";
import { showDialog } from "./dialog.js";
import { dayOf, FIRST_GOAL, goal, lastDays, readDays, setGoal } from "./goal.js";

const button = document.querySelector("#goal");
const RING = 2 * Math.PI * 9;
const whole = (seconds) => Math.floor((seconds ?? 0) / 60);

function ring(share) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ring");
  for (const part of [1, share]) {
    const circle = document.createElementNS(NS, "circle");
    for (const [name, value] of Object.entries({ cx: 12, cy: 12, r: 9, "stroke-dasharray": `${part * RING} ${RING}` })) circle.setAttribute(name, value);
    svg.append(circle);
  }
  return svg;
}

async function draw() {
  const [wanted, days] = await Promise.all([goal(), readDays()]);
  button.hidden = !wanted;
  if (!wanted) return;
  const read = whole(days[dayOf()]);
  const done = read >= wanted.minutes;
  button.classList.toggle("done", done);
  button.replaceChildren(done ? icon("check") : ring(read / wanted.minutes), el("span", {}, t("goalState", read, wanted.minutes)));
  button.title = done ? t("goalDone") : t("goalLeft", wanted.minutes - read);
  button.setAttribute("aria-label", `${t("goalTitle")}: ${t("goalState", read, wanted.minutes)}. ${button.title}`);
}

export const askGoal = attempt(async () => {
  const [wanted, days] = await Promise.all([goal(), readDays()]);
  const most = Math.max(wanted?.minutes ?? FIRST_GOAL, ...lastDays(7).map((d) => whole(days[d])), 1);
  const field = el("input", { type: "number", name: "minutes", min: 1, max: 1440, step: 1, required: true, value: String(wanted?.minutes ?? FIRST_GOAL), "aria-label": t("goalMinutes") });
  const dialog = el("dialog", { id: "goal-dialog" }, el("h2", {}, t("goalTitle")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    await setGoal(field.valueAsNumber);
    dialog.close();
  }) },
  el("label", { class: "minutes" }, field, el("span", {}, t("goalMinutes"))),
  el("p", { class: "muted" }, t("goalAbout")),
  el("div", { class: "week" }, ...lastDays(7).map((d) => {
    const [y, m, n] = d.split("-").map(Number);
    const read = whole(days[d]);
    const bar = el("i", { class: wanted && read >= wanted.minutes ? "done" : "" });
    bar.style.height = `${Math.round((read / most) * 100)}%`;
    return el("div", { title: t("minutes", read) }, el("span", {}, bar), el("small", {}, new Date(y, m - 1, n).toLocaleDateString(chrome.i18n.getUILanguage(), { weekday: "short" })));
  })),
  el("button", { type: "button", class: "button", id: "goal-stats", onclick: () => location.assign("stats.html") }, icon("stats"), t("statsOpen")),
  el("div", { class: "row end" },
    wanted ? el("button", { type: "button", class: "button danger", id: "goal-off", onclick: attempt(async () => { await setGoal(null); dialog.close(); }) }, t("goalOff")) : null,
    el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")),
    el("button", { class: "button main", id: "save" }, t(wanted ? "save" : "goalOn")))));
  showDialog(dialog);
  field.select();
});

button.addEventListener("click", askGoal);
chrome.storage.local.onChanged.addListener((changes) => { if (changes.readGoal || changes.readTime) draw(); });
// At midnight a new day begins without any change.
document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
setInterval(draw, 60_000);
draw();
