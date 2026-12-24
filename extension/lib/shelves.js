/** What a folder keeps for long: bookmarks in groups, GitHub repositories and Obsidian vaults. */
import { attempt, host, send, t, toast } from "./ui.js";
import { askName } from "./dialog.js";
import { openMenu } from "./menu.js";
import { shelved } from "./shelved.js";
import { addressOf } from "./web.js";

/** Everything of one folder, or of all of them. */
export const shelvesOf = (folder = null) => shelved(({ op, ...fields }) => host(op, fields), folder);

/** First parts of GitHub's own pages, which look like owners. The host has the same list and the last word. */
const NOT_OWNERS = new Set([
  "about", "account", "apps", "codespaces", "collections", "contact", "customer-stories", "dashboard", "enterprise", "events", "explore", "features", "issues",
  "join", "login", "marketplace", "new", "notifications", "organizations", "orgs", "pricing", "pulls", "readme", "resources", "search", "security", "settings",
  "site", "solutions", "sponsors", "stars", "team", "topics", "trending",
]);

/** Whether an address is the front page of a repository on GitHub. */
export function isRepo(address) {
  let url;
  try { url = new URL(address); } catch { return false; }
  const [, owner, name] = /^\/([a-z\d-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url.pathname) ?? [];
  return /^https?:$/.test(url.protocol) && /^(www\.)?github\.com$/.test(url.host) && !url.hash && /^(\?tab=[^&]*)?$/.test(url.search)
    && Boolean(owner) && !/^\.\.?$/.test(name) && !NOT_OWNERS.has(owner.toLowerCase());
}

/** The address that a person typed or copied, also the one that `git clone` takes. */
export function linkOf(text) {
  const [, path] = /^(?:ssh:\/\/)?git@github\.com[:/]([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(text.trim()) ?? [];
  return path ? `https://github.com/${path}` : addressOf(text);
}

export const linkMissing = () => Object.assign(new Error("not an address"), { code: "not_an_address" });

/** Names for addresses, as the browser knows them. */
async function named(links) {
  const open = new Map((await chrome.tabs.query({})).filter((tab) => !tab.incognito).map((tab) => [tab.url, tab.title]));
  return Promise.all(links.map(async ({ url, title }, i) => {
    let href;
    try { ({ href } = new URL(url)); } catch { return { url, title: "" }; }
    title ||= open.get(href);
    // A long list would ask the history for too long.
    if (!title && i < 50) title = (await chrome.history.search({ text: href, startTime: 0, maxResults: 20 }).catch(() => [])).find((h) => h.url === href)?.title;
    return { url, title: (title ?? "").slice(0, 200) };
  }));
}

/**
 * Puts addresses into a folder. `kind` is "bookmark" for what somebody clearly wants as one, and "auto" lets the address decide.
 * Fails if nothing of it can be kept.
 */
export async function addLinks(folder, links, { group = null, kind = "bookmark" } = {}) {
  const result = await host("shelf_add", { folder, group, links: (await named(links)).map((link) => ({ ...link, kind })) });
  if (result.refused && result.refused === links.length) throw linkMissing();
  return result;
}

/** Says what became of new things. `run` takes them out again. */
export function tellAdded({ ids, known, refused }, groups, run) {
  const undo = ids.length ? { label: t("undo"), run } : undefined;
  if (refused) return toast(t("marksRefused", refused), undo);
  if (ids.length) return toast(ids.length > 1 ? t("tabsKept", ids.length) : t("spaceAdded"), undo);
  const [first] = known;
  if (first?.what.kind !== "bookmark") return toast(t(first?.what.kind === "repo" ? "repoKnown" : "spaceKnown"));
  const group = groups.find((g) => g.id === first.what.group);
  toast(group ? t("markKnown", group.name) : t("markKnownFree"));
}

/** Lets a person choose a group. `run` gets it, or null for none. */
export function groupMenu(at, folder, groups, run) {
  openMenu(at, [
    ...groups.map((g) => ({ label: g.name, icon: "bookmark", run: () => run(g) })),
    { label: t("noGroup"), icon: "minus", run: () => run(null) },
    null,
    { label: t("newGroup"), icon: "plus", run: () => askGroup(folder, run) },
  ]);
}
export const askGroup = (folder, done) => askName({ title: "newGroup", label: "groupName", ok: "create", save: async (name) => done(await host("shelf_group_add", { folder, name })) });

/** Offers the vaults that Obsidian knows. */
export const vaultMenu = attempt(async (at, folder, done) => {
  const { vaults } = await host("obsidian_list");
  if (!vaults.length) return toast(t("noVaults"));
  openMenu(at, vaults.map((v) => ({ label: v.name, icon: "diamond", run: attempt(async () => done(await host("obsidian_add", { folder, vault: v.id }))) })));
});

/** Opens a thing from a shelf in its folder. A vault opens in Obsidian. */
export async function openThing({ id, folder, what }, windowId) {
  if (what.kind === "vault") return host("shelf_open", { id });
  const tabs = await send({ action: "folder_tabs", folder, windowId });
  const same = tabs.find((tab) => (tab.pendingUrl || tab.url) === what.url);
  const tab = same?.id ?? (await send({ action: "open_in", folder, windowId, urls: [what.url] }))[0];
  await chrome.tabs.update(tab, { active: true });
}
