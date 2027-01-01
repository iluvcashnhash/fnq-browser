# The address bar of FnQ

The look and the order of the rows were approved by the owner on 2027-01-01 with a live mockup, [`../experiments/2027-01-01-address-bar.html`](../experiments/2027-01-01-address-bar.html). Open it in a browser and type. Where this text and the mockup differ, this text wins.

## Why

FnQ has two fields today. The one on the new tab finds tabs, folders, boards, books, bookmarks, history and actions. The address bar, which is always there, knows little more than history and bookmarks. People should be able to type in the one place they always have, and get anywhere.

## What people see

**Opening.** A click or `⌘L` opens the bar where it stands. Its frame grows around it, the star draws itself from six rays in place of the site's icon, and the list slides out below, row after row. The page stays visible. The address is selected, as in every browser. Nothing in the list is selected yet: Enter loads the page again, and an arrow goes into the list.

**Before typing** the list shows up to three recent tabs and then the current folder: the folder itself, its boards and its bookmarks, six rows at most in all.

**While typing** the order is always the same:

1. The best match, if there is one. Enter opens it.
2. *Search in …* with the name of the search engine chosen in the settings.
3. Everything else that fits, best first. Eight rows at most in all.

If there is no best match, the search is first and Enter searches. So the search is never further than one press of an arrow.

**The best match** is the first of these that exists:

1. a result: a sum or converted units;
2. an address: what was typed is one, or it is the beginning of a known site's name and the browser completes it, as now;
3. a find whose title begins with the typed text, from two letters on. Among several the one with the highest score wins. If scores are equal, this order decides: open tab, folder, board, book, film or song, action, bookmark, other things in folders, card, archived tab, visited page.

**The score** is the one of `lib/find.js` for all rows, also for those of the browser: for each word 4, 3, 2 or 1 points by where it stands, and every word must be found. How often a page was visited decides only between pages, so a page never pushes a folder away. The C++ function and the JavaScript are tested with one common file of cases.

A find that only contains the words somewhere else stands below the search and is never opened by Enter alone.

**A row** has a picture, the title with the matching letters marked, a short note, and on the right what it is or does: *folder*, *board*, *switch to tab*, *action*. An open tab has a green dot. A result is a taller row with a large number.

**The line at the bottom** says what the keys do for the selected row, and lights up while a key is held. Its parts can be clicked.

| Keys | What happens | For |
|---|---|---|
| `⏎` | open, switch, do, copy, see below | every row |
| `⌥⏎` | opens in the background, the list stays open for the next one | pages, searches, boards, books |
| `⇧⏎` | opens beside the page, in the split view | tabs, pages, searches, books |
| `⌘⏎` | keeps it in the current folder, with a message and *Undo* | tabs and pages |
| `⇥` | takes the corrected text; otherwise starts the search on a site if the row offers that, as now; otherwise the next row | |
| `esc` | closes and brings the address back | |

If a key does not apply to a row, the line does not show it and pressing it does nothing. In Chromium these three keys mean a new tab, a new window and a tab in the background. In the address bar of FnQ they mean the above. On Linux and Windows `Ctrl` stands for `⌘`; the old meaning of `Ctrl+Enter` (adding `www.` and `.com`) goes away.

**What Enter opens, and where**

| Row | Where |
|---|---|
| page, search, bookmark | in this tab |
| open tab | switches to it |
| folder | switches to the folder, to the tab used last there. If it has no open tabs, its page |
| board, card | beside the page, as everywhere in fnq; from a new tab as a tab of its own. So `⇧⏎` is not offered |
| book, film, song | in a tab of its own, so the page is not lost |
| archived tab, window, file, app | as on the new tab |
| action | at once. Those that the new tab page itself draws, such as *New folder* or the shelf, open a new tab and begin there |

For rows that the table of keys does not name, only Enter works.

## What it can do

