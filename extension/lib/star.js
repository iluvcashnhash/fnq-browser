/**
 * The logo as something that turns. Its six rays are equal and stand 60° apart, so after every such step it is exactly
 * the logo again, and only there does it stop. Knows nothing of the page. Angles are in radians, in the logo's box of 24 by 24.
 */
export const STEP = Math.PI / 3;
export const TIP = -76.4 * Math.PI / 180; // where the first ray points
export const LONG = 11.51; // from the middle to a tip
const FASTEST = 26;
const PULL = 118, DRAG = 3.1; // towards the next step, and against the turning
/** One ray around the middle: how far and at what angle its corners are. From the symbol `fnq` in icons/ui.svg. */
export const RAY = [[.819, -.1471], [1.823, -.8669], [2.902, -1.1102], [4.091, -1.2189], [5.355, -1.2733], [6.718, -1.298], [8.18, -1.3086], [9.741, -1.3134], [11.513, -1.3332],
  [10.105, -1.4408], [8.656, -1.5327], [7.233, -1.6317], [5.838, -1.7447], [4.472, -1.8869], [3.157, -2.084], [1.928, -2.4223], [.819, -3.2887]];

const between = (v, a, b) => Math.min(b, Math.max(a, v));

/** `lag` is how far the tips stay behind, and `here` how much of each ray has arrived. */
export const rest = () => ({ turn: 0, speed: 0, lag: 0, here: [1, 1, 1, 1, 1, 1] });
export const push = (star, by) => { star.speed = between(star.speed + by, -FASTEST, FASTEST); };

export function outline({ turn, lag, here }) {
  let path = "";
  for (const [i, share] of here.entries()) {
    if (share <= .01) continue;
    // A ray on its way comes from outside, turning, and grows.
    const angle = i * STEP + turn - (1 - share) * 1.15;
    const away = (1 - share) * 19, big = .35 + .65 * share;
    const x = 12 + Math.cos(TIP + angle) * away, y = 12 + Math.sin(TIP + angle) * away;
    for (const [j, [far, at]] of RAY.entries()) {
      const a = at + angle - lag * (far / LONG) ** 2;
      path += `${j ? "L" : "M"}${(x + Math.cos(a) * far * big).toFixed(2)} ${(y + Math.sin(a) * far * big).toFixed(2)}`;
    }
    path += "z";
  }
  return path;
}

/** The tips follow with a delay. */
export function bend(star, dt) { star.lag += (between(star.speed * .03, -.42, .42) - star.lag) * Math.min(1, dt * 16); }

/** Lets it turn freely for a moment. Returns true when it stands still, and then it is exactly the logo. */
export function move(star, dt) {
  dt = Math.min(dt, .034);
  for (let i = 0; i < 4; i++) {
    star.speed += (-PULL * Math.sin(6 * star.turn) / 6 - DRAG * star.speed) * dt / 4;
    star.turn += star.speed * dt / 4;
  }
  bend(star, dt);
  if (Math.abs(star.speed) > .012 || Math.abs(Math.sin(3 * star.turn)) > .004 || Math.abs(star.lag) > .01) return false;
  star.turn = star.speed = star.lag = 0;
  return true;
}

/** The way of a thrown star, at a `share` from 0 to 1. */
export function curve([x0, y0], [x1, y1], share) {
  const x = x0 + (x1 - x0) * .25, y = Math.min(y0, y1) - 90, left = 1 - share;
  return [left ** 2 * x0 + 2 * share * left * x + share ** 2 * x1, left ** 2 * y0 + 2 * share * left * y + share ** 2 * y1];
}
