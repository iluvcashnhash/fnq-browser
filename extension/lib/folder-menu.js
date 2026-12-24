/** What can be done with a folder. The new tab and the panel share it. */
import { attempt, host, send, t, toast } from "./ui.js";
import { COLORS, openMenu } from "./menu.js";
import { askName, confirmThat } from "./dialog.js";
import { editLook } from "./look-dialog.js";
import { shelvesOf } from "./shelves.js";
import { above, childrenOf, isInside } from "./tree.js";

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
  const others = folders.filter((f) => mayLieIn(folders)(folder.id, f.id));
  const button = at instanceof Element ? at : at.currentTarget;
  const move = (by) => attempt(() => {
    const ids = row.map((f) => f.id);
    [ids[place], ids[place + by]] = [ids[place + by], ids[place]];
    return host("folder_reorder", { ids });
  });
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
    { colors: folder.color, run: attempt((color) => host("folder_update", { id: folder.id, name: folder.name, color })) },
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
    ...(place > 0 ? [{ label: t("moveLeft"), icon: "left", run: move(-1) }] : []),
    ...(place < row.length - 1 ? [{ label: t("moveRight"), icon: "right", run: move(1) }] : []),
    { label: t("deleteFolder"), icon: "trash", danger: true, run: () => remove(folder) },
  ]);
}
