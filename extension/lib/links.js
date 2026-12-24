/** Links of the person's own in the quick access of the new tab. They stay in the browser. */
import { attempt, el, favicon, t, toast } from "./ui.js";
import { askName } from "./dialog.js";
import { openMenu } from "./menu.js";
import { addressOf } from "./web.js";

/** More would not fit next to the chats. */
const MOST = 5;
const add = document.querySelector("#link-add");

const read = async () => (await chrome.storage.local.get({ quickLinks: [] })).quickLinks;
/** `fn` changes the list as it is now. Other new tabs wait until it is stored. */
const change = (fn) => navigator.locks.request("quick-links", async () => {
  const links = await read();
  const before = links.length;
  fn(links);
  if (links.length > Math.max(MOST, before)) throw Object.assign(new Error("no room for another link"), { code: "links_full" });
  await chrome.storage.local.set({ quickLinks: links });
});

function valid(text) {
  const address = addressOf(text);
  if (!address || !URL.canParse(address)) throw Object.assign(new Error("not an address"), { code: "bad_address" });
  return new URL(address).href;
}
/** Without a name of its own a link goes by its site. */
const nameOf = (link) => link.name || new URL(link.url).hostname.replace(/^www\./, "");

const ask = (title, link, save) => askName({
  title, label: "linkAddress", name: link.url, max: 2000, also: { label: "linkName", value: link.name, max: 100 },
  save: (address, _color, name) => save({ url: valid(address), name: name.trim() }),
});
const edit = (link) => ask("editLink", link, (fields) => change((links) => {
  const now = links.find((l) => l.id === link.id);
  if (!now) throw Object.assign(new Error("the link is gone"), { code: "not_found" });
  Object.assign(now, fields);
}));
async function remove(link) {
  let at;
  await change((links) => {
    at = links.findIndex((l) => l.id === link.id);
    if (at >= 0) links.splice(at, 1);
  });
  if (at < 0) return;
  toast(t("linkRemoved"), { label: t("undo"), run: attempt(() => change((links) => { links.splice(at, 0, link); })) });
}

async function draw() {
  const links = await read();
  for (const old of add.parentElement.querySelectorAll("a")) old.remove();
  add.after(...links.map((link) => el("a", {
    href: link.url, title: nameOf(link), oncontextmenu: (e) => openMenu(e, [
      { label: t("editLink"), icon: "pen", run: () => edit(link) },
      { label: t("removeLink"), icon: "trash", danger: true, run: attempt(() => remove(link)) },
    ]),
  }, el("img", { src: favicon(link.url), alt: nameOf(link) }))));
  add.hidden = links.length >= MOST;
}
const show = () => draw().catch((e) => console.warn("fnq:", e.message));

add.addEventListener("click", () => ask("newLink", { url: "", name: "" }, (fields) => change((links) => { links.push({ id: crypto.randomUUID(), ...fields }); })));
chrome.storage.local.onChanged.addListener((changes) => { if (changes.quickLinks) show(); });
show();
