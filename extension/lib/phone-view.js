/** Phones in the settings of fnq: the code that connects one, what an exchange has done, and the question before much goes. */
import { time } from "./backup-view.js";
import { confirmThat } from "./dialog.js";
import { attempt, el, host, icon, onEvent, t, toast } from "./ui.js";
import { message } from "./system.js";

const root = el("section", { data: { part: "phone" } });
const step = document.querySelector("#phone-step");
let state;
/** What the small window shows: `{ until }` of a code, `{ question }`, or nothing. The code itself is never kept here. */
let shown = {};

const reason = (code) => message(`error_${code}`) || t("backupLateUnknown");
const button = (text, run, more = "") => el("button", { type: "button", class: `button ${more}`, onclick: attempt(run) }, t(text));

/** The host answers in any order. Only the answer to the latest question tells how things are now. */
let asked = 0;
async function ask(op, fields) {
  const mine = ++asked;
  const next = await host(op, fields);
  if (mine === asked) { state = next; draw(); }
}
const load = () => ask("phone_state");

/* ---------- the section ---------- */

function status() {
  if (state.question) return t("phoneWaits");
  if (state.busy) return t("phoneBusy");
  if (!state.on) return t("phoneOff");
  return state.port ? t("phoneListens") : "";
}

function outcome({ error, name, undone, ...done }) {
  if (error) return [el("p", { class: "problem small", role: "status" }, t("phoneFailed", reason(error)))];
  const more = [done.kept_both && t("phoneBoth", done.kept_both), done.left_alone && t("phoneAlone", done.left_alone), done.missing_files && t("phoneNoFiles", done.missing_files)];
  const same = !undone && !done.added && !done.changed && !done.removed;
  return [same ? t("phoneSame", name) : t(undone ? "phoneUndone" : "phoneDone", name, done.added, done.changed, done.removed), ...more].filter(Boolean).map((text) => el("p", { class: "muted small" }, text));
}

const phone = ({ id, name, seen }) => el("div", { class: "line", data: { phone: id } },
  el("div", { class: "who" }, el("span", { class: "ellipsis", title: name }, name || t("phoneNoName")), el("p", { class: "muted small" }, seen ? t("phoneSeen", time(seen)) : t("phoneNotSeen"))),
  el("button", { type: "button", class: "button", "aria-label": t("phoneForgetThis", name), onclick: () => confirmThat({
    title: t("phoneForgetTitle", name), text: t("phoneForgetAbout"), ok: t("phoneForget"), run: () => ask("phone_forget", { id }),
  }) }, t("phoneForget")));

const undo = () => confirmThat({ title: t("phoneUndoTitle"), text: t("phoneUndoAbout"), ok: t("phoneUndo"), run: () => ask("phone_undo") });

function draw() {
  const { on, phones, trouble, last } = state;
  const some = phones.length > 0;
  root.replaceChildren(...[
    el("header", {}, el("h3", {}, t("phoneTitle")), some ? el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(on), "aria-label": t("phoneListen"), onclick: attempt(() => ask("phone_turn", { on: !on })) }) : null),
    el("p", { class: "muted" }, t("phoneAbout")),
    some && status() ? el("p", { class: "muted", role: "status" }, status()) : null,
    trouble ? el("p", { class: "problem", role: "status" }, reason(trouble)) : null,
    some ? el("div", { class: "phones", role: "group", "aria-label": t("phonePaired") }, ...phones.map(phone)) : null,
    ...(last ? outcome(last) : []),
    el("div", { class: "row" }, button("phoneConnect", invite, some ? "" : "main"), last?.undone !== true && phones.some((p) => p.seen) ? el("button", { type: "button", class: "button", onclick: undo }, t("phoneUndo")) : null),
    el("details", { open: root.querySelector("details")?.open ?? false }, el("summary", {}, t("phoneHelp")), el("ul", { class: "muted" }, ...["phoneHelpNet", "phoneHelpWall", "phoneHelpOpen"].map((key) => el("li", {}, t(key)))),
      state.hosts.length ? el("p", { class: "muted small" }, t("phoneWhere", state.hosts.join(", "), state.port)) : null),
    el("p", { class: "muted small" }, t("phoneNoAudit")),
  ].filter(Boolean));
  follow();
}

/* ---------- the small window ---------- */

/** Closing it is an answer too: the code ends, and a question is answered with what changes nothing. */
function open(what, title, ...inside) {
  shown = what;
  step.replaceChildren(el("header", {}, el("h2", {}, t(title)), el("button", { type: "button", class: "square", "aria-label": t("close"), title: t("close"), onclick: () => step.close() }, icon("close"))), ...inside);
  if (!step.open) step.showModal();
}
step.addEventListener("close", () => {
  // The browser tells this with its next picture. By then the window may show something else, and that is not closed.
  if (step.open) return;
  const { until, question } = shown;
  forget();
  if (until) attempt(() => ask("phone_uninvite"))();
  if (question) answer(question, "stop");
});
/** The picture of the code must not stay in the page. */
function forget() {
  shown = {};
  step.replaceChildren();
}
function leave() {
  forget();
  step.close();
}

