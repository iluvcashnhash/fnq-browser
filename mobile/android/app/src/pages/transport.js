/**
 * The only way from fnq's pages to the app, as crates/fnq-phone/README.md describes it. The app checks who asks.
 * A file of the board is too large for one message, so it goes in parts.
 */
"use strict";
(() => {
  const PART = 512 * 1024; // of Base64, four letters of which always belong together
  const listeners = new Set();
  const port = browser.runtime.connectNative("fnq");
  port.onMessage.addListener((event) => { for (const listener of listeners) listener(event); });
  // Text both ways: the engine would lose lists of lists on the way there, and all JSON on the way back.
  const ask = async (request) => JSON.parse((await browser.runtime.sendNativeMessage("fnq", JSON.stringify(request))) ?? '{"error":{"code":"host_stopped","message":"no answer"}}');
  async function file({ url, name }) {
    const comma = url.indexOf(",");
    const [type, ...more] = url.slice(5, comma).split(";");
    if (comma < 0 || !more.includes("base64")) return { error: { code: "invalid", message: "not a file" } };
    const id = crypto.randomUUID();
    for (let at = comma + 1; ; at += PART) {
      const last = at + PART >= url.length;
      const answer = await ask({ op: "phone_part", id, name: name ?? "", type, data: url.slice(at, at + PART), last });
      if (answer.error || last) return answer;
    }
  }
  globalThis.fnqTransport = {
    /** @param {string} text @returns {Promise<string>} */
    async send(text) {
      const request = JSON.parse(text);
      return JSON.stringify(await (request.op === "phone_open" && String(request.url).startsWith("data:") ? file(request) : ask(request)));
    },
    onEvent: (listener) => { listeners.add(listener); },
  };
})();
