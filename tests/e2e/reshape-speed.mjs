/**
 * How much time the rules cost on a long feed. Not a test: run it by hand with `node reshape-speed.mjs`.
 * The same feed grows to 6,000 cards in steps, by turns without rules and with five, and the browser tells how long its scripts ran.
 */
import { start, url } from "./browser.mjs";

const CARDS = 6000, STEP = 100, ROUNDS = 3;
const FEED = `<!doctype html><title>Feed</title><style>.card{height:120px}</style><nav><a href="/">Home</a></nav><main id="feed"></main><script>
const card = (i) => '<div class="card c' + (i * 7919 % 9973).toString(36) + '"><a href="' + (i % 5 ? "/watch/" : "/shorts/") + i + '"><div class="pic"><img alt=""><span>3:0' + i % 10 + '</span></div></a><div class="meta"><h3><a href="/watch/' + i + '">Film number ' + i + '</a></h3><p><a href="/by/' + i % 50 + '">Author ' + i % 50 + '</a></p><p><span>' + i + ' views</span> <span>' + i % 9 + ' days ago</span></p><button><span>More</span></button></div></div>';
window.grow = async (all, step) => { for (let n = 0; n < all; n += step) { const t = document.createElement("template"); t.innerHTML = Array.from({ length: step }, (_, i) => card(n + i)).join(""); document.querySelector("#feed").append(t.content); await new Promise((r) => setTimeout(r)); } };
</script>`;
const print = (more) => ({ many: false, tag: "div", attrs: [], classes: [], starts: [], title: null, link: null, path: [], n: 0, shape: [], hosts: [], ...more });
const RULES = [
  print({ many: true, classes: ["card"], link: { start: "/shorts/", up: 1 }, shape: ["a", "a>div", "div", "div>h3"] }), // everything like it
  print({ tag: "section", title: { text: "Read now", tag: "h2", up: 2 }, shape: ["div", "div>h2", "ul"] }), // a title
  print({ tag: "aside", title: { text: "Popular", tag: "span", up: 1 } }), // a title that is no heading
  print({ attrs: [["id", "banner"]], classes: ["promo"] }),
  print({ n: 3, path: [{ tag: "main", n: 1, key: null }, { tag: "body", n: 1, key: null }], shape: ["p"] }), // only a place
];
/** With PROFILE=1: which functions of fnq took the most time of their own. */
function tellProfile({ nodes, samples, timeDeltas }) {
  const names = new Map(nodes.map((n) => [n.id, `${n.callFrame.functionName || "(none)"} ${n.callFrame.url.split("/").at(-1)}:${n.callFrame.lineNumber + 1}`]));
  const sums = new Map();
  samples.forEach((id, i) => sums.set(names.get(id), (sums.get(names.get(id)) ?? 0) + timeDeltas[i] / 1000));
  for (const [name, ms] of [...sums].filter(([n]) => /(print|page)\.js/.test(n)).sort(([, x], [, y]) => y - x).slice(0, 15)) console.log(ms.toFixed(1).padStart(8), name);
}
const b = await start({ answer: () => FEED, manifest: (m) => { m.host_permissions = ["http://*/*", "https://*/*"]; } });
try {
  const home = await b.open(url("reshape.html"));
  const act = (action, fields = {}) => b.send(home, { action, ...fields });
  const measure = async (profile = false) => {
    const page = await b.open(`${b.base}/feed`);
    const cdp = await b.context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const now = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value * 1000]));
    if (profile) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.start"); }
    const before = await now();
    await page.evaluate(([all, step]) => window.grow(all, step), [CARDS, STEP]);
    const after = await now();
    if (profile) tellProfile((await cdp.send("Profiler.stop")).profile);
    const hidden = await page.evaluate(() => [...document.querySelectorAll(".card")].filter((e) => getComputedStyle(e).display === "none").length);
    await page.close();
    return { script: after.ScriptDuration - before.ScriptDuration, task: after.TaskDuration - before.TaskDuration, hidden };
  };
  await measure(); // the first page of a browser is slower
  const sums = { without: [], with: [] };
  for (let i = 0; i < ROUNDS; i++) {
    sums.without.push(await measure());
    const added = await act("reshape_add", { rules: RULES.map((p, n) => ({ site: "127.0.0.1", reach: { kind: "site" }, change: { kind: "hide" }, name: String(n), on: true, ready: null, at: null, print: p })) });
    if (added.error) throw new Error(JSON.stringify(added.error));
    sums.with.push(await measure());
    if (process.env.PROFILE && i === 0) await measure(true);
    await act("reshape_remove", { ids: (await act("reshape_all")).ok.rules.map((r) => r.id) });
  }
  const middle = (list, key) => list.map((m) => m[key]).sort((x, y) => x - y)[list.length >> 1];
  for (const key of ["script", "task"]) {
    const [without, withRules] = [middle(sums.without, key), middle(sums.with, key)];
    console.log(key, `without ${without.toFixed(0)} ms, with ${withRules.toFixed(0)} ms, more per ${STEP} cards ${((withRules - without) / (CARDS / STEP)).toFixed(2)} ms`);
  }
  console.log("hidden", sums.without.map((m) => m.hidden).join(), sums.with.map((m) => m.hidden).join(), "all", JSON.stringify(sums));
} finally { await b.stop(); }
