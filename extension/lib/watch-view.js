/** How watched values and times are said, in the panel and in notifications. */
/** The address of a tab in which fnq is about to look at a page. */
export const QUIET = "about:blank#fnq";
export const ALL = { origins: ["http://*/*", "https://*/*"] };
import { message } from "./system.js";
const t = (name, ...values) => message(name, values.map(String));
const words = () => chrome.i18n.getUILanguage();

/** A value in one line. A number stands as the site writes it. */
export function said(value) {
  if (value.what === "list") return t("watchEntries", value.entries?.length ?? value.count);
  if (value.what === "text") return value.off ? t("watchOffValue", value.text) : value.text;
  return value.text.length <= 40 ? value.text : `${new Intl.NumberFormat(words()).format(value.number)} ${value.unit}`.trim();
}

export function ago(when) {
  const minutes = Math.round((when - Date.now()) / 60_000);
  const say = new Intl.RelativeTimeFormat(words(), { numeric: "auto" });
  if (minutes > -60) return minutes > -1 ? t("watchJustNow") : say.format(minutes, "minute");
  return minutes > -1440 ? say.format(Math.round(minutes / 60), "hour") : say.format(Math.round(minutes / 1440), "day");
}

export function days(when) {
  const date = new Date(when);
  const now = new Date();
  const day = { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) };
  return new Intl.DateTimeFormat(words(), { ...day, hour: "2-digit", minute: "2-digit" }).format(date);
}
