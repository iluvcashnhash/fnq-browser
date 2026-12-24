/**
 * The tasks of the home page. They are the lines of one card with a Markdown
 * checklist, so the board, the search and the export know them already. A task
 * for a certain day ends with `📅 2026-12-27`, as other programs for Markdown write it.
 */
import { cardsOf } from "./note.js";

export const HOME = "home";
export const HOME_TASKS = "home-tasks";
const DAY = /(?:^|\s+)📅\s*(\d{4}-\d\d-\d\d)\s*$/u;
const isDay = (day) => { const at = Date.parse(`${day}T00:00Z`); return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day); };
const TASK = /^(\s*[-*] \[)([ xXхХ])(\] )(.*)$/;

/** Every task with its line. Other lines of the card stay as they are. */
export const tasksOf = (body) => body.split("\n").flatMap((line, at) => {
  const m = TASK.exec(line);
  if (!m) return [];
  const [found, day] = DAY.exec(m[4]) ?? [];
  const dated = Boolean(day) && isDay(day);
  return [{ at, line, text: dated ? m[4].slice(0, -found.length) : m[4], done: m[2] !== " ", day: dated ? day : null }];
});
export const taskLine = (text, done = false, day = null) => `- [${done ? "x" : " "}] ${text.trim().replace(/\s+/g, " ")}${day ? ` 📅 ${day}` : ""}`;
/** The same line with other words or for another day. How it begins stays. */
export const rewritten = ({ line, text, day }, change) => {
  const now = { text, day, ...change };
  return line.replace(TASK, (_, a, mark, b) => `${a}${mark}${b}${now.text}${now.day ? ` 📅 ${now.day}` : ""}`);
};
/** What is to be done now, with what was left from earlier days, and what has a day of its own ahead, the nearest first. */
export const byDay = (tasks, today) => ({
  now: tasks.filter((x) => !x.done && !(x.day > today)), later: tasks.filter((x) => !x.done && x.day > today).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)), done: tasks.filter((x) => x.done),
});
export const ticked = (line, done) => line.replace(TASK, (_, a, mark, b, rest) => a + (done ? "x" : " ") + b + rest);

/** Finds a line again after others were added or removed. */
export function placeOf(lines, { at, line }) {
  const now = lines[at] === line ? at : lines.indexOf(line);
  if (now < 0) throw Object.assign(new Error("the task has changed"), { code: "conflict" });
  return now;
}

/**
 * `change` gets the lines and alters them. If the card was saved elsewhere in
 * the meantime, it runs again on the new lines, so no change gets lost.
 * `ask` sends a request to the host.
 */
export async function editTasks(ask, names, change) {
  for (let left = 5; ; left--) {
    const card = await ask({ op: "home", ...names });
    const lines = card.body ? card.body.split("\n") : [];
    change(lines);
    try {
      return await ask({ op: "card_save", id: card.id, rev: card.rev, title: card.title, body: lines.join("\n") });
    } catch (e) {
      if (e.code !== "conflict" || !left) throw e;
    }
  }
}

/** What the home board and the card with the tasks are called when they are made. */
export const homeNames = (t) => ({ board: t("homeBoard"), tasks: t("tasks") });

/**
 * These two run in the service worker. A page that is about to go away can still
 * send one message, but it would not live to see the first answer.
 */
export const putTask = (ask, t, task, line) => editTasks(ask, homeNames(t), (lines) => {
  if (task) { lines[placeOf(lines, task)] = line; return; }
  // After the open tasks, so that it is where the eye is.
  const last = tasksOf(lines.join("\n")).at(-1);
  lines.splice(last ? last.at + 1 : lines.length, 0, line);
});
export async function addSticker(ask, t, fields) {
  await ask({ op: "home", ...homeNames(t) });
  return ask({ op: "card_create", folder: HOME, ...freePlace(await cardsOf(ask, HOME)), ...fields });
}

/** The first place on the home board where a sticker covers nothing. The tasks have the left column. */
export function freePlace(cards) {
  for (let i = 0; ; i++) {
    const [x, y] = [280 + (i % 4) * 250, Math.floor(i / 4) * 220];
    if (cards.every((c) => Math.abs(c.x - x) >= 240 || Math.abs(c.y - y) >= 210)) return { x, y };
  }
}
