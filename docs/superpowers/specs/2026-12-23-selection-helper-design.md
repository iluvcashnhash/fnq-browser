# Selection helper design

## Why

What fnq can do with selected text was hidden in the context menu. The owner wants a small sign next to the selection, and later features should come through the same place.

## What it does

- **A sign of fnq** appears at the end of selected text. A click opens a row of actions: read aloud, quote to the board, task, sticker. "More" has the search in one's own things, hiding on this site, and turning it off.
- **It never acts by itself.** The text goes to fnq only with a click on an action. The answer shows in the same place.
- Escape, a click elsewhere or a lost selection takes it away. It follows the text when the page scrolls.
- **Off until turned on** on the new tab, because it needs access to all sites. Hidden sites are listed there and can be brought back.
- It does not appear in text fields, on the browser's own pages and in PDFs. The context menu stays.

## How it is kept safe

- `helper-page.js` runs in web pages in its own world. Its elements are in a closed shadow root, and only real clicks count.
- The service worker has a separate, short list of actions for it. They only add something or show something to the person. Nothing about folders, notes or logins goes back to the page, apart from the name of the board in the fnq part that the page cannot read.
- Only the names of hidden sites are stored. No address and no text of other pages is.

## Approaches

| Approach | Gain | Cost |
|---|---|---|
| **A script on all sites after consent (chosen by the owner)** | The sign is there at once | Access to all sites |
| Only the context menu | No access needed | Hidden, two steps |
| In fnq's own build | Works in PDFs too | Has to wait for the build |

## Tasks

- [x] `lib/helper.js`: state, registration, actions; tests first
- [x] `helper-page.js`: the sign and its menu
- [x] The new tab: switch and hidden sites, search for a text
- [x] README, tests in Chromium and Helium
