/** Boards and the folders that hold them: their order, their list and what can be done with one. */
import { attempt, el, host, icon, t, toast } from "./ui.js";
import { COLORS, openMenu } from "./menu.js";
import { askName, confirmThat } from "./dialog.js";
import { HOME } from "./tasks.js";
import { fullName } from "./tree.js";

const TYPE = "application/x-fnq-board";

/**
 * All boards in the order of the list: the shared one, loose ones, and then every folder with the boards in it.
 * `own` is a board that can be renamed and deleted, `main` the one that comes with a folder, `folder` the folder's id.
 */
export function shelfOf(folders, { boards, counts }) {
  const known = new Set(folders.map((f) => f.id));
  const own = boards.map((b) => ({ ...b, own: true, folder: known.has(b.folder) ? b.folder : null, path: b.name }));
  return [
    { id: null, name: t("sharedBoard"), path: t("sharedBoard"), folder: null }, ...own.filter((b) => !b.folder),
    ...folders.flatMap(({ id, color }) => {
      // Folders on different levels may have the same name.
      const name = fullName(folders, id);
      return [{ id, name, color, folder: id, main: true, path: name }, ...own.filter((b) => b.folder === id).map((b) => ({ ...b, path: `${name} / ${b.name}` }))];
    }),
  ].map((b) => ({ ...b, count: counts[b.id ?? ""] ?? 0 }));
}
const movable = (b) => Boolean(b.own) && b.id !== HOME;

/*
 * A desk is the page that shows boards:
 * `shelf()` all of them, `here()` the id of the open one, `go(id)` opens one, `changed()` loads them again,
 * `before()` runs before one is deleted, and `gone(id)` afterwards.
 */

export const newBoard = (folder, desk) => askName({
  title: "newBoard", label: "boardName", ok: "create", color: COLORS[desk.shelf().filter((b) => b.own).length % COLORS.length],
  save: async (name, color) => {
    const made = await host("board_create", { name, folder });
    if (made.color !== color) await host("board_update", { id: made.id, name, color });
    await desk.go(made.id);
  },
});

export const editBoard = (b, desk) => askName({
  title: "editBoard", label: "boardName", name: b.name, color: b.color,
  save: async (name, color) => { await host("board_update", { id: b.id, name, color }); await desk.changed(); },
  more: [{ label: "deleteBoard", run: () => confirmThat({
    title: t("deleteNamed", b.name), text: t("deleteBoardNote"), ok: t("deleteBoard"),
    run: async () => {
      await desk.before();
      await host("board_delete", { id: b.id });
      await desk.gone(b.id);
    },
  }) }],
});

async function moveBoard(b, folder, desk) {
  if (b.folder === folder) return;
  const to = desk.shelf().find((f) => f.main && f.id === folder);
  const put = async (where) => { await host("board_move", { id: b.id, folder: where }); await desk.changed(); };
  await put(folder);
  toast(to ? t("boardMovedTo", b.name, to.name) : t("boardMovedOut", b.name), { label: t("undo"), run: attempt(() => put(b.folder)) });
}

/** Rows of a menu that move a board. `at` is the element under which the folders appear. */
export function moves(b, at, desk) {
  if (!b || !movable(b)) return [];
  const others = desk.shelf().filter((f) => f.main && f.id !== b.folder);
  const to = (folder) => attempt(() => moveBoard(b, folder, desk));
  return [
    // The first menu is still closing when this one opens.
    ...(others.length ? [{ label: t("boardToFolder"), icon: "folder", run: () => openMenu(at, others.map((f) => ({ label: f.name, color: f.color, run: to(f.id) }))) }] : []),
    ...(b.folder ? [{ label: t("boardOut"), icon: "up", run: to(null) }] : []),
  ];
}

/** The menu of one board, for a right click on `e.currentTarget`. */
export function boardActions(e, b, desk) {
  e.preventDefault();
  if (b.own) openMenu(e, [...moves(b, e.currentTarget, desk), { label: t("editBoard"), icon: "pen", run: () => editBoard(b, desk) }]);
}

const unfolded = new Set();

