/** The dialog for a mask. Place and computer fill in the rest, so that the answers fit, and everything can be changed by hand. */
import { attempt, el, t } from "../ui.js";
import { showDialog } from "../dialog.js";
import { MACHINES, PLACES } from "./data.js";
import { makeRandom, odd, wrong } from "./make.js";

const LANGUAGE = chrome.i18n.getUILanguage();
const named = (place) => place.name[LANGUAGE.startsWith("ru") ? 1 : 0];
const SYSTEMS = { windows: "Windows", macos: "macOS", linux: "Linux" };
const card = (renderer) => /^ANGLE \([^,]+, (?:ANGLE Metal Renderer: |Mesa )?(.+?)(?: \(0x| Direct3D|, Unspecified|, OpenGL| \([A-Z]+ GT)/.exec(renderer)?.[1].replaceAll(/\((R|TM)\)/g, "") ?? renderer;

/** `save` gets the whole mask. Without `mask` a new believable one is made. */
export function editMask(mask, real, save) {
  const chrome_ = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1]), here = { ...real, chrome: chrome_ };
  let now = structuredClone(mask ?? { ...makeRandom(here, { language: LANGUAGE }), temporary: false });
  const form = el("form", { class: "mask-form" });
  const field = (name, input) => { input.name = name; return el("label", { data: { field: name } }, el("span", {}, t(`maskField_${name}`)), input); };
  const text = (value, more = {}) => el("input", { value: String(value), autocomplete: "off", spellcheck: false, required: true, ...more });
  const select = (all, value) => el("select", {}, ...all.map(([key, words]) => el("option", { value: key, selected: String(key) === String(value) }, words)));
  const hints = el("p", { class: "warn", role: "status", hidden: true });

  const place = () => PLACES.find((p) => p.timezone === now.timezone && p.languages[0] === now.languages[0] && (!now.location || Math.abs(p.latitude - now.location.latitude) < 1));
  const machine = () => MACHINES.findIndex((m) => m.gpu.renderer === now.gpu.renderer && m.os === now.os);

  /** What stands in the fields, as a mask. */
  function read() {
    const f = Object.fromEntries(new FormData(form));
    const [width, height] = f.screen.split(/\D+/).map(Number), at = f.location.trim() ? f.location.split(/[;,]\s*|\s+/).map(Number) : null;
    return { ...now, name: f.name.trim(), timezone: f.timezone.trim(), languages: f.languages.split(/[\s,]+/).filter(Boolean), os: f.os, osVersion: f.osVersion.trim(), chrome: Number(f.chrome),
      screen: { ...now.screen, width, height }, cores: Number(f.cores), memory: Number(f.memory), gpu: { vendor: f.vendor.trim(), renderer: f.renderer.trim() },
      location: at && { latitude: at[0], longitude: at[1], accuracy: now.location?.accuracy ?? 40 } };
  }
  function check() {
    const next = read(), bad = wrong(next);
    for (const label of form.querySelectorAll("[data-field]")) {
      const name = { vendor: "gpu", renderer: "gpu" }[label.dataset.field] ?? label.dataset.field;
      label.querySelector("input, select")?.setCustomValidity(bad.includes(name) ? t("maskWrong") : "");
    }
    const strange = bad.length ? [] : odd(next, here);
    hints.textContent = strange.map((h) => t(`maskOdd_${h}`)).join(" ");
    hints.hidden = !strange.length;
    return bad.length ? null : next;
  }
  function draw() {
    const more = form.querySelector("details")?.open ?? false, at = place(), pc = machine();
    form.replaceChildren(
      field("name", text(now.name, { maxLength: 60 })),
      el("label", {}, el("span", {}, t("maskPlace")), Object.assign(select([...(at ? [] : [["", t("maskOwn")]]), ...PLACES.map((p) => [p.id, named(p)])], at?.id ?? ""), { onchange: (e) => {
        const p = PLACES.find((x) => x.id === e.target.value), old = at && named(at);
        if (!p) return;
        now = { ...read(), timezone: p.timezone, languages: [...p.languages], location: { latitude: p.latitude, longitude: p.longitude, accuracy: 40 } };
        if (!now.name || now.name === old) now.name = named(p);
        draw();
      } })),
      el("label", {}, el("span", {}, t("maskComputer")), Object.assign(select([...(pc < 0 ? [["", t("maskOwn")]] : []), ...MACHINES.map((m, n) => [n, `${SYSTEMS[m.os]}, ${card(m.gpu.renderer)}`])], pc < 0 ? "" : pc), { onchange: (e) => {
        const m = MACHINES[e.target.value];
        if (!m) return;
        const [width, height] = m.screens.find(([, , d]) => d === real.dpr) ?? m.screens[0];
        now = { ...read(), os: m.os, osVersion: m.versions[0], gpu: { ...m.gpu }, cores: m.cores[0], memory: m.memory[0], screen: { width, height, taskbar: m.taskbar }, chrome: chrome_ };
        draw();
      } })),
      el("details", { open: more }, el("summary", {}, t("maskMore")), el("div", { class: "mask-more" },
        field("languages", text(now.languages.join(", "))), field("timezone", text(now.timezone)),
        field("location", text(now.location ? `${now.location.latitude}, ${now.location.longitude}` : "", { required: false, placeholder: t("maskNoPlace") })),
        field("os", select(Object.entries(SYSTEMS), now.os)), field("osVersion", text(now.osVersion)), field("chrome", text(now.chrome, { inputMode: "numeric" })),
        field("screen", text(`${now.screen.width} × ${now.screen.height}`)), field("cores", text(now.cores, { inputMode: "numeric" })), field("memory", select([4, 8, 16, 32].map((n) => [n, `${n} GB`]), now.memory)),
        field("vendor", text(now.gpu.vendor)), field("renderer", text(now.gpu.renderer)))),
      hints, mask ? el("p", { class: "muted small" }, t("maskEditNote")) : "",
      el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => { now = { ...makeRandom(here, { language: LANGUAGE }), id: now.id, temporary: false, color: now.color }; draw(); } }, t("maskDice")), el("span", { class: "space" }),
        el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main" }, t("save"))));
    check();
  }
  form.addEventListener("input", check);
  form.addEventListener("invalid", () => { form.querySelector("details").open = true; }, true);
  form.addEventListener("submit", attempt(async (e) => {
    e.preventDefault();
    const next = check();
    if (!next) return;
    await save(next);
    dialog.close();
  }));
  const dialog = el("dialog", { id: "mask-edit" }, el("h2", {}, t(mask ? "maskEdit" : "maskNew")), form);
  draw();
  showDialog(dialog);
}
