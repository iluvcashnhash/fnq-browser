/** Puts a look on an element of fnq's own pages, as values for its style. `now` is what `ready` made. */
import { FIRST, ready } from "./eyes-look.js";

export function dress(node, now = ready(FIRST)) {
  const { paper, ink, weight, size, gap, lead, face } = now;
  for (const [name, value] of Object.entries({ paper, ink, weight, size, gap: `${gap}em`, lead, face })) node.style.setProperty(`--${name}`, value);
}
