/** The keys of the player, and the list of them that `?` shows. */
import { el, t } from "../ui.js";
import { showDialog } from "../dialog.js";

const film = [
  ["Space K", "mediaKey_play"], ["← →", "mediaKey_five"], ["J L", "mediaKey_ten"], ["⇧← ⇧→", "mediaKey_second"], [", .", "mediaKey_frame"], ["0 … 9", "mediaKey_part"], ["Home End", "mediaKey_ends"],
  ["[ ]", "mediaKey_chapter"], ["P N", "mediaKey_file"], ["< >", "mediaKey_speed"], ["↑ ↓", "mediaKey_volume"], ["M", "mediaKey_mute"], ["R", "mediaKey_loop"], ["B", "mediaKey_mark"],
];
const video = [["C", "mediaKey_text"], ["G H", "mediaKey_delay"], ["A", "mediaKey_audio"], ["F", "mediaKey_full"], ["I", "mediaKey_pip"], ["S", "mediaKey_shot"], ["T", "mediaKey_turn"], ["+ − =", "mediaKey_zoom"]];
const photos = [["← →", "mediaKey_photo"], ["+ − 0", "mediaKey_size"], ["1", "mediaKey_real"], ["Space", "mediaKey_slides"], ["R", "mediaKey_turnPhoto"], ["V", "mediaKey_pair"], ["I", "mediaKey_notes"], ["E", "mediaKey_edit"], ["F", "mediaKey_full"]];
const always = [["Q", "mediaKey_side"], ["D", "mediaKey_board"], ["O", "mediaKey_open"], ["?", "mediaKey_help"]];

export function showKeys(kind) {
  if (document.querySelector("#keys")) return;
  const rows = (list) => list.map(([keys, label]) => el("div", {}, el("span", {}, t(label)), el("span", {}, ...keys.split(" ").filter((k) => k !== "…").flatMap((k, i) => [i ? " " : "", el("kbd", {}, k === "Space" ? t("mediaSpace") : k)]))));
  const part = (title, list) => [el("h3", {}, t(title)), ...rows(list)];
  const box = showDialog(el("dialog", { id: "keys" }, el("h2", {}, t("mediaKeys")), el("div", { class: "keys" },
    ...(kind === "photos" ? part("mediaPhotos", photos) : [...part("mediaKeysPlay", film), ...part("mediaKeysVideo", video)]), ...part("mediaKeysAlways", always))));
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
}

const CODES = { KeyK: "play", KeyJ: "back10", KeyL: "on10", Comma: "frameBack", Period: "frameOn", BracketLeft: "chapterBack", BracketRight: "chapterOn", KeyP: "previous", KeyN: "next", KeyM: "mute", KeyR: "loop", KeyB: "mark",
  KeyC: "text", KeyG: "earlier", KeyH: "later", KeyA: "audio", KeyF: "full", KeyI: "pip", KeyS: "shot", KeyT: "turn", KeyQ: "side", KeyD: "board", KeyO: "open", Equal: "zoomIn", Minus: "zoomOut", NumpadAdd: "zoomIn", NumpadSubtract: "zoomOut" };
const PHOTO = { KeyR: "turnPhoto", KeyV: "pair", KeyI: "notes", KeyE: "edit", KeyF: "full", KeyQ: "side", KeyD: "board", KeyO: "open", Equal: "larger", Minus: "smaller", NumpadAdd: "larger", NumpadSubtract: "smaller", Digit0: "whole", Digit1: "real" };

/** `acts` are the things that can be done, by name. Letters count by their place, so that they work on a Russian keyboard. */
export function setUpKeys(kind, acts) {
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog:modal, .menu:popover-open") || e.target.closest?.("input:not([type=range]), textarea, select")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const run = (name, ...args) => { if (!acts[name]) return; e.preventDefault(); acts[name](...args); };
    if (e.key === "?" || e.shiftKey && e.code === "Slash" || e.key === "F1") return run("help");
    const now = kind();
    if (now === "none") return e.code === "KeyO" ? run("open") : undefined;
    const slider = e.target.closest?.("input[type=range]");
    if (now === "photos") {
      if (slider || document.body.classList.contains("editing")) return;
      if (["ArrowRight", "PageDown"].includes(e.key)) return run("step", 1);
      if (["ArrowLeft", "PageUp"].includes(e.key)) return run("step", -1);
      if (e.key === "Home" || e.key === "End") return run("edge", e.key === "End");
      if (e.key === " " && !e.target.closest?.("button")) return run("slides");
      return PHOTO[e.code] ? run(PHOTO[e.code]) : undefined;
    }
    if (e.key === " " && !e.target.closest?.("button")) return run("play");
    if (e.key.startsWith("Arrow") && slider) return;
    if (e.key === "ArrowLeft") return run("by", e.shiftKey ? -1 : -5);
    if (e.key === "ArrowRight") return run("by", e.shiftKey ? 1 : 5);
    if (e.key === "ArrowUp") return run("louder", 0.05);
    if (e.key === "ArrowDown") return run("louder", -0.05);
    if (e.key === "Home") return run("part", 0);
    if (e.key === "End") return run("part", 1);
    if (/^(Digit|Numpad)\d$/.test(e.code) && !e.shiftKey) return run("part", Number(e.code.at(-1)) / 10);
    if (e.shiftKey && e.code === "Comma") return run("slower");
    if (e.shiftKey && e.code === "Period") return run("faster");
    if (e.code === "Equal" && !e.shiftKey) return run("zoomOff");
    if (CODES[e.code]) run(CODES[e.code]);
  });
}
