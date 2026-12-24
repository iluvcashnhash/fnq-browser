/** Brings the sky and the logo of the new tab to life when somebody looks, unless they are turned off. */
import { closeSky, openSky } from "./home-sky.js";
import { closeStar, openStar } from "./home-star.js";
import { isOn, onChange, opened } from "./opening.js";
import { attempt } from "./ui.js";
export { fling } from "./home-star.js";

let living = false;
/** A tab that opens in the background waits until it is seen. */
const look = attempt(async () => {
  if (document.hidden) return;
  if (!await isOn()) { living = false; closeSky(); closeStar(); return; }
  const { behind, first } = await opened();
  if (!living || first) openStar(first);
  living = true;
  await openSky(behind);
});
document.addEventListener("visibilitychange", look);
onChange(look);
look();
