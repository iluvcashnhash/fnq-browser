/**
 * Folk names of full moons, as North American farmers' almanacs made them known.
 * Whose names they were at first is disputed, so fnq does not name a people.
 */
import { equinox, monthOf, nextMoon, yearOf } from "./astro.js";

const DAY = 86_400_000;
const NAMES = ["wolf", "snow", "worm", "pink", "flower", "strawberry", "buck", "sturgeon", "corn", "hunter", "beaver", "cold"];

/** The full moon closest to the September equinox, and the one after it. */
function autumn(year) {
  const middle = equinox(year);
  const first = nextMoon(new Date(middle - 30 * DAY), "full");
  const second = nextMoon(new Date(first.getTime() + DAY), "full");
  const harvest = middle - first < Math.abs(second - middle) ? first : second;
  return { harvest, hunter: nextMoon(new Date(harvest.getTime() + DAY), "full") };
}

const same = (a, b) => Math.abs(a - b) < DAY;

/** `full` is the moment of a full moon. The month is that of the `zone`, or of the Mac. */
export function moonName(full, zone) {
  const { harvest, hunter } = autumn(yearOf(full, zone));
  if (same(full, harvest)) return "harvest";
  if (same(full, hunter)) return "hunter";
  const month = monthOf(full, zone);
  // The one before it is 29 or 30 days back.
  const before = nextMoon(new Date(full - 31 * DAY), "full");
  if (!same(before, full) && monthOf(before, zone) === month) return "blue";
  return NAMES[month];
}
