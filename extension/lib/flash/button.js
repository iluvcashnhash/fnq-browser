/** The button on the new tab that leads to the flashcards and tells how many wait today. */
import { el, host, icon, onEvent, t } from "../ui.js";
import { today } from "./day.js";

const button = document.querySelector("#flash");
const badge = el("small", { hidden: true });
button.append(icon("flash"), badge);
async function draw() {
  const { count } = await host("flash_due", today()).catch(() => ({ count: 0 }));
  badge.hidden = !count;
  badge.textContent = count > 99 ? "99+" : count;
  button.title = button.ariaLabel = count ? `${t("flashcards")}. ${t("flashToday", count)}` : t("flashcards");
}
button.addEventListener("click", () => location.assign("flash.html"));
onEvent((event) => { if (event === "flash") draw(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
draw();
