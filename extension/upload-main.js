/**
 * The part of the clean uploads that has to live in the page's own world. A page can see it.
 * It only makes sure that uploads pass by upload-page.js, and tells it about those that cannot.
 */
(() => {
if (Object.hasOwn(HTMLInputElement.prototype, "fnqUpload")) return; // a page can get this file twice
Object.defineProperty(HTMLInputElement.prototype, "fnqUpload", { value: true });
const tell = (what) => dispatchEvent(new CustomEvent("fnq-upload", { detail: what }));

/** A field that was never put into the page sends its events nowhere, so put it there. */
function place(clicked) {
  // A click on a label is a click on its field.
  const input = clicked instanceof HTMLInputElement ? clicked : clicked instanceof HTMLElement ? clicked.closest("label")?.control : null;
  if (!(input instanceof HTMLInputElement) || input.type !== "file") return;
  if (!input.isConnected) house(input);
  // The page may take it out again before a file is chosen, so upload-page.js has to know it now.
  send.call(input, new CustomEvent("fnq-upload-field", { composed: true }));
}
function house(input) {
  const box = document.createElement("div");
  box.hidden = true;
  box.append(input.getRootNode());
  document.documentElement?.append(box);
}
const { dispatchEvent: send } = EventTarget.prototype;
for (const [proto, name] of [[HTMLElement.prototype, "click"], [HTMLInputElement.prototype, "showPicker"]]) {
  const old = proto[name];
  proto[name] = { [name](...args) { place(this); return old.apply(this, args); } }[name];
}
EventTarget.prototype.dispatchEvent = { dispatchEvent(event) { if (event?.type === "click") place(this); return send.call(this, event); } }.dispatchEvent;

// Files that a script has put into a drop have no entry and no handle. Many sites ask for nothing else.
const items = DataTransferItem.prototype;
const { webkitGetAsEntry, getAsFileSystemHandle } = items;
const entryOf = (file) => ({
  isFile: true, isDirectory: false, name: file.name, fullPath: `/${file.name}`,
  file: (done) => { setTimeout(done, 0, file); },
  getMetadata: (done) => { setTimeout(done, 0, { size: file.size, modificationTime: new Date(file.lastModified) }); },
});
items.webkitGetAsEntry = { webkitGetAsEntry() {
  const entry = webkitGetAsEntry.call(this), file = entry ? null : this.getAsFile();
  return file ? entryOf(file) : entry;
} }.webkitGetAsEntry;
if (getAsFileSystemHandle) items.getAsFileSystemHandle = { async getAsFileSystemHandle() {
  const file = this.getAsFile(); // only possible before the first wait
  return await getAsFileSystemHandle.call(this) ?? (file ? { kind: "file", name: file.name, getFile: async () => file } : null);
} }.getAsFileSystemHandle;

// Two ways that cannot be caught. The owner is told that nothing was cleaned.
if (globalThis.showOpenFilePicker) {
  const pick = showOpenFilePicker;
  globalThis.showOpenFilePicker = { async showOpenFilePicker(...args) {
    const handles = await pick.apply(this, args);
    if (handles.some((h) => /\.(jpe?g|jpe|jfif|png|webp|pdf|hei[cf]|avif|tiff?|dng|cr[23]|nef|arw)$/i.test(h.name))) tell("picker");
    return handles;
  } }.showOpenFilePicker;
}
if (globalThis.Clipboard?.prototype.read) {
  const { read } = Clipboard.prototype;
  Clipboard.prototype.read = { async read(...args) {
    const found = await read.apply(this, args);
    if (found.some((item) => item.types.some((type) => type.startsWith("image/")))) tell("clipboard");
    return found;
  } }.read;
}
})();
