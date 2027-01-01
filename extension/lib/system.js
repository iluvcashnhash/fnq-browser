/**
 * What fnq has on this system. On Linux and Windows some of it is still to come, and nothing that is missing is drawn.
 * In a page an element says so itself: `data-needs="voice"` hides it where there is no voice, see ui.css.
 */
export const MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);

const ONLY_ON_MAC = new Set(["voice", "antivirus", "translate", "calendar", "icloud", "drive", "media", "upload", "agents", "browser-passwords", "pdf", "lock"]);
export const has = (name) => MAC || !ONLY_ON_MAC.has(name);

/** A few messages speak of the Mac. Their twins for other computers end with `_pc`. */
export const message = (name, values) => (MAC ? "" : chrome.i18n.getMessage(`${name}_pc`, values)) || chrome.i18n.getMessage(name, values);

const SIGNS = { "⌘": "Ctrl", "⌃": "Ctrl", "⇧": "Shift", "⌥": "Alt" };
const inOrder = (a, b) => ["Ctrl", "Alt", "Shift"].indexOf(a) - ["Ctrl", "Alt", "Shift"].indexOf(b);
/** `⇧⌘Z` as it is written elsewhere: `Ctrl+Shift+Z`. */
export const keys = (text) => (MAC ? text : text.replace(/([⌘⌃⇧⌥]+)(\S?)/g, (_, signs, key) => [...new Set([...signs].map((s) => SIGNS[s]))].sort(inOrder).concat(key || []).join("+")));

/** Whether the key for commands is held: ⌘, or Ctrl on other computers. */
export const command = (e) => (MAC ? e.metaKey : e.ctrlKey);
