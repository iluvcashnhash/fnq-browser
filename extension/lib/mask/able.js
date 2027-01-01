/** Whether this browser can wear masks. Only FnQ's own engine tells fnq which mask a tab wears, an empty one included. */
export const able = async () => typeof (await chrome.tabs.query({}))[0]?.fnqMask === "string";
