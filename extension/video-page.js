/**
 * Runs on every page while "video on top" is on. When the tab is left, the browser asks the page whether a video
 * should go on in its floating window, and this answers for pages that have no answer of their own: a site that sets
 * one later replaces this one.
 */
(() => {
  const area = chrome.storage.local;
  let on = true;
  area.onChanged.addListener((change) => { if (change.video) on = change.video.newValue?.on === true; });

  const size = (video) => { const { width, height } = video.getBoundingClientRect(); return width * height; };
  const playing = () => [...document.querySelectorAll("video")].filter((v) => !v.paused && !v.ended && v.videoWidth);

  navigator.mediaSession?.setActionHandler("enterpictureinpicture", async () => {
    const video = on && playing().sort((a, b) => size(b) - size(a))[0];
    if (!video) return;
    // Sites forbid it for their own reasons. Here the person has asked for it.
    video.disablePictureInPicture = false;
    await video.requestPictureInPicture();
    chrome.runtime.sendMessage({ video: "floats" }).catch(() => {});
  });
})();
