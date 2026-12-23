/** In the page's own world: a field that was never put into the page sends its events nowhere, so put it there. */
(() => {
  const place = (input) => {
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || input.isConnected) return;
    const top = input.getRootNode();
    const box = document.createElement("div");
    box.hidden = true;
    box.append(top);
    document.documentElement.append(box);
  };
  for (const [proto, name] of [[HTMLElement.prototype, "click"], [HTMLInputElement.prototype, "showPicker"]]) {
    const old = proto[name];
    proto[name] = { [name](...args) { place(this); return old.apply(this, args); } }[name];
  }
  const { dispatchEvent } = EventTarget.prototype;
  EventTarget.prototype.dispatchEvent = { dispatchEvent(e) { if (e?.type === "click") place(this); return dispatchEvent.call(this, e); } }.dispatchEvent;

  // Files that a script has put into a drop have no entry and no handle. Many sites ask for nothing else.
  const items = DataTransferItem.prototype;
  const { webkitGetAsEntry, getAsFileSystemHandle } = items;
  items.webkitGetAsEntry = { webkitGetAsEntry() {
    const entry = webkitGetAsEntry.call(this), file = entry ? null : this.getAsFile();
    return file ? { isFile: true, isDirectory: false, name: file.name, fullPath: "/" + file.name, file: (done) => { setTimeout(done, 0, file); } } : entry;
  } }.webkitGetAsEntry;
  if (getAsFileSystemHandle) items.getAsFileSystemHandle = { async getAsFileSystemHandle() {
    const file = this.getAsFile();
    return await getAsFileSystemHandle.call(this) ?? (file ? { kind: "file", name: file.name, getFile: async () => file } : null);
  } }.getAsFileSystemHandle;
})();
