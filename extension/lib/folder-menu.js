/** What can be done with a folder. The new tab and the panel share it. */
import { attempt, host, icon, send, t, toast } from "./ui.js";
import { COLORS, openMenu } from "./menu.js";
import { askName, confirmThat } from "./dialog.js";
import { editLook } from "./look-dialog.js";
import { shelvesOf } from "./shelves.js";
import { above, childrenOf, isInside } from "./tree.js";
import { has } from "./system.js";
import { editSites } from "./sites-dialog.js";

/** Goes to the folder's own page. An unused new tab turns into it. */
export const openSpace = (folder, windowId) => send({ action: "space", folder, windowId, spare: history.length <= 1 });

export const newFolder = (folders, windowId, parent = null) => askName({
  title: parent ? "newInside" : "newFolder", label: "folderName", ok: "create", color: COLORS[folders.length % COLORS.length],
  save: async (name, color) => {
    const folder = await host("folder_create", { name, ...(parent && { parent }) }); // an older host knows no parents
    if (folder.color !== color) await host("folder_update", { id: folder.id, name, color });
    await openSpace(folder.id, windowId);
  },
});

/** Puts a folder with everything inside into another one, or to the top. The folders are as they were before. */
export const putInto = attempt(async (folders, id, parent) => {
  const [folder, to] = [folders.find((f) => f.id === id), folders.find((f) => f.id === parent)];
  const row = childrenOf(folders, folder.parent ?? null).map((f) => f.id);
  await host("folder_move", { id, parent });
  toast(to ? t("folderMovedTo", folder.name, to.name) : t("folderMovedOut", folder.name), { label: t("undo"), run: attempt(async () => {
    await host("folder_move", { id, parent: folder.parent ?? null });
    await host("folder_reorder", { ids: row });
  }) });
});
/** Whether one folder may lie in the other. */
export const mayLieIn = (folders) => (id, parent) => !isInside(folders, parent, id) && (folders.find((f) => f.id === id)?.parent ?? null) !== parent;
/** Folders to choose from. Those that lie deeper tell where. */
export const folderRows = (folders, all, run) => folders.map((f) => ({ label: f.name, color: f.color, hint: above(all, f.id) || null, run: () => run(f) }));

/** The lock that a folder with one shows next to its name. */
export function lockSign(folder) {
  if (!folder.lock) return null;
  const sign = icon("lock");
  sign.classList.add("lock-sign");
  sign.dataset.lock = folder.lock;
  return sign;
}

const putLock = (folder, on) => attempt(() => host("lock_set", { id: folder.id, on }));
/** What the menu says about the lock of a folder that is not shut. */
function lockItems(folder, windowId) {
  const items = folder.kept ? [{ label: t("lockBack", folder.kept), icon: "undo", run: attempt(() => send({ action: "lock_back", folder: folder.id, windowId })) }] : [];
  if (folder.lock) {
    items.push({ label: t("lockNow"), icon: "lock", run: putLock(folder, true) }, { label: t("lockOff"), icon: "key", run: putLock(folder, false) });
  } else if (has("lock")) {
    items.push({ label: t("lockPut"), icon: "lock", run: () => confirmThat({ title: t("lockTitle", folder.name), text: t("lockNote"), ok: t("lockPut"), run: () => host("lock_set", { id: folder.id, on: true }) }) });
  }
  return items.length ? [null, ...items] : [];
}

const remove = attempt(async (folder) => {
  const [shelves, folders] = await Promise.all([shelvesOf(folder.id), host("folder_list")]);
  const count = (kind) => shelves.things.filter((x) => x.what.kind === kind).length;
  const kept = [["countMarks", count("bookmark")], ["countRepos", count("repo")], ["countVaults", count("vault")]].filter(([, n]) => n).map(([key, n]) => t(key, n)).join(", ");
  const inside = childrenOf(folders, folder.id).length;
  confirmThat({
    title: t("deleteNamed", folder.name), text: [t("deleteFolderNote"), ...(kept ? [t("deleteFolderShelves", kept)] : []), ...(inside ? [t("deleteFolderInside", inside)] : [])].join(" "),
    ok: t("deleteFolder"), run: () => host("folder_delete", { id: folder.id }),
  });
});

export const editFolder = (folder) => askName({
  title: "editFolder", label: "folderName", name: folder.name, color: folder.color,
  save: (name, color) => host("folder_update", { id: folder.id, name, color }),
  more: [{ label: "deleteFolder", run: () => remove(folder) }],
});

export function folderMenu(at, folder, folders, windowId) {
  const row = childrenOf(folders, folder.parent ?? null);
  const place = row.findIndex((f) => f.id === folder.id);
  const others = folders.filter((f) => f.lock !== "shut" && mayLieIn(folders)(folder.id, f.id));
  const button = at instanceof Element ? at : at.currentTarget;
  const move = (by) => attempt(() => {
    const ids = row.map((f) => f.id);
    [ids[place], ids[place + by]] = [ids[place + by], ids[place]];
    return host("folder_reorder", { ids });
  });
  const moves = [
    ...(place > 0 ? [{ label: t("moveLeft"), icon: "left", run: move(-1) }] : []),
    ...(place < row.length - 1 ? [{ label: t("moveRight"), icon: "right", run: move(1) }] : []),
  ];
  // Nothing of a shut folder can be changed, so it offers only to be opened.
  if (folder.lock === "shut") return openMenu(at, [{ label: t("lockOpen"), icon: "lock", run: attempt(() => openSpace(folder.id, windowId)) }, null, ...moves]);
  openMenu(at, [
    { label: t("openFolder"), icon: "folder", run: attempt(() => openSpace(folder.id, windowId)) },
    { label: t("folderBoard"), icon: "board", run: attempt(() => send({ action: "board", board: folder.id, windowId })) },
    null,
    { label: t("newInside"), icon: "plus", run: () => newFolder(folders, windowId, folder.id) },
    ...(others.length ? [{ label: t("folderInto"), icon: "folder", run: () => openMenu(button, folderRows(others, folders, (f) => putInto(folders, folder.id, f.id))) }] : []),
    ...(folder.parent ? [{ label: t("folderOut"), icon: "up", run: () => putInto(folders, folder.id, null) }] : []),
    null,
    { label: t("editFolder"), icon: "pen", run: () => editFolder(folder) },
    { label: t("folderLook"), icon: "picture", run: () => editLook(folder) },
    { label: t("incomingSites"), icon: "link", run: () => editSites(folder) },
    { colors: folder.color, run: attempt((color) => host("folder_update", { id: folder.id, name: folder.name, color })) },
    ...lockItems(folder, windowId),
    null,
    { label: t("keepTabs"), icon: "tidy", run: attempt(async () => {
      const { tabs, added } = await send({ action: "keep_tabs", folder: folder.id, windowId });
      toast(tabs ? t("tabsKept", added) : t("folderNotOpen"));
    }) },
    { label: t("sleepFolder"), icon: "moon", run: attempt(async () => {
      const count = await send({ action: "sleep", folder: folder.id, windowId });
      toast(count ? t("folderSleeps", count) : t("nothingToSleep"));
    }) },
    null,
    ...moves,
    { label: t("deleteFolder"), icon: "trash", danger: true, run: () => remove(folder) },
  ]);
}
