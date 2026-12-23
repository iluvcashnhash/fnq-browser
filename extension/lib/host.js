/** One connection to fnq-host. It reconnects when the next request needs it. */
let port;
let nextId = 1;
const listeners = [];
/** For things the host reports by itself, such as the vault locking. */
export const onNotice = (fn) => { listeners.push(fn); };
const notify = (event, message = {}) => listeners.forEach((fn) => fn(event, message));
const closers = [];
/** When the host has stopped. */
export const onClosed = (fn) => { closers.push(fn); };
const waiting = new Map();

function connect() {
  const p = chrome.runtime.connectNative("browser.fnq.host");
  let answered = false;
  p.onMessage.addListener((message) => {
    const { id, ok, error, event } = message;
    answered = true;
    if (event) return notify(event, message);
    const request = waiting.get(id);
    waiting.delete(id);
    if (error) request?.reject(Object.assign(new Error(error.message), { code: error.code }));
    else request?.resolve(ok);
  });
  p.onDisconnect.addListener(() => {
    const message = chrome.runtime.lastError?.message ?? "closed";
    const code = /not found|forbidden/i.test(message) ? "host_missing" : "host_stopped";
    for (const [id, request] of waiting) {
      if (request.port !== p) continue;
      waiting.delete(id);
      request.reject(Object.assign(new Error(message), { code }));
    }
    if (port === p) port = undefined;
    // The vault closed together with the host, which can no longer say so itself. A host that never
    // answered had nothing open, and pages that ask again must not go round in circles.
    if (answered) notify("vault");
    closers.forEach((fn) => fn());
  });
  return p;
}

/** Half an emoji, left by a cut in the middle of one, is not valid text for the host. */
const whole = (value) => JSON.parse(JSON.stringify(value), (_, v) => (typeof v === "string" ? v.toWellFormed() : v));

export async function call(request) {
  if (request.op !== "folder_list") return ask(request);
  // This list comes in pages, but everyone needs all of it.
  const all = [];
  for (let offset = 0; offset !== null;) {
    const page = await ask({ op: "folder_list", offset });
    all.push(...page.folders);
    offset = page.next;
  }
  return all;
}

function ask(request) {
  return new Promise((resolve, reject) => {
    port ??= connect();
    const id = nextId++;
    waiting.set(id, { resolve, reject, port });
    port.postMessage({ id, request: whole(request) });
  });
}
