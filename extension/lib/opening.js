/** Whether the new tab shows the sky and a living logo, and how long ago somebody last looked at it. */
const area = chrome.storage.local;
const LONGEST = 2.5 * 3_600_000; // more than this the sky never catches up

export const isOn = async () => !(await area.get("homeStill")).homeStill;
export const turn = (on) => (on ? area.remove("homeStill") : area.set({ homeStill: true }));
export const onChange = (fn) => area.onChanged.addListener((changes) => { if ("homeStill" in changes) fn(); });

/** Somebody looks now. `behind` is how long nobody did, in milliseconds, and `first` tells that it is the first time today. */
export async function opened(now = new Date()) {
  const { homeSeen } = await area.get("homeSeen");
  await area.set({ homeSeen: now.getTime() });
  if (!homeSeen) return { behind: LONGEST, first: true };
  return { behind: Math.min(LONGEST, Math.max(0, now - homeSeen)), first: new Date(homeSeen).toDateString() !== now.toDateString() };
}
