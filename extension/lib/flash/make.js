/** On the board: lets the owner's own Codex or Claude Code make flashcards, and shows them as a draft. */
import { attempt, el, explain, host, icon, onEvent, t, toast } from "../ui.js";
import { showDialog } from "../dialog.js";
import { notesOf } from "../canvas/outline.js";
import { preview, sides } from "./edit.js";
import { loadSets, setField } from "./sets.js";

const NAMES = { codex: "Codex", claude: "Claude Code" };
const MAKERS = { codex: "OpenAI", claude: "Anthropic" };
const MOST = 150_000; // letters in one run

/** Things that have to be said in the agent's own words. */
const tell = (e) => (e.code === "flash_failed" ? t("flashFailed", e.message || "?") : explain(e));

/** `stage` offers `board()`, its `name()`, `settled()` and `cards()`. */
export function setupFlash(stage) {
  let making = null; // the board that this page has asked for
  let dialog = null;
  const button = document.querySelector("#flash");
  const show = (d) => { dialog?.close(); dialog = d; d.addEventListener("close", () => { if (dialog === d) dialog = null; }); return showDialog(d); };
  const working = (on) => { button.classList.toggle("working", on); };

  /** `list` are some cards, or nothing for all of them. */
  const ask = attempt(async (list) => {
    if (making) return progress();
    await stage.settled();
    if (!list && await draft()) return;
    const [seen, busy, { flashApp = "codex" }] = await Promise.all([host("flash_seen"), host("flash_busy"), chrome.storage.local.get("flashApp")]);
    if (busy) return toast(t("error_flash_busy"));
    const all = notesOf(list ?? stage.cards());
    if (!all.length) return toast(t("nothingToCopy"));
    const fresh = all.filter((n) => seen[n.card] !== n.rev);
    const again = el("input", { type: "checkbox", checked: !fresh.length, disabled: !fresh.length });
    const about = el("p", {});
    const note = el("p", { class: "muted" });
    const apps = el("div", { class: "stack", role: "radiogroup", "aria-label": t("flashWho") }, el("p", { class: "muted" }, t("flashLooking")));
    const go = el("button", { class: "button main", id: "flash-go", disabled: true }, t("flashGo"));
    const chosen = () => (again.checked ? all : fresh);
    let ready = [];
    const update = () => {
      const app = apps.querySelector("input:checked")?.value;
      const notes = chosen();
      const letters = notes.reduce((sum, n) => sum + n.text.length, 0);
      about.textContent = letters > MOST ? t("error_flash_large") : t("flashSize", notes.length, letters.toLocaleString());
      note.textContent = app ? t("flashCloud", MAKERS[app]) : "";
      go.disabled = !app || letters > MOST || !ready.some((a) => a.app === app);
    };
    const d = el("dialog", { id: "flash-ask" }, el("h2", {}, t("flashcards")), el("form", { onsubmit: (e) => {
      e.preventDefault();
      const app = apps.querySelector("input:checked").value;
      chrome.storage.local.set({ flashApp: app });
      run(app, chosen());
    } }, about,
    fresh.length < all.length ? el("label", { class: "choice" }, again, el("span", {}, t("flashAgain", all.length - fresh.length))) : null,
    apps, note,
    el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => d.close() }, t("cancel")), go)));
    d.addEventListener("change", update);
    show(d);
    update();
    const found = await host("flash_apps");
    ready = found.filter((a) => a.signed);
    apps.replaceChildren(...found.flatMap(({ app, found: there, signed, login }) => [
      el("label", { class: "choice" }, el("input", { type: "radio", name: "app", value: app, disabled: !signed, checked: signed && (app === flashApp || ready.length === 1) }),
        el("span", {}, el("b", {}, NAMES[app]), signed ? null : el("small", { class: "muted" }, t(there ? "flashSignedOut" : "flashNotFound")))),
      there && !signed ? el("div", { class: "login" }, el("code", {}, login), el("button", { type: "button", class: "square", title: t("copyText"), "aria-label": t("copyText"), onclick: attempt(async () => { await navigator.clipboard.writeText(login); toast(t("flashLoginCopied")); }) }, icon("copy"))) : null,
    ].filter(Boolean)));
    update();
  });

  function progress() {
    const d = el("dialog", { id: "flash-work" }, el("h2", {}, t("flashcards")), el("div", { class: "stack" },
      el("progress", {}), el("p", { role: "status" }, t("flashWorking")), el("p", { class: "muted" }, t("flashMayClose")),
      el("div", { class: "row end" }, el("button", { class: "button danger", onclick: attempt(() => host("flash_stop")) }, t("flashStop")), el("button", { class: "button", onclick: () => d.close() }, t("close")))));
    show(d);
  }

  async function run(app, notes) {
    const board = stage.board();
    making = { board };
    working(true);
    progress();
    try {
      const cards = new Set(notes.map((n) => n.card));
      const known = (await allFlashes()).filter((f) => cards.has(f.card)).map((f) => f.front);
      const { count } = await host("flash_make", { app, board, items: notes, known });
      making = null;
      if (!count) { dialog?.close(); toast(t("flashNone")); } else if (board === stage.board()) offer(); else dialog?.close();
    } catch (e) {
      making = null;
      console.warn("fnq:", e.code, e.message);
      if (dialog?.id === "flash-work") dialog.close();
      toast(tell(e));
    } finally { working(false); }
  }

  /** The draft opens by itself only while somebody waits for it. */
  const offer = () => (dialog?.id === "flash-work" ? attempt(draft)() : toast(t("flashDraftReady"), { label: t("flashCheck"), run: attempt(draft) }));

  /** Shows the draft of this board. Answers whether there is one. */
  async function draft() {
    const board = stage.board();
    const [made, { sets }] = await Promise.all([host("flash_draft", { board }), loadSets()]);
    if (!made || board !== stage.board()) return false;
    const titles = new Map(stage.cards().map((c) => [c.id, c.title]));
    // What is made from a board goes to the set of this board.
    const into = setField(sets, sets.find((s) => s.board === (board ?? ""))?.id ?? sets.find((s) => s.name === stage.name())?.id, stage.name());
    const rows = el("div", { class: "drafts" });
    const save = el("button", { class: "button main", id: "flash-save" });
    const count = () => { save.textContent = rows.childElementCount ? t("flashSave", rows.childElementCount) : t("flashSaveNone"); };
    rows.append(...made.cards.map((c) => {
      const fields = sides(c.front, c.back);
      const row = el("fieldset", { class: "draft-card" }, titles.get(c.card) ? el("small", { class: "muted ellipsis" }, titles.get(c.card)) : null, ...fields.flatMap((f) => [f, preview(f)]),
        el("button", { type: "button", class: "square", title: t("flashDrop"), "aria-label": t("flashDrop"), onclick: () => { const next = row.nextElementSibling ?? row.previousElementSibling; row.remove(); count(); (next?.querySelector("button") ?? save).focus(); } }, icon("close")));
      row.read = () => ({ card: c.card, front: fields[0].value.trim(), back: fields[1].value.trim() });
      return row;
    }));
    count();
    const d = el("dialog", { id: "flash-draft" }, el("h2", {}, t("flashDraft")), el("form", { onsubmit: attempt(async (e) => {
      e.preventDefault();
      const cards = [...rows.children].map((r) => r.read()).filter((c) => c.front && c.back);
      const set = into.read();
      if (cards.length && set?.name === "") return into.node.querySelector("input").focus();
      save.disabled = true;
      try {
        const kept = await host("flash_add", { board, cards, seen: made.seen, draft: true, set });
        d.close();
        toast(t("flashSaved", cards.length), cards.length ? { label: t("flashStart"), run: () => chrome.tabs.create({ url: chrome.runtime.getURL(`flash.html#go=${kept.set}`) }) } : undefined);
      } finally { save.disabled = false; }
    }) }, el("p", { class: "muted" }, t("flashDraftNote")), rows, into.node,
    el("div", { class: "row end" },
      el("button", { type: "button", class: "button danger", onclick: attempt(async () => { await host("flash_draft_drop", { board }); d.close(); }) }, t("flashDropAll")),
      el("button", { type: "button", class: "button", onclick: () => d.close() }, t("later")), save)));
    show(d);
    return true;
  }

  button.addEventListener("click", () => ask());
  /** Tells that a draft waits here, for example because the tab was closed while it was made. */
  const look = async () => { if (!making && !dialog && await host("flash_draft", { board: stage.board() })) toast(t("flashDraftReady"), { label: t("flashCheck"), run: attempt(draft) }); };
  onEvent((event, { by }) => { if (event === "flash" && by === "agent" && !document.hidden) look().catch(() => {}); });
  return { ask, look: () => look().catch((e) => console.warn("fnq:", e.code, e.message)) };
}

export async function allFlashes() {
  const out = [];
  for (let offset = 0; offset !== null;) {
    const page = await host("flash_list", { offset });
    // The host leaves out what a new card does not have yet.
    out.push(...page.flashes.map((f) => ({ level: 0, star: false, ...f })));
    offset = page.next;
  }
  return out;
}
