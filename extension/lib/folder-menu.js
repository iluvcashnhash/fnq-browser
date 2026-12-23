/** What can be done with a folder. The new tab and the panel share it. */
import { attempt, host, send, t, toast } from "./ui.js";
import { COLORS, openMenu } from "./menu.js";
import { askName, confirmThat } from "./dialog.js";
import { editLook } from "./look-dialog.js";

/** Goes to the folder's own page. An unused new tab turns into it. */
export const openSpace = (folder, windowId) => send({ action: "space", folder, windowId, spare: history.length <= 1 });

export const newFolder = (folders, windowId) => askName({
  title: "newFolder", label: "folderName", ok: "create", color: COLORS[folders.length % COLORS.length],
  save: async (name, color) => {
    const folder = await host("folder_create", { name });
    if (folder.color !== color) await host("folder_update", { id: folder.id, name, color });
    await openSpace(folder.id, windowId);
  },
});

const remove = (folder) => confirmThat({
  title: t("deleteNamed", folder.name), text: t("deleteFolderNote"), ok: t("deleteFolder"), run: () => host("folder_delete", { id: folder.id }),
});

export const editFolder = (folder) => askName({
  title: "editFolder", label: "folderName", name: folder.name, color: folder.color,
  save: (name, color) => host("folder_update", { id: folder.id, name, color }),
  more: [{ label: "deleteFolder", run: () => remove(folder) }],
});

export function folderMenu(at, folder, folders, windowId) {
  const place = folders.findIndex((f) => f.id === folder.id);
  const move = (by) => attempt(() => {
    const ids = folders.map((f) => f.id);
    [ids[place], ids[place + by]] = [ids[place + by], ids[place]];
    return host("folder_reorder", { ids });
  });
  openMenu(at, [
    { label: t("openFolder"), icon: "folder", run: attempt(() => openSpace(folder.id, windowId)) },
    { label: t("folderBoard"), icon: "board", run: attempt(() => send({ action: "board", board: folder.id, windowId })) },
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
    ...(place < folders.length - 1 ? [{ label: t("moveRight"), icon: "right", run: move(1) }] : []),
    { label: t("deleteFolder"), icon: "trash", danger: true, run: () => remove(folder) },
  ]);
}
