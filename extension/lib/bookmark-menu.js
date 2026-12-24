/** The entry in the menu of every web page that puts it among the bookmarks of a folder. */
import { fullName } from "./tree.js";

const ROOT = "to-marks";
const PLACE = "to-marks:";
const WHERE = { contexts: ["page"], documentUrlPatterns: ["http://*/*", "https://*/*"] };

const create = (props) => new Promise((done) => chrome.contextMenus.create({ ...props, ...WHERE }, () => {
  if (chrome.runtime.lastError) console.warn("fnq:", chrome.runtime.lastError.message);
  done();
}));

let work = Promise.resolve();
/** Writes the list of folders anew. One after another, or two lists would mix. `ask` sends a request to the host. */
export function renew(ask) {
  work = work.then(async () => {
    const folders = await ask({ op: "folder_list" });
    await chrome.contextMenus.remove(ROOT).catch(() => {}); // the first time there is none
    if (!folders.length) return;
    await create({ id: ROOT, title: chrome.i18n.getMessage("pageToMarks") });
    // A single & would only underline the next letter.
    for (const f of folders) await create({ id: PLACE + f.id, parentId: ROOT, title: fullName(folders, f.id).replaceAll("&", "&&") });
  }).catch((e) => console.warn("fnq:", e.code, e.message));
  return work;
}

/** The folder that was chosen, or null when the click was on something else. */
export const folderIn = ({ menuItemId }) => (String(menuItemId).startsWith(PLACE) ? menuItemId.slice(PLACE.length) : null);
export async function mark(ask, folder, tab) {
  const { refused } = await ask({ op: "shelf_add", folder, group: null, links: [{ title: (tab.title ?? "").slice(0, 200), url: tab.url, kind: "bookmark" }] });
  if (refused) throw Object.assign(new Error("not an address"), { code: "not_an_address" });
}