/** The list of all boards. Folders unfold in it, and boards are dragged into them and out again. */
export function openBoards(at, desk) {
  const current = desk.shelf().find((b) => b.id === desk.here());
  if (current?.folder) unfolded.add(current.folder);
  let held = null; // the board that is being dragged
  let pick;
  const tree = el("div", { role: "presentation", class: "boards" });

  const row = (b) => el("button", {
    class: "menu-row", role: "menuitemradio", tabIndex: -1, "aria-checked": b.id === desk.here(), draggable: movable(b),
    data: { board: b.id ?? "", ...(b.color ? { color: b.color } : {}) },
    onclick: pick(() => desk.go(b.id)), oncontextmenu: (e) => boardActions(e, b, moving),
    ondragstart: (e) => { held = b; e.dataTransfer.setData(TYPE, b.id); e.dataTransfer.effectAllowed = "move"; },
    ondragend: () => { held = null; aim(null); },
  }, el("span", { class: "dot" }), el("span", { class: "ellipsis" }, b.main ? t("mainBoard") : b.name), b.count ? el("small", {}, String(b.count)) : null);

  function branch(folder, boards) {
    const open = unfolded.has(folder.id);
    return el("div", { class: "branch", data: { zone: folder.id } },
      el("div", { class: "branch-head" },
        el("button", { class: "menu-row", role: "menuitem", tabIndex: -1, "aria-expanded": String(open), data: { folder: folder.id, color: folder.color }, onclick: () => fold(folder.id, !open) },
          icon("chevron"), icon("folder"), el("span", { class: "ellipsis" }, folder.name), el("small", {}, String(boards.length))),
        el("button", { class: "square", role: "menuitem", tabIndex: -1, title: t("newBoardIn", folder.name), "aria-label": t("newBoardIn", folder.name), onclick: pick(() => newBoard(folder.id, desk)) }, icon("plus"))),
      open ? el("div", { class: "twigs", role: "group", "aria-label": folder.name }, ...boards.map(row)) : null);
  }

  function draw() {
    const shelf = desk.shelf();
    const folders = shelf.filter((b) => b.main);
    tree.replaceChildren(
      el("div", { data: { zone: "" } }, ...shelf.filter((b) => !b.folder).map(row)),
      ...(folders.length ? [el("hr"), ...folders.map((f) => branch(f, shelf.filter((b) => b.folder === f.id)))] : []));
    // A list that grew must not run out of the window.
    const box = tree.closest(".menu");
    if (box) box.style.top = `${Math.max(8, Math.min(box.offsetTop, innerHeight - box.offsetHeight - 8))}px`;
  }
  const focusOn = (name, id) => [...tree.querySelectorAll(`[data-${name}]`)].find((n) => n.dataset[name] === id)?.focus();
  function fold(id, open) {
    if (open) unfolded.add(id); else unfolded.delete(id);
    draw();
    focusOn("folder", id);
  }
  /** The same page, but the list stays open and shows where the board went. */
  const moving = { ...desk, changed: async () => { await desk.changed(); draw(); } };

  const aim = (zone) => { for (const z of tree.querySelectorAll("[data-zone]")) z.classList.toggle("target", z === zone); };
  const zoneOf = (e) => {
    const zone = held && e.target.closest("[data-zone]");
    return zone && (zone.dataset.zone || null) !== held.folder ? zone : null;
  };
  tree.addEventListener("dragover", (e) => {
    const zone = zoneOf(e);
    aim(zone);
    if (zone) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
  });
  tree.addEventListener("dragleave", (e) => { if (!tree.contains(e.relatedTarget)) aim(null); });
  tree.addEventListener("drop", attempt(async (e) => {
    const zone = zoneOf(e);
    if (!zone) return;
    e.preventDefault();
    const [b, folder] = [held, zone.dataset.zone || null];
    held = null;
    if (folder) unfolded.add(folder);
    await moveBoard(b, folder, moving);
    aim(null);
    focusOn("board", b.id);
  }));
  tree.addEventListener("keydown", (e) => {
    if (e.target.closest(".menu") !== tree.closest(".menu")) return;
    const { folder } = e.target.dataset;
    const inside = e.target.closest(".twigs")?.parentElement.dataset.zone;
    if (folder && e.key === (unfolded.has(folder) ? "ArrowLeft" : "ArrowRight")) fold(folder, !unfolded.has(folder));
    else if (inside && e.key === "ArrowLeft") focusOn("folder", inside);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  openMenu(at, [
    (run) => { pick = run; draw(); return tree; },
    null,
    { label: t("newBoard"), icon: "plus", run: () => newBoard(null, desk) },
    ...moves(current, at, desk),
    ...(current?.own ? [{ label: t("editBoard"), icon: "pen", run: () => editBoard(current, desk) }] : []),
  ]);
}
