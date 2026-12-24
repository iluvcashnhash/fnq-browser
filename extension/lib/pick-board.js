/** Boards to choose from next to selected text, for the worker. Pages get names and colors of boards, and nothing that is on them. */
import { HOME } from "./tasks.js";
import { fullName } from "./tree.js";

const MOST = 5; // boards that were picked last and stand at the top
const area = chrome.storage.local;
const picked = async () => (await area.get("boardPicks")).boardPicks ?? [];

/** All boards: those picked last, then the current one, then the others in their usual order. */
export async function boardsToPick(ask, t, current) {
  const [folders, { boards }] = await Promise.all([ask({ op: "folder_list" }), ask({ op: "board_list" })]);
  const own = boards.filter((b) => b.id !== HOME);
  const known = new Set(folders.map((f) => f.id));
  const row = ({ id, name, color }, place = "") => ({ id, name, color: color ?? null, place });
  const all = [
    row({ id: null, name: t("sharedBoard") }), ...own.filter((b) => !known.has(b.folder)).map((b) => row(b)),
    ...folders.flatMap((f) => {
      const whole = fullName(folders, f.id);
      return [row(f, whole === f.name ? "" : whole.slice(0, -f.name.length - 3)), ...own.filter((b) => b.folder === f.id).map((b) => row(b, whole))];
    }),
  ];
  const first = [...new Set([...await picked(), current])].map((id) => all.find((b) => b.id === id)).filter(Boolean);
  return [...new Set([...first, ...all])];
}

export const remember = async (id) => area.set({ boardPicks: [id, ...(await picked()).filter((x) => x !== id)].slice(0, MOST) });
