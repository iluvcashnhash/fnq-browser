// Temporary: the same burst of cards as in "a big drawing stays quick", without a browser.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const bin = resolve(import.meta.dirname, `../../target/e2e/debug/fnq-host${process.platform === "win32" ? ".exe" : ""}`);
const p = spawn(bin, ["chrome-extension://ingainpadcimlnhjclcblcfhojochglh/"], { env: { ...process.env, FNQ_TEST_DIR: mkdtempSync(join(tmpdir(), "fnq-burst-")) }, stdio: ["pipe", "pipe", "inherit"] });
let out = Buffer.alloc(0), id = 0, answers = 0; const wait = new Map(), started = Date.now();
p.stdout.on("data", (d) => { out = Buffer.concat([out, d]); while (out.length >= 4 && out.length >= 4 + out.readUInt32LE(0)) { const n = out.readUInt32LE(0), m = JSON.parse(out.subarray(4, 4 + n)); out = out.subarray(4 + n); if (wait.has(m.id)) { answers++; wait.get(m.id)(m); } } });
const ask = (request) => new Promise((done) => { const n = ++id, b = Buffer.from(JSON.stringify({ id: n, request })), h = Buffer.alloc(4); h.writeUInt32LE(b.length); wait.set(n, done); p.stdin.write(Buffer.concat([h, b])); });
const say = setInterval(() => console.log(`${answers} answers after ${Date.now() - started} ms`), 5000);
setTimeout(() => { console.log("GAVE UP"); process.exit(0); }, 60000).unref();
const folder = (await ask({ op: "board_create", name: "Many" })).ok.id;
for (let i = 0; i < 1500; i += 50) await Promise.all(Array.from({ length: 50 }, (_, k) => ask({ op: "card_create", folder, parent: null, title: "", body: "", source: null, x: ((i + k) % 50) * 22, y: Math.floor((i + k) / 50) * 20, w: 20, h: 18,
  art: { kind: "path", points: Array.from({ length: 80 }, (_, n) => (n % 2 ? 9 + 9 * Math.sin(n) : n / 4)), smooth: true, closed: false, arrow: false, soft: false, style: { width: 4, dash: false, fill: "none" } } })));
console.log(`1500 cards in ${Date.now() - started} ms`);
clearInterval(say); p.stdin.end(); p.on("close", () => process.exit(0));
