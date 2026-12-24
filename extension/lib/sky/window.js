/**
 * The new tab as a window to the sky: facing south, or north when one lives south of the equator.
 * Directions are those of `objects.js`: x is east, y is up, z is south.
 */
const TILT = 38 * Math.PI / 180; // how high one looks
const [SIN, COS] = [Math.sin(TILT), Math.cos(TILT)];

/** Where a direction is on a page of this size, and how much of its light the haze at the horizon leaves. `null` if it is not seen. */
export function project([east, up, south], facesSouth, width, height) {
  const side = facesSouth ? -east : east, ahead = facesSouth ? south : -south;
  const front = ahead * COS + up * SIN;
  if (up < -.02 || front < -.35) return null;
  const scale = Math.max(width, height * 1.5) * .62 / (1 + front);
  const haze = Math.min(1, Math.max(0, (up + .02) / .22));
  return [width / 2 + side * scale, height / 2 - (up * COS - ahead * SIN) * scale, haze * haze * (3 - 2 * haze)];
}

/** Roughly where a Mac is, from its clock: `offset` is `Date.getTimezoneOffset()`. */
export function guess(offset) {
  const longitude = -offset / 4;
  return { latitude: 45, longitude: longitude > 180 ? longitude - 360 : longitude };
}
