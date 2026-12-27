/**
 * Stands in for the parts of `chrome` that the board's page uses, in the apps for phones. Requests go to the app as
 * text through `globalThis.fnqTransport = { send(text) -> Promise<text>, onEvent(fn) }`. The contract is in
 * crates/fnq-phone/README.md.
 */
(() => {
  const HOME = "chrome-extension://ingainpadcimlnhjclcblcfhojochglh/"; // cards of the computer lead to its books by this address
  const OWN_TAB = 1;
  const MOST = 32 * 1024 * 1024; // bytes of a file that go to the app in one text
  const failed = (code, message) => Object.assign(new Error(message), { code });

  /* ---------- requests ---------- */

  /** Half an emoji, left by a cut in the middle of one, is not valid text for the core. */
  const whole = (value) => JSON.parse(JSON.stringify(value), (_, v) => (typeof v === "string" ? v.toWellFormed() : v));
  async function ask(request) {
    let answer;
    try { answer = JSON.parse(await globalThis.fnqTransport.send(JSON.stringify(whole(request)))); } catch (e) { throw failed("host_stopped", e?.message ?? "no answer"); }
    if (answer?.error) {
      const { code, message } = answer.error;
      // What the core has never heard of is done by other programs on a computer.
      throw failed(code === "invalid" && /^unknown variant/.test(message) ? "only_computer" : code, message);
    }
    if (!answer || !("ok" in answer)) throw failed("host_stopped", "no answer");
    return answer.ok;
  }
  /** The list of folders comes in pages, but everyone needs all of it. */
  async function folders() {
    const all = [];
    for (let offset = 0; offset !== null;) {
      const page = await ask({ op: "folder_list", offset });
      all.push(...page.folders);
      offset = page.next;
    }
    return all;
  }

  const listeners = new Set();
  const tell = (message) => { for (const fn of listeners) fn(message, { id: chrome.runtime.id }, () => {}); };
  // The same as in background.js: what changes nothing that a board shows.
  const QUIET = /^(ping|folder_list|board_list|card_list|search|item_open|export|archive_list|shelf_list|shelf_find|shelf_open|obsidian_list|(vault|av|file|book|event|mac|stat|backup|media|memory|table|phone)_.*)$/;
  const FLASH_QUIET = /^flash_(sets|list|due|learn|seen|draft|draft_drop)$/;
  async function host(request) {
    const result = await (request.op === "folder_list" ? folders() : ask(request));
    if (request.op.startsWith("flash_")) { if (!FLASH_QUIET.test(request.op)) tell({ event: "flash" }); } else if (!QUIET.test(request.op)) tell({ event: "data", from: OWN_TAB, by: request.op });
    return result;
  }
  async function sendMessage(message) {
    try {
      if (message.action !== "host") throw failed("only_computer", String(message.action));
      return { ok: await host(message.request) };
    } catch (e) { return { error: { code: e.code ?? "invalid", message: e.message } }; }
  }

  /* ---------- addresses and files ---------- */

  const text = (blob) => new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(failed("host_stopped", reader.error.message));
    reader.readAsDataURL(blob);
  });
  /** Gives an address to the app. A file of the page goes as a text with all that is in it. */
  async function open(url, name) {
    if (!url.startsWith("blob:")) return ask({ op: "phone_open", url });
    const blob = await (await fetch(url)).blob();
    if (blob.size > MOST) throw failed("phone_large", `${blob.size} bytes`);
    return ask({ op: "phone_open", url: await text(blob), ...(name ? { name } : {}) });
  }
  /** The page says itself what went wrong with its own requests, but nobody waits for a link. */
  const orSay = (work) => work.catch(async (e) => {
    console.warn("fnq:", e.code, e.message);
    const { explain, toast } = await import("./lib/ui.js");
    toast(explain(e));
  });
  const click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute("download")) orSay(open(this.href, this.download)); else click.call(this);
  };
  addEventListener("click", (e) => {
    const link = e.target.closest?.("a[href]");
    if (!link || e.defaultPrevented) return;
    e.preventDefault(); // nothing takes the place of the board
    if (/^(https?|mailto|tel):/.test(link.href)) orSay(open(link.href));
  });

  /* ---------- what the page keeps ---------- */

  const kept = (() => { try { localStorage.getItem("x"); return localStorage; } catch { const all = new Map(); return { getItem: (k) => all.get(k) ?? null, setItem: (k, v) => all.set(k, v), removeItem: (k) => all.delete(k) }; } })();
  const KEY = "chrome."; // the page has keys of its own there
  const value = (name) => { const v = kept.getItem(KEY + name); return v === null ? undefined : JSON.parse(v); };
  const changes = new Set();
  function change(all) {
    const made = {};
    for (const [name, newValue] of Object.entries(all)) {
      const oldValue = value(name);
      if (newValue === undefined) kept.removeItem(KEY + name); else kept.setItem(KEY + name, JSON.stringify(newValue));
      made[name] = { ...(oldValue === undefined ? {} : { oldValue }), ...(newValue === undefined ? {} : { newValue }) };
    }
    for (const fn of changes) fn(made);
  }
  const local = {
    async get(names) {
      const defaults = typeof names === "string" ? { [names]: undefined } : Array.isArray(names) ? Object.fromEntries(names.map((n) => [n])) : names;
      return Object.fromEntries(Object.entries(defaults).map(([name, other]) => [name, value(name) ?? other]).filter(([, v]) => v !== undefined));
    },
    async set(all) { change(all); },
    async remove(names) { change(Object.fromEntries([names].flat().map((n) => [n]))); },
    onChanged: { addListener: (fn) => changes.add(fn) },
  };

  /* ---------- everything together ---------- */

  const language = /^ru\b/i.test(navigator.language) ? "ru" : "en";
  const words = globalThis.fnqMessages[language];
  globalThis.chrome = {
    runtime: { id: "fnq", getURL: (path) => HOME + path.replace(/^\//, ""), sendMessage, onMessage: { addListener: (fn) => listeners.add(fn) } },
    tabs: { getCurrent: async () => ({ id: OWN_TAB }), create: ({ url }) => open(url) },
    storage: { local },
    i18n: { getUILanguage: () => language, getMessage: (name, values = []) => (words[name] ?? "").replace(/\$(\d)/g, (_, i) => [values].flat()[i - 1] ?? "") },
  };
  // A phone is no Mac, though an iPhone's keyboard and an iPad say so. What only a Mac has is hidden then.
  Object.defineProperty(navigator, "platform", { value: "phone", configurable: true });
  if (navigator.userAgentData) Object.defineProperty(navigator, "userAgentData", { value: undefined, configurable: true });

  const own = navigator.clipboard;
  const writeText = async (t) => { try { await own.writeText(t); } catch { await ask({ op: "phone_copy", text: t }); } };
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

  globalThis.fnqTransport?.onEvent?.((event) => tell(typeof event === "string" ? JSON.parse(event) : event));

  /* ---------- for older systems, such as iOS 17 ---------- */

  Map.groupBy ??= (all, key) => {
    const groups = new Map();
    let i = 0;
    for (const one of all) { const k = key(one, i++); if (groups.has(k)) groups.get(k).push(one); else groups.set(k, [one]); }
    return groups;
  };
  Uint8Array.fromBase64 ??= (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  Uint8Array.prototype.toBase64 ??= function () {
    let t = "";
    for (let i = 0; i < this.length; i += 0x8000) t += String.fromCharCode(...this.subarray(i, i + 0x8000));
    return btoa(t);
  };
  const iterator = Object.getPrototypeOf(Object.getPrototypeOf(new Map().keys()));
  if (!iterator.filter) iterator.filter = function* (fn) { let i = 0; for (const one of this) if (fn(one, i++)) yield one; };
  iterator.toArray ??= function () { return [...this]; };
  if (!document.caretPositionFromPoint && document.caretRangeFromPoint) document.caretPositionFromPoint = (x, y) => {
    const range = document.caretRangeFromPoint(x, y);
    return range && { offsetNode: range.startContainer, offset: range.startOffset };
  };
})();
