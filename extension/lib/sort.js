/**
 * Lets a person drag the children of a list into another order. Children are
 * `draggable` and carry their id in `data-id`. `done` gets all ids in the new order.
 * `may` says whether the order can be changed right now.
 */
export function sortable(list, done, may = () => true) {
  let held = null;
  let before = [];
  const order = () => [...list.children].map((c) => c.dataset.id).filter(Boolean);

  list.addEventListener("dragstart", (e) => {
    held = e.target.closest?.("[draggable=true]");
    if (held?.parentElement !== list || !may()) { held = null; return; }
    before = [...list.children];
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-fnq", held.dataset.id); // text would land in any field on the way
    held.classList.add("held");
  });
  list.addEventListener("dragover", (e) => {
    if (!held) return;
    e.preventDefault();
    const over = e.target.closest("[draggable=true]");
    if (!over || over === held || over.parentElement !== list) return;
    const later = [...list.children].indexOf(over) > [...list.children].indexOf(held);
    const [a, b] = [held.getBoundingClientRect(), over.getBoundingClientRect()];
    // Past the middle only, or two neighbours of different sizes would keep swapping.
    const column = Math.abs(a.left - b.left) < 4;
    const past = column ? e.clientY - (b.top + b.height / 2) : e.clientX - (b.left + b.width / 2);
    if (later ? past > 0 : past < 0) over[later ? "after" : "before"](held);
  });
  list.addEventListener("drop", (e) => {
    if (!held) return;
    e.preventDefault();
    const changed = order().join() !== before.map((c) => c.dataset.id).filter(Boolean).join();
    finish();
    if (changed) done(order());
  });
  list.addEventListener("dragend", () => {
    if (!held) return;
    list.append(...before); // dropped elsewhere, so nothing changes
    finish();
  });
  function finish() { held?.classList.remove("held"); held = null; }
}

/** Moves only what is out of place: a row that is taken out loses its focus and a click in progress. */
export function arrange(list, nodes) {
  if (nodes.length === list.children.length && nodes.every((n, i) => n === list.children[i])) return;
  const focused = document.activeElement;
  const keep = new Set(nodes);
  for (const child of [...list.children]) if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => { if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null); });
  if (list.contains(focused)) focused.focus({ preventScroll: true });
}
