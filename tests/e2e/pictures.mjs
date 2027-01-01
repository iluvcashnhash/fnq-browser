/** Makes the pictures of the README, with made-up data in a browser of its own:  FNQ_CHROMIUM=<browser> node pictures.mjs <folder> */
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { start, until, url } from "./browser.mjs";
import { forecast } from "./sky-samples.mjs";

const out = resolve(process.argv[2] ?? "pictures");
mkdirSync(out, { recursive: true });
const b = await start({ answer: () => "<!doctype html><title>Page</title>", args: ["--lang=en-US"],
  manifest: (m) => { m.default_locale = "en"; }, prepare: (ext) => rmSync(join(ext, "_locales/ru"), { recursive: true }) });
try {
  await b.context.route(/open-meteo\.com/, (route) => route.fulfill({ json: forecast(-4, 73), headers: { "access-control-allow-origin": "*" } }));
  // On a Mac the browser takes its language from the system, whatever it is told.
  await b.context.addInitScript(() => { if (globalThis.chrome?.i18n) chrome.i18n.getUILanguage = () => "en-US"; });
  const page = await b.open(url("newtab.html"));
  await page.setViewportSize({ width: 1440, height: 900 });
  const ask = (op, fields) => b.host(page, op, fields);

  const folder = async (name, color, sign, cover, sites, parent = null) => {
    const { id } = await ask("folder_create", { name, parent });
    await ask("folder_update", { id, name, color });
    await ask("folder_look", { id, look: { avatar: { kind: "emoji", text: sign }, cover: { kind: cover } } });
    await ask("item_add_sites", { folder: id, sites: sites.map(([title, address]) => ({ title, url: address })) });
    return id;
  };
  const study = await folder("Study", "blue", "🎓", "tint", [["Linear algebra", "https://example.org/algebra"], ["Lecture notes", "https://example.org/notes"], ["Library", "https://example.org/library"]]);
  await folder("Mathematics", "cyan", "📐", "plain", [["Proofs", "https://example.org/proofs"]], study);
  await folder("Trip to Lisbon", "orange", "🧳", "tint", [["Flights", "https://example.com/flights"], ["Old town", "https://example.com/map"]]);
  await folder("Work", "purple", "💼", "tint", [["Plan of the week", "https://example.net/plan"], ["Design", "https://example.net/design"], ["Reviews", "https://example.net/reviews"]]);
  await folder("Reading", "green", "📚", "tint", [["Essays", "https://example.org/essays"]]);

  const card = (board, title, x, y, more = {}) => ask("card_create", { folder: board, parent: null, title, body: "", source: null, x, y, ...more });
  const { id: board } = await ask("board_create", { name: "How telescopes work" });
  const root = await card(board, "How telescopes work", 0, 0, { color: "blue" });
  const branch = (title, body, x, y, color, label = "", parent = root.id) => card(board, title, x, y, { parent, body, color, label });
  const lens = await branch("Refractor", "A lens bends the light into one point.\n\n- bright, sharp picture\n- long tube", 420, -230, "cyan", "with a lens");
  const mirror = await branch("Reflector", "A curved mirror gathers it.\n\n- large and cheap\n- needs adjusting", 420, 60, "purple", "with a mirror");
  await branch("Galileo, 1609", "Four moons of Jupiter with a lens of 37 mm.", 830, -250, "yellow", "first used by", lens.id);
  await branch("Focal length", "Magnification is\n\n$$M = \\frac{f_{lens}}{f_{eyepiece}}$$", 830, -80, "green", "", lens.id);
  await branch("Newton, 1668", "No colored edges, because a mirror treats all colors alike.", 830, 110, "yellow", "built by", mirror.id);
  await card(board, "", -20, 190, { body: "To try: the Moon at first quarter, along the shadow line.", color: "orange" });

  await page.evaluate(() => chrome.storage.local.set({ homeSeen: Date.now(), skyPlace: { name: "Lisbon", region: "", country: "Portugal", latitude: 38.7, longitude: -9.1, zone: "Europe/Lisbon" } }));
  await page.reload();
  await page.locator(".tile").first().waitFor();
  for (const task of ["Return the library books", "Print the boarding pass", "Read chapter 4"]) {
    await page.locator("#tasks input[type=text], #tasks form input").first().fill(task);
    await page.keyboard.press("Enter");
    await page.locator("#tasks li", { hasText: task }).waitFor();
  }
  const no = page.getByRole("button", { name: "No, thanks", exact: true });
  for (let i = 0; i < 12 && await no.count(); i++) { await no.first().click(); await page.waitForTimeout(400); }
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(400, 760);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: join(out, "new-tab.png"), clip: { x: 0, y: 0, width: 1440, height: 810 } });

  await page.goto(`${url("board.html")}?folder=${board}`);
  await page.locator(".card", { hasText: "Newton" }).waitFor();
  await until(() => page.locator("#lines .reach").count().then((n) => n >= 5), "the lines are drawn");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, "board.png") });

  await page.goto(url("planetarium.html"));
  await page.waitForTimeout(5000);
  await page.screenshot({ path: join(out, "planetarium.png") });
} finally { await b.stop(); }
