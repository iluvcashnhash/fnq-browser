/**
 * Lets the usual video sites open the browser's floating window when their tab is left. No extension may change this
 * setting, so it is written into the settings file of the browser, which has to be closed.
 *   node tools/allow-video.mjs "<profile folder>"          for example ~/Library/Application Support/net.imput.helium/Default
 */
import { copyFileSync, existsSync, lstatSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SITES = [
  "youtube.com", "youtube-nocookie.com", "x.com", "twitter.com", "twitch.tv", "vimeo.com", "dailymotion.com", "tiktok.com", "instagram.com",
  "facebook.com", "reddit.com", "ted.com", "netflix.com", "vk.com", "vk.ru", "vkvideo.ru", "ok.ru", "rutube.ru", "dzen.ru", "kinopoisk.ru",
];
const ALLOW = 1;

/** Adds the sites and leaves every choice that is there already. Returns the names of the added ones. */
export function allow(settings, now = Date.now()) {
  const kept = ((((settings.profile ??= {}).content_settings ??= {}).exceptions ??= {}).auto_picture_in_picture ??= {});
  const added = [];
  for (const site of SITES) {
    const key = `https://[*.]${site},*`;
    if (kept[key]) continue;
    // The browser counts microseconds since 1601.
    kept[key] = { last_modified: String((BigInt(now) + 11_644_473_600_000n) * 1000n), setting: ALLOW };
    added.push(site);
  }
  return added;
}

const exists = (path) => { try { lstatSync(path); return true; } catch { return false; } };
if (import.meta.main) {
  const profile = process.argv[2];
  const file = profile && join(profile, "Preferences");
  if (!file || !existsSync(file)) { console.error("usage: allow-video.mjs <profile folder>"); process.exit(1); }
  // The browser writes its settings when it closes, and would undo this.
  if (exists(join(dirname(profile), "SingletonLock"))) { console.error("Close the browser first."); process.exit(1); }
  const settings = JSON.parse(readFileSync(file, "utf8"));
  const added = allow(settings);
  if (added.length) {
    copyFileSync(file, `${file}.before-fnq`);
    writeFileSync(`${file}.new`, JSON.stringify(settings), { mode: statSync(file).mode });
    renameSync(`${file}.new`, file);
  }
  console.log(added.length ? `Allowed: ${added.join(", ")}` : "All of them were allowed already.");
}
