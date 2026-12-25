/** The small cards with settings over the controls. */
import { attempt, el, icon, t } from "../ui.js";
import { BANDS, MOST, PRESETS } from "./desk.js";

const box = document.querySelector("#card");
let from = null; // the button whose card is open
box.addEventListener("toggle", (e) => { if (e.newState === "closed") { from?.setAttribute("aria-expanded", "false"); box.dataset.shut = String(performance.now()); } });

export function openCard(button, draw) {
  if (from === button && performance.now() - Number(box.dataset.shut ?? -1e9) < 300) return;
  from = button;
  const fill = () => { box.replaceChildren(...draw(fill).filter(Boolean)); };
  fill();
  box.showPopover();
  button.setAttribute("aria-expanded", "true");
  const { left, width, top } = button.getBoundingClientRect();
  box.style.left = `${Math.max(12, Math.min(innerWidth - box.offsetWidth - 12, left + width / 2 - box.offsetWidth / 2))}px`;
  box.style.top = "auto";
  box.style.bottom = `${innerHeight - top + 10}px`;
}
export const isOpen = () => box.matches(":popover-open");

const line = (label, ...rest) => el("div", { class: "line" }, el("span", {}, t(label)), ...rest);
/** A lever with its value beside it. A double click puts it back. */
function lever(label, { min, max, step, value, usual = 0, show = String, name = label }, change) {
  const out = el("output", {}, show(value));
  const input = el("input", { type: "range", min, max, step, value, "aria-label": t(label), data: { lever: name } });
  const fill = () => { input.style.setProperty("--done", `${(input.value - min) / (max - min) * 100}%`); out.textContent = show(Number(input.value)); };
  input.addEventListener("input", () => { fill(); change(Number(input.value)); });
  input.addEventListener("dblclick", () => { input.value = String(usual); fill(); change(usual); });
  fill();
  return line(label, input, out);
}
const choice = (list, value, change) => el("div", { class: "choice" }, ...list.map(([v, text, title]) => el("button", { "aria-pressed": v === value, title: title ?? "", data: { value: String(v) }, onclick: () => change(v) }, text)));
const turn = (label, on, change) => line(label, choice([[false, t("mediaOff")], [true, t("mediaOn")]], on, change));
const picks = (list) => el("div", { class: "picks", role: "group" }, ...list.map(({ label, hint, on, run, off = false }) =>
  el("button", { role: "menuitemradio", "aria-checked": Boolean(on), disabled: off, onclick: attempt(run) }, icon("check"), el("span", {}, label), hint ? el("small", {}, hint) : null)));
const part = (label) => el("h2", {}, t(label));
const locale = chrome.i18n.getUILanguage();
const seconds = (v) => `${v > 0 ? "+" : ""}${v.toLocaleString(locale, { maximumFractionDigits: 1 })} ${t("mediaSecond")}`;
const percent = (v) => `${Math.round(v * 100)} %`;

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];
export const speedName = (v) => `${v.toLocaleString(locale, { maximumFractionDigits: 2 })}×`;
export const speedCard = ({ speed, set, sleep, setSleep, isVideo }) => (again) => [
  part("mediaSpeed"),
  choice(SPEEDS.map((v) => [v, speedName(v)]), speed(), (v) => { set(v); again(); }),
  lever("mediaExact", { min: 0.25, max: 4, step: 0.05, value: speed(), usual: 1, show: speedName, name: "speed" }, set),
  el("hr"),
  part("sleepTimer"),
  choice([[null, t("mediaOff")], ...[15, 30, 45, 60].map((m) => [m, t("minutes", m)])], sleep()?.minutes ?? null, (v) => { setSleep(v); again(); }),
  choice([["end", t(isVideo() ? "mediaSleepFilm" : "mediaSleepEnd")], ["chapter", t("sleepChapter")]], sleep()?.minutes ?? null, (v) => { setSleep(v); again(); }),
];

