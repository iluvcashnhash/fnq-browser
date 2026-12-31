/**
 * Learning until all is known: short rounds of questions that grow harder. It has nothing to do with the days on which
 * cards are repeated, and it runs on this computer alone.
 */
import { attempt, el, host, icon, t, toast } from "../ui.js";
import { inline, markdown, readable } from "../markdown.js";
import { withMath } from "../math/view.js";
import { dayOf } from "../goal.js";
import { isRight, plainText, sameText, spokenText, wordsOf } from "./check.js";
import { LEARNED, pickRound, questionFor, rank, Round, roundsToday, daysUntil, XP } from "./plan.js";
import { loadOptions, showOptions } from "./learn-options.js";
import { effect, music } from "./sound.js";
import { say, silence } from "./voice.js";
import { has } from "../system.js";

const area = chrome.storage.local;
const TYPED = new Set(["written", "blank"]);
const STILL = 60_000; // after so long without a touch the time stands
const clock = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/**
 * `box` is where it is drawn, `key` stands for the choice of sets, `cards` are all flashcards, `chosen(card)` tells which
 * are learned, and `nameOf(card)` gives the name of the set if there are several.
 */
export async function startLearning({ box, key, cards: pool, chosen, sets, nameOf, leave, repeat }) {
  let options = await loadOptions();
  const { learnXp = 0, learnPace = {}, learnTime } = await area.get(["learnXp", "learnPace", "learnTime"]);
  let xp = learnXp;
  let time = learnTime?.day === dayOf() ? learnTime.seconds : 0;
  const own = pool.filter(chosen);
  const cards = () => own.filter((c) => !options.starred || c.star);
  const known = (card) => new Set(own.filter((c) => c !== card).flatMap((c) => wordsOf(plainText(`${c.front} ${c.back}`))));
  let over = false;
  let round = null;
  let number = 0;
  let asked = null; // the question
  let answer = null; // { right, given, forced } once it was answered
  let turned = false; // a card shows its other side
  let busy = false;
  let last = new Set();
  let missed = new Set();
  const before = new Map(); // card id -> the kind of its last question

  /* ---------- the plan for the day ---------- */

  const examOf = () => sets.map((s) => s.exam).filter((day) => day && day >= dayOf()).sort()[0] ?? null;
  function pace() {
    const exam = examOf();
    if (!exam) return null;
    const [day, old] = [dayOf(), learnPace[key]];
    const now = old?.day === day ? old : { day, done: 0 };
    // What was done today counts, also when the exam or the rounds were changed since.
    if (now.exam !== exam || now.length !== options.length) Object.assign(now, { exam, length: options.length, target: now.done + roundsToday(cards(), options.length, exam, day) });
    learnPace[key] = now;
    return now;
  }
  async function savePace() {
    const kept = Object.entries(learnPace).filter(([, p]) => p.day === dayOf()).slice(-50);
    await area.set({ learnPace: Object.fromEntries(kept) });
  }

  /* ---------- time ---------- */

  let touched = Date.now();
  const touch = () => { touched = Date.now(); };
  const ticking = setInterval(() => {
    if (document.hidden || Date.now() - touched > STILL) return;
    time++;
    const place = box.querySelector(".time");
    if (place) place.textContent = timeText();
    if (options.minutes && time === options.minutes * 60) toast(t("learnTimeDone"));
    if (time % 5 === 0) area.set({ learnTime: { day: dayOf(), seconds: time } });
  }, 1000);
  const timeText = () => (options.minutes ? `${clock(time)} / ${clock(options.minutes * 60)}` : clock(time));

  /* ---------- rounds ---------- */

  function begin() {
    silence();
    const list = pickRound(cards(), options, { missed, last });
    [asked, answer] = [null, null];
    if (!list.length) { round = null; return draw(); }
    round = new Round(list);
    number++;
    ask();
  }
  function ask() {
    const { card } = round;
    asked = questionFor(card, options, [...own, ...pool.filter((c) => !chosen(c))], before.get(card.id));
    before.set(card.id, asked.kind);
    [answer, turned] = [null, false];
    draw();
    if (options.speak) aloud(asked.prompt);
  }
  const aloud = (text) => say(spokenText(text, chrome.i18n.getUILanguage().startsWith("ru") ? "ru" : "en")).catch((e) => console.warn("fnq:", e.code, e.message));

  /** `given` is what was picked or written. */
  function reply(right, given = "") {
    if (answer || busy) return;
    answer = { right, given };
    if (options.effects) effect(right ? "right" : "wrong");
    draw();
    if (options.speak && asked.kind !== "card") aloud(asked.right);
  }
  const check = (given) => reply(isRight(given, asked.kind === "blank" ? asked.gap.word : asked.right, { smart: options.smart, known: known(asked.card) }), given);

  const next = attempt(async () => {
    if (!answer || busy) return;
    busy = true;
    try {
      const { card } = round;
      const tries = round.tried.has(card.id);
      const level = round.answer(answer.right);
      host("stat_learn", { day: dayOf(), right: answer.right }).catch((e) => console.warn("fnq:", e.code, e.message));
      if (!tries) { if (answer.right) missed.delete(card.id); else missed.add(card.id); }
      if (level !== null) { card.level = level; await host("flash_learn", { id: card.id, level }); }
      if (over) return;
      if (round.card) { busy = false; return ask(); }
      await finish();
    } finally { busy = false; }
  });
  async function finish() {
    silence();
    last = new Set([...round.tried]);
    const now = pace();
    if (now) { now.done++; await savePace(); }
    // Another tab may have learned too.
    xp = ((await area.get("learnXp")).learnXp ?? 0) + XP;
    await area.set({ learnXp: xp, learnTime: { day: dayOf(), seconds: time } });
    if (over) return;
    if (options.effects) effect("round");
    asked = answer = null;
    draw();
  }

  /* ---------- what is shown ---------- */

  const button = (props, ...inside) => el("button", { type: "button", class: "button", ...props }, ...inside);
  const square = (name, label, onclick, more = {}) => el("button", { type: "button", class: "square", title: t(label), "aria-label": t(label), onclick, ...more }, icon(name));
  const counts = () => { const list = cards(); const done = list.filter((c) => c.level === LEARNED).length; const begun = list.filter((c) => c.level && c.level < LEARNED).length; return { all: list.length, done, begun, fresh: list.length - done - begun }; };

  function bar() {
    const { done, begun, fresh, all } = counts();
    const shares = el("div", { class: "shares", role: "img", "aria-label": t("learnShares", done, begun, fresh) }, ...[["done", done], ["begun", begun]].map(([name, count]) => {
      const part = el("i", { class: name });
      part.style.width = `${all ? (count / all) * 100 : 0}%`;
      return part;
    }));
    return el("div", { class: "learn-bar" },
      el("div", { class: "row" }, el("b", {}, round && asked ? t("learnRoundAt", number, Math.min(round.size, round.done + 1), round.size) : t("learnMode")),
        el("small", {}, t("learnShares", done, begun, fresh)), el("span", { class: "space" }),
        el("small", { class: "time", title: t("learnTime") }, timeText()), el("small", { class: "xp", title: t("learnXp", xp) }, t("learnRank", rank(xp).level)),
        square("options", "learnOptions", options_)),
      shares);
  }

  function star(card) {
    return square("star", card.star ? "flashUnstar" : "flashStar", attempt(async (e) => {
      const own = e.currentTarget;
      card.star = (await host("flash_star", { id: card.id, on: !card.star })).star ?? false;
      own.setAttribute("aria-pressed", card.star);
    }), { "aria-pressed": Boolean(card.star) });
  }

  function draw() {
    if (over) return;
    box.replaceChildren(bar(), ...(asked ? question() : [ending()]));
    (box.querySelector(".first") ?? box.querySelector(".options button, .pair button"))?.focus({ preventScroll: true });
  }

  function question() {
    const { kind, prompt, card } = asked;
    return [el("article", { class: "flash learn-card" },
      el("div", { class: "top" }, el("span", {}, t(`ask_${kind}`)), nameOf ? el("span", { class: "of ellipsis" }, nameOf(card)) : null,
        el("span", { class: "row" }, has("voice") ? square("sound", "learnSay", () => aloud(answer || turned ? asked.right : prompt)) : null, star(card))),
      el("div", { class: "side front" }, ...markdown(prompt)),
      answer ? result() : FORMS[kind]())];
  }

  const FORMS = {
    choice() {
      const wrong = asked.options.filter((o) => o !== asked.right);
      return el("div", { class: "options" }, ...asked.options.map((text, i) => el("button", { type: "button", "aria-label": plainText(text), onclick: () => reply(text === asked.right, text) }, el("kbd", {}, i + 1), el("span", {}, ...inline(text)))),
        // Half of the wrong answers go.
        wrong.length > 1 ? button({ class: "button hint", onclick: (e) => {
          const gone = new Set(wrong.slice(0, Math.ceil(wrong.length / 2)));
          for (const [i, node] of [...box.querySelectorAll(".options > button:not(.hint)")].entries()) node.disabled = gone.has(asked.options[i]);
          e.currentTarget.remove();
          box.querySelector(".options button:not(:disabled)").focus();
        } }, t("learnHint")) : null);
    },
    truth: () => el("div", {}, el("div", { class: "side back" }, ...markdown(asked.shown)), el("div", { class: "pair" },
      ...[[true, "learnTrue", "green"], [false, "learnFalse", "red"]].map(([value, label, color], i) => el("button", { type: "button", data: { color }, onclick: () => reply(value === asked.truth, t(label)) }, el("kbd", {}, i + 1), el("b", {}, t(label)))))),
    card: () => (turned ? el("div", {}, el("div", { class: "side back" }, ...markdown(asked.right)), el("div", { class: "pair" },
      ...[[false, "flash_again", "red"], [true, "learnKnew", "green"]].map(([value, label, color], i) => el("button", { type: "button", class: value ? "first" : "", data: { color }, onclick: () => { reply(value); next(); } }, el("kbd", {}, i + 1), el("b", {}, t(label))))))
      : button({ class: "button main first reveal", onclick: turn }, t("flashShow"))),
    written: () => typed(el("textarea", { class: "first", name: "answer", rows: 2, maxLength: 8000, autocomplete: "off", spellcheck: false, placeholder: t(`learnWrite_${asked.want}`), "aria-label": t(`learnWrite_${asked.want}`) })),
    blank() {
      const field = el("input", { class: "first gap", name: "answer", maxLength: 200, autocomplete: "off", spellcheck: false, "aria-label": t("learnGap") });
      field.style.width = `${Math.max(6, asked.gap.word.length + 3)}ch`;
      return typed(field, el("p", { class: "sentence" }, ...withMath(asked.gap.before), field, ...withMath(asked.gap.after)));
    },
  };
  function turn() { turned = true; draw(); if (options.speak) aloud(asked.right); }
  /** A field to write into. Enter checks it. */
  function typed(field, around = field) {
    const form = el("form", { class: "typed", onsubmit: (e) => { e.preventDefault(); if (field.value.trim()) check(field.value); else field.focus(); } }, around,
      el("div", { class: "row end" }, button({ id: "give-up", onclick: () => reply(false) }, t("learnDontKnow")), el("button", { class: "button main", id: "check" }, t("learnCheck"))));
    field.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    return form;
  }

  function result() {
    const { right, given } = answer;
    const written = TYPED.has(asked.kind);
    const wanted = asked.kind === "blank" ? asked.gap.word : plainText(asked.right);
    const go = button({ class: "button main", id: "next", onclick: next }, t("learnNext"));
    const copy = written && !right && options.retype ? el("textarea", { class: "first", id: "retype", rows: 2, autocomplete: "off", spellcheck: false, placeholder: t("learnRetype"), "aria-label": t("learnRetype") }) : null;
    if (copy) {
      go.disabled = true;
      const same = () => (options.smart ? sameText(copy.value, wanted) : copy.value.trim() === wanted);
      copy.addEventListener("input", () => { go.disabled = !same(); });
      copy.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (!go.disabled) next(); } });
    } else go.classList.add("first");
    return el("div", { class: `result ${right ? "right" : "wrong"}` },
      el("h2", { role: "status" }, icon(right ? "check" : "close"), t(right ? "learnRight" : "learnWrong")),
      given && !(right && asked.kind === "choice") ? el("p", { class: "given" }, el("small", {}, t("learnYours")), el("span", {}, ...withMath(readable(given)))) : null,
      el("div", { class: "answer" }, el("small", {}, t("learnAnswer")), asked.kind === "blank" ? el("p", {}, ...withMath(asked.gap.before), el("mark", {}, asked.gap.word), ...withMath(asked.gap.after)) : el("div", { class: "side" }, ...markdown(asked.right))),
      copy,
      el("div", { class: "row end" }, written && !right && given && options.override ? button({ id: "override", onclick: () => { answer = { ...answer, right: true }; if (options.effects) effect("right"); draw(); } }, t("learnOverride")) : null, go));
  }

  function ending() {
    const { all, done } = counts();
    const { level, have, of } = rank(xp);
    if (!all) return el("div", { class: "done" }, icon("flash"), el("h2", {}, t(options.starred ? "learnNoStars" : "flashSetEmpty")), button({ onclick: options_ }, t("learnOptions")));
    const ended = round && !round.card;
    const plan = pace();
    const days = plan && daysUntil(plan.exam, dayOf());
    const level_ = el("i");
    level_.style.width = `${(have / of) * 100}%`;
    return el("div", { class: "done learned" }, icon(done === all ? "star" : "check"),
      el("h2", {}, done === all ? t("learnAll") : t("learnRoundDone", number)),
      ended ? el("p", { class: "score" }, t("learnScore", round.size - round.missed.length, round.size)) : null,
      ended ? el("div", { class: "gain" }, el("b", {}, `+${XP} XP`), el("div", { class: "shares" }, level_), el("small", {}, t("learnRankAt", level, have, of))) : null,
      plan && done < all ? el("p", { class: "muted", id: "pace" }, `${days ? t("learnDays", days) : t("learnExamToday")} ${plan.done >= plan.target ? t("learnOnTime") : t("learnPace", plan.done, plan.target)}`) : null,
      ended && round.missed.length ? el("details", { open: round.missed.length < 4 }, el("summary", {}, t("learnMissed", round.missed.length)), ...round.missed.map((c) => el("p", {}, el("b", {}, ...inline(c.front)), el("span", { class: "muted" }, ...inline(c.back))))) : null,
      el("div", { class: "row" },
        done < all ? button({ class: "button main first", id: "round", onclick: begin }, t("learnNextRound")) : button({ class: "button main first", id: "again", onclick: attempt(anew) }, t("learnAnew")),
        button({ onclick: repeat }, t("learnToSchedule")), button({ onclick: leave }, t("flashSets"))));
  }

  /* ---------- settings ---------- */

  async function anew() {
    await host("flash_unlearn", { ids: cards().map((c) => c.id) });
    for (const c of cards()) c.level = 0;
    [missed, last, number] = [new Set(), new Set(), 0];
    begin();
  }
  function options_() {
    silence();
    let started = false;
    showOptions({
      options, sets, starred: own.some((c) => c.star), anew: async () => { started = true; await anew(); },
      change(changed) { options = changed; music(options.music, options.volume); },
      done(changed) {
        if (over || started) return;
        if (changed.has("exam")) delete learnPace[key]?.exam;
        // A round of other cards has to begin anew. Everything else waits for the next question.
        if (["length", "starred", "shuffle"].some((name) => changed.has(name))) { if (round?.card || !round) { number = Math.max(0, number - (round ? 1 : 0)); begin(); } else draw(); }
        else if (["kinds", "answer"].some((name) => changed.has(name)) && asked && !answer) ask();
        else if (!asked) draw();
      },
    });
  }

  function keys(e) {
    touch();
    if (e.isComposing || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !asked || document.querySelector("dialog:modal, .menu") || e.target.closest?.("input, textarea")) return;
    const digit = Number(/^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1]);
    if (digit && !answer) {
      const pressed = box.querySelectorAll(".options > button:not(.hint), .pair > button")[digit - 1];
      if (pressed && !pressed.disabled) { e.preventDefault(); pressed.click(); }
    } else if ((e.code === "Space" || e.key === "Enter") && !e.target.closest?.("button, a, summary")) {
      e.preventDefault();
      if (answer) next(); else if (asked.kind === "card" && !turned) turn();
    }
  }
  document.addEventListener("keydown", keys);
  document.addEventListener("pointerdown", touch, true);
  music(options.music, options.volume);
  begin();

  /** Leaves learning. What was answered is kept already. */
  return () => {
    over = true;
    clearInterval(ticking);
    document.removeEventListener("keydown", keys);
    document.removeEventListener("pointerdown", touch, true);
    if (time) area.set({ learnTime: { day: dayOf(), seconds: time } });
    silence();
    music("", 0);
    box.replaceChildren();
  };
}
