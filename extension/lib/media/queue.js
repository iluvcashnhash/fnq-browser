/** What plays after this: the rest of the folder, or a list of the owner. */
import { attempt, el, host, icon, t, toast } from "../ui.js";
import { openMenu } from "../menu.js";
import { askName, confirmThat } from "../dialog.js";
import { allLists, allMedia, clock, stem } from "./files.js";

export const REPEATS = ["off", "all", "one"];

export class Queue {
  /** `open(item)` plays one. An item is `{ id }` of an entry, or `{ from, name }` of a neighbour of an entry. */
  constructor(box, { open, changed }) {
    Object.assign(this, { box, open, changed, items: [], now: -1, list: null, shuffle: false, repeat: "off", order: [] });
  }

  /** The files of the folder that are of the same kind. */
  async folder(entry, files) {
    this.list = null;
    this.items = files.filter(([, kind]) => kind === entry.kind).map(([name]) => ({ from: entry.id, name, title: stem(name) }));
    this.now = this.items.findIndex((i) => i.name === entry.name);
    if (this.now < 0) { this.items = [{ id: entry.id, title: entry.title }]; this.now = 0; }
    this.mix();
  }
  async playlist(id, current) {
    const [lists, media] = await Promise.all([allLists(), allMedia()]);
    const list = lists.find((l) => l.id === id);
    if (!list) return false;
    const known = new Map(media.map((m) => [m.id, m]));
    this.list = list;
    this.items = list.items.filter((i) => known.has(i)).map((i) => ({ id: i, title: known.get(i).title, artist: known.get(i).artist, length: known.get(i).length }));
    this.now = Math.max(0, this.items.findIndex((i) => i.id === current));
    this.mix();
    return true;
  }
  /** Files that were dropped or picked together. */
  given(items, now = 0) {
    this.list = null;
    this.items = items;
    this.now = now;
    this.mix();
  }