/** Whatever the window shows may be over by now: a phone has come, the code is old, the question is answered elsewhere. */
function follow() {
  if (shown.until && state.until !== shown.until) {
    const { before, until } = shown;
    leave();
    if (state.busy || state.phones.some((p) => !before[p.id] || p.seen > before[p.id].seen)) toast(t("phoneCame"));
    else if (Date.now() > until - 1000) toast(t("phoneLate"));
  }
  if (shown.question && state.question?.id !== shown.question) leave();
  if (!state.question) answered = 0; // a program that has started anew counts from the beginning
  if (state.question && !shown.question && state.question.id !== answered && document.querySelector("#options").open) question(state.question);
}

const SVG = "http://www.w3.org/2000/svg";
/** Dark on light with four empty dots around, also in a dark window: a camera needs both. */
function picture(dots) {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  const size = dots.length + 8;
  for (const [name, value] of Object.entries({ viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": t("phoneCodePicture"), "shape-rendering": "crispEdges", class: "qr" })) svg.setAttribute(name, value);
  path.setAttribute("d", dots.flatMap((row, y) => [...row.matchAll(/1+/g)].map(({ 0: run, index }) => `M${index + 4} ${y + 4}h${run.length}v1h-${run.length}z`)).join(""));
  svg.append(path);
  return svg;
}

const clock = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

async function invite() {
  const before = Object.fromEntries((state?.phones ?? []).map((p) => [p.id, p]));
  const { code, until, dots } = await host("phone_invite");
  if (!document.querySelector("#options").open) return host("phone_uninvite"); // closed meanwhile
  const left = el("p", { class: "muted", role: "timer" });
  const tick = () => {
    if (shown.until !== until) return clearInterval(timer);
    const ms = until - Date.now();
    if (ms > 0) left.textContent = t("phoneLeft", clock(ms));
    else { clearInterval(timer); step.close(); toast(t("phoneLate")); }
  };
  const timer = setInterval(tick, 500);
  asked++; // an answer that is still on its way does not know this code
  open({ until, before }, "phoneConnect", el("p", {}, t("phoneScan")), picture(dots), left,
    el("p", { class: "muted small" }, t("phoneSecret")),
    el("div", { class: "row end" }, button("phoneCopy", async () => { await navigator.clipboard.writeText(code); toast(t("phoneCopied")); })));
  tick();
  await load();
}

let answered = 0;
const answer = (id, said) => attempt(async () => {
  answered = id;
  await host("phone_answer", { id, answer: said });
  await load();
})();

function question({ id, name, here, there }) {
  if (shown.until) ask("phone_uninvite").catch((e) => console.warn("fnq:", e.code, e.message)); // nobody sees that code any more
  const say = (said) => () => { leave(); answer(id, said); };
  const side = (title, { count, folders, names }) => (count ? [el("h3", {}, t(title, count)), el("ul", {},
    ...folders.map((f) => el("li", {}, t("phoneAskFolder", f.name, f.gone, f.all))), ...(names.length ? [el("li", {}, t("phoneAskNames", names.join(", ")))] : []))] : []);
  open({ question: id }, "phoneAskTitle", el("p", {}, t("phoneAsk", name)), ...side("phoneAskHere", here), ...side("phoneAskThere", there),
    el("p", { class: "muted small" }, t("phoneAskAbout")),
    el("div", { class: "stack" }, ...[["phoneKeep", "keep", "main"], ["phoneRemove", "remove", "danger"], ["phoneStop", "stop", ""]].map(([text, said, more]) =>
      el("button", { type: "button", class: `button wide ${more}`, data: { answer: said }, onclick: say(said) }, t(text)))));
}

/* ---------- */

/** As long as this is open the worker knows that somebody sees the code and the question. */
let line;
function watch(on) {
  if (!on) { line?.disconnect(); line = null; return; }
  if (line) return;
  line = chrome.runtime.connect({ name: "phone" });
  line.onDisconnect.addListener(() => { line = null; });
}

/** The section fills itself only when somebody opens the settings: the new tab does not wait for it. */
export function section(dialog) {
  const visible = attempt(load);
  new MutationObserver(() => { watch(dialog.open); if (dialog.open) visible(); }).observe(dialog, { attributeFilter: ["open"] });
  onEvent((event) => {
    if (event !== "phone" || !dialog.open) return;
    watch(true); // the worker may have started anew
    load().catch((e) => console.warn("fnq:", e.code, e.message));
  });
  // From the notification about a question.
  if (location.hash === "#phone") {
    history.replaceState(null, "", location.pathname);
    queueMicrotask(() => { dialog.showModal(); root.scrollIntoView(); });
  }
  return root;
}