- **One search over everything here.** The same sources as on the new tab, by the same rules. A page that is open already is switched to and not opened again, also when the browser has completed its address. Only an address typed in full is loaded in this tab, and the open tab stands below the search: that is the way to a second copy. If the same address is found as a tab, a bookmark and in the history, one row is left: the tab first, then the bookmark.
- **The forgotten keyboard layout**, Russian and English, both ways. If nothing is found for the text as typed, FnQ looks for the other layout. If that finds something, those rows are shown, the search is for the corrected text, and a last row searches for the text as it was typed. If nothing is found either way, but the text cannot be a word in its own layout and can be one in the other (`ghbdtn`), the search stays as typed and a second one offers the corrected text. The extension decides whether nothing was found. For that it also looks into the history, for the typed and for the corrected text, and sends visited pages only for the corrected one. Both times a small button at the end of the bar shows the corrected text.
- **Sums and units**, worked out here without the network: `+ − × ÷ ^ ( )`, `12% of 4500` and `12% от 4500`, `100 + 10%`, and length, mass, volume, speed, time and temperature in Russian and English, `5 miles in km`. Enter copies the number as shown, without the spaces between thousands. Phone numbers, dates and `24/7` are not sums. No currencies: they need the network.
- **Actions by name**: those of the new tab, and also close the folder, read aloud, copy the page for AI, tabs side by side.

## Rules

- **Nothing typed leaves the Mac** before Enter, as now. If somebody has turned on suggestions of the search engine in the settings, they stand in part 3, below what was found here.
- fnq does not keep what is typed and does not put it into the statistics. What Chromium itself remembers, its history and which page was chosen for which letters, stays as now, on this Mac, and goes away with *Clear browsing data*.
- Names and sites from the vault never appear. The action that opens the vault does.
- **A private window** has no finds from fnq, no recent tabs and no folder, and fnq is not told what is typed there. Address, search, and the browser's own history and bookmarks work as now. Of the keys with Enter only `⌥⏎` is offered, because the split view and the folders are fnq's.
- **Typing never waits.** The browser's own rows appear at once, and fnq's join them when they come.
- **Enter does not depend on luck.** If Enter is pressed while fnq's answer for exactly this text is still on the way, the browser waits for it for up to 120 ms and then takes the first row. Otherwise quick typing would sometimes search and sometimes open the folder.
- **The selection never moves by itself.** Once somebody has pressed an arrow or moved the pointer into the list, rows that come late are left out, until the next letter. A pointer that lies still while the list opens under it selects nothing.
- If fnq does not answer, the bar works as the one of Chromium does, in the new look.
- Site icons and warnings about unsafe pages, keyword search, input methods, dropping text and screen readers work as before. Every row says its title, note and kind to a screen reader.
- All texts in Russian and English.

## Look and motion

Colors are those of fnq (`extension/ui.css`). Rows are 40 px, a result 60 px, the line at the bottom 38 px. If the window is too low, the list scrolls and the bottom line stays.

| What | How long |
|---|---|
| frame grows, list opens | 180 ms |
| a ray of the star | 140 ms, each 12 ms after the one before |
| a row comes in | 120 ms, 8 ms apart, only when the list opens |
| a row moves to another place while typing | 150 ms |
| the highlight glides to another row | 130 ms |
| the star turns by 60° when the selected row changes | 200 ms |
| closing | 80 ms |

An animation that is interrupted goes on from where it is. Nothing waits for an animation: keys work from the first moment. With *Reduce motion* in the system everything appears at once.

**Different from the mockup.** In the browser the field lies in the toolbar and the list in a window of its own above the page. So the frame grows around the field, and the text in it stays in its place and keeps its size. The mockup also makes the text larger and moves it.

## How it is built

The owner leaves this to the builder. Decided here:

