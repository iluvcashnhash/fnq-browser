/** Schedules. Times are what the clock on the wall shows, so a change of the clocks moves nothing. */

/** The turn in the day, week or month that is `n` away from the one of `date`. */
function turn({ every, on, at }, date, n) {
  const [hour, minute] = at.split(":").map(Number);
  const [y, m, d] = [date.getFullYear(), date.getMonth(), date.getDate()];
  if (every === "day") return new Date(y, m, d + n, hour, minute).getTime();
  if (every === "week") return new Date(y, m, d - date.getDay() + on + 7 * n, hour, minute).getTime();
  // A shorter month ends earlier.
  const last = new Date(y, m + n + 1, 0).getDate();
  return new Date(y, m + n, Math.min(on, last), hour, minute).getTime();
}
const around = (schedule, ms) => [-1, 0, 1, 2].map((n) => turn(schedule, new Date(ms), n));

/** The first turn after a moment. */
export const next = (schedule, after) => around(schedule, after).find((ms) => ms > after);
/** The latest turn that nobody has dealt with. However many were missed, one run makes up for them. */
export function due(schedule, last, now) {
  const turns = around(schedule, now).filter((ms) => ms <= now);
  return turns.length && turns.at(-1) > last ? turns.at(-1) : null;
}
