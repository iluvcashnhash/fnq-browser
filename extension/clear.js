/** Clean reading: only the text of a page, in the look that suits the person's eyes. */
import { attempt, el, send, t, translate } from "./lib/ui.js";
import { markdown } from "./lib/markdown.js";
import { textOf } from "./lib/clear.js";
import { dress } from "./lib/eyes-dress.js";
import { has } from "./lib/system.js";

const $ = (s) => document.querySelector(s);
translate();
const { id: tabId, windowId } = await chrome.tabs.getCurrent();
const kept = await textOf(tabId);
const main = $("main");

const wear = async () => dress(document.documentElement, (await chrome.storage.local.get("eyes")).eyes?.now);
chrome.storage.local.onChanged.addListener((change) => { if (change.eyes) wear(); });
await wear();

if (!kept) main.append(el("p", {}, t("clearLost")));
else {
  document.title = kept.title;
  // Names of pictures are of little use without the pictures.
  const text = kept.text.replace(/!\[[^\]]*\](?!\()/g, "").replace(/\[\s*\]\([^)\s]*\)/g, "");
  main.append(el("h1", {}, kept.title), el("p", { class: "from" }, el("a", { href: kept.url }, new URL(kept.url).hostname)), ...markdown(text));
  // The page often begins with its own title.
  const second = main.querySelector("h3");
  if (second?.textContent.trim() && kept.title.startsWith(second.textContent.trim())) { $("h1").textContent = second.textContent; second.remove(); }
  $("#aloud").hidden = !has("voice") || !(await chrome.runtime.getPlatformInfo()).arch.startsWith("arm");
}

$("#aloud").addEventListener("click", attempt(async () => {
  // The panel opens first: the browser allows that only at the moment of the click.
  chrome.sidePanel.open({ windowId }).catch((e) => console.warn("fnq:", e.message));
  await send({ action: "read_text", text: main.innerText });
}));
const close = attempt(() => send({ action: "clear_close" }));
$("#back").addEventListener("click", close);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" && !(e.code === "KeyR" && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey)) return;
  e.preventDefault();
  close();
});
main.focus({ preventScroll: true });
