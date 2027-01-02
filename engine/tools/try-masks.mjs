/**
 * Wears masks in the finished browser, and looks at what a site learns and at which way its traffic takes.
 *   node engine/tools/try-masks.mjs FnQ.app
 * The app must be the same copy as for try-app.mjs. All sites, proxies and the STUN server are made up and run here.
 */
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { connect, createServer as createTcp } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makeRandom, ready, wrong } from "../../extension/lib/mask/make.js";

const { chromium } = createRequire(resolve(import.meta.dirname, "../../tests/e2e/browser.mjs"))("playwright-core");
const id = "ingainpadcimlnhjclcblcfhojochglh";
const app = resolve(process.argv[2]), tmp = mkdtempSync(join(tmpdir(), "fnq-masks-"));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { const got = await test(); if (got) return got; } throw new Error(`timed out: ${what}`); };
let bad = 0;
const check = async (what, act) => {
  try { const said = await act(); console.log(`ok    ${what}${said ? `: ${said}` : ""}`); }
  catch (e) { bad++; console.log(`WRONG ${what}: ${String(e.message ?? e).split("\n").slice(0, 14).join(" | ")}`); }
};

/* ---------- a site that asks everything ---------- */

/** Runs in pages and in all kinds of workers. */
const FACTS = `async () => {
  const high = await navigator.userAgentData?.getHighEntropyValues(["platformVersion", "fullVersionList", "architecture", "bitness"]);
  const time = new Date(Date.UTC(2027, 0, 15, 12));
  return { ua: navigator.userAgent, platform: navigator.platform, languages: [...navigator.languages], cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory ?? null,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone, offset: time.getTimezoneOffset(), text: String(time), locale: Intl.DateTimeFormat().resolvedOptions().locale,
    os: high?.platform ?? null, osVersion: high?.platformVersion ?? null, brands: high?.fullVersionList.map((b) => b.version.split(".")[0]) ?? null };
}`;
const PAGE = `<!doctype html><title>Site</title><canvas></canvas><iframe src="/frame"></iframe><script>
const facts = ${FACTS};
const once = (target, name) => new Promise((done, no) => { target.addEventListener(name, done, { once: true }); setTimeout(no, 8000, new Error("no " + name)); });
window.report = (async () => {
  const all = { page: await facts() };
  all.frame = await new Promise((done) => { addEventListener("message", (e) => done(e.data), { once: true }); document.querySelector("iframe").contentWindow.postMessage("ask", "*"); setTimeout(() => document.querySelector("iframe").contentWindow.postMessage("ask", "*"), 1500); });
  const dedicated = new Worker("/worker.js");
  dedicated.postMessage("ask");
  all.dedicated = (await once(dedicated, "message")).data;
  const shared = new SharedWorker("/shared.js");
  shared.port.start();
  shared.port.postMessage("ask");
  all.shared = (await once(shared.port, "message")).data;
  await navigator.serviceWorker.register("/service.js");
  const { active } = await navigator.serviceWorker.ready;
  active.postMessage("ask");
  all.service = (await once(navigator.serviceWorker, "message")).data;
  const gl = document.querySelector("canvas").getContext("webgl"), more = gl?.getExtension("WEBGL_debug_renderer_info");
  all.more = { screen: [screen.width, screen.height, screen.availHeight], window: [outerWidth, outerHeight], gpu: more ? [gl.getParameter(more.UNMASKED_VENDOR_WEBGL), gl.getParameter(more.UNMASKED_RENDERER_WEBGL)] : null, modified: document.lastModified, cookie: document.cookie };
  return all;
})();
</script>`;
const FILES = {
  "/frame": ["text/html", `<!doctype html><script>const facts = ${FACTS}; addEventListener("message", async (e) => e.source.postMessage(await facts(), "*"));</script>`],
  "/worker.js": ["text/javascript", `const facts = ${FACTS}; onmessage = async () => postMessage(await facts());`],
  "/shared.js": ["text/javascript", `const facts = ${FACTS}; onconnect = ({ ports: [port] }) => { port.onmessage = async () => port.postMessage(await facts()); };`],
  "/service.js": ["text/javascript", `const facts = ${FACTS}; onmessage = async (e) => e.source.postMessage(await facts());`],
};
const seen = [];
const site = createServer((req, res) => {
  const path = req.url.split("?")[0];
  seen.push({ url: req.url, host: req.headers.host, headers: req.headers });
  const [type, body] = FILES[path] ?? ["text/html", path === "/all" ? PAGE : "<!doctype html><title>Plain</title>plain"];
  res.writeHead(200, { "content-type": type, "accept-ch": "Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List, Device-Memory", "last-modified": "Fri, 15 Jan 2027 12:00:00 GMT" }).end(body);
});
site.on("upgrade", (req, socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
const port = await listen(site), base = `http://127.0.0.1:${port}`;

/** A SOCKS5 proxy that remembers which names it was asked for, and leads all of them to the site. */
async function proxy() {
  const asked = [], open = new Set();
  const server = createTcp((c) => {
    open.add(c);
    c.on("error", () => {}).on("close", () => open.delete(c));
    c.once("data", () => {
      c.write(Buffer.from([5, 0]));
      c.once("data", (d) => {
        asked.push(d[3] === 3 ? d.subarray(5, 5 + d[4]).toString() : [...d.subarray(4, 8)].join("."));
        const to = connect(port, "127.0.0.1", () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(to).pipe(c); });
        to.on("error", () => c.destroy());
      });
    });
  });
  const at = await listen(server);
  return { asked, address: `socks5://127.0.0.1:${at}`, stop: () => new Promise((r) => { for (const c of open) c.destroy(); server.close(r); }), open };
}

/* ---------- the browser ---------- */

let context, worker;
async function launch() {
  context = await chromium.launchPersistentContext(join(tmp, "profile"), {
    executablePath: join(app, "Contents/MacOS/FnQ"), headless: true, viewport: null, env: { ...process.env, FNQ_TEST_DIR: join(tmp, "data") },
    ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"],
  });
  context.setDefaultTimeout(20_000);
  const ours = (w) => w.url().includes(id);
  worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent("serviceworker", { predicate: ours });
  await pause(2500); // Helium breaks off page loads for a moment after launch
}
const told = ({ server: _, ...mask }, way = null) => JSON.stringify({ ...mask, proxy: way });
/** Creates a tab through fnq. The page may not be reported until its first navigation commits. */
async function openMaskedTab(url, mask, way) {
  const coming = context.waitForEvent("page");
  coming.catch(() => {});
  const tab = await worker.evaluate(([u, m]) => chrome.tabs.create({ url: u, fnqMask: m }).then((t) => ({ id: t.id, mask: t.fnqMask }), (e) => ({ error: e.message })), [url, told(mask, way)]);
  if (tab.error) throw new Error(tab.error);
  assert.equal(tab.mask, mask.id);
  return { coming, tab: tab.id };
}
async function wear(url, mask, way) {
  const { coming, tab } = await openMaskedTab(url, mask, way);
  return { page: await coming, tab };
}
const lead = (tab, way) => worker.evaluate(([t, w]) => chrome.tabs.update(t, { fnqProxy: w }).then(() => null), [tab, way]);

/** What is not as the mask says, in words. */
function differences(mask, name, f) {
  const offset = (zone) => { const at = new Date(Date.UTC(2027, 0, 15, 12)), p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(at).map((x) => [x.type, Number(x.value)])); return (at - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)) / 60_000; };
  const want = { platform: { windows: "Win32", macos: "MacIntel", linux: "Linux x86_64" }[mask.os], languages: mask.languages, cores: mask.cores, memory: Math.min(mask.memory, 32), zone: mask.timezone, offset: offset(mask.timezone), os: { windows: "Windows", macos: "macOS", linux: "Linux" }[mask.os], osVersion: mask.os === "linux" ? "" : mask.osVersion };
  const out = Object.entries(want).filter(([k, v]) => JSON.stringify(f[k]) !== JSON.stringify(v)).map(([k, v]) => `${name}.${k} is ${JSON.stringify(f[k])} and not ${JSON.stringify(v)}`);
  if (!f.ua.includes(`Chrome/${mask.chrome}.`) || /Headless/.test(f.ua) || !f.ua.includes({ windows: "Windows NT 10.0", macos: "Macintosh", linux: "X11; Linux" }[mask.os])) out.push(`${name}.ua is ${f.ua}`);
  if (f.brands && !f.brands.includes(String(mask.chrome))) out.push(`${name}.brands are ${f.brands}`);
  return out;
}

