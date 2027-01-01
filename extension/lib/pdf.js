/**
 * PDF files in FnQ: with the owner's yes the Mac opens all of them here, and one that was just downloaded is shown at once.
 * Stored are only the switch and the program from before, which gets them back when this is turned off.
 */
import { call } from "./host.js";

const area = chrome.storage.local;
const read = async () => ({ on: false, before: null, ...(await area.get("pdf")).pdf });
export const onChange = (fn) => area.onChanged.addListener((c) => { if (c.pdf) fn(); });

/** `sure` also asks the Mac, because another program may have taken the files over. `absent` is where there is no FnQ around fnq. */
export async function state(sure = false) {
  const kept = await read();
  const { here, mine } = await call({ op: "pdf_state", sure: sure && kept.on }).catch(() => ({ here: false }));
  if (mine === false) { await area.set({ pdf: { on: false, before: null } }); return { on: false }; }
  return here ? { on: kept.on } : { on: false, absent: true };
}

export async function turn(on) {
  if (on) {
    const { before } = await call({ op: "pdf_take" });
    await area.set({ pdf: { on, before } });
  } else {
    await call({ op: "pdf_give_back", to: (await read()).before });
    await area.set({ pdf: { on, before: null } });
  }
}

const isPdf = ({ mime, filename }) => mime === "application/pdf" || /\.pdf$/i.test(filename);
/** Shows a download that was checked. `verdict` is what the antivirus says, and only a clean file opens by itself. */
export async function downloaded(id, verdict) {
  if (verdict !== "clean" || !(await read()).on) return;
  const [file] = await chrome.downloads.search({ id });
  // What fnq itself has written is wanted as a file, and whoever saves an open PDF looks at it already.
  if (!file || !isPdf(file) || file.byExtensionId === chrome.runtime.id) return;
  const addresses = [file.url, file.finalUrl];
  if ((await chrome.tabs.query({})).some((tab) => addresses.includes(tab.url))) return;
  await call({ op: "pdf_open", path: file.filename });
}