  mix() {
    this.order = this.items.map((_, i) => i);
    if (this.shuffle) {
      for (let i = this.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.order[i], this.order[j]] = [this.order[j], this.order[i]]; }
      this.order = [this.now, ...this.order.filter((i) => i !== this.now)];
    }
    this.draw();
  }
  setShuffle(on) { this.shuffle = on; this.mix(); }

  /** The item `by` places on, or null at the end. */
  beside(by) {
    if (!this.items.length) return null;
    const at = this.order.indexOf(this.now) + by;
    if (at >= 0 && at < this.order.length) return this.order[at];
    return this.repeat === "all" && this.items.length ? this.order.at(at % this.order.length) : null;
  }
  async go(by) {
    const to = this.beside(by);
    if (to == null) return false;
    await this.to(to);
    return true;
  }
  async to(index) {
    this.now = index;
    this.draw();
    await this.open(this.items[index]);
  }
  /** What the item turned out to be, once it is open. */
  learn(index, entry) {
    const item = this.items[index];
    if (!item) return;
    Object.assign(item, { title: entry.title, artist: entry.artist, length: entry.length, id: entry.id });
    this.draw();
  }

  draw() {
    this.changed();
    const many = this.items.length > 1;
    const head = el("div", { class: "queue-head" }, el("b", { class: "ellipsis" }, this.list?.name ?? t("mediaQueue")),
      el("button", { class: "square", title: t("mediaShuffle"), "aria-label": t("mediaShuffle"), "aria-pressed": this.shuffle, disabled: !many, data: { do: "shuffle" }, onclick: () => this.setShuffle(!this.shuffle) }, icon("shuffle")),
      el("button", { class: "square", title: t(`mediaRepeat_${this.repeat}`), "aria-label": t(`mediaRepeat_${this.repeat}`), "aria-pressed": this.repeat !== "off", data: { do: "repeat", repeat: this.repeat },
        onclick: () => { this.repeat = REPEATS[(REPEATS.indexOf(this.repeat) + 1) % 3]; this.draw(); } }, icon("repeat")),
      el("button", { class: "square", title: t("mediaLists"), "aria-label": t("mediaLists"), "aria-haspopup": "menu", data: { do: "lists" }, onclick: attempt((e) => this.menu(e.currentTarget)) }, icon("more")));
    const rows = this.items.map((item, i) => {
      const row = el("li", { draggable: many, data: { index: i } }, el("button", { "aria-current": i === this.now ? "true" : "false", title: item.name ?? item.title, onclick: attempt(() => this.to(i)) },
        el("small", { class: "number" }, String(i + 1)), el("span", {}, el("span", { class: "ellipsis" }, item.title), item.artist ? el("small", { class: "ellipsis" }, item.artist) : null), item.length ? el("small", {}, clock(item.length)) : null),
      many ? el("button", { class: "square remove", title: t("mediaDrop"), "aria-label": t("mediaDrop"), onclick: () => this.drop(i) }, icon("close")) : null);
      row.addEventListener("dragstart", (e) => { this.held = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/fnq-queue", String(i)); row.classList.add("held"); });
      row.addEventListener("dragend", () => { this.held = null; this.draw(); });
      row.addEventListener("dragover", (e) => { if (this.held == null) return; e.preventDefault(); row.classList.add("target"); });
      row.addEventListener("dragleave", () => row.classList.remove("target"));
      row.addEventListener("drop", (e) => { if (this.held == null) return; e.preventDefault(); e.stopPropagation(); this.move(this.held, i); });
      return row;
    });
    const top = this.rows?.scrollTop ?? 0;
    this.rows = el("ol", { class: "queue" }, ...rows);
    this.box.replaceChildren(head, this.rows);
    this.rows.scrollTop = top;
    const current = this.rows.querySelector("[aria-current=true]");
    if (this.drawn !== this.now && this.box.checkVisibility()) { this.drawn = this.now; current?.scrollIntoView({ block: "nearest" }); }
  }

  move(from, to) {
    const current = this.items[this.now];
    const [item] = this.items.splice(from, 1);
    this.items.splice(to, 0, item);
    this.now = this.items.indexOf(current);
    this.held = null;
    this.mix();
    this.save();
  }
  drop(index) {
    if (index === this.now) return;
    const current = this.items[this.now];
    this.items.splice(index, 1);
    this.now = this.items.indexOf(current);
    this.mix();
    this.save();
  }
  /** Changes in a list of the owner stay. */
  save() {
    if (!this.list) return;
    this.list.items = this.items.map((i) => i.id);
    host("media_playlist_save", { id: this.list.id, name: this.list.name, items: this.list.items }).catch((e) => console.warn("fnq:", e.code, e.message));
  }

  /** Every item needs an entry before it can be in a list. */
  async ids() {
    for (const item of this.items) item.id ??= (await host("media_open", { id: item.from, name: item.name })).id;
    return this.items.map((i) => i.id);
  }

  async menu(at) {
    const lists = await allLists();
    const current = this.items[this.now];
    openMenu(at, [
      { label: t("mediaListSave"), icon: "plus", run: () => askName({ title: "mediaListSave", label: "mediaName", name: this.list?.name ?? "", save: async (name) => {
        if (this.items.some((i) => i.blob)) throw Object.assign(new Error("loose"), { code: "media_loose" });
        this.list = await host("media_playlist_save", { id: null, name, items: await this.ids() });
        this.draw();
        toast(t("mediaListSaved", name));
      } }) },
      ...(lists.length && current && !current.blob ? [null, ...lists.slice(0, 12).map((l) => ({ label: t("mediaListAdd", l.name), icon: "list", run: attempt(async () => {
        const id = current.id ?? (await host("media_open", { id: current.from, name: current.name })).id;
        await host("media_playlist_save", { id: l.id, name: l.name, items: [...l.items.filter((i) => i !== id), id] });
        toast(t("mediaListAdded", l.name));
      }) }))] : []),
      ...(this.list ? [null,
        { label: t("mediaListRename"), icon: "pen", run: () => askName({ title: "mediaListRename", label: "mediaName", name: this.list.name, save: async (name) => { this.list.name = name; this.save(); this.draw(); } }) },
        { label: t("mediaListRemove"), icon: "trash", danger: true, run: () => confirmThat({ title: t("mediaListRemove"), text: t("mediaListRemoveText", this.list.name), ok: t("mediaRemove"), run: async () => {
          await host("media_playlist_remove", { id: this.list.id });
          this.list = null;
          this.draw();
        } }) }] : []),
    ]);
  }
}
