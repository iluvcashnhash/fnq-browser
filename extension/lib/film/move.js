/** The scene in which somebody moves in from another browser: what to take, the code of the vault, and how it goes. */
import { attempt, el, explain, host, t, toast } from "../ui.js";
import { choosePassword, enterPassword } from "../vault-password.js";
import { ENGINES, chooseEngine } from "../web.js";
import { bring, close, sources } from "./browsers.js";
import { page, sky } from "./night.js";
import { sparks } from "./scenes.js";

const KINDS = { b: "filmBookmarks", h: "filmHistory", p: "filmPasswords", c: "filmCards", e: "filmExtensions" };
const LONG = 8000; // after this nobody has to wait any more

export function moveScene(film) {
  const place = document.querySelector("#move");
  let list = null, helps = false;
  let from = null; // the browser to move from, or null for a start with nothing
  let search = "google";
  const wanted = new Set("bhpce");
  let flying = null, busy = false;
  let moving = null; // a promise while something is on its way

  const step = (...parts) => place.replaceChildren(...parts);
  const part = (title, ...rest) => el("div", {}, el("h2", {}, t(title)), ...rest);
  const wide = (text, run, props = {}) => el("button", { class: "wide", onclick: run, ...props }, text);
  const quiet = (text, run) => el("button", { class: "quiet", onclick: run }, text);
  const choice = (text, on, run) => el("button", { "aria-pressed": String(on), onclick: () => { run(); choose(); } }, text);

  /* ---------- what to take ---------- */

  const chosen = () => (from ? Object.keys(KINDS).filter((k) => from.takes.includes(k) && wanted.has(k)) : []);

  function choose() {
    const what = chosen(), safe = what.some((k) => "pc".includes(k));
    const hints = [safe && t(from.file ? "filmByFile" : "filmBySafe", from.browser), what.includes("e") && t("filmByShop")].filter(Boolean);
    step(
      part("filmFrom", el("div", { class: "opts" }, ...list.map((s) => choice(s.name, s === from, () => { from = s; })), choice(t("filmNowhere"), !from, () => { from = null; }))),
      from ? part("filmWhat", el("div", { class: "opts" }, ...Object.keys(KINDS).filter((k) => from.takes.includes(k)).map((k) =>
        choice(t(KINDS[k]), wanted.has(k), () => { if (!wanted.delete(k)) wanted.add(k); }))), ...hints.map((h) => el("p", { class: "hint" }, h))) : "",
      part("filmSearch", el("div", { class: "opts" }, ...Object.entries(ENGINES).map(([key, e]) => choice(e.name(), key === search, () => { search = key; })))),
      wide(from ? t("filmTake", from.browser) : t("filmFresh"), attempt(go), { disabled: Boolean(from) && !what.length }),
    );
  }

  /* ---------- the vault ---------- */

  /** Shows a step and waits for its button. `false` means back. */
  const ask = (...build) => new Promise((done) => step(...build.map((b) => (typeof b === "function" ? b(done) : b))));

  /** Opens the vault, or makes one. `false` if somebody changed their mind. */
  async function open() {
    const { exists, unlocked, touch, password, way } = await host("vault_status");
    if (unlocked) return true;
    if (!exists) {
      const { code } = await host("vault_prepare");
      const kept = await ask(
        part("filmCode", el("div", { id: "code", "aria-label": code }, ...code.split("-").map((g) => el("span", {}, g))), el("p", { class: "hint" }, t("filmCodeText"))),
        (done) => wide(t("filmCodeKept"), () => done(true)), (done) => quiet(t("back"), () => done(false)));
      if (!kept) return false;
      await host("vault_confirm", { code });
      if (way === "password") await ask(part("vaultPasswordNew", el("p", { class: "hint" }, t("vaultPasswordText"))), (done) => choosePassword(() => done(true), "wide"), (done) => quiet(t("later"), () => done(false)));
      return true;
    }
    if (touch && !(await host("vault_unlock")).cancelled) return true;
    if (password) {
      const way = await ask((done) => part("vaultPassword", enterPassword(() => done("open"), "wide")), (done) => quiet(t("useCode"), () => done("code")), (done) => quiet(t("back"), () => done(null)));
      if (way !== "code") return way === "open";
    }
    const code = await ask((done) => el("form", { onsubmit: (e) => { e.preventDefault(); done(new FormData(e.target).get("code")); } },
      part("codeEnter", el("input", { name: "code", required: true, autocomplete: "off", spellcheck: false, "aria-label": t("codeEnter"), placeholder: "XXXX-XXXX-…" })), el("button", { class: "wide" }, t("unlock"))),
    (done) => quiet(t("back"), () => done(false)));
    if (!code) return false;
    await host("vault_unlock_code", { code });
    return true;
  }

  /** Safari and Firefox give passwords only as a file, which somebody has to make by hand. */
  async function byFile() {
    let count = 0, some = false;
    for (;;) {
      const next = await ask(
        part("filmFile", el("ol", {}, ...t(from.browser === "Safari" ? "filmFileSafari" : "filmFileFirefox").split("\n").map((l) => el("li", {}, l)))),
        some ? el("p", { class: "hint", role: "status" }, t("filmFileMore", count)) : "",
        (done) => wide(t("filmFilePick"), () => done(true)), (done) => quiet(t(some ? "filmFileEnough" : "filmFileSkip"), () => done(false)));
      if (!next) return some ? { text: t("filmAdded", count) } : { text: t("filmLeft") };
      try {
        const tally = await host("vault_import");
        if (tally.cancelled) continue;
        some = true;
        count += tally.added + tally.same;
        const left = tally.skipped ? t("filmFileLeft", tally.skipped) : "";
        if (await ask(part("filmFileDelete", el("p", { class: "hint" }, t("filmFileDeleteText"), " ", left)),
          (done) => wide(t("deleteFile"), () => done(true)), (done) => quiet(t("keepFile"), () => done(false)))) {
          await host("vault_import_cleanup");
          toast(t("fileDeleted"));
        }
      } catch (e) { toast(explain(e)); }
    }
  }

  /* ---------- moving ---------- */

  const rows = new Map(); // by kind: { text, bad, again }
  function show() {
    step(el("div", { id: "sum", role: "status" }, ...[...rows].map(([kind, { text, bad, again }]) => el("div", {}, t(KINDS[kind]),
      again ? el("button", { onclick: again }, t("filmAgain")) : el("span", {}, bad ? "" : text), bad ? el("span", { class: "bad" }, text) : null))),
    el("p", { class: "hint" }, [rows.has("c") && !rows.get("c").bad && t("filmNoCvc"), from?.masked && rows.has("c") && t("filmMasked", from.masked)].filter(Boolean).join(" ")));
  }
  const tell = (kinds, state) => { for (const k of kinds) if (rows.has(k)) rows.set(k, state); show(); };
  const good = () => [...rows.values()].every((r) => !r.bad);

  async function byBrowser(kinds, last) {
    const mine = kinds.filter((k) => rows.has(k));
    if (!helps || (!mine.length && !last)) return;
    tell(mine, { text: t("filmMoves") });
    const task = mine.length ? { profile: from.profileId, what: { bookmarks: mine.includes("b"), history: mine.includes("h"), extensions: mine.includes("e") } } : {};
    const { failed } = await bring({ ...task, search, last });
    if (!mine.length) return;
    if (!failed.includes("import")) return tell(mine, { text: t("filmDone") });
    const why = from.browser === "Safari" ? "filmSafariShut" : mine.includes("e") ? "filmNoExtensions" : "filmNoData";
    tell(mine, { bad: true, text: t(why, from.browser), again: again(() => byBrowser(kinds, true)) });
  }

  const outcome = (tally, retry) => {
    if (!tally.added && !tally.same && tally.skipped) return { bad: true, text: t("filmShut", tally.skipped), again: retry };
    const text = tally.added ? t("filmAdded", tally.added) : tally.same ? t("filmSame") : t("filmNothing");
    return { text: tally.skipped ? `${text}, ${t("filmSkipped", tally.skipped)}` : text };
  };
  async function byVault() {
    const mine = ["p", "c"].filter((k) => rows.has(k));
    if (!mine.length || !from.vault) return;
    const retry = again(async () => { if (!await open()) return show(); show(); await byVault(); });
    tell(mine, { text: t("filmMoves") });
    try {
      const { passwords, cards } = await host("vault_browser_import", { source: from.vault, passwords: mine.includes("p"), cards: mine.includes("c") });
      if (passwords) tell(["p"], outcome(passwords, retry));
      if (cards) tell(["c"], outcome(cards, retry));
    } catch (e) {
      console.warn("fnq:", e.code, e.message);
      tell(mine, { bad: true, text: explain(e), again: retry });
    }
  }
  const settle = () => film.finish(good() ? null : ["filmAlmost", "filmAlmostText"]);
  const again = (run) => attempt(async () => {
    if (busy) return;
    busy = true;
    try { await run(); } finally { busy = false; }
    if (good()) film.say("filmMoved", "filmMovedText");
  });

  async function go() {
    if (busy) return;
    busy = true;
    try {
      const what = chosen(), safe = what.filter((k) => "pc".includes(k));
      let files = null;
      if (safe.length) {
        if (!await open().catch((e) => { toast(explain(e)); return false; })) return choose();
        if (from.file) files = await byFile();
      }
      await chooseEngine(search);
      rows.clear();
      for (const k of what) rows.set(k, { text: t("filmWaits") });
      flying = film.now;
      if (what.length) show(); else step();
      if (files) tell(safe, files);
      // The browser has to be asked about extensions last: for them it may want the other one to be closed.
      const shop = what.includes("e"), late = setTimeout(() => film.mayGo(), LONG);
      const all = async () => {
        await Promise.all([byBrowser(["b", "h"], !shop), byVault()]);
        if (shop) await byBrowser(["e"], true);
      };
      await (moving = all());
      clearTimeout(late);
      settle();
    } finally { busy = false; moving = null; }
  }

  return {
    async start() {
      if (list) return;
      step(el("p", { class: "hint", role: "status" }, t("filmLooks")));
      search = (await chrome.storage.local.get("engine")).engine ?? "google";
      ({ list, helps } = await sources());
      from = list.find((s) => !s.guess) ?? null;
      if (film.scene === 5) choose();
    },
    moving: () => moving,
    leave() { if (!moving) close(); },
    draw() {
      sky(film.now, { dim: .5 });
      if (flying !== null) sparks(film.now - flying, place.getBoundingClientRect().height > 60 ? place.getBoundingClientRect() : { left: page.width * .6, top: page.height * .3, width: 300, height: 200 });
    },
  };
}
