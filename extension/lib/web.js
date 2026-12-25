/** With what somebody searches. They choose it when they move in, and until then it is Google. */
export const ENGINES = {
  google: { name: () => "Google", url: (query) => `https://www.google.com/search?${new URLSearchParams({ q: query })}` },
  duckduckgo: { name: () => "DuckDuckGo", url: (query) => `https://duckduckgo.com/?${new URLSearchParams({ q: query })}` },
  yandex: { name: () => chrome.i18n.getMessage("engineYandex"), url: (query) => `https://yandex.ru/search/?${new URLSearchParams({ text: query })}` },
};
let engine = "google";
const area = globalThis.chrome?.storage?.local;
area?.get("engine").then((kept) => { engine = kept.engine ?? engine; });
area?.onChanged.addListener(({ engine: change }) => { if (change) engine = change.newValue ?? "google"; });
export const chooseEngine = (name) => area.set({ engine: name });
export const searchUrl = (query) => (ENGINES[engine] ?? ENGINES.google).url(query);

/** Without a place the book opens where it was left. */
export const bookUrl = (id, at) => chrome.runtime.getURL(`book.html?id=${id}${at ? `&at=${at.join(".")}` : ""}`);
/** The book and the place that an address leads to, or null. */
export function bookAt(url) {
  if (!url?.startsWith(chrome.runtime.getURL("book.html?"))) return null;
  const asked = new URL(url).searchParams;
  const at = /^(\d+)\.(\d+)$/.exec(asked.get("at") ?? "");
  return { id: asked.get("id"), at: at ? [Number(at[1]), Number(at[2])] : null };
}

/** An entry of the player: a film or song at a second, or a folder of photos at the name of one. */
export function mediaUrl(id, { at, name, list } = {}) {
  const place = Number.isFinite(at) && at > 0 ? `&at=${Math.round(at * 1000) / 1000}` : name ? `&name=${encodeURIComponent(name)}` : "";
  return chrome.runtime.getURL(`media.html?id=${id}${place}${list ? `&list=${list}` : ""}`);
}
export function mediaAt(url) {
  if (!url?.startsWith(chrome.runtime.getURL("media.html"))) return null;
  const asked = new URL(url).searchParams;
  const at = Number.parseFloat(asked.get("at"));
  return { id: asked.get("id"), at: Number.isFinite(at) && at >= 0 ? at : null, name: asked.get("name"), list: asked.get("list") };
}

/** The address to open for a folder item, or null for local apps and files. */
export function webUrl(target) {
  if (target.kind === "book") return bookUrl(target.book);
  if (target.kind === "media") return mediaUrl(target.media);
  if (target.kind === "site") return target.url;
  if (target.kind === "search") return searchUrl(target.query);
  return null;
}

/** The address that a person typed, or null when it is not clearly one. */
export function addressOf(text) {
  text = text.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/\S*)?$/i.test(text)) return `http://${text}`;
  if (/^([\p{L}\d-]+\.)+\p{L}{2,}(:\d+)?([/?#]\S*)?$/iu.test(text)) return `https://${text}`;
  return null;
}
/** What a person typed: an address when it clearly is one, otherwise a search. */
export const typedUrl = (text) => addressOf(text) ?? searchUrl(text.trim());

export const isWeb = (url) => /^https?:/.test(url ?? "");
/** Where a tab is, or where it is going. */
export const placeOfTab = (tab) => tab.pendingUrl || tab.url || "";
/** The ordinary windows with their tabs. Private ones are nobody's business. */
export const windowsNow = async () => (await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] })).filter((win) => !win.incognito);

/** Opens a kept window. If it is open already, it comes to the front. */
export async function openWindow({ tabs }) {
  const urls = tabs.map((tab) => tab.url);
  const same = (await windowsNow()).find((win) => urls.every((url) => win.tabs.some((tab) => placeOfTab(tab) === url)));
  if (same) await chrome.windows.update(same.id, { focused: true });
  else await chrome.windows.create({ url: urls });
}
