/**
 * Makes a folder and boards in the finished browser, closes it, and looks for them after a new start.
 *   node engine/tools/try-restart.mjs <FnQ.app, or the folder of the browser on Linux and Windows>
 * The browser must be a copy with programs built for tests, as for try-app.mjs.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { browserOf } from "./app.mjs";

const { chromium } = createRequire(resolve(import.meta.dirname, "../../tests/e2e/browser.mjs"))("playwright-core");
const tmp = mkdtempSync(join(tmpdir(), "fnq-restart-"));

/** Starts the browser on the same data and gives `act` a way to ask fnq's program. */
async function session(act) {
  const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
    executablePath: browserOf(process.argv[2]), headless: true, timeout: 60_000,
    env: { ...process.env, FNQ_TEST_DIR: join(tmp, "data") },
    ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"],
  });
  try {
    const page = await context.newPage();
    // Helium breaks off page loads for a moment after launch.
    for (let i = 0; ; i++) try { await page.goto("chrome-extension://ingainpadcimlnhjclcblcfhojochglh/newtab.html"); break; } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
    await act(async (op, fields = {}) => {
      const answer = await page.evaluate((request) => chrome.runtime.sendMessage({ action: "host", request }), { op, ...fields });
      assert(answer?.ok !== undefined, `${op}: ${JSON.stringify(answer)}`);
      return answer.ok;
    });
  } finally {
    await context.close();
  }
}

try {
  let folder;
  await session(async (ask) => {
    folder = (await ask("folder_create", { name: "Thesis" })).id;
    await ask("board_create", { name: "Physics" });
    await ask("board_create", { name: "Optics", folder });
  });
  await session(async (ask) => {
    assert((await ask("folder_list")).some((f) => f.id === folder && f.name === "Thesis"), "the folder is gone");
    const { boards } = await ask("board_list");
    assert(boards.some((b) => b.name === "Physics"), "the board is gone");
    assert(boards.some((b) => b.name === "Optics" && b.folder === folder), "the board in the folder is gone");
  });
  console.log("A folder and its boards are there after a restart.");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
