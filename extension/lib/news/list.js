/**
 * What is new in FnQ, the newest first. Whoever builds a feature that people will notice adds it here, in the same branch.
 *
 * `id` never changes, because it is how fnq knows what somebody has seen. Its texts are `news_<id>`, `_text`, `_where` and `_try`.
 * `kind` is "main" (with a `scene` from scenes.js), "small", or "changed" for what people were used to differently.
 * `ready` becomes true once the feature was tried in the real browser. Until then nobody hears of it.
 * `needs` is what the browser or the computer must have, see can() in keep.js.
 * `leads` is the page of fnq that the button opens, and `act` what it does instead, see news.js.
 */
export const LIST = [
  { id: "address", kind: "main", ready: false, needs: "address", scene: "address" },
  { id: "masks", kind: "main", ready: false, needs: "masks", scene: "masks", leads: "newtab.html#privacy" },
  { id: "vpn", kind: "main", ready: false, needs: "masks", scene: "vpn", leads: "newtab.html#privacy" },
  { id: "lock", kind: "main", ready: false, needs: "lock", scene: "lock", leads: "newtab.html" },
  { id: "pdf", kind: "main", ready: true, needs: "pdf", scene: "pdf", act: "pdf" },
  { id: "links", kind: "small", ready: false },
  { id: "uploadCross", kind: "small", ready: true, needs: "upload" },
];