- **The list stays native**, drawn by Chromium's own views and changed by a patch. Its model, keys and protection against forged addresses stay.
- **The finds come from the extension.** Chromium has a way for an extension to add rows to the address bar without a keyword (`omnibox.directInput`, `UnscopedExtensionProvider`). It is switched off in released versions. FnQ opens it for its own extension only, by its id, and not by the general switch, so no other extension can read what is typed. The present limits (four rows, a header with the keyword, one line of text) are lifted for fnq. What a row needs beyond text (kind, note, color, picture, id) goes along as data of the row.
- **The order is made in one place**, a plain C++ function without other parts of Chromium: rows in, rows out. It can be compiled and tested on this Mac in seconds, while a whole build takes many hours.
- **Searching, sums, units and layouts are JavaScript** in `extension/lib/`, used by the new tab as well. Its field gets the same order, the same search row and the same Enter, in the same release as the address bar, so that one habit works in both. What only it can do, writing a note to the board, stays. `lib/find.js` leaves out the history when the address bar asks, because the browser has its own.
- **Ready before the first letter.** When the bar is focused, the browser wakes the extension, and the extension loads folders, tabs, boards, books and bookmarks into its memory. It searches there, and only cards and bookmarks are asked for from the program at each change of the text, for 60 ms at most.
- **The star** is the one of the splash (`PaintFnqStar`), which already draws single rays.
- The layer also lies on Helium without these patches, where the extension can be installed by hand. There the address bar stays as it is and nothing may fail.
- The patch is one file in `engine/patches/`, new code in files of its own, with the smallest possible changes in files that Helium changes too.

## Done when

- The cases of the mockup give the same rows in the same order, as tests of the JavaScript and of the C++ function.
- In the finished app with made-up data, 1000 tabs, bookmarks and pages among them: the browser's own rows stand within one frame of a letter, fnq's within 50 ms in 95 of 100 cases, and within 300 ms for the first letter after a long pause.
- Typing `физика` and Enter at full speed fifty times opens the folder fifty times.
- No network request between the focus and Enter.
- In a private window fnq gets no event.
- The keyboard alone is enough for everything, and VoiceOver reads the rows.
- The owner has tried the app before it goes to anybody.

## Not part of this

A window in the middle of the screen, currencies, weather and other answers from the network, an assistant, loading pages ahead (the owner decided against it), texts of remembered pages, other changes of the toolbar, and the phones.

## Approaches

1. **Native list, finds from the extension.** Quick from the first moment, needs no further process, and keeps everything that makes an address bar safe. Each animation must be written in C++, and the patch touches files that Helium changes as well. *Chosen.*
2. **The list as a page of fnq's** inside the browser's popup. Would look exactly like the mockup and be easy to change. It needs a process that is always ready, shows later after a pause, and must keep two lists in step. Helium has switched off Chromium's own version of this.
3. **A window of fnq's own instead of the address bar.** Free in every detail, but input methods, screen readers, warnings and selecting text would have to be made anew, at the place where a mistake helps forgers most.

Where the list appears was the owner's choice: at the bar, not in the middle of the window.

## Together with other work

- The branch starts from `feat/masks` and goes into the build after the one with masks. Its patch stands last in `engine/patches/series`.
- Folders can get a lock (`feat/lock-and-links`). The program leaves out what is shut in its answers. At `{ event: "data" }` the extension throws away everything it has loaded for the address bar and loads it anew, so nothing of a folder that has just been shut is shown. Visited pages stay, because they are the browser's.
- The field on the new tab keeps `#who`, the place to the right of its modes and `#privacy` below it. That look is approved.
- On the new tab an address, search or find is opened by the function that masks bring, so that a chosen mask is kept. What the address bar opens in a tab with a mask stays in that mask, also in the background and beside the page.
- Shared files (`background.js`, `newtab.js`, `newtab.html`, `_locales`, `manifest.json`) get the smallest possible changes. New texts have keys that begin with `address`.

## Order of work

1. The JavaScript: search, sums, units, layouts, with tests. They change nothing for people until the address bar is ready.
2. The way from the extension to the address bar, and the order.
3. Look, keys and motion.
4. One build together with what else is ready, a trial, then the owner.

**Largest risk.** A whole build takes more than twelve hours on GitHub, and this Mac can only check the syntax of changed files. So mistakes in how things look will show late. Everything that can be a plain function is one, and sizes, colors and times stand together at the top of one file.
