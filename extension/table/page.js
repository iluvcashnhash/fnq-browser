/**
 * Live tables on a page: choosing a list, the bar with its columns, fnq's own table, and everything that happens when the
 * site changes the list meanwhile. Runs only after a click of the owner, in a world that the page cannot see.
 */
(() => {
const lib = globalThis.fnqTable;
if (lib.begin) return;
const { find, place, sheet: S, formula, values, look, more, export: out } = lib;
const { h, icon, button, CSS } = look;
const { say: t } = find;

const ROW = 34, LONGEST_CARD = 100;
const lang = chrome.i18n.getUILanguage();
const comma = new Intl.NumberFormat(lang).format(.5).includes(",");
let ui = null; // what stands in the page: { host, all, close }

/* ---------- the layer over the page ---------- */

function layer(onEscape) {
  const host = document.createElement("fnq-table");
  host.style.cssText = "all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; border: 0 !important; background: none !important; pointer-events: none !important; overflow: visible !important; z-index: 2147483647 !important;";
  const root = host.attachShadow({ mode: "closed" });
  const css = new CSSStyleSheet();
  css.replaceSync(CSS);
  root.adoptedStyleSheets = [css];
  const all = h("div", { class: "all" });
  root.append(all);
  // What is typed here is not for the shortcuts of the site.
  for (const name of ["keydown", "keyup", "keypress", "input", "beforeinput", "change", "paste", "copy", "cut", "click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu", "focusin", "focusout"]) root.addEventListener(name, (e) => e.stopPropagation());
  const keys = (e) => {
    if (e.key !== "Escape" || !e.isTrusted || e.isComposing) return;
    const [at] = e.composedPath();
    if (e.target !== host && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return; // the site's own field
    e.preventDefault();
    e.stopImmediatePropagation();
    onEscape();
  };
  addEventListener("keydown", keys, true);
  document.documentElement.append(host);
  host.popover = "manual";
  host.showPopover();
  // The site may show something in the top layer too, or drop what it does not know.
  const stay = setInterval(() => { if (!lib.alive()) return lib.stop?.(); if (!host.isConnected) { document.documentElement.append(host); host.showPopover(); } }, 700);
  return { host, root, all, close() { clearInterval(stay); removeEventListener("keydown", keys, true); host.remove(); } };
}
const send = async (table, more = {}) => {
  const answer = await chrome.runtime.sendMessage({ table, ...more });
  if (!answer || answer.error) throw Object.assign(new Error(answer?.error?.code ?? "no answer"), { code: answer?.error?.code ?? "unknown" });
  return answer.ok;
};
const explain = (e) => {
  const own = chrome.i18n.getMessage(`tableFault_${e.code}`, [String(e.word ?? e.by ?? "")]);
  return (own && e.near ? `${own} ${t("tableNear", e.near)}` : own) || chrome.i18n.getMessage(`error_${e.code}`) || t("tableFailed");
};

/* ---------- choosing a list ---------- */

function choose(setups) {
  const chosen = { chain: [], at: 0 };
  let point = null, beneath = null, busy = 0;
  const frame = h("div", { class: "frame", hidden: true }), words = h("b", { role: "status" }), cover = h("div", { class: "cover" });
  const wider = button(t("tableWider"), () => step(1), { pic: "plus", quiet: true }), narrower = button(t("tableNarrower"), () => step(-1), { quiet: true });
  narrower.append("−");
  const take = button(t("tableTake"), () => done(), { class: "main" });
  // A setup that fits a list of this page.
  let kept = null;
  for (const setup of setups) { const list = find.again(setup.spec.token); if (list) { kept = { setup, list }; break; } }
  const hint = h("div", { class: "hint", role: "toolbar", "aria-label": t("tableTitle") }, words, narrower, wider, h("small", {}, h("kbd", {}, "↑"), " ", h("kbd", {}, "↓"), ` ${t("tableSize")}`), take,
    kept ? button(t("tableAgain", kept.setup.name), () => { over(); work(kept.list, kept.setup); }, { pic: "bookmark" }) : null, button(t("tableCancel"), () => over(), { pic: "close", quiet: true }));

  ui = { ...layer(() => over()), stop: over };
  ui.all.append(cover, frame, hint);
  function over() {
    ui?.close();
    ui = null;
    cancelAnimationFrame(busy);
    find.remember(false);
    for (const [name, fn, how] of events) removeEventListener(name, fn, how);
  }
  function done() { const list = chosen.chain[chosen.at]; if (!list) return; over(); work(list); }
  function step(by) { chosen.at = Math.max(0, Math.min(chosen.chain.length - 1, chosen.at + by)); draw(); }
  function draw() {
    const list = chosen.chain[chosen.at];
    frame.hidden = !list;
    take.disabled = !list;
    wider.disabled = chosen.at >= chosen.chain.length - 1;
    narrower.disabled = chosen.at <= 0;
    words.textContent = list ? t(list.kind === "table" ? "tableFoundTable" : "tableFoundList", list.items.length) : t("tablePoint");
    if (!list) return;
    const rects = list.items.slice(0, 3000).map((item) => item.map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)).filter((r) => r.length)
      .map((r) => ({ l: Math.min(...r.map((x) => x.left)), t: Math.min(...r.map((x) => x.top)), r: Math.max(...r.map((x) => x.right)), b: Math.max(...r.map((x) => x.bottom)) }));
    if (!rects.length) { frame.hidden = true; return; }
    const box = rects.reduce((a, b) => ({ l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) }));
    Object.assign(frame.style, { left: `${box.l - 5}px`, top: `${box.t - 5}px`, width: `${box.r - box.l + 10}px`, height: `${box.b - box.t + 10}px` });
    frame.replaceChildren(...rects.filter((r) => r.b > 0 && r.t < innerHeight).slice(0, 80).map((r) => { const i = h("i"); Object.assign(i.style, { left: `${r.l - box.l + 2}px`, top: `${r.t - box.t + 2}px`, width: `${r.r - r.l + 2}px`, height: `${r.b - r.t + 2}px` }); return i; }));
  }
  function lookUnder() {
    busy = 0;
    if (!point || !ui) return;
    const el = document.elementsFromPoint(...point).find((e) => e !== ui.host);
    if (!el || el === beneath) return draw();
    beneath = el;
    const chain = find.around(el);
    if (!chain.length) return;
    // The same list as before stays chosen while the pointer moves inside it.
    const same = chain.findIndex((l) => l.box === chosen.chain[chosen.at]?.box && l.kind === chosen.chain[chosen.at].kind);
    const rich = chain.findIndex((l) => l.kind === "table" || find.fieldsIn(l) >= 2);
    Object.assign(chosen, { chain, at: same >= 0 ? same : Math.max(0, rich) });
    draw();
  }
  const later = () => { busy ||= requestAnimationFrame(lookUnder); };
  const events = [
    ["scroll", later, true], ["resize", later, true],
    ["keydown", (e) => {
      if (!e.isTrusted) return;
      const to = { ArrowUp: () => step(1), ArrowDown: () => step(-1), Enter: () => { if (ui.root.activeElement && ui.root.activeElement !== take) return false; done(); } }[e.key];
      if (!to || to() === false) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true],
  ];
  for (const [name, fn, how] of events) addEventListener(name, fn, how);
  cover.addEventListener("pointermove", (e) => { point = [e.clientX, e.clientY]; later(); });
  cover.addEventListener("wheel", (e) => { if (e.altKey) { e.preventDefault(); if (Math.abs(e.deltaY) > 2) step(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
  cover.addEventListener("click", (e) => { if (!e.isTrusted) return; point = [e.clientX, e.clientY]; lookUnder(); done(); });
  find.remember(true);
  const best = kept?.list ?? find.survey()[0];
  if (best) chosen.chain = [best, ...find.around(best.items[0][0].parentElement)];
  draw();
}

/* ---------- a list that is alive ---------- */

function work(list, setup = null) {
  const why = place.hindrance(list);
  let site = null; // what orders the elements of the page
  let view = why ? "table" : "page", dock = "bottom", data, book, shown, menu = null, note = null, saved = null, running = null, folded = new Set();
  const others = new Map(); // rows of further pages by their keys
  const past = new Map(); // rows that the site has taken out of sight, for lists that hold only what is seen
  const token = find.tokenOf(list);
  const visited = new Set([location.href.split("#")[0]]);

  /* rows */

  const hold = () => { site = place.make(list); list = find.renew(list); site.follow(list); };
  if (view === "page") hold();
  data = find.readList(list);
  book = S.make({ columns: data.columns, rows: gather(), lang: data.lang, now: Date.now() });
  function gather() {
    if (why) for (const r of data.rows) past.set(r.id, r);
    const mine = why ? [...past.values()] : data.rows;
    const ids = new Set(mine.map((r) => r.id));
    return [...mine, ...[...others.values()].filter((r) => !ids.has(r.id))].slice(0, 20_000);
  }
  const onPage = (r) => r.els.length && r.els[0].isConnected;

  /** Shows the list as the owner wants it, on the page and in the bar. */
  function refresh() {
    shown = S.view(book);
    if (site) {
      if (view === "page") {
        const rows = shown.rows.filter(onPage), set = new Set(rows);
        site.apply(rows, book.rows.filter((r) => onPage(r) && !set.has(r)));
        site.show(data.rows, book.columns.filter((c) => (c.formula || c.join) && !c.hidden), (r, c) => S.text(book, c, r), anchor);
        const flat = book.columns.map((c) => (c.hidden && /^c\d+$/.test(c.id) ? Number(c.id.slice(1)) : -1));
        site.hide(new Set(flat.filter((n) => n >= 0)));
      }
      watch.takeRecords(); // our own changes
    }
    drawBar();
  }
  /** The element behind which a value of the owner's stands: the first field that its formula needs. */
  function anchor(row, c) {
    const need = c.join?.[0] ?? firstUsed(c);
    const from = book.columns.find((x) => x.id === need);
    const keys = data.map?.find((m) => m.id === (from?.from ?? need))?.keys;
    return row.fields?.find((f) => keys?.includes(f.key))?.el ?? null;
  }
  function firstUsed(c, deep = 0) {
    const [name] = c.formula && deep < 9 ? formula.compile(c.formula, book.columns.map((x) => x.name)).uses : [];
    const used = book.columns.find((x) => x.name === name);
    return used?.formula ? firstUsed(used, deep + 1) : used?.join?.[0] ?? used?.id;
  }

  /* what the site does meanwhile */

  let quiet = 0, loads = 0, rounds = [], lostAt = 0;
  const watch = new MutationObserver((records) => changed(records));
  const observe = () => { watch.disconnect(); watch.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); };
  function changed(records) {
    if (!ui) return;
    if (!list.box.isConnected) return search();
    const parent = list.items[0]?.[0].parentNode ?? list.box, stale = new Set();
    let built = false, moved = false;
    for (const r of records) {
      if (!list.box.contains(r.target) || r.target.nodeName === "FNQ-VALUE") continue;
      if (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every((n) => n.nodeName === "FNQ-VALUE")) continue;
      if (r.type === "childList" && (r.target === parent || r.target === list.box)) { built = true; moved ||= r.removedNodes.length > 0; continue; }
      let el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      while (el && el.parentNode !== parent && el !== list.box) el = el.parentNode;
      if (el && el !== list.box) stale.add(el);
    }
    if (!built && !stale.size) return;
    site?.note(records);
    for (const el of stale) waiting.add(el);
    if (built) {
      const now = performance.now();
      if (moved && view === "page") rounds = [...rounds.filter((x) => now - x < 5000), now];
      if (rounds.length > 20) { rounds = []; tell(t("tableFight"), { bad: true }); return setView("table"); }
      return update();
    }
    quiet ||= setTimeout(update, 250);
  }
  const waiting = new Set();
  function update() {
    clearTimeout(quiet);
    quiet = 0;
    if (!ui || !list.box.isConnected) return;
    const before = data.rows.length;
    list = find.renew(list);
    if (site && list.grid?.joined) { site.apart(list.grid); list = find.renew(list); }
    site?.follow(list);
    // Items of several elements are known by their first one.
    const stale = new Set(list.items.filter((i) => i.some((el) => waiting.has(el))).map(([first]) => first));
    waiting.clear();
    data = find.readList(list, { before: data, stale });
    S.setRows(book, gather());
    if (data.rows.length > before && view === "page" && Object.values(book.filters).some(S.active) && ++loads > 5) site?.hold(true);
    refresh();
  }
  /** A list that was drawn anew as a whole is looked for by what it was like. */
  function search() {
    const now = performance.now();
    if (now - lostAt < 150) return;
    lostAt = now;
    const found = find.again(token);
    if (!found) return;
    site?.restore();
    site = null;
    list = { ...found, labels: list.labels, head: null, names: list.names, lang: list.lang };
    find.headAgain(list, data);
    if (view === "page") { if (place.hindrance(list)) return setView("table"); hold(); }
    data = find.readList(list, { before: { ...data, known: new WeakMap() } });
    S.setRows(book, gather());
    refresh();
  }
  const looking = setInterval(() => { if (!list.box.isConnected) search(); }, 500);
  const touched = () => { loads = 0; if (site?.holding) { site.hold(false); watch.takeRecords(); } };
  addEventListener("wheel", touched, { passive: true, capture: true });
  addEventListener("scroll", moveMenu, { passive: true, capture: true });

  function setView(next) {
    if (next === view) return;
    if (next === "page") { if (place.hindrance(list)) return tell(t(`tableOnly_${place.hindrance(list)}`), { bad: true }); hold(); data = find.readList(list, { before: data }); S.setRows(book, gather()); } else { site?.restore(); site = null; list = find.renew(list); data = find.readList(list, { before: data }); S.setRows(book, gather()); }
    view = next;
    watch.takeRecords();
    refresh();
  }

  /* ---------- the bar ---------- */

  const line = h("div", { class: "say", role: "status", hidden: true });
  const grid = h("div", { class: "grid", tabIndex: 0, role: "table", "aria-label": t("tableTitle") });
  const bar = h("div", { class: "bar", role: "toolbar", "aria-label": t("tableTitle") });
  const pull = h("div", { class: "pull", title: t("tablePull") });
  const box = h("div", { class: "dock" }, pull, line, grid, bar);
  ui = { ...layer(() => (menu ? closeMenu() : stop())), stop };
  ui.all.append(box);
  ui.root.addEventListener("pointerdown", (e) => { if (menu && !menu.box.contains(e.target) && !menu.by.contains(e.target)) closeMenu(); });
  // A click on the page closes what is open, and then does what it always does.
  const outside = (e) => { if (menu && e.target !== ui.host) closeMenu(); };
  addEventListener("pointerdown", outside, true);
  pull.addEventListener("pointerdown", (e) => {
    pull.setPointerCapture(e.pointerId);
    const move = (m) => { box.style.setProperty("--tall", `${Math.round(innerHeight - m.clientY - 6)}px`); drawLines(); };
    pull.addEventListener("pointermove", move);
    pull.addEventListener("lostpointercapture", () => pull.removeEventListener("pointermove", move), { once: true });
  });

  function stop() {
    if (!ui) return;
    running?.abort();
    watch.disconnect();
    clearInterval(looking);
    clearTimeout(quiet);
    clearTimeout(note);
    removeEventListener("wheel", touched, { capture: true });
    removeEventListener("scroll", moveMenu, { capture: true });
    removeEventListener("pointerdown", outside, true);
    removeEventListener("resize", drawLines);
    site?.restore();
    ui.close();
    ui = null;
  }

  function tell(text, { bad = false, act = null, stay = false } = {}) {
    clearTimeout(note);
    line.hidden = false;
    if (bad) line.dataset.bad = ""; else delete line.dataset.bad;
    line.replaceChildren(h("span", {}, text), ...(act ? [button(act.label, act.run)] : []));
    if (!stay) note = setTimeout(() => { line.hidden = true; }, bad ? 7000 : 4000);
  }
  /** Runs what a click asked for, and says what went wrong. */
  const attempt = (work) => async (...args) => { try { return await work(...args); } catch (e) { console.warn("fnq:", e.code, e.message); tell(explain(e), { bad: true }); } };

  const visible = () => book.columns.filter((c) => !c.hidden);
  const rule = (c) => book.sort.findIndex((s) => s.id === c.id);
  function turnSort(c, together) {
    const at = rule(c), now = book.sort[at];
    const next = !now ? { id: c.id, down: false } : !now.down ? { id: c.id, down: true } : null;
    if (together && book.sort.length) book.sort = next ? (now ? book.sort.with(at, next) : [...book.sort, next]) : book.sort.toSpliced(at, 1);
    else book.sort = next ? [next] : [];
    refresh();
  }
  const arrow = (c) => { const at = rule(c); return at < 0 ? null : h("em", {}, `${book.sort[at].down ? "↓" : "↑"}${book.sort.length > 1 ? at + 1 : ""}`); };
  const spoken = (c) => { const s = book.sort[rule(c)]; return s ? (s.down ? "descending" : "ascending") : "none"; };

  function chip(c) {
    const filtered = S.active(book.filters[c.id]);
    return h("span", { class: "chip", data: { id: c.id, ...(rule(c) >= 0 || filtered ? { on: "" } : {}) } },
      h("button", { type: "button", title: t("tableSortBy", c.name), onclick: (e) => turnSort(c, e.shiftKey) }, h("span", {}, c.name), arrow(c), filtered ? h("i", { class: "dot" }) : null),
      h("button", { type: "button", class: "tip", "aria-label": t("tableColumnMenu", c.name), "aria-haspopup": "menu", onclick: (e) => columnMenu(e.currentTarget, c.id) }, icon("chevron")));
  }
  function drawBar() {
    const focused = ui.root.activeElement?.closest("[data-id]")?.dataset.id, left = bar.querySelector(".chips")?.scrollLeft ?? 0;
    const lack = book.columns.filter((c) => c.hidden).length;
    const [idea] = book.columns.some((c) => c.formula) ? [] : formula.ideas(visible());
    box.dataset.dock = view === "page" ? "none" : dock;
    pull.hidden = view === "page" || dock !== "bottom";
    grid.hidden = view === "page";
    const chips = h("div", { class: "chips" }, idea ? h("span", { class: "chip", data: { idea: "" } }, h("button", { type: "button", title: t("tableIdea"), onclick: attempt(() => addOwn(idea)) }, icon("plus"), h("span", {}, idea))) : null,
      ...(view === "page" ? visible().map(chip) : []), lack ? button(t("tableHidden", lack), (e) => hiddenMenu(e.currentTarget), { pic: "eye", "aria-haspopup": "menu" }) : null);
    const total = book.rows.length;
    bar.replaceChildren(
      h("span", { class: "count" }, shown.rows.length === total ? t("tableRows", total) : t("tableRowsOf", shown.rows.length, total)), chips,
      button(t("tableNewColumn"), (e) => formulaMenu(e.currentTarget), { pic: "plus", quiet: view === "page", "aria-haspopup": "dialog" }), h("span", { class: "line-sep" }),
      button(t("tableOnPage"), () => setView("page"), { pic: "page", quiet: true, "aria-pressed": String(view === "page") }),
      button(t("tableAsTable"), () => setView("table"), { pic: "table", quiet: true, "aria-pressed": String(view === "table") }),
      ...(view === "table" ? ["bottom", "side", "full"].map((d) => button(t(`tableDock_${d}`), () => { dock = d; refresh(); }, { pic: d, quiet: true, "aria-pressed": String(dock === d) })) : []),
      h("span", { class: "line-sep" }),
      button(t("tableExport"), (e) => exportMenu(e.currentTarget), { pic: "export", quiet: true, "aria-haspopup": "menu" }),
      running ? button(t("tableStop"), () => running?.abort(), { class: "main" }) : button(t("tableMore"), (e) => moreMenu(e.currentTarget), { pic: "more", quiet: true, "aria-haspopup": "menu" }),
      button(t("tableClose"), () => stop(), { pic: "close", quiet: true }));
    bar.querySelector(".chips").scrollLeft = left;
    if (focused) bar.querySelector(`[data-id="${CSS_escape(focused)}"] button`)?.focus();
    if (view === "table") drawGrid();
  }
  const CSS_escape = (s) => globalThis.CSS.escape(s);

  /* ---------- fnq's own table ---------- */

  let lines = [], drawn = "";
  function drawGrid() {
    const cols = visible(), top = grid.scrollTop;
    lines = shown.groups ? shown.groups.flatMap((g) => [{ group: g }, ...(folded.has(g.name) ? [] : g.rows.map((row) => ({ row })))]) : shown.rows.map((row) => ({ row }));
    const wide = cols.map((c, i) => Math.round(Math.max(76, Math.min(340, 7.6 * Math.max(c.name.length + 4, ...shown.rows.slice(0, 120).map((r) => S.text(book, c, r).length)) + 26 + (i === titleAt(cols) && shown.rows.some((r) => r.img) ? 42 : 0)))));
    grid.style.setProperty("--cols", wide.map((w) => `minmax(${w}px, ${w}fr)`).join(" "));
    grid.setAttribute("aria-rowcount", String(lines.length + 1));
    const head = h("div", { class: "line head", role: "row" }, ...cols.map((c) => h("div", { role: "columnheader", "aria-sort": spoken(c), class: values.numeric(c.kind) ? "n" : "", data: { id: c.id } },
      h("button", { type: "button", title: t("tableSortBy", c.name), onclick: (e) => turnSort(c, e.shiftKey) }, h("span", {}, c.name), arrow(c), S.active(book.filters[c.id]) ? icon("filter") : null),
      h("button", { type: "button", class: "tip", "aria-label": t("tableColumnMenu", c.name), "aria-haspopup": "menu", onclick: (e) => columnMenu(e.currentTarget, c.id) }, icon("chevron")))));
    const body = h("div", { class: "body", role: "rowgroup" });
    body.style.height = `${lines.length * ROW}px`;
    const foot = Object.keys(book.totals).length ? h("div", { class: "line foot", role: "row" }, ...cols.map((c) => h("div", { role: "cell", class: values.numeric(c.kind) ? "n" : "" }, sumOf(shown.totals, c)))) : null;
    grid.replaceChildren(head, lines.length ? body : h("p", { class: "empty" }, t("tableNothing")), ...(foot ? [foot] : []));
    drawn = "";
    grid.scrollTop = top;
    drawLines();
  }
  const titleAt = (cols) => Math.max(0, cols.findIndex((c) => c.kind === "text" && !c.formula));
  const sumOf = (totals, c) => {
    const how = book.totals[c.id];
    if (!how) return "";
    return `${t(`tableSum_${how}`)} ${how === "count" ? totals[c.id] : values.show(totals[c.id], c, book.lang)}`;
  };
  function drawLines() {
    const body = grid.querySelector(".body");
    if (!body || view !== "table") return;
    const first = Math.max(0, Math.floor(grid.scrollTop / ROW) - 6), last = Math.min(lines.length, first + Math.ceil(grid.clientHeight / ROW) + 12);
    if (drawn === `${first}-${last}`) return;
    drawn = `${first}-${last}`;
    const cols = visible(), title = titleAt(cols);
    body.replaceChildren(...lines.slice(first, last).map(({ row, group }, i) => {
      const line = group ? h("div", { class: "line part", role: "row" }, ...cols.map((c, n) => h("div", { role: "cell", class: n && values.numeric(c.kind) ? "n" : "" },
        n ? sumOf(group.totals, c) : h("button", { type: "button", ...(folded.has(group.name) ? { data: { folded: "" } } : {}), "aria-expanded": String(!folded.has(group.name)), onclick: () => { if (!folded.delete(group.name)) folded.add(group.name); drawGrid(); } }, icon("chevron"), h("span", {}, `${group.name || t("tableBlank")} · ${group.rows.length}`)))))
        : h("div", { class: "line", role: "row", "aria-rowindex": first + i + 2, onclick: (e) => { if (!e.target.closest("a")) flash(row); } }, ...cols.map((c, n) => {
          const text = S.text(book, c, row);
          return h("div", { role: "cell", title: text, class: values.numeric(c.kind) ? "n" : "" }, ...(n === title ? [row.img ? h("img", { src: row.img, alt: "", loading: "lazy", referrerPolicy: "same-origin" }) : null, row.href ? h("a", { href: row.href, target: "_blank", rel: "noreferrer noopener" }, text || "↗") : text] : [text]));
        }));
      line.style.top = `${(first + i) * ROW}px`;
      return line;
    }));
  }
  let painting = 0;
  grid.addEventListener("scroll", () => { painting ||= requestAnimationFrame(() => { painting = 0; if (ui) drawLines(); }); }, { passive: true });
  addEventListener("resize", drawLines);

  /** Shows where on the page a row stands. */
  function flash(row) {
    if (!onPage(row)) return tell(t(row.els.length ? "tableGone" : "tableElsewhere"));
    if (dock === "full") return;
    const [el] = row.els;
    el.scrollIntoView({ block: dock === "side" ? "center" : "start", behavior: "instant" });
    if (dock === "bottom") scrollBy({ top: -60, behavior: "instant" });
    const r = el.getBoundingClientRect(), mark = h("div", { class: "flash" });
    Object.assign(mark.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    mark.addEventListener("animationend", () => mark.remove());
    box.before(mark);
  }

  /* ---------- menus ---------- */

  function openMenu(by, name, wide, ...children) {
    if (menu?.name === name && menu.by === by) return closeMenu();
    closeMenu();
    const key = by.closest("[data-id]")?.dataset.id;
    menu = { by, name, key, box: h("div", { class: `menu${wide ? " wide" : ""}`, role: wide ? "dialog" : "menu", "aria-label": name }, ...children) };
    by.setAttribute("aria-expanded", "true");
    const at = by.getBoundingClientRect();
    ui.all.append(menu.box);
    menu.at = { x: at.left, top: at.top, bottom: at.bottom };
    menu.box.addEventListener("keydown", (e) => {
      if (!/^Arrow(Up|Down)$/.test(e.key) || /^(INPUT|SELECT)$/.test(e.target.tagName)) return;
      const all = [...menu.box.querySelectorAll("button:not(:disabled), input, select")], to = all.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1);
      e.preventDefault();
      all.at(to % all.length).focus();
    });
    moveMenu();
    menu.box.querySelector("[autofocus], button, input")?.focus({ preventScroll: true });
    return menu.box;
  }
  function moveMenu(e) {
    if (!menu || (e && e.target !== document)) return;
    const { offsetWidth: w, offsetHeight: tall } = menu.box, { x, top, bottom } = menu.at;
    menu.box.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
    menu.box.style.top = `${bottom + 6 + tall <= innerHeight - 8 && top < innerHeight / 2 ? bottom + 6 : Math.max(8, top - tall - 6)}px`;
  }
  function closeMenu() {
    if (!menu) return;
    const { by, key, box: old } = menu;
    menu = null;
    const inside = old.contains(ui.root.activeElement);
    old.remove();
    by.setAttribute("aria-expanded", "false");
    if (inside) (by.isConnected ? by : key && ui.root.querySelector(`[data-id="${CSS_escape(key)}"] .tip`) || bar.querySelector("button"))?.focus({ preventScroll: true });
  }
  /** A row of a menu, which closes it before it does something. */
  const item = (label, pic, run, props = {}) => button(label, (e) => { closeMenu(); attempt(run)(e); }, { pic, role: "menuitem", ...props });

  function columnMenu(by, id) {
    const c = S.byId(book, id);
    if (!c) return;
    const f = book.filters[id] ??= {}, number = values.numeric(c.kind), dated = c.kind === "date";
    let late;
    const soon = () => { clearTimeout(late); late = setTimeout(() => ui && refresh(), 150); };
    const field = (key, hint) => h("input", { type: dated ? "date" : "text", inputMode: dated ? "" : "decimal", placeholder: hint, "aria-label": hint, value: f[key] === undefined ? "" : dated ? out.day(f[key]).slice(0, 10) : String(f[key]).replace(".", comma ? "," : "."), oninput: (e) => {
      const v = e.target.value.trim(), n = !v ? undefined : dated ? new Date(`${v}T${key === "to" ? "23:59:59" : "00:00:00"}`).getTime() : values.read(v, { lang: book.lang }).n;
      if (Number.isFinite(n)) f[key] = n; else delete f[key];
      soon();
    } });
    const all = S.valuesOf(book, id), few = all.length > 1 && all.length <= 60 && all.length < Math.max(8, book.rows.length * .8);
    const tick = (value) => (e) => {
      const set = new Set(f.values ?? all.map((v) => v.value));
      set[e.target.checked ? "add" : "delete"](value);
      if (set.size === all.length) delete f.values; else f.values = [...set];
      soon();
    };
    const sums = number ? ["sum", "avg", "min", "max", "count"] : ["count"];
    const rest = visible().filter((x) => x !== c && !x.formula && !x.join);
    openMenu(by, c.name, false, h("h3", {}, c.name), c.mixed ? h("p", { class: "soft" }, t("tableMixed", c.unit)) : null,
      h("div", { class: "pair" }, button(t("tableUp"), () => { closeMenu(); sortTo(c, false); }, { pic: "up" }), button(t("tableDown"), () => { closeMenu(); sortTo(c, true); }, { pic: "down" })),
      book.sort.length && rule(c) < 0 ? item(t("tableThen"), "plus", () => { book.sort = [...book.sort, { id, down: false }]; refresh(); }) : null, h("hr"),
      number && c.kind !== "time" ? h("div", { class: "pair" }, field("from", t("tableFrom")), field("to", t("tableTo")))
        : h("div", { class: "solo" }, h("input", { type: "search", placeholder: t("tableContains"), "aria-label": t("tableContains"), value: f.text ?? "", oninput: (e) => { f.text = e.target.value; soon(); } })),
      few ? h("div", { class: "values", role: "group", "aria-label": t("tableValues") }, ...all.map(({ value, count }) => h("label", {}, h("input", { type: "checkbox", checked: !f.values || f.values.includes(value), onchange: tick(value) }), h("span", {}, value || t("tableBlank")), h("small", {}, String(count))))) : null,
      S.active(f) ? item(t("tableUnfilter"), "undo", () => { delete book.filters[id]; refresh(); }) : null, h("hr"),
      h("div", { class: "sums", role: "group", "aria-label": t("tableTotals") }, ...sums.map((how) => button(t(`tableSum_${how}`), () => { if (book.totals[id] === how) delete book.totals[id]; else book.totals[id] = how; closeMenu(); if (view === "page") setView("table"); else refresh(); }, { "aria-pressed": String(book.totals[id] === how) }))),
      item(t(book.group === id ? "tableUngroup" : "tableGroup"), "group", () => { book.group = book.group === id ? null : id; folded.clear(); if (book.group && view === "page") setView("table"); else refresh(); }), h("hr"),
      c.formula ? item(t("tableEdit"), "pen", () => formulaMenu(spot(id), c)) : null, item(t("tableRename"), "pen", () => renameMenu(spot(id), c)),
      !c.formula && !c.join && rest.length ? item(t("tableJoin"), "link", () => joinMenu(spot(id), c, rest)) : null,
      c.formula || c.join ? item(t("tableRemove"), "trash", () => { S.remove(book, id); refresh(); }, { class: "danger" }) : item(t("tableHide"), "eye", () => { c.hidden = true; refresh(); }));
  }
  const sortTo = (c, down) => { const at = rule(c); book.sort = at >= 0 && book.sort.length > 1 ? book.sort.with(at, { id: c.id, down }) : [{ id: c.id, down }]; refresh(); };
  /** Where the menu of a column stands now, or the bar if it is hidden. */
  const spot = (id) => ui.root.querySelector(`[data-id="${CSS_escape(id)}"] .tip`) ?? bar;

  function hiddenMenu(by) {
    openMenu(by, t("tableHiddenColumns"), false, h("h3", {}, t("tableHiddenColumns")), ...book.columns.filter((c) => c.hidden).map((c) => item(c.name, "eye", () => { c.hidden = false; refresh(); })));
  }
  function renameMenu(by, c) {
    const input = h("input", { value: c.name, maxLength: 80, autofocus: true, "aria-label": t("tableRename") }), bad = h("p", { class: "bad", role: "alert" });
    openMenu(by, t("tableRename"), true, h("form", { onsubmit: (e) => { e.preventDefault(); try { S.edit(book, c.id, { name: input.value }); closeMenu(); refresh(); } catch (x) { bad.textContent = explain(x); } } }, input, bad, h("div", { class: "row" }, button(t("tableCancel"), closeMenu), h("button", { class: "main" }, t("tableDone")))));
    input.select();
  }
  function joinMenu(by, c, rest) {
    openMenu(by, t("tableJoin"), false, h("h3", {}, t("tableJoinWith", c.name)), ...rest.map((x) => item(x.name, "link", () => { S.join(book, [c.id, x.id], free(`${c.name} ${x.name}`)); refresh(); })));
  }
  const free = (name) => { name = name.slice(0, 70); const taken = new Set(book.columns.map((c) => c.name.toLowerCase())); let s = name; for (let i = 2; taken.has(s.toLowerCase()); i++) s = `${name} ${i}`; return s; };

  /** `price ÷ area` is called "Price per m²". Everything else is called by its formula. */
  function nameFor(text) {
    const two = /^\s*(.+?)\s*[÷/]\s*(.+?)\s*$/.exec(text);
    const unit = two && book.columns.find((c) => formula.fold(c.name) === formula.fold(two[2].replace(/^\[|\]$/g, "")))?.unit;
    return free(unit ? t("tableName_per", two[1].replace(/^\[|\]$/g, ""), unit) : text.replace(/[[\]]/g, "").trim() || t("tableNewColumn"));
  }
  function addOwn(text, name) {
    const c = S.add(book, { name: name || nameFor(text), formula: text });
    // A new column is made to sort by it.
    book.sort = [{ id: c.id, down: false }];
    refresh();
    bar.querySelector(`[data-id="${CSS_escape(c.id)}"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
    return c;
  }
  function formulaMenu(by, c = null) {
    const names = book.columns.filter((x) => x !== c).map((x) => x.name);
    const input = h("input", { value: c?.formula ?? "", maxLength: 500, autofocus: true, placeholder: formula.ideas(visible())[0] ?? t("tableFormulaHint"), autocomplete: "off", spellcheck: false, "aria-label": t("tableFormula"), oninput: () => draw(), onclick: () => draw(), onkeyup: (e) => { if (/^Arrow(Left|Right)|Home|End/.test(e.key)) draw(); } });
    const name = h("input", { value: c?.name ?? "", maxLength: 80, "aria-label": t("tableColumnName") });
    const list = h("div", { class: "options", role: "listbox", "aria-label": t("tableSuggestions") }), proof = h("p", { class: "proof", role: "status" });
    let at = -1, offers = [];
    const put = (o) => {
      const text = input.value.slice(0, o.from) + o.text + (o.kind === "name" ? " " : "") + input.value.slice(o.to).trimStart();
      input.value = text;
      input.focus();
      const caret = o.from + o.text.length + (o.kind === "name" ? 1 : 0);
      input.setSelectionRange(caret, caret);
      draw();
    };
    function draw(keep = false) {
      if (!keep) { at = -1; offers = formula.suggest(input.value, input.selectionStart ?? input.value.length, names, lang); }
      list.replaceChildren(...offers.map((o, i) => h("button", { type: "button", role: "option", "aria-selected": String(i === at), class: i === at ? "now" : "", tabIndex: -1, onclick: () => put(o) }, o.text)));
      proof.className = "proof";
      if (!input.value.trim()) { proof.textContent = ""; return; }
      try {
        const f = formula.compile(input.value, names);
        const unit = f.unit((n) => book.columns.find((x) => x.name === n));
        const some = shown.rows.slice(0, 40).map((row) => { const v = f.run((n) => S.value(book, book.columns.find((x) => x.name === n), row)); return v.n === null ? v.s : values.show(v.n, unit, book.lang); }).filter(Boolean).slice(0, 3);
        proof.textContent = some.length ? `= ${some.join(",  ")}…` : t("tableNoResult");
        name.placeholder = nameFor(input.value);
      } catch (e) { proof.textContent = explain(e); proof.classList.add("bad"); }
    }
    input.addEventListener("keydown", (e) => {
      if (!offers.length || !["ArrowDown", "ArrowUp", "Tab", "Enter"].includes(e.key) || (at < 0 && e.key === "Enter") || (e.key === "Tab" && (e.shiftKey || !input.value.trim() || (at < 0 && offers.length > 8)))) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Tab" || e.key === "Enter") return put(offers[Math.max(0, at)]);
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + offers.length) % offers.length;
      draw(true);
    });
    const done = (e) => {
      e.preventDefault();
      try {
        if (c) { S.edit(book, c.id, { formula: input.value, ...(name.value.trim() ? { name: name.value } : {}) }); closeMenu(); refresh(); } else { formula.compile(input.value, names); addOwn(input.value, name.value.trim()); closeMenu(); }
      } catch (x) { proof.textContent = explain(x); proof.classList.add("bad"); if (x.at !== undefined) { input.focus(); input.setSelectionRange(x.at, x.at + (x.word?.length ?? 0)); } }
    };
    openMenu(by, t("tableFormula"), true, h("form", { onsubmit: done }, h("label", {}, h("small", {}, t("tableFormula")), input), list, proof, h("label", {}, h("small", {}, t("tableColumnName")), name),
      h("div", { class: "row" }, button(t("tableCancel"), closeMenu), h("button", { class: "main" }, t(c ? "tableDone" : "tableAddSort")))));
    draw();
    moveMenu();
  }

  /* ---------- export ---------- */

  const title = () => (values.clean(document.title) || location.hostname).slice(0, 80);
  const cells = (links = true) => out.cells(book, shown.rows, links ? t("tableLink") : undefined);
  function save(bytes, end, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    h("a", { href: url, download: `${title().replace(/[\p{Cc}/\\:*?"<>|.]+/gu, " ").trim() || "fnq"}.${end}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    tell(t("tableSaved", shown.rows.length));
  }
  function exportMenu(by) {
    const csv = (comma) => () => save(out.csv(cells(), { comma }), "csv", "text/csv");
    const clip = (text) => async () => { await send("clip", { text: text() }); tell(t("tableCopied", shown.rows.length)); };
    openMenu(by, t("tableExport"), false, h("h3", {}, t("tableExportRows", shown.rows.length)),
      item(t("tableXlsx"), "table", () => save(out.xlsx(cells(), title()), "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")),
      item(t(comma ? "tableCsvComma" : "tableCsv"), "export", csv(comma)), item(t(comma ? "tableCsv" : "tableCsvComma"), "export", csv(!comma)), h("hr"),
      item(t("tableCopyCells"), "copy", clip(() => out.tsv(cells(), { comma }))), item(t("tableCopyMarkdown"), "copy", clip(() => out.markdown(cells(false), { linked: true }))), h("hr"),
      item(t("toBoard"), "board", async () => {
        const boards = await send("boards");
        if (boards.length === 1) return toBoard(boards[0]);
        openMenu(bar.querySelector(`[aria-label="${CSS_escape(t("tableExport"))}"]`), t("toBoard"), false, h("h3", {}, t("helperWhichBoard")), ...boards.map((b) => item(b.place ? `${b.place} / ${b.name}` : b.name, "board", () => toBoard(b))));
      }));
  }
  async function toBoard({ id }) {
    const rest = shown.rows.length - LONGEST_CARD;
    const all = out.cells(book, shown.rows.slice(0, LONGEST_CARD));
    const { board } = await send("card", { to: id, title: title(), columns: visible().length, body: out.markdown(all, { linked: true }) + (rest > 0 ? `\n\n${t("tableRest", rest)}` : "") });
    tell(board ? t("noteSavedOn", board) : t("noteSaved"));
  }

  /* ---------- further pages, remembering ---------- */

  function moreMenu(by) {
    // Pages that were read already go on from where they stopped.
    const from = going ?? more.plan(list.box, visited);
    openMenu(by, t("tableMore"), false,
      ...(from.way === "link" && !from.url ? [] : [item(t(`tableCollect_${from.way}`, from.label ?? ""), "plus", () => collect(from), { title: from.url ?? "" }), h("p", { class: "soft" }, t("tableCollectAbout", more.PAGES)), h("hr")]),
      saved ? item(t("tableForget"), "trash", async () => { await send("forget", { id: saved }); saved = null; tell(t("tableForgotten")); }) : null,
      item(t(saved ? "tableRememberAgain" : "tableRemember"), "bookmark", async () => { saved = (await send("save", { setup: { id: saved, ...setupNow() } })).id; tell(t("tableRemembered")); }),
      ...(offered.length && !saved ? offered.map((s) => item(t("tableAgain", s.name), "bookmark", () => apply(s))) : []), h("hr"),
      item(t("tableReset"), "undo", () => { Object.assign(book, { sort: [], filters: {}, group: null, totals: {} }); refresh(); }),
      item(t("tableOther"), "table", () => { stop(); choose(offered); }));
  }
  let going = null; // the next one of the pages that are fetched
  async function collect(from) {
    if (from.way === "link") going = from;
    running = new AbortController();
    const { signal } = running, start = book.rows.length, top = scrollY;
    const fit = { ...data, known: new WeakMap() };
    try {
      if (from.way === "link") setView("table");
      const why = await more.collect({
        from, seen: visited, signal, count: () => book.rows.length, box: () => list.box,
        step: (n, all) => { tell(t("tableCollecting", n, all, book.rows.length), { stay: true }); drawBar(); },
        read: (doc, url) => {
          const found = find.again(token, doc, false);
          if (!found) return null;
          Object.assign(found, { labels: list.labels, lang: book.lang });
          find.headAgain(found, data);
          const { rows } = find.readList(found, { before: { ...fit, known: new WeakMap() }, live: false, base: url });
          const known = new Set(book.rows.map((r) => r.id));
          const fresh = rows.filter((r) => !known.has(r.id) && Object.values(r.cells).some(Boolean)).slice(0, Math.max(0, more.ROWS - book.rows.length));
          // Its elements belong to a page that nobody sees.
          for (const r of fresh) others.set(r.id, { id: r.id, key: r.key, cells: r.cells, href: r.href, img: r.img, els: [] });
          S.setRows(book, gather());
          refresh();
          return { box: found.box, added: fresh.length };
        },
      });
      running = null;
      if (!ui) return;
      if (from.way === "scroll") scrollTo({ top, behavior: "instant" });
      tell(t(`tableEnd_${why}`, book.rows.length - start), { bad: why === "refused" || why === "empty", act: why === "pages" ? { label: t("tableGoOn"), run: () => collect(from) } : null });
    } finally { running = null; if (ui) drawBar(); }
  }

  const keyOf = (id) => { const c = S.byId(book, id); return c && (c.formula || c.join ? `own:${c.name}` : c.key); };
  function setupNow() {
    const by = book.sort.map(({ id, down }) => `${S.byId(book, id).name} ${down ? "↓" : "↑"}`).join(", ");
    return { name: (by || title()).slice(0, 200), path: pathOf(location.pathname), spec: {
      token, view, dock, group: book.group ? keyOf(book.group) : null,
      columns: book.columns.map((c) => ({ key: keyOf(c.id), name: c.name, hidden: Boolean(c.hidden), ...(c.formula ? { formula: c.formula } : c.join ? { join: c.join.map(keyOf) } : { loose: c.loose }) })),
      sort: book.sort.map(({ id, down }) => ({ key: keyOf(id), down })),
      filters: Object.entries(book.filters).filter(([, f]) => S.active(f)).map(([id, f]) => ({ key: keyOf(id), ...f })),
      totals: Object.entries(book.totals).map(([id, how]) => ({ key: keyOf(id), how })),
    } };
  }
  /** Brings a remembered setup back. What the site does not have any more is left out, and said. */
  function apply({ id, spec }) {
    const map = new Map(), lost = [];
    const theirs = spec.columns.filter((c) => !c.formula && !c.join), own = spec.columns.filter((c) => c.formula || c.join);
    const free = new Set(book.columns.filter((c) => !c.formula && !c.join));
    for (const test of [(c, k) => c.key === k.key, (c, k) => c.loose === k.loose]) for (const k of theirs) if (!map.has(k.key)) { const c = [...free].find((x) => test(x, k)); if (c) { free.delete(c); map.set(k.key, c); } }
    // Names first get out of each other's way.
    for (const c of map.values()) c.name = `\u0001${c.id}`;
    for (const c of free) if (theirs.some((k) => k.name === c.name)) c.name = `${c.name} +`;
    for (const k of theirs) { const c = map.get(k.key); if (c) { c.name = k.name; c.hidden = k.hidden; } else if (!k.hidden) lost.push(k.name); }
    S.settle(book);
    let left = own;
    // A column may need another one that comes later.
    for (let round = own.length; left.length && round >= 0; round--) left = left.filter((k) => {
      try {
        const c = k.join ? S.join(book, k.join.map((x) => map.get(x)?.id), k.name) : S.add(book, { name: k.name, formula: k.formula });
        c.hidden = k.hidden;
        map.set(k.key, c);
        return false;
      } catch { return true; }
    });
    lost.push(...left.map((k) => k.name));
    const known = ({ key }) => map.has(key);
    book.sort = spec.sort.filter(known).map(({ key, down }) => ({ id: map.get(key).id, down }));
    book.filters = Object.fromEntries(spec.filters.filter(known).map(({ key, ...f }) => [map.get(key).id, f]));
    book.totals = Object.fromEntries(spec.totals.filter(known).map(({ key, how }) => [map.get(key).id, how]));
    book.group = map.get(spec.group)?.id ?? null;
    dock = spec.dock;
    saved = id;
    if (spec.view === "table" || view === "table") { if (view === "page") setView("table"); else refresh(); } else refresh();
    if (lost.length) tell(t("tableLost", lost.join(", ")), { bad: true });
  }

  observe();
  refresh();
  if (why) tell(t(`tableOnly_${why}`));
  if (setup) apply(setup);
}
const pathOf = (path) => path.split("/").map((p) => (/\d/.test(p) ? "*" : p)).join("/").slice(0, 300);

/* ---------- when ---------- */

/** Setups that are kept for this site, those for this kind of page first. */
let offered = [];
const askedAt = new Set();
/** A small question on a site with a remembered setup, which goes away by itself. */
function offer() {
  const fits = () => { for (const setup of offered) if (setup.path === pathOf(location.pathname)) { const list = find.again(setup.spec.token); if (list) return { setup, list }; } return null; };
  let left = 20;
  const look = () => {
    if (ui || !lib.alive()) return;
    const got = fits();
    if (!got) { if (left-- > 0) setTimeout(look, 500); return; }
    const over = () => { clearTimeout(late); ui?.close(); ui = null; };
    const late = setTimeout(over, 15_000);
    ui = { ...layer(over), stop: over };
    ui.all.append(h("div", { class: "hint", role: "status" }, h("span", {}, t("tableOffer")), button(got.setup.name, () => { over(); const now = fits(); if (now) work(now.list, now.setup); }, { class: "main" }), button(t("tableClose"), over, { pic: "close", quiet: true })));
  };
  look();
}

lib.stop = () => ui?.stop();
lib.begin = ({ setups = [], ask = false } = {}) => {
  const here = pathOf(location.pathname);
  offered = setups.toSorted((a, b) => (b.path === here) - (a.path === here));
  // Sites that change pages without loading them would be asked again and again.
  if (ask) { if (!ui && !askedAt.has(here)) { askedAt.add(here); offer(); } return; }
  const was = Boolean(ui);
  ui?.stop();
  // The same shortcut closes what it has opened.
  if (!was) choose(offered);
};
})();
