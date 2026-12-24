/** Stands in for `fnq Calendar.app`. Its calendars live in a file that the test reads and changes. */
import { readFileSync, renameSync, watchFile, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";

const [socket, file] = process.argv.slice(2);
const read = () => JSON.parse(readFileSync(file, "utf8"));
const line = createConnection(socket);
const say = (message) => line.write(`${JSON.stringify(message)}\n`);
const no = (code) => { throw { code, message: code }; };
const brief = ({ note, repeat, remind, stamp, guests, cut, ...e }) => e;

function answer({ op, ...r }) {
  const mac = read();
  mac.log.push({ op, ...r });
  // Swapped in whole, because the test reads the file at any moment.
  const keep = () => { writeFileSync(`${file}.mac`, JSON.stringify(mac)); renameSync(`${file}.mac`, file); };
  keep();
  if (op === "mac_open") return { state: mac.denied ? "denied" : "granted" };
  if (mac.denied) no("calendar_denied");
  if (op === "mac_calendars") return { calendars: mac.calendars, preferred: "home" };
  if (op === "mac_events") return { events: mac.events.filter((e) => !r.hidden.includes(e.calendar) && e.start.slice(0, 10) <= r.to && e.end.slice(0, 10) >= r.from).map(brief), more: false };
  if (op === "mac_save" && !r.id) { mac.events.push({ id: `m${mac.events.length}`, at: 1, calendar: r.calendar, repeats: false, can_edit: true, stamp: "1", ...r.fields }); keep(); return {}; }
  if (op === "mac_linked") return { events: r.ids.map((id) => { const e = mac.events.find((x) => x.id === id); return !e ? { id, state: "missing" } : r.hidden.includes(e.calendar) ? { id, state: "hidden" } : { ...brief(e), state: "found" }; }) };
  const event = mac.events.find((e) => e.id === r.id && e.at === r.at) ?? no("not_found");
  if (op === "mac_event") return event;
  if (event.stamp !== r.stamp) no("conflict");
  if (op === "mac_save") Object.assign(event, r.fields, { stamp: `${event.stamp}+` });
  if (op === "mac_remove") mac.events.splice(mac.events.indexOf(event), 1);
  keep();
  return {};
}
createInterface({ input: line }).on("line", (text) => {
  const { id, request } = JSON.parse(text);
  if (read().crash) process.exit(1);
  try { say({ id, ok: answer(request) }); } catch (error) { say({ id, error: { code: error.code ?? "calendar_failed", message: error.message } }); }
}).on("close", () => process.exit(0));
line.on("error", () => process.exit(0));
let news = read().news;
watchFile(file, { interval: 50 }, () => { const now = read().news; if (now !== news) { news = now; say({ event: "calendar" }); } });
