/** Ready-made rules. They are only offered, and the owner turns them on. */
const signs = (tag, more = {}) => ({ many: true, tag, attrs: [], classes: [], starts: [], title: null, link: null, path: [], n: 0, shape: [], hosts: [], ...more });
const shorts = (up) => ({ start: "/shorts", up });

export const READY = [
  {
    ready: "youtube-shorts", site: "youtube.com", title: "reshapeShorts",
    rules: [
      { name: "Shorts", print: signs("ytd-rich-shelf-renderer", { attrs: [["is-shorts", ""]] }) },
      { name: "Shorts", print: signs("ytd-reel-shelf-renderer") },
      { name: "Shorts", print: signs("grid-shelf-view-model", { link: shorts(3) }) },
      { name: "Shorts", print: signs("ytd-guide-entry-renderer", { many: false, title: { text: "Shorts", tag: "yt-formatted-string", up: 3 } }) },
      { name: "Shorts", print: signs("ytd-mini-guide-entry-renderer", { link: shorts(1) }) },
      { name: "Shorts", print: signs("ytd-video-renderer", { link: shorts(3) }) },
    ],
  },
];
