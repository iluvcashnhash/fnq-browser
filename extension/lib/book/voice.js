/** Follows the voice while this book is read aloud. The hidden page leads it, also when this page is closed. */
import { onEvent, send } from "../ui.js";

/** `show(book)` gets what sounds now, `hide()` tells that it is over. Both come only when something has changed. */
export function setUpVoice({ id, show, hide }) {
  let now = null;
  let busy = null, again = false;

  async function look() {
    const { book, status } = await send({ action: "reading", order: "state" });
    const ours = book?.id === id && status !== "idle" ? { ...book, status } : null;
    const changed = JSON.stringify(ours) !== JSON.stringify(now);
    const before = now;
    now = ours;
    if (!changed) return;
    if (ours) await show(ours, before); else hide();
  }
  async function refresh() {
    if (busy) { again = true; return busy; }
    busy = (async () => { do { again = false; await look(); } while (again); })();
    try { await busy; } catch (e) { console.warn("fnq:", e.code, e.message); } finally { busy = null; }
  }

  onEvent((event) => { if (event === "reading") refresh(); });
  return {
    refresh,
    get now() { return now; },
    get on() { return now !== null; },
    /** The place belongs to the voice as long as it is heard. */
    get leads() { return now !== null && now.status !== "paused"; },
    order: (order) => send({ action: "reading", order }),
  };
}
