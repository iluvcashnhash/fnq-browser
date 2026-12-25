/** The new tab asks for these pages through here, because it can only open the panel itself. */
const PAGES = ["vault", "antivirus", "archive", "calendar", "watch", "replay"];

/** Lets the side panel change to the page that the new tab asked for. Every page of the panel calls this. */
export async function followNewTab() {
  const self = location.pathname.slice(1).replace(".html", "");
  // The same pages also open as ordinary tabs, and those stay as they are.
  if (PAGES.includes(self) && await chrome.tabs.getCurrent()) return;
  const { id: windowId } = await chrome.windows.getCurrent();
  const look = async () => {
    const { show } = await chrome.storage.session.get("show");
    if (show?.windowId !== windowId || !PAGES.includes(show.page)) return;
    await chrome.storage.session.remove("show");
    if (show.page !== self) location.replace(`${show.page}.html`);
  };
  chrome.storage.session.onChanged.addListener(look);
  await look();
}
