/**
 * The other browsers on this Mac and what they can give. Passwords and cards go from fnq's program into the vault.
 * Bookmarks, history and extensions can only be brought by the browser itself: its setup page does it in a tab in the
 * background, and what is wanted and what came of it stand after the # of its address. Another browser than FnQ does
 * not answer, and then there are only the passwords and cards.
 */
import { MAC, has } from "../system.js";
import { host } from "../ui.js";

const SETUP = "chrome://setup/";
const ANSWER = /^chrome:\/\/setup\/?#fnq-(found|done|end)=(.*)$/;
const PATIENCE = 8000;

let tab = null, told = null, asked = 0;
let line = Promise.resolve();

const hear = (id, url) => {
  const [, , value] = (id === tab && ANSWER.exec(url ?? "")) || [];
  if (value) told?.(JSON.parse(decodeURIComponent(value)));
};
chrome.tabs.onUpdated.addListener((id, change) => hear(id, change.url));
chrome.tabs.onRemoved.addListener((id) => { if (id === tab) { tab = null; told?.(null); } });

/** The answer, or `null` if there is none. One question at a time. */
const ask = (what, patience) => (line = line.then(async () => {
  let late;
  const answer = new Promise((done) => { told = done; if (patience) late = setTimeout(done, patience, null); });
  try {
    if (tab === null) {
      ({ id: tab } = await chrome.tabs.create({ url: SETUP + what, active: false }));
      hear(tab, (await chrome.tabs.get(tab)).url);
    } else await chrome.tabs.update(tab, { url: SETUP + what });
    return await answer;
  } catch (e) {
    console.warn("fnq:", e.message);
    return null;
  } finally { clearTimeout(late); told = null; }
}));

export async function close() {
  if (tab === null) return;
  const id = tab;
  tab = null;
  await chrome.tabs.remove(id).catch(() => {});
}

/** `{ profile, what: { bookmarks, history, extensions }, search, last }`. After the `last` one the tab closes by itself. */
export async function bring(task) {
  const answer = await ask(`#fnq-take=${encodeURIComponent(JSON.stringify({ n: ++asked, ...task }))}`);
  return answer ?? { failed: ["import", "search"] };
}

const short = (name) => name.replace(/^(Google|Microsoft|Mozilla|Perplexity|NAVER) /, "");
/** Of these the passwords come as a file that a person has to make. */
const FILES = { Safari: "pc", Firefox: "p", Zen: "p" };

/**
 * One list out of two: `found` by the browser and `vaults` by fnq's program. `takes` says what a source can give:
 * `b`ookmarks, `h`istory, `p`asswords, `c`ards, `e`xtensions.
 */
export function merge(found, vaults, files = true) {
  const all = found.map((f) => {
    const browser = short(f.name), file = files ? FILES[browser] ?? "" : "";
    return { browser, profile: f.profileName, folder: f.folder, profileId: f.id, file, size: 0, takes: `${f.favorites ? "b" : ""}${f.history ? "h" : ""}${file}${f.extensions ? "e" : ""}` };
  });
  for (const v of vaults) {
    const browser = short(v.browser), folder = v.id.split("/")[1] ?? null;
    const same = all.filter((s) => s.browser === browser && !s.vault);
    const alone = same.length === 1 && vaults.filter((o) => o.browser === v.browser).length === 1;
    let source = same.find((s) => s.folder === folder) ?? (alone ? same[0] : null);
    if (!source) all.push(source = { browser, profile: v.profile, takes: "", file: "" });
    // Numbers that could not be read are `null`, and then it is worth a try.
    Object.assign(source, { vault: v.id, size: (v.logins ?? 0) + (v.cards ?? 0), masked: v.masked ?? 0, takes: `${source.takes}${v.logins === 0 ? "" : "p"}${v.cards === 0 ? "" : "c"}` });
  }
  if (files && MAC && !all.some((s) => s.browser === "Safari")) all.push({ browser: "Safari", file: FILES.Safari, takes: FILES.Safari, size: 0, guess: true });
  const some = all.filter((s) => s.takes).sort((a, b) => b.size - a.size);
  for (const s of some) s.name = some.some((o) => o !== s && o.browser === s.browser) && s.profile ? `${s.browser}: ${s.profile}` : s.browser;
  return some;
}

export async function sources() {
  const [found, vaults] = await Promise.all([ask("#fnq-list", PATIENCE), (has("browser-passwords") ? host("vault_browsers") : Promise.resolve({ sources: [] })).then((a) => a.sources, (e) => { console.warn("fnq:", e.code, e.message); return null; })]);
  if (!found) await close();
  return { list: merge(found ?? [], vaults ?? [], vaults !== null), helps: found !== null };
}
