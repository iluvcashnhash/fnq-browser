/** Names of sites and kinds of pages, for everything that has to do with reshaping them. */

/** `www.` does not make another site. Pages of the browser and of fnq have none. */
export function siteOf(address) {
  const url = URL.parse(address ?? "");
  if (!url || !/^https?:$/.test(url.protocol) || !/^[a-z0-9.-]+$/.test(url.hostname)) return null;
  return url.hostname.replace(/^www\.(?=[^.]+\.)/, "");
}
/** What fnq needs access to for this site, and nothing beyond it. */
export function originsOf(site) {
  const hosts = /^[\d.]+$/.test(site) || !site.includes(".") ? [site] : [site, `www.${site}`];
  return hosts.flatMap((host) => [`http://${host}/*`, `https://${host}/*`]);
}
export const accessTo = (...sites) => ({ origins: sites.flatMap(originsOf) });

const varies = (part) => /\d|@|%|\.html?$/i.test(part) || part.length > 24 || part.split("-").length > 3;
/** The kind of a page: `/article/2026/some-long-headline` is one of `/article/` with two parts that vary. */
export function kindOf(path) {
  const parts = path.replace(/\/+$/, "").split("/").slice(1).map((part) => (varies(part) ? "*" : part));
  return `/${parts.join("/")}`.slice(0, 1000);
}
export const showKind = (path) => path.replaceAll("*", "…");

/** What a rule consists of, without what the store adds. */
export const bare = ({ site, reach, change, name, on, ready, at, print }) => ({ site, reach, change, name, on, ready, at, print });
/** The changes of a whole site. */
export const WHOLE = ["column", "font", "calm"];
