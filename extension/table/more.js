/**
 * Further pages of a list, only after the owner's click and gently: the next page of the same site is read without running
 * anything in it, or the site's own button is pressed, or the list is scrolled on.
 */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.more) return;
const { clean } = lib.values;

const PAGES = 10, ROWS = 5000, PAUSE = 1500, LARGEST = 10_000_000;
const NEXT = /^(?:след(?:ующ\p{L}*|\.)?(?: стр\p{L}*\.?)?|далее|вперед|вперёд|дальше|next(?: page)?|older(?: posts)?|[›»→>]|>>)\s*[›»→>]*$/iu;
const MORE = /^(?:показать|загрузить|смотреть|show|load|see|view)\s+(?:ещ[её]|больше|следующ\p{L}*|more|next)(?![\p{L}])/iu;

const said = (el) => clean(el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").slice(0, 60);
const after = (el, box) => Boolean(box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The address of the next page on the same site, or null. */
function nextLink(doc, box, base, seen) {
  const here = new URL(base);
  const fine = (el) => {
    const u = URL.parse(el?.getAttribute("href") ?? "", base);
    if (!u || u.origin !== here.origin || !/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return seen.has(u.href) ? null : u.href;
  };
  for (const el of doc.querySelectorAll('link[rel~="next"], a[rel~="next"]')) { const url = fine(el); if (url) return url; }
  const links = [...doc.querySelectorAll("a[href]")].filter((a) => !box.contains(a));
  for (const a of links) if (NEXT.test(said(a)) || NEXT.test(clean(a.textContent))) { const url = fine(a); if (url) return url; }
  // Page numbers: the one behind the current one.
  for (const now of doc.querySelectorAll('[aria-current="page"], [aria-current="true"], .active, .current, .selected')) {
    const n = Number(clean(now.textContent));
    const place = Number.isInteger(n) && n > 0 && n < 10_000 && now.closest("nav, ul, ol, [class*=pag], [class*=Pag]");
    const a = place && [...place.querySelectorAll("a[href]")].find((x) => clean(x.textContent) === String(n + 1));
    if (a) { const url = fine(a); if (url) return url; }
  }
  return null;
}
const moreButton = (box) => [...document.querySelectorAll('button, [role="button"], a[href^="#"], a:not([href]), a[href^="javascript"]')]
  .find((el) => MORE.test(said(el)) && after(el, box) && !box.parentElement?.closest("button") && !el.disabled && el.checkVisibility());

/** What would be done: `{ way: "link", url }`, `{ way: "button", label }` or `{ way: "scroll" }`. */
function plan(box, seen = new Set()) {
  const button = moreButton(box);
  if (button) return { way: "button", label: said(button) };
  const url = nextLink(document, box, document.baseURI, new Set([...seen, location.href.split("#")[0]]));
  return url ? { way: "link", url } : { way: "scroll" };
}

const wait = (ms, signal) => new Promise((done, stop) => {
  signal.throwIfAborted();
  const id = setTimeout(done, ms);
  signal.addEventListener("abort", () => { clearTimeout(id); stop(signal.reason); }, { once: true });
});

/** A page as a document in which nothing runs and nothing loads. */
async function fetchPage(url, signal) {
  const answer = await fetch(url, { credentials: "same-origin", signal, headers: { Accept: "text/html" } });
  if (!answer.ok || new URL(answer.url).origin !== location.origin || !/html/.test(answer.headers.get("content-type") ?? "")) throw Object.assign(new Error(`page ${answer.status}`), { code: "refused" });
  const bytes = await answer.arrayBuffer();
  if (bytes.byteLength > LARGEST) throw Object.assign(new Error("too large"), { code: "refused" });
  const named = /charset=["']?([\w-]+)/i.exec(answer.headers.get("content-type"))?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.slice(0, 2048)))?.[1];
  let text;
  try { text = new TextDecoder(named ?? document.characterSet).decode(bytes); } catch { text = new TextDecoder().decode(bytes); }
  return { doc: new DOMParser().parseFromString(text, "text/html"), url: answer.url };
}

/**
 * Goes on until ten more pages, the limit of rows, or an end. `read(doc, url)` adds the rows of a page and answers the box
 * and how many were new. `count()` tells how many rows there are, and `box()` where the list is now. Answers why it stopped:
 * `pages`, `rows`, `end`, `same`, `empty`, `refused` or `stopped`.
 */
async function collect({ from, seen, read, count, box, step, signal, pause = PAUSE }) {
  const grown = async (before, ms) => { for (let t = 0; t < ms; t += 100) { await wait(100, signal); if (count() > before) return true; } return false; };
  let next = from.url;
  try {
    for (let page = 1; page <= PAGES; page++) {
      if (count() >= ROWS) return "rows";
      if (page > 1) await wait(pause, signal);
      step(page, PAGES);
      if (from.way === "link") {
        seen.add(next);
        const { doc, url } = await fetchPage(next, signal);
        seen.add(url.split("#")[0]);
        const got = read(doc, url);
        if (!got) return "empty";
        if (!got.added) return "same";
        next = nextLink(doc, got.box, url, seen);
        from.url = next;
        if (!next) return "end";
      } else if (from.way === "button") {
        const button = moreButton(box());
        if (!button) return "end";
        const before = count();
        button.click();
        if (!await grown(before, 8000)) return "end";
      } else {
        const before = count(), last = box().lastElementChild ?? box();
        last.scrollIntoView({ block: "end", behavior: "instant" });
        dispatchEvent(new Event("scroll"));
        if (await grown(before, 1500)) continue;
        // The mark that a site waits for can lie further down.
        scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
        if (!await grown(before, 4000)) return "end";
      }
    }
    return "pages";
  } catch (e) {
    if (signal.aborted) return "stopped";
    console.warn("fnq:", e.message);
    return "refused";
  }
}

lib.more = { plan, collect, nextLink, PAGES, ROWS };
})();
