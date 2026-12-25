/**
 * Gives the player its files at addresses inside this extension, so that films can be played and searched through like
 * any other. It knows nothing itself: it asks the page that plays, and that page asks fnq-host. It serves nobody else.
 */
const PIECE = 700_000; // what one answer of the host holds
const TYPE = /^(video|audio|image)\/[\w.+-]+$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const ask = (page, question) => new Promise((resolve, reject) => {
  const { port1, port2 } = new MessageChannel();
  const late = setTimeout(() => reject(new Error("no answer")), 60_000);
  port1.onmessage = ({ data }) => {
    clearTimeout(late);
    port1.close();
    if (data.error) reject(new Error(data.error)); else resolve(data);
  };
  page.postMessage(question, [port2]);
});

/** Ranges are cut short on purpose: the browser asks for the rest once it needs it, and an answer that nobody wants any more ends soon. */
async function answer(request, url, clientId) {
  const page = clientId && await self.clients.get(clientId);
  if (!page) return new Response(null, { status: 403 });
  const file = url.pathname.slice("/media/".length);
  const [, begin, end] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "") ?? [];
  const from = Number(begin ?? 0);
  const whole = begin === undefined;
  let first;
  try { first = await ask(page, { file, from, size: PIECE }); } catch { return new Response(null, { status: 404 }); }
  const { size, type } = first;
  const headers = { "content-type": TYPE.test(type) ? type : "application/octet-stream", "accept-ranges": "bytes", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'", "cache-control": "no-store" };
  if (from >= size && size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  const to = whole ? size : Math.min(size, end ? Number(end) + 1 : size, from + (from ? 4 : 2) * PIECE);
  let at = from;
  let next = first;
  const body = new ReadableStream({
    async pull(stream) {
      try {
        const { bytes } = next ?? await ask(page, { file, from: at, size: Math.min(PIECE, to - at) });
        next = null;
        const piece = new Uint8Array(bytes).subarray(0, to - at);
        at += piece.length;
        if (piece.length) stream.enqueue(piece);
        if (at >= to || !piece.length) stream.close();
      } catch (e) { stream.error(e); }
    },
  }, { highWaterMark: 1 });
  return new Response(body, whole ? { headers: { ...headers, "content-length": size } } : { status: 206, headers: { ...headers, "content-length": to - from, "content-range": `bytes ${from}-${to - 1}/${size}` } });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith("/media/")) return;
  // The page asks whether its requests really come here.
  if (url.pathname === "/media/") return e.respondWith(new Response(null, { status: 204 }));
  // Only as a part of the player, never as a page of its own.
  if (!["video", "audio", "image", "track", ""].includes(e.request.destination)) return e.respondWith(new Response(null, { status: 403 }));
  e.respondWith(answer(e.request, url, e.clientId));
});
// A page that was loaded past the worker, as after a hard reload, asks to be served as well.
self.addEventListener("message", (e) => { if (e.data === "claim") e.waitUntil(self.clients.claim()); });
