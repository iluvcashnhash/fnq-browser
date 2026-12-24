/** Folders inside folders. The host lists them in the order in which one reads the tree. */
const parentOf = (folder) => folder.parent ?? null;

export const childrenOf = (folders, id = null) => folders.filter((f) => parentOf(f) === id);
/** From the top down to the folder itself. */
export function pathOf(folders, id) {
  const path = [];
  for (let at = id; at !== null;) {
    const folder = folders.find((f) => f.id === at);
    if (!folder || path.includes(folder)) break;
    path.unshift(folder);
    at = parentOf(folder);
  }
  return path;
}
/** Where a folder lies, in words. Empty at the top. */
export const above = (folders, id) => pathOf(folders, id).slice(0, -1).map((f) => f.name).join(" / ");
export const fullName = (folders, id) => pathOf(folders, id).map((f) => f.name).join(" / ");
export const isInside = (folders, id, outer) => pathOf(folders, id).some((f) => f.id === outer);

/** The folders of the top, and the branch that leads to the current one unfolded. */
export function branch(folders, current) {
  const open = new Set([null, ...pathOf(folders, current).map((f) => f.id)]);
  return folders.filter((f) => open.has(parentOf(f))).map((folder) => ({ folder, depth: pathOf(folders, folder.id).length - 1 }));
}
