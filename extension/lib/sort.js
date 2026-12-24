/**
 * Lets a person drag the children of a list into another order. Children are
 * `draggable` and carry their id in `data-id`. `done` gets all ids in the new order.
 * `may` says whether the order can be changed right now. With `into`, a child can also be dropped
 * on the middle of another one: `into` gets the ids of both and returns whether that is possible, and `put` does it.
 */
export function sortable(list, done, may = () => true, { into = null, put } = {}) {
  let held = null;
  let aim = null; // the child on which the held one would be dropped
  let before = [];
  const order = () => [...list.children].map((c) => c.dataset.id).filter(Boolean);
  /** The child of the list under the pointer. It may hold a list of its own. */
  const childAt = (node) => {
    while (node && node.parentElement !== list) node = node.parentElement;
    return node?.dataset.id ? node : null;
  };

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
    const over = childAt(e.target);
    aimAt(null);
    if (!over || over === held) return;
    const later = [...list.children].indexOf(over) > [...list.children].indexOf(held);
    const [a, b] = [held.getBoundingClientRect(), over.getBoundingClientRect()];
    const column = Math.abs(a.left - b.left) < 4;
    const past = column ? (e.clientY - b.top) / b.height - 0.5 : (e.clientX - b.left) / b.width - 0.5;
    const middle = into?.(held.dataset.id, over.dataset.id) ? 0.25 : 0;
    if (Math.abs(past) < middle) return aimAt(over);
    // Past the middle only, or two neighbours of different sizes would keep swapping.
    if (later ? past > 0 : past < 0) over[later ? "after" : "before"](held);
  });
  list.addEventListener("drop", (e) => {
    if (!held) return;
    e.preventDefault();
    if (aim) {
      const [what, to] = [held.dataset.id, aim.dataset.id];
      list.append(...before);
      finish();
      return put(what, to);
    }
    const changed = order().join() !== before.map((c) => c.dataset.id).filter(Boolean).join();
    finish();
    if (changed) done(order());
  });
  list.addEventListener("dragend", () => {
    if (!held) return;
    list.append(...before); // dropped elsewhere, so nothing changes
    finish();
  });
  function aimAt(node) {
    aim?.classList.remove("target");
    aim = node;
    aim?.classList.add("target");
  }
  function finish() { aimAt(null); held?.classList.remove("held"); held = null; }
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