const own = { dpr: 2, width: 1200, height: 800 };
const shut = [() => site.close()];
try {
  await launch();
  const version = Number(await worker.evaluate(() => /Chrome\/(\d+)/.exec(navigator.userAgent)[1]));
  const masks = ready({ ...own, chrome: version }, { language: "en" }), [berlin, york, london] = masks;
  assert.deepEqual(masks.flatMap(wrong), []);

  await check("an ordinary tab tells the truth, also beside others with masks", async () => {
    const real = { zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const tabs = [await wear(`${base}/all?berlin`, berlin), await wear(`${base}/all?york`, york)];
    const plain = await context.newPage();
    await plain.goto(`${base}/all?plain`);
    const f = await plain.evaluate(() => window.report);
    assert.equal(f.page.platform, "MacIntel");
    assert.equal(f.page.zone, real.zone);
    const [one, two] = await Promise.all(tabs.map(({ page }) => page.evaluate(() => window.report)));
    assert.equal(one.page.zone, berlin.timezone);
    assert.equal(two.page.zone, york.timezone);
    for (const { page } of tabs) await page.close();
    await plain.close();
  });

  const random = Array.from({ length: 4 }, () => makeRandom({ ...own, chrome: version }, { language: "en" }));
  for (const mask of [...masks, ...random]) await check(`the mask ${mask.name}, ${mask.os}`, async () => {
    const mark = `m=${mask.id}`;
    const { page } = await wear(`${base}/all?${mark}`, mask);
    await page.waitForLoadState();
    const all = await page.evaluate(() => window.report), wrongs = [];
    for (const where of ["page", "frame", "dedicated", "shared", "service"]) wrongs.push(...differences(mask, where, all[where]));
    const first = seen.find((s) => s.url.includes(mark))?.headers ?? {};
    if (first["user-agent"] !== all.page.ua) wrongs.push(`the first request says ${first["user-agent"]}`);
    if (!first["accept-language"]?.startsWith(mask.languages[0])) wrongs.push(`accept-language is ${first["accept-language"]}`);
    if (first["sec-ch-ua-platform"] && first["sec-ch-ua-platform"] !== `"${all.page.os}"`) wrongs.push(`sec-ch-ua-platform is ${first["sec-ch-ua-platform"]}`);
    const [w, h] = all.more.screen;
    if (w < mask.screen.width || h < mask.screen.height) wrongs.push(`the screen is ${w} × ${h}`);
    if (all.more.gpu && JSON.stringify(all.more.gpu) !== JSON.stringify([mask.gpu.vendor, mask.gpu.renderer])) wrongs.push(`the card is ${all.more.gpu}`);
    await page.close();
    assert.deepEqual(wrongs, []);
  });

  await check("no request of a masked page names the real computer", async () => {
    seen.length = 0;
    const mask = masks.find((m) => m.os === "windows");
    const { page } = await wear(`${base}/all?last`, mask);
    await page.evaluate(() => window.report);
    await page.close();
    const mac = seen.filter((s) => /Macintosh|macOS/.test(JSON.stringify(s.headers)));
    assert.deepEqual(mac.map((s) => s.url), []);
    return `${seen.length} requests`;
  });

  await check("each mask has cookies of its own", async () => {
    const set = await wear(`${base}/plain`, berlin);
    await set.page.evaluate(() => { document.cookie = "who=berlin; max-age=9999"; });
    const again = await wear(`${base}/plain`, berlin), other = await wear(`${base}/plain`, london), plain = await context.newPage();
    await plain.goto(`${base}/plain`);
    assert.deepEqual(await Promise.all([again.page, other.page, plain].map((p) => p.evaluate(() => document.cookie))), ["who=berlin", "", ""]);
    for (const p of [set.page, again.page, other.page, plain]) await p.close();
  });

  await check("a page that opens another one does not lose the mask", async () => {
    const { page } = await wear(`${base}/plain`, berlin);
    for (const how of ["", "noopener"]) {
      const [child] = await Promise.all([context.waitForEvent("page"), page.evaluate(([u, f]) => { window.open(u, "_blank", f); }, [`${base}/all?child`, how])]);
      assert.equal((await child.evaluate(() => window.report)).page.zone, berlin.timezone, how || "with an opener");
      await child.close();
    }
    await page.close();
  });

  /* ---------- ways out ---------- */

  const [a, c] = [await proxy(), await proxy()];
  shut.push(a.stop, c.stop);
  const direct = () => seen.filter((s) => /\.test/.test(s.host ?? "")).length;
  // A rejected navigation can still be committing its error document. Wait
  // for that document before the next navigation starts, or it can interrupt
  // the new navigation even when the new proxy works.
  const blocked = async (page, url) => {
    const cdp = await context.newCDPSession(page);
    let errorPage = false;
    await cdp.send("Page.enable");
    cdp.on("Page.frameNavigated", ({ frame }) => {
      if (!frame.parentId && frame.unreachableUrl === url) errorPage = true;
    });
    try {
      await assert.rejects(page.goto(url, { timeout: 8000 }), /ERR_PROXY_CONNECTION_FAILED/);
      await until(() => errorPage, `the error document for ${url} committed`);
    } finally {
      await cdp.detach();
    }
  };

  await check("two tabs take two ways, and names are asked only there", async () => {
    const one = await wear("http://one.test/plain", berlin, a.address), two = await wear("http://two.test/plain", york, c.address);
    await until(() => a.asked.includes("one.test") && c.asked.includes("two.test"), "both proxies are asked");
    assert.ok(!a.asked.includes("two.test") && !c.asked.includes("one.test"));
    await one.page.evaluate(() => fetch("http://other.test/plain", { mode: "no-cors" }));
    assert.ok(a.asked.includes("other.test"));
    await two.page.close();
    await one.page.close();
  });

  await check("a tab that waits goes on by itself when its way is known", async () => {
    const mask = { ...london, id: "m-00000000-wait" };
    const before = a.asked.length, { coming, tab } = await openMaskedTab("http://wait.test/plain", mask, "wait");
    await pause(1500);
    assert.equal(a.asked.length, before);
    await lead(tab, a.address);
    const page = await coming;
    await until(() => a.asked.includes("wait.test"), "the page is asked for");
    await until(async () => (await page.title()) === "Plain", "the page is there");
    await page.close();
  });

  await check("without its proxy a tab gets nothing, and another proxy is used at once", async () => {
    const d = await proxy(), mask = { ...london, id: "m-00000000-gone" };
    const { page, tab } = await wear("http://gone.test/plain", mask, d.address);
    await until(() => d.asked.includes("gone.test"), "it was there");
    await d.stop();
    const count = direct();
    await blocked(page, "http://gone.test/plain?2");
    await blocked(page, "http://never.test/plain");
    await lead(tab, "wait");
    await blocked(page, "http://gone.test/plain?3");
    assert.equal(direct(), count, "nothing came to the site past the proxy");
    await lead(tab, c.address);
    await page.goto("http://gone.test/plain?4", { timeout: 8000 });
    assert.ok(c.asked.includes("gone.test"));
    await page.close();
  });

  await check("a direct local address cannot bypass a mask's proxy", async () => {
    const d = await proxy(), mask = { ...london, id: "m-00000000-loopback" };
    const { page } = await wear("http://loopback.test/plain", mask, d.address);
    let stopped = false;
    try {
      await page.goto(`${base}/local-with-proxy`);
      const throughProxy = d.asked.includes("127.0.0.1");
      await d.stop();
      stopped = true;
      const unwanted = `${base}/local-without-proxy`;
      const reached = await page.goto(unwanted).then(() => true, () => false);
      const directRequest = seen.some(({ url }) => url === "/local-without-proxy");
      console.log(`local address: via proxy=${throughProxy}, reached after loss=${reached}, site received=${directRequest}`);
      assert.equal(throughProxy, true, "local traffic went around a working proxy");
      assert.equal(reached || directRequest, false, "local traffic went around a dead proxy");
    } finally {
      await page.close();
      if (!stopped) await d.stop();
    }
  });

  await check("another proxy closes what is open over the old one", async () => {
    const mask = { ...london, id: "m-00000000-swap" }, { page, tab } = await wear("http://swap.test/plain", mask, a.address);
    await until(() => a.open.size > 0, "a connection is open");
    await lead(tab, c.address);
    await until(() => a.open.size === 0, "the old ones are closed", 8000);
    await page.close();
  });

  await check("WebRTC says and sends nothing past the proxy", async () => {
    const stun = createSocket("udp4");
    let packets = 0;
    stun.on("message", () => { packets++; });
    await new Promise((r) => stun.bind(0, "127.0.0.1", r));
    shut.push(() => stun.close());
    const ice = (page) => page.evaluate(async (at) => {
      const found = [], call = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${at}` }] });
      call.onicecandidate = (e) => { if (e.candidate?.candidate) found.push(e.candidate.candidate); };
      call.createDataChannel("x");
      await call.setLocalDescription(await call.createOffer());
      await new Promise((r) => setTimeout(r, 3000));
      call.close();
      return found;
    }, stun.address().port);
    const plain = await context.newPage();
    await plain.goto(`${base}/plain`);
    await ice(plain);
    const usual = packets;
    packets = 0;
    const { page } = await wear("http://call.test/plain", berlin, a.address);
    await until(async () => (await page.title()) === "Plain", "the page is there");
    const found = await ice(page);
    assert.equal(packets, 0, "packets came to the STUN server");
    assert.deepEqual(found.filter((x) => / udp /i.test(x)), []);
    await page.close();
    await plain.close();
    return usual ? "an ordinary tab does send some" : "an ordinary tab sent none either, so this proves little";
  });

  await check("only fnq may ask for a mask, and a wrong one opens nothing", async () => {
    const before = context.pages().length;
    await assert.rejects(wear(`${base}/plain`, { ...berlin, id: "m-00000000-bad", cores: 0 }), /Wrong mask: cores/);
    await assert.rejects(wear("chrome://version", berlin), /Only a site/);
    assert.equal(context.pages().length, before);
  });

  /* ---------- after a restart ---------- */

  await check("after a restart the mask is the same person, and its old port is not trusted", async () => {
    const mask = { ...london, id: "m-00000000-again" };
    const { page } = await wear(`${base}/plain`, mask, a.address);
    await page.evaluate(() => { document.cookie = "who=again; max-age=9999"; });
    await pause(1500);
    await context.close();
    await launch();
    const before = a.asked.length, back = await openMaskedTab("http://again.test/plain", mask, "wait");
    await pause(1500);
    assert.equal(a.asked.length, before, "the old address is not used by itself");
    await lead(back.tab, "none");
    const restored = await back.coming;
    await restored.goto(`${base}/plain`);
    assert.equal(await restored.evaluate(() => document.cookie), "who=again");
  });
} catch (e) {
  bad++;
  console.log(`WRONG it broke off: ${e.stack}`);
} finally {
  await context?.close().catch(() => {});
  for (const stop of shut) await stop();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
process.exit(bad ? 1 : 0);
