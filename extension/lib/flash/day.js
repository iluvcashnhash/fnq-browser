/** From when to when today goes, by the clock of this computer. */
export function today(now = new Date()) {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  return { from: new Date(y, m, d).getTime(), until: new Date(y, m, d + 1).getTime() - 1 };
}

const unit = (value, name) => new Intl.NumberFormat(chrome.i18n.getUILanguage(), { style: "unit", unit: name, unitDisplay: "short", maximumFractionDigits: 1 }).format(value);
/** How long until a flashcard comes back. Zero days is ten minutes, as the core has it. */
export const pause = (days) => (!days ? unit(10, "minute") : days < 31 ? unit(days, "day") : days < 365 ? unit(days / 30.4, "month") : unit(days / 365, "year"));
