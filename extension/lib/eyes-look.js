/** A look that suits somebody's eyes, and how to find it by comparing two samples. Nothing here touches the browser. */

export const PAPERS = { navy: "#0d1021", black: "#000000", grey: "#1b1c21" };
export const INKS = { soft: "#d3d6e6", bright: "#f6f7fd" };
export const FACES = { sans: "system-ui, sans-serif", clear: "Verdana, sans-serif", serif: "ui-serif, Georgia, serif" };
/** What can be chosen, in the order in which it is asked. Numbers go from less to more. */
export const STEPS = {
  paper: Object.keys(PAPERS),
  weight: [400, 500, 600, 700, 800],
  size: [1, 1.15, 1.3, 1.5, 1.75, 2],
  ink: Object.keys(INKS),
  gap: [0, 0.02, 0.05, 0.08],
  lead: [1.5, 1.7, 1.9, 2.2],
  face: Object.keys(FACES),
};
export const FIRST = { paper: "navy", weight: 600, size: 1.15, ink: "bright", gap: 0.02, lead: 1.7, face: "sans" };
const PARTS = Object.keys(STEPS);
const isScale = (part) => typeof STEPS[part][0] === "number";

export const clean = (look) => Object.fromEntries(PARTS.map((part) => [part, STEPS[part].includes(look?.[part]) ? look[part] : FIRST[part]]));
/** The same as values for a style. */
export const ready = (look) => { const l = clean(look); return { ...l, paper: PAPERS[l.paper], ink: INKS[l.ink], face: FACES[l.face] }; };

/** Climbs each value as long as the next one is clearer. What has won stays for the values after it. */
export class Fitting {
  #part = 0;
  #rivals = [];
  #count = 0;
  /** The present value when its part began. */
  #start;

  constructor(look = FIRST) {
    this.look = clean(look);
    this.#line();
  }

  get part() { return PARTS[this.#part] ?? null; }
  /** How much is done, from 0 to 1. */
  get share() { return this.#part / PARTS.length; }

  /** The sides change, so that nobody gets used to one of them. */
  get #turned() { return this.#count % 2 === 1; }
  get pair() {
    if (!this.part) return null;
    const both = [this.look, { ...this.look, [this.part]: this.#rivals[0] }];
    return this.#turned ? both.reverse() : both;
  }

  /** Who may beat the present value: on a scale the ones above and then the ones below, otherwise all others. */
  #line() {
    const { part } = this;
    if (!part) return;
    this.#start = this.look[part];
    const steps = STEPS[part];
    const at = steps.indexOf(this.look[part]);
    this.#rivals = isScale(part) ? [...steps.slice(at + 1), ...steps.slice(0, at).reverse()] : steps.filter((s) => s !== this.look[part]);
  }

  /** `which` is the clearer one of the pair, or null when they look the same. */
  choose(which) {
    if (!this.part) return;
    const { part } = this;
    const rival = this.#rivals.shift();
    const before = this.look[part];
    const won = which !== null && (which === 1) !== this.#turned;
    if (won) this.look = { ...this.look, [part]: rival };
    if (isScale(part)) {
      const up = (v) => v > before;
      // More was clearer, so less need not be asked. More was not, so only less is left. And less that is not clearer ends it.
      if (won) this.#rivals = this.#rivals.filter((v) => up(v) === up(rival));
      else this.#rivals = up(rival) && before === this.#start ? this.#rivals.filter((v) => !up(v)) : [];
    }
    this.#count++;
    if (!this.#rivals.length) { this.#part++; this.#line(); }
  }
}
