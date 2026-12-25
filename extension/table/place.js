/**
 * Orders and hides the site's own elements, so that links, pictures and buttons go on working, and puts everything back.
 * Whatever is changed is written down first.
 */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.place) return;

/** Why a list cannot be ordered on the page, or null: rows in several parents, or at places that the site works out. */
function hindrance(list) {
  const els = list.items.flat(), [first] = els;
  if (!first || els.some((el) => el.parentNode !== first.parentNode)) return "parents";
  if (els.slice(0, 4).some((el) => /absolute|fixed/.test(getComputedStyle(el).position))) return "absolute";
  return null;
}

function make(list) {
  const parent = list.items[0][0].parentNode;
  const byOrder = /flex|grid/.test(getComputedStyle(parent).display);
  /** Styles as they were: `el -> { raw, plain, props }`. */
  const styles = new Map();
  const copies = new Set(), spans = [], own = new Map(), heads = new Map();
  /** The children as the site has put them. Only needed when elements move. */
  let order = byOrder ? null : [...parent.childNodes];
  let holding = false;

  function set(el, name, value) {
    let was = styles.get(el);
    if (value === null) {
      if (!was?.props.has(name)) return;
      const [old, weight] = was.props.get(name);
      was.props.delete(name);
      if (old) el.style.setProperty(name, old, weight); else el.style.removeProperty(name);
      if (was.props.size) return;
      styles.delete(el);
      // Written the way it was, unless the site has changed it meanwhile.
      el.getAttribute("style"); // or the browser forgets to take an empty one away
      if (el.style.cssText === was.plain) { if (was.raw === null) el.removeAttribute("style"); else el.setAttribute("style", was.raw); }
      return;
    }
    if (!was) styles.set(el, was = { raw: el.getAttribute("style"), plain: el.style.cssText, props: new Map() });
    if (!was.props.has(name)) was.props.set(name, [el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
    if (el.style.getPropertyValue(name) !== value || el.style.getPropertyPriority(name) !== "important") el.style.setProperty(name, value, "important");
  }

  /** An element without a box of its own is moved and hidden by its children. */
  const boxless = new WeakMap();
  const boxes = (el) => {
    if (!byOrder) return [el];
    if (!boxless.has(el)) boxless.set(el, getComputedStyle(el).display === "contents");
    return boxless.get(el) ? [...el.children] : [el];
  };

  /** Takes joined cells apart, or a row could not leave its neighbours. */
  function apart(grid) {
    if (!grid.joined) return;
    const rows = grid.rows;
    for (const [y, { tr, cells }] of rows.entries()) {
      cells.forEach((cell, x) => {
        if (!cell || cell.rowSpan === 1 || cell.parentNode !== tr || cells.indexOf(cell) !== x) return;
        spans.push([cell, cell.getAttribute("rowspan")]);
        for (const row of rows.slice(y + 1)) {
          if (row.cells[x] !== cell) break;
          const copy = cell.cloneNode(true);
          copy.removeAttribute("rowspan");
          copy.setAttribute("data-fnq", "copy");
          for (const el of [copy, ...copy.querySelectorAll("[id]")]) el.removeAttribute("id");
          const next = row.cells.slice(x + cell.colSpan).find((c) => c && c !== cell && c.parentNode === row.tr);
          row.tr.insertBefore(copy, next ?? null);
          copies.add(copy);
        }
        cell.removeAttribute("rowspan");
      });
    }
  }

  /** `rows` in their new order, and `rest` that is not to be seen. Both are lists of `{ els }`. */
  function apply(rows, rest) {
    const all = [...rows, ...rest].flatMap((r) => r.els);
    const mine = new Set(all);
    let next = 0;
    if (byOrder) [...parent.children].forEach((child, slot) => { for (const el of boxes(mine.has(child) ? all[next++] : child)) set(el, "order", String(slot + 1)); });
    else {
      const now = new Set(parent.childNodes);
      order = order.filter((n) => now.delete(n));
      for (const n of now) order.splice(n.previousSibling ? order.indexOf(n.previousSibling) + 1 : 0, 0, n);
      const wanted = order.map((n) => (mine.has(n) ? all[next++] : n));
      sort(wanted);
    }
    for (const { els } of rows) for (const el of els) for (const b of boxes(el)) set(b, "display", null);
    for (const { els } of rest) for (const el of els) for (const b of boxes(el)) set(b, "display", "none");
  }
  function sort(wanted) {
    let after = null;
    for (let i = wanted.length - 1; i >= 0; i--) {
      if (wanted[i].nextSibling !== after) parent.insertBefore(wanted[i], after);
      after = wanted[i];
    }
  }

  /** What the site itself has added and taken away finds its place in the remembered order. */
  function note(records) {
    if (byOrder) return;
    const items = new Set(list.items.flat());
    for (const { target, addedNodes, removedNodes, nextSibling, previousSibling } of records) {
      if (target !== parent) continue;
      if (removedNodes.length) { const gone = new Set(removedNodes); order = order.filter((n) => !gone.has(n)); }
      if (!addedNodes.length) continue;
      const added = [...addedNodes];
      const [before, after] = [order.indexOf(nextSibling), order.indexOf(previousSibling)];
      // A site puts a row before one that it knows, or behind the last one. Both are somewhere else now.
      const last = order.findLastIndex((n) => items.has(n));
      const at = !nextSibling ? order.length : after >= 0 && after === last && (nextSibling.nodeType !== 1 || items.has(nextSibling)) ? after + 1 : before >= 0 ? before : after + 1;
      order = order.filter((n) => !added.includes(n)).toSpliced(at, 0, ...added);
    }
  }

  /* ---------- values of the owner's own columns ---------- */

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(":host { display: inline-block !important; } span { display: inline-block; margin: 2px 6px; padding: 1px 8px; border-radius: 8px; background: #1c2140; color: #e8eaf7; font: 600 12.5px/1.6 system-ui, sans-serif; white-space: nowrap; }");
  function sign(text) {
    const host = document.createElement("fnq-value");
    // Closed, because the names and formulas of the owner are nothing for the page.
    const root = host.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = [sheet];
    const span = document.createElement("span");
    span.textContent = text;
    root.append(span);
    return { host, span, text };
  }
  /** Shows texts in the rows. `columns` are `{ id, name }`, and `where(row, column)` is the element behind which a value stands. */
  function show(rows, columns, textOf, where) {
    const wanted = new Set(columns.map((c) => c.id));
    const key = (c) => c.id;
    const last = list.kind === "table" && list.grid.heads.length ? list.grid.heads.at(-1).find(Boolean)?.closest("tr") : null;
    for (const c of columns) {
      if (!last) break;
      let h = heads.get(c.id);
      if (!h) { const cell = last.lastElementChild.cloneNode(false); cell.removeAttribute("id"); cell.removeAttribute("colspan"); cell.removeAttribute("rowspan"); cell.setAttribute("data-fnq", "own"); const s = sign(c.name); cell.append(s.host); heads.set(c.id, h = { cell, ...s }); }
      if (h.span.textContent !== c.name) h.span.textContent = c.name;
      if (h.cell.parentNode !== last) last.append(h.cell);
    }
    for (const [id, h] of heads) if (!wanted.has(id)) { h.cell.remove(); heads.delete(id); }
    const present = new Set();
    for (const row of rows) {
      const [first] = row.els;
      present.add(first);
      let mine = own.get(first);
      if (!mine) own.set(first, mine = new Map());
      for (const [id, v] of mine) if (!wanted.has(id)) { (v.cell ?? v.host).remove(); mine.delete(id); }
      for (const c of columns) {
        const text = textOf(row, c);
        let v = mine.get(key(c));
        if (!v) {
          v = sign(text);
          if (list.kind === "table") { v.cell = document.createElement("td"); v.cell.className = first.lastElementChild?.className ?? ""; v.cell.setAttribute("data-fnq", "own"); v.cell.append(v.host); }
          mine.set(c.id, v);
        }
        if (v.text !== text) { v.text = text; v.span.textContent = text; }
        v.span.hidden = !text;
        v.span.style.display = text ? "" : "none";
        if (v.cell) { if (v.cell.parentNode !== first) first.append(v.cell); } else if (!v.host.isConnected || v.beside !== where(row, c)) {
          const el = v.beside = where(row, c);
          if (el && !row.els.includes(el)) el.after(v.host); else (el ?? first).append(v.host);
        }
      }
    }
    for (const [el, mine] of own) if (!present.has(el)) { for (const v of mine.values()) (v.cell ?? v.host).remove(); own.delete(el); }
  }

  /** Hides whole columns of a simple table. `hidden` has their numbers. */
  function hide(hidden) {
    if (list.kind !== "table") return;
    const lines = [...list.grid.heads, ...list.grid.rows.map((r) => r.cells)];
    if (lines.some((l) => new Set(l).size !== l.length || l.some((c) => !c))) return;
    for (const line of lines) line.forEach((cell, i) => set(cell, "display", hidden.has(i) ? "none" : null));
  }

  /** Keeps the end of an endless list out of sight, or a filter would make the site load everything. */
  function hold(on) {
    if (holding === on) return;
    holding = on;
    set(list.kind === "table" ? list.box : parent, "margin-bottom", on ? "300vh" : null);
  }

  function restore() {
    for (const mine of own.values()) for (const v of mine.values()) (v.cell ?? v.host).remove();
    for (const h of heads.values()) h.cell.remove();
    own.clear();
    heads.clear();
    for (const c of copies) c.remove();
    copies.clear();
    for (const [cell, span] of spans.splice(0)) cell.setAttribute("rowspan", span);
    for (const [el, { props }] of [...styles]) for (const name of [...props.keys()]) set(el, name, null);
    if (order) { const now = new Set(parent.childNodes); sort(order.filter((n) => now.has(n))); }
    holding = false;
  }
  /** The list itself, renewed by the reader, stays the same for this file. */
  const follow = (fresh) => { list = fresh; };

  if (list.kind === "table") apart(list.grid);
  return { parent, byOrder, apart, apply, note, show, hide, hold, restore, follow, get holding() { return holding; } };
}

lib.place = { hindrance, make };
})();
