/** The obvious way: listen at the window, before the page does. */
const clean = async (file) => {
  await new Promise((r) => setTimeout(r, 60)); // cleaning takes a moment
  return new File([(await file.text()).replaceAll("SECRET", "CLEANED")], file.name, { type: file.type });
};
const list = async (files) => { const dt = new DataTransfer(); for (const f of await Promise.all(files.map(clean))) dt.items.add(f); return dt; };
let ours = false;
const send = (target, event) => { ours = true; try { return target.dispatchEvent(event); } finally { ours = false; } };
const halt = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

for (const name of ["input", "change"]) addEventListener(name, async (e) => {
  const input = e.target;
  if (ours || !(input instanceof HTMLInputElement) || input.type !== "file") return;
  halt(e);
  if (name === "input" || !input.files.length) return;
  const files = [...input.files];
  input.value = "";
  input.files = (await list(files)).files;
  send(input, new Event("input", { bubbles: true, composed: true }));
  send(input, new Event("change", { bubbles: true }));
}, true);

for (const [name, key, Kind] of [["drop", "dataTransfer", DragEvent], ["paste", "clipboardData", ClipboardEvent]]) addEventListener(name, async (e) => {
  if (ours || !e[key]?.files.length) return;
  halt(e);
  const { target, clientX, clientY } = e;
  const dt = await list([...e[key].files]);
  send(target, new Kind(name, { [key]: dt, bubbles: true, cancelable: true, composed: true, clientX, clientY }));
}, true);
