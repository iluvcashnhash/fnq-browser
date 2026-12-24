/**
 * One thing sounds at a time. A video or music that begins in a tab pauses reading aloud, and reading that begins
 * pauses what plays in tabs. Nothing goes on by itself afterwards.
 */
const SHORT = 5; // seconds: a sound that is no longer is a signal, like that of a new message
const PATIENCE = 4000; // the browser calls a tab audible for about two seconds after its last sound

/** Runs in the page. Answers how many sounds and videos play, and pauses them if wanted. Silent ones do not count, and a call is never paused. */
function playing(short, pause) {
  const all = [];
  const look = (root) => {
    all.push(...root.querySelectorAll("video, audio"));
    for (const el of root.querySelectorAll("*")) { const inner = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el); if (inner) look(inner); }
  };
  look(document);
  const loud = all.filter((m) => !m.paused && !m.ended && !m.muted && m.volume > 0 && !(m.duration < short));
  if (pause) for (const m of loud) if (!m.srcObject) m.pause();
  return loud.length;
}
const inTab = async (id, pause) => {
  const found = await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: playing, args: [SHORT, pause] })
    .catch(() => []); // a page that fnq has no access to
  return found.reduce((sum, { result }) => sum + (result ?? 0), 0);
};
const heard = (tab) => Boolean(tab?.audible && !tab.mutedInfo?.muted);

/** `aloud()` tells whether something is read aloud now, `pause()` pauses it. */
export function start({ aloud, pause }) {
  chrome.tabs.onUpdated.addListener(async (id, change, tab) => {
    if (!("audible" in change || change.mutedInfo) || !heard(tab) || !await aloud()) return;
    if (!await inTab(id, false)) {
      // A signal, or a sound that cannot be looked at from here. Only one that goes on takes the voice's place.
      await new Promise((r) => setTimeout(r, PATIENCE));
      if (!heard(await chrome.tabs.get(id).catch(() => null))) return;
    }
    if (await aloud()) await pause();
  });
}

/** Reading aloud begins. */
export async function begin() {
  // The pages of fnq do it themselves, because no script can be put into them.
  chrome.runtime.sendMessage({ event: "hush" }).catch(() => {});
  await Promise.all((await chrome.tabs.query({ audible: true, muted: false })).map((tab) => inTab(tab.id, true)));
}
