/** Steps in plain words, for the list, the editor and the live view. */
import { t } from "../ui.js";
import { preview } from "./values.js";
import { risk } from "./words.js";

const ICONS = { open: "link", click: "pointer", type: "pencil", choose: "list", check: "check", enter: "next", wait: "clock", download: "down", fill: "key", person: "hand" };
export const iconOf = (step) => ICONS[step.do];

const cut = (text, most = 60) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const place = (url) => { const u = URL.parse(url); return u ? cut(u.host + (u.pathname === "/" ? "" : decode(u.pathname))) : url; };
const decode = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
/** Without its name a control is told by what stands above it. */
const named = ({ name, near }) => (name ? cut(preview(name)) : near ? t("replayNamelessNear", cut(preview(near))) : t("replayNameless"));

const TELL = {
  open: (s) => t("replayDo_open", place(s.url)),
  click: (s) => t(s.target.kind === "link" ? "replayDo_link" : "replayDo_click", named(s.target)),
  type: (s) => t("replayDo_type", cut(preview(s.text)), named(s.target)),
  choose: (s) => t("replayDo_choose", cut(preview(s.text)), named(s.target)),
  check: (s) => t(s.on ? "replayDo_check" : "replayDo_uncheck", named(s.target)),
  enter: (s) => t("replayDo_enter", named(s.target)),
  wait: (s) => (s.title ? t("replayDo_waitFor", cut(s.title)) : t("replayDo_wait")),
  download: (s) => t("replayDo_download", s.name ? preview(s.name) : s.file || t("replayFile")),
  fill: () => t("replayDo_fill"),
  person: (s) => [t(`replayDo_person_${s.why}`), cut(s.note)].filter(Boolean).join(": "),
};
export const tell = (step) => TELL[step.do](step);

/** Why a step will ask, as far as can be told before. On the page itself it is worked out anew. */
export function asks(step, mark = step.mark) {
  if (!["click", "check", "enter"].includes(step.do)) return null;
  const { form } = step.target.signs;
  const nameless = !step.target.name && !["testid", "id", "name", "href", "title"].some((key) => step.target.signs[key]);
  return risk({ ...step.target, name: preview(step.target.name), form: form ? { search: form === "search", password: form === "login" } : null, nameless, mark });
}
