/**
 * Fingers on the board, which was made for a mouse. A finger is given to the page only when it is clear what it does:
 * it moved, or it left. Until then a second finger can still join it to zoom, or it can turn out to be a long press,
 * and the page never hears of it.
 */
(() => {
  const SLOP = 8; // how far a finger that only taps may tremble
  const LONG = 500; // milliseconds
  const LATE = 300; // after this a second finger no longer takes away what the first one does
  const CLICK = 80; // how long the browser's own event may take after a finger has left
  const DRAWING = new Set(["pen", "marker", "line", "arrow", "shape"]);

  const down = new Map(); // all fingers on the board, by their id -> their last place
  let first = null; // the finger that does something: { start, moves, given, when, timer }
  let pair = null; // two fingers that zoom: how far apart they were, and the middle between them
  let taps = []; // the last places of taps, for two quick ones
  let menu = 0; // when a menu was asked for by the system itself
  let twice = 0;
  let quiet = false; // the finger that leaves now has done its work, and no click comes of it

  const view = () => document.querySelector("#view");
  const tool = () => view().dataset.tool ?? "select";
  const copies = new WeakSet();
  function give(e, type = e.type, place = e) {
    const copy = new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, view: window, detail: e.detail, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true, pressure: e.pressure, width: e.width, height: e.height,
      clientX: place.clientX, clientY: place.clientY, screenX: e.screenX, screenY: e.screenY, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
    });
    copies.add(copy);
    first.start.target.dispatchEvent(copy);
  }
  /** Now the page hears of the finger, and of the way it has gone already. */
  function hand(way) {
    clearTimeout(first.timer);
    first.given = true;
    give(first.start, "pointerdown");
    if (way) for (const m of first.moves) give(m);
  }
  const swallow = (e) => { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); };
  const far = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  /** Whether the second finger may take over from the first one. */
  function joins() {
    if (!first.given) return true;
    const now = tool();
    if (now === "hand" || (now === "select" && first.start.target === view()) || DRAWING.has(now)) return true;
    return now === "select" && performance.now() - first.when < LATE;
  }
  function measure() {
    const [a, b] = [...down.values()];
    return { apart: Math.max(20, far(a, b)), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
  }
  const wheel = (at, more) => view().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, ...more }));

  addEventListener("pointerdown", (e) => {
    if (copies.has(e) || e.pointerType !== "touch") return;
    if (e.isPrimary) quiet = false;
    if (!e.target.closest?.("#view")) return;
    if (e.isPrimary) { down.clear(); pair = first = null; } // an earlier finger may have left unseen
    if (!down.size && e.target.closest(".write, .label-field, video, audio")) return; // they know fingers themselves
    down.set(e.pointerId, e);
    e.stopImmediatePropagation();
    if (down.size === 1) {
      // With a tool in hand the page keeps the finger to itself. It says so to the copy, and the browser asks here.
      if (tool() !== "select") e.preventDefault();
      first = { start: e, moves: [], given: false, when: performance.now(), timer: 0 };
      if (tool() === "select") first.timer = setTimeout(() => { first.long = quiet = true; }, LONG);
      // A card shows its buttons, and the page takes a hand that draws for one at work, only from now on.
      return;
    }
    if (down.size !== 2) return;
    if (!first) { pair = measure(); return; } // one of the two has left and come back
    if (!joins()) return;
    clearTimeout(first.timer);
    if (first.given) {
      // Back to where it began, so that nothing has moved, and then it was never meant.
      if (!DRAWING.has(tool()) && first.start.target !== view()) give(down.get(first.start.pointerId), "pointermove", first.start);
      give(first.start, "pointercancel");
    }
    first = null;
    quiet = true;
    pair = measure();
  }, true);

  addEventListener("pointermove", (e) => {
    if (copies.has(e) || !down.has(e.pointerId)) return;
    down.set(e.pointerId, e);
    if (pair && down.size === 2) {
      swallow(e);
      const now = measure();
      wheel(now, { ctrlKey: true, deltaY: -120 * Math.log(now.apart / pair.apart) }); // as a trackpad tells it
      wheel(now, { deltaX: pair.x - now.x, deltaY: pair.y - now.y });
      pair = now;
      return;
    }
    if (!first || e.pointerId !== first.start.pointerId) return swallow(e);
    if (first.given) return; // the page follows it by itself
    swallow(e);
    first.moves.push(e);
    if (!first.long && far(e, first.start) >= SLOP) hand(true);
  }, true);

  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, (e) => {
    if (copies.has(e) || !down.has(e.pointerId)) return;
    down.delete(e.pointerId);
    if (!first || e.pointerId !== first.start.pointerId) { swallow(e); pair = null; return; }
    clearTimeout(first.timer);
    const { start, given, long } = first;
    if (given) { first = null; return; }
    if (type === "pointercancel" || long) {
      swallow(e);
      first = null;
      if (type === "pointerup" && start.timeStamp > menu) setTimeout(() => ask("contextmenu", start));
      return;
    }
    hand(tool() !== "select"); // a tap, or a stroke as small as a comma
    first = null;
    // Two quick taps are a double click, which not every system tells.
    taps = [...taps.filter((t) => e.timeStamp - t.timeStamp < 350 && far(t, e) < 25), e];
    if (taps.length === 2) {
      taps = [];
      setTimeout(() => { if (twice < start.timeStamp) ask("dblclick", start); }, CLICK);
    }
  }, true);

  function ask(type, at) {
    const target = at.target.isConnected ? at.target : view();
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: at.clientX, clientY: at.clientY, detail: type === "dblclick" ? 2 : 0 });
    copies.add(event);
    target.dispatchEvent(event);
  }
  addEventListener("dblclick", (e) => { if (!copies.has(e)) twice = e.timeStamp; }, true);
  addEventListener("contextmenu", (e) => {
    if (copies.has(e)) return;
    // The system's own long press. While somebody draws or zooms it is none.
    if (pair || first?.given || (first && tool() !== "select")) return swallow(e);
    menu = e.timeStamp;
  }, true);
  // The browser makes a click of a finger, and it would choose something in the menu that has just opened under it.
  addEventListener("touchend", (e) => { if (quiet && e.cancelable) e.preventDefault(); }, { capture: true, passive: false });
})();
