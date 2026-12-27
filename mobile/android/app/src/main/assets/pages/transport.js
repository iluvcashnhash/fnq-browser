/** The only way from fnq's pages to the app: JSON of fnq_core::api in, the core's answer out. The app checks who asks. */
"use strict";
(() => {
  const listeners = new Set();
  const port = browser.runtime.connectNative("fnq");
  port.onMessage.addListener((event) => { for (const listener of listeners) listener(event); });
  globalThis.fnqTransport = {
    /** @param {string} request @returns {Promise<string>} */
    send: async (request) => JSON.stringify((await browser.runtime.sendNativeMessage("fnq", JSON.parse(request))) ?? { error: { code: "host_stopped", message: "no answer" } }),
    onEvent: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
})();
