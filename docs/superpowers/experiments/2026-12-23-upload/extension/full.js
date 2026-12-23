/** The same with closed parts of pages, and a hold while the file is being cleaned. */
(() => {
const clean = async (file) => {
  await new Promise((r) => setTimeout(r, 60));
  if (file.type === "image/png") return new File(["CLEANED"], file.name, { type: file.type });
  return new File([(await file.text()).replaceAll("SECRET", "CLEANED")], file.name, { type: file.type });
};
const keys = ({ altKey, ctrlKey, metaKey, shiftKey }) => ({ altKey, ctrlKey, metaKey, shiftKey });
const list = async (files) => { const dt = new DataTransfer(); for (const f of await Promise.all(files.map(clean))) dt.items.add(f); return dt; };
let ours = false;
const send = (target, event) => { ours = true; try { return target.dispatchEvent(event); } finally { ours = false; } };
const halt = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
const inside = (node) => (node instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(node) : null);
const isFile = (n) => n instanceof HTMLInputElement && n.type === "file";
/** The browser hides what is inside a closed part, so look for the field that has just got its files. */
function field(event) {
  const from = event.composedPath()[0];
  if (isFile(from)) return from;
  const look = (root) => { for (const n of root?.querySelectorAll("*") ?? []) { if (isFile(n) && n.files.length) return n; const deep = look(inside(n)); if (deep) return deep; } };
  return look(inside(from));
}
const deepest = (e) => { let n = e.composedPath()[0]; for (let r; (r = inside(n));) { const next = r.elementFromPoint(e.clientX, e.clientY); if (!next || next === n) break; n = next; } return n; };
/** Fields whose file is being cleaned, with the button that wanted to send the form meanwhile. */
const holding = new Map();

async function give(input, files) {
  input.files = files;
  send(input, new Event("input", { bubbles: true, composed: true }));
  send(input, new Event("change", { bubbles: true }));
}
async function take(input) {
  const files = [...input.files];
  input.value = ""; // from now on nobody can read the original out of the field
  holding.set(input, null);
  const { files: cleaned } = await list(files);
  const sent = holding.get(input);
  holding.delete(input);
  give(input, cleaned);
  if (sent) sent.form.requestSubmit(sent.by);
}
// "input" comes first and leaves closed parts of a page, "change" does not.
function onInput(e) {
  if (ours) return;
  const input = field(e);
  if (!input?.files.length) return;
  halt(e);
  input.getRootNode().addEventListener("change", (c) => { if (!ours) c.stopImmediatePropagation(); }, { capture: true, once: true });
  take(input);
}
function onSubmit(e) {
  const waits = [...holding.keys()].find((i) => i.form === e.target);
  if (!waits) return;
  halt(e);
  holding.set(waits, { form: e.target, by: e.submitter });
}
const KINDS = { drop: ["dataTransfer", DragEvent], paste: ["clipboardData", ClipboardEvent] };
async function onTransfer(e) {
  const [key, Kind] = KINDS[e.type];
  if (ours || !e[key]?.files.length) return;
  halt(e);
  const { type, clientX, clientY } = e;
  const target = type === "drop" ? deepest(e) : e.composedPath()[0];
  const event = { bubbles: true, cancelable: true, composed: true, clientX, clientY, ...keys(e) };
  const dt = await list([...e[key].files]);
  const open = send(target, new Kind(type, { ...event, [key]: dt }));
  if (open && type === "drop" && isFile(target)) give(target, dt.files);
  // Nobody took it, so the browser would have put the pictures into the text itself.
  if (open && type === "paste" && target.isContentEditable) for (const f of dt.files) {
    const reader = new FileReader();
    reader.onload = () => document.execCommand("insertImage", false, reader.result);
    reader.readAsDataURL(f);
  }
}
/** Adding the same function twice does nothing, so this can run as often as it likes. */
function listen() {
  for (const [name, fn] of [["input", onInput], ["submit", onSubmit], ["drop", onTransfer], ["paste", onTransfer]]) addEventListener(name, fn, true);
}
listen();
// document.open() takes all listeners away and puts a new root into the same document.
new MutationObserver(listen).observe(document, { childList: true });
})();