/** Sound tracks and subtitles. */
export const tracksCard = ({ audio, setAudio, texts, setText, addText, look, setLook, isVideo }) => (again) => [
  audio().length > 1 ? part("mediaAudio") : null,
  audio().length > 1 ? picks(audio().map((a) => ({ ...a, run: async () => { await setAudio(a.id); again(); } }))) : null,
  audio().length > 1 ? el("hr") : null,
  part(isVideo() ? "mediaSubtitles" : "mediaLyrics"),
  picks([{ label: t("mediaOff"), on: texts().every((x) => !x.on), run: async () => { await setText(null); again(); } }, ...texts().map((x) => ({ ...x, run: async () => { await setText(x); again(); } }))]),
  el("button", { class: "button", data: { do: "addText" }, onclick: attempt(async () => { await addText(); again(); }) }, icon("plus"), t("mediaTextFile")),
  el("hr"),
  lever("mediaDelay", { min: -10, max: 10, step: 0.1, value: look().delay, show: seconds, name: "delay" }, (delay) => setLook({ delay })),
  ...(isVideo() ? [
    lever("mediaTextSize", { min: 0.5, max: 2.5, step: 0.05, value: look().size, usual: 1, show: percent, name: "size" }, (size) => setLook({ size })),
    lever("mediaTextRaise", { min: 0, max: 0.8, step: 0.01, value: look().raise, show: percent, name: "raise" }, (raise) => setLook({ raise })),
    turn("mediaTextBack", look().back, (back) => { setLook({ back }); again(); }),
  ] : []),
];

export const soundCard = ({ now, set }) => (again) => {
  const { bands, night, even } = now();
  const name = Object.keys(PRESETS).find((p) => PRESETS[p].every((v, i) => v === bands[i])) ?? null;
  return [
    part("mediaEqualizer"),
    choice(Object.keys(PRESETS).map((p) => [p, t(`mediaEq_${p}`)]), name, (p) => { set({ bands: PRESETS[p] }); again(); }),
    el("div", { class: "bands" }, ...BANDS.map((hertz, i) => {
      const label = hertz < 1000 ? String(hertz) : `${hertz / 1000}k`;
      return el("label", {}, el("input", { type: "range", min: -MOST, max: MOST, step: 0.5, value: bands[i], title: `${label} Hz`, "aria-label": `${label} Hz`, data: { band: i },
        oninput: (e) => { set({ bands: now().bands.map((b, k) => (k === i ? Number(e.target.value) : b)) }); }, ondblclick: (e) => { e.target.value = "0"; set({ bands: now().bands.map((b, k) => (k === i ? 0 : b)) }); } }), label);
    })),
    el("hr"),
    turn("mediaEven", even, (v) => { set({ even: v }); again(); }),
    el("p", { class: "muted small" }, t("mediaEvenNote")),
    turn("mediaNight", night, (v) => { set({ night: v }); again(); }),
    el("p", { class: "muted small" }, t("mediaNightNote")),
  ];
};

export const PLAIN = { light: 1, contrast: 1, color: 1, turned: 0, flip: false, zoom: 1, shape: "own" };
export const SHAPES = ["own", "4:3", "16:9", "21:9", "fill"];
export const imageCard = ({ now, set }) => (again) => [
  part("mediaImage"),
  ...[["light", "mediaLight"], ["contrast", "mediaContrast"], ["color", "mediaColor"]].map(([name, label]) => lever(label, { min: 0, max: 2, step: 0.02, value: now()[name], usual: 1, show: percent, name }, (v) => set({ [name]: v }))),
  lever("mediaZoom", { min: 1, max: 4, step: 0.05, value: now().zoom, usual: 1, show: percent, name: "zoom" }, (zoom) => set({ zoom })),
  part("mediaShape"),
  choice(SHAPES.map((s) => [s, /^\d/.test(s) ? s : t(`mediaShape_${s}`)]), now().shape, (shape) => { set({ shape }); again(); }),
  el("div", { class: "row" },
    el("button", { class: "button", data: { do: "turn" }, onclick: () => { set({ turned: (now().turned + 90) % 360 }); } }, icon("rotate"), t("mediaTurn")),
    el("button", { class: "button", data: { do: "flip" }, onclick: () => { set({ flip: !now().flip }); } }, icon("flip"), t("mediaFlip"))),
  el("button", { class: "button", data: { do: "plain" }, onclick: () => { set(PLAIN); again(); } }, t("mediaPlain")),
];
