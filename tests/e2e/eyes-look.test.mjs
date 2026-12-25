/** Finding a look by comparing two samples. No browser is needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST, Fitting, STEPS, clean, ready } from "../../extension/lib/eyes-look.js";

/** Somebody who sees `likes` as clearest. Values further from it are less clear. */
function run(likes, look) {
  const fit = new Fitting(look);
  let pairs = 0;
  for (; fit.pair; pairs++) {
    assert.ok(pairs < 25, "it ends");
    const [a, b] = fit.pair;
    const differs = Object.keys(STEPS).filter((k) => a[k] !== b[k]);
    assert.deepEqual(differs, [fit.part], "only one value differs");
    const far = (l) => { const s = STEPS[fit.part]; return typeof s[0] === "number" ? Math.abs(s.indexOf(l[fit.part]) - s.indexOf(likes[fit.part])) : Number(l[fit.part] !== likes[fit.part]); };
    fit.choose(far(a) === far(b) ? null : far(a) < far(b) ? 0 : 1);
  }
  return { look: fit.look, pairs, share: fit.share };
}

test("it finds every look, whatever it begins with", () => {
  for (const [part, steps] of Object.entries(STEPS)) for (const value of steps) for (const from of steps) {
    const likes = { ...FIRST, [part]: value };
    assert.deepEqual(run(likes, { ...FIRST, [part]: from }).look, likes, `${part} from ${from} to ${value}`);
  }
  const last = Object.fromEntries(Object.entries(STEPS).map(([k, s]) => [k, s.at(-1)]));
  const { look, pairs, share } = run(last);
  assert.deepEqual(look, last);
  assert.equal(share, 1);
  assert.ok(pairs <= 20, `${pairs} pairs`);
});

test("without any difference the look stays, and it is short", () => {
  const fit = new Fitting();
  let pairs = 0;
  for (; fit.pair; pairs++) fit.choose(null);
  assert.deepEqual(fit.look, FIRST);
  assert.ok(pairs <= 16, `${pairs} pairs`);
  fit.choose(0); // too late, and harmless
  assert.deepEqual(fit.look, FIRST);
});

test("unknown values are replaced", () => {
  assert.deepEqual(clean({ paper: "url(x)", weight: 5000, size: "1", gap: 0.05 }), { ...FIRST, gap: 0.05 });
  assert.deepEqual(clean(undefined), FIRST);
  assert.equal(ready({ paper: "black" }).paper, "#000000");
});
