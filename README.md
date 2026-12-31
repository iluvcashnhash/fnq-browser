<img src="extension/icons/fnq.svg" width="96" alt="fnq logo: six curved throws from one point">

# fnq-browser

**fnq** stands for *fast and cute*: a private, secure, open-source desktop browser. macOS comes first.

> Status: early preview. **FnQ** is the browser: [Helium](https://github.com/imputnet/helium), a private Chromium browser, with fnq built in ([`engine/`](engine/README.md)). It is there for Macs with Apple silicon. Linux and Windows are being prepared.

## Goals

- **Private by default.** No telemetry, no account, and no built-in AI assistant. You can let your own Codex or Claude Code in, and only if you want to.
- **Secure.** Local data is encrypted on your device, and engine security updates come first.
- **Fast.** Quick to start, light on memory, driven from the keyboard.
- **Permanent folders** that hold local apps, websites and saved windows side by side.
- **A local board** for notes, outlines and mind maps, one shortcut away and kept for the long term.

## What works today

- **Folders** keep sites, whole windows, apps and files. Pick tabs from any open window, or keep a window as a whole and open it again with one click. Swipe in the side panel, or press `⌃.` and `⌃,`, to move between them like macOS desktops. Right-click a folder on the new tab or in the panel to rename, recolor, move or delete it, keep its open tabs, or put them to sleep.
- **A page for every folder.** A click on a folder shows its open and saved tabs, its bookmarks, its notes, books, repositories, and its files and apps together. One field finds things and adds them. Select several to open, save, move or remove them; every removal can be undone right away, and files on your Mac are never deleted. Everything works from the keyboard: `/` for the field, arrows to move, Space to select, `⌥` with an arrow to reorder, F2 to rename, Delete to remove.
- **Folders inside folders.** Build a tree as deep as you like, such as *Study → University → Maths*. Drop a folder on the middle of another one or use its menu. A folder's page shows the folders inside and the way back, and the side panel unfolds the branch you are in. If you delete a folder, those inside move one level up.
- **Bookmarks in every folder.** Tabs come and go, bookmarks stay. Paste a link into the field of the folder's page, drag a tab onto a group, choose *Add to bookmarks* on a tab, or right-click any page. Sort them into groups, fold a group, or open all of it at once. A folder also has shelves for books, GitHub repositories (a pasted link to one finds its place by itself) and Obsidian vaults, which open in Obsidian. fnq asks neither GitHub nor the vaults for anything.
- **Folder looks.** Give a folder an avatar (a sign, an emoji or your own picture), a color and a background. Pictures are made small and kept encrypted.
- **Vertical tabs and window modes.** Each window has its own modes in the side panel: Tabs (a vertical list), Folder (only tabs of the current folder), Quiet (no sound) and Full screen. Combine them as you like and save a combination as a set. A click on the window's name lists all windows, the previous one first; a shortcut for it can be set at `chrome://extensions/shortcuts`. The browser's own tab strip stays on top until fnq has its own build.
- **The board** (`⌃⇧B`) is an endless canvas. Write cards in Markdown and connect them, draw with a pen or a marker, build shapes, arrows and polygons, write anywhere, and drop or paste pictures, video, sound, PDF and any other file up to 500 MB. Hold still at the end of a stroke and it becomes an even line, circle or polygon. Undo, layers, snapping to a grid, search and trash are there too, and `?` in the toolbar lists the keys.
- **Hooks on every side of a card.** Pull a line up, down, left or right, to another card or to an empty place for a new one. When cards move, the line leaves from the side that looks at the other card.
- **Several lines to one card.** Pull a line from as many cards as you like, also in a circle. Each line has words of its own and can be removed alone.
- **Words on lines.** Click a line on the board and write how the two cards are related. The words can be searched, and they go along when the board is copied for AI, exported or made into flashcards.
- **Arrange a board.** One button puts mind maps in order, with branches to both sides, to the right or downwards. The first card of a map stays where it is, drawings go with the card that they lie on, and one undo takes everything back. The menu of a card arranges only its own map.
- **Copy a board for AI.** The copy button of the board, or `⌃⇧C`, puts all of it on the clipboard as Markdown, with numbered branches, quotes and links. A right click on a card copies only its branch. Files are only named, and drawings are left out.
- **Flashcards.** One button on a board lets your own Codex or Claude Code make flashcards from it, or from one branch. You check the draft before anything is kept, and the next run takes only what is new or changed. The button next to the books on the new tab shows how many wait today and repeats them, with pauses by [FSRS](https://github.com/open-spaced-repetition/awesome-fsrs). Flashcards lie in sets, by default one for each board. Repeat one set, or mix the sets you tick, all of them, or some that chance picks. **Learn** goes on in short rounds until you know everything: multiple choice, true or false, flashcards, gaps and written answers, harder with every step, with stars, a pace for the day of an exam, and background music. Answers are checked on your Mac: slips and other forms of a word are forgiven, and you can overrule the result. The text goes to OpenAI or Anthropic and uses your limits. The agent gets no access to your files or the browser. Export writes every set as a CSV file, which Anki reads.
- **A note looks the way it will be read while you write it.** Headings, bold, italic, highlight, lists, tasks, quotes, code and links have buttons and keys, and Markdown signs work as you type. Photos, video, sound and any other file stand between the lines: choose, paste or drop them. Text that you paste from a page keeps its look, and brings no pictures or scripts of the site along. Underneath it stays Markdown.
- **Formulas.** Write LaTeX between dollar signs, `$\vec{R} = 0$` in a line or `$$…$$` as a block, and notes, stickers, flashcards and words on the board show it as a formula. Click it to change its source, with a preview below. Formulas that you paste from an AI chat or from Wikipedia come as LaTeX. Prices like $5 stay as they are, a formula with a mistake stays text, and reading aloud says a formula in words, in Russian or English.
- **Text on the board** has six fonts, any size, bold, italic, underline, strike-through, alignment, a color and a filled background. Drag a corner to make it larger or smaller, and a side to set where the lines break.
- **Several boards.** Make as many as you like and switch with the menu at the top left or with `[` and `]`. Every folder has its own board as well and holds as many more as you like: drag a board onto a folder in that menu, or right-click it. Export makes a new folder each time, with cards as Markdown, drawings as SVG and files as they were.
- **The password vault** keeps logins, cards and addresses. It opens with Touch ID or a recovery code, locks itself, takes over logins and cards from Chromium browsers on the same Mac, imports the files that they, Safari and Firefox export, makes one-time codes, and lists weak and repeated passwords. A login is filled in only when you click, and only on its own site.
- **Signing in from the field.** A star in the fields for a name, a password or a one-time code opens fnq's own window with your logins for that site. A click fills one in, and you press the site's button yourself. After you type a login that works, fnq offers to save it, or to update the one it has. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites. A shortcut can be set at `chrome://extensions/shortcuts`.
- **The board opens next to the page** you are reading, in the browser's split view, for taking notes along the way. From a new tab it opens as a tab of its own.
- **Books.** The button in the top left corner of the new tab opens a shelf. Add files with a click or drop them on the page: EPUB, FB2 (also zipped), MOBI, AZW3, PDF, DjVu, TXT in old encodings too, Markdown, HTML, RTF, DOCX, ODT and CBZ. The reader has contents, search, bookmarks, colored marks and notes, and keeps your place. Turn pages or scroll, and choose the font, size, weight, margins and color. PDF, DjVu and CBZ keep their look.
- **Listen to books.** Start a book with the headphones on the shelf or from any place in the reader, close its tab and go on with something else. A small player stays in a corner of fnq's pages, and over web pages too if you allow it: pause, 15 seconds or a sentence back and forward, next chapter, speed and a sleep timer. Reading and listening share one place. The text follows the voice, and after a pause the voice goes on where you have read to. Chapters that you have heard or read are marked in the contents. The voice gets a text that can be said: it skips notes, page numbers and imprints, and says short words, units and centuries in full, in Russian and English. The small player keeps off everything that can be clicked on fnq's pages. What is read also stands in "Now Playing" of macOS with its chapter and cover, and the buttons there and the media keys control it. One thing sounds at a time: a video or music that begins pauses the voice, and the voice pauses what plays in tabs that fnq has access to.
- **Books work with the rest of fnq.** Put a quote on the board next to the book with a link back to its place, make tasks and stickers from the text, keep books in folders, and find them from the new tab.
- **A player for everything.** The second button in the top left corner of the new tab opens films, music and photos. Open files or a folder, or drop them. One file brings its folder along: the next episode, the rest of the album, the other photos. What the browser cannot play itself, such as MKV, AVI, AC-3, DTS, ALAC, WMA, MPEG-2, Xvid and ProRes, fnq repacks or decodes on your Mac. A file that cannot be played says which format is to blame.
  - *Video:* previews over the time line, single frames, speed without a change of pitch, a repeated part, chapters, marks, sound tracks, subtitles from the film or a file (SRT, VTT, ASS) with delay and size, picture in picture, zoom, rotation and light, and saving a frame. It goes on where you stopped.
  - *Sound:* a queue and playlists, songs without gaps, tags and covers, the waveform, an equalizer, even loudness, a sleep timer, audiobooks with chapters, and lyrics (LRC) that follow.
  - *Photos:* thumbnails, zoom, a slideshow, two side by side, what the camera noted, HEIC and RAW as far as macOS reads them, and edits that are always saved as a copy.
  - A frame, a second of a talk or a photo goes to the board with a link back to its place. Films and photos can lie in folders. Everything works from the keyboard, and `?` lists the keys.
- **A daily reading goal** can stand next to the shelf's button. You choose the minutes. It is off until you turn it on with the clock on the shelf, and the numbers stay on your Mac.
- **A chat at the side.** One button in the side panel opens ChatGPT, Codex or Gemini next to the page. These are the ordinary sites with your own account, and fnq tells them nothing about the page. A shortcut can be set at `chrome://extensions/shortcuts`.
- **Quick access.** A row in the corner of the new tab leads to ChatGPT, Claude, Grok, Gemini and Perplexity. The plus next to it adds up to five links of your own, and a right click changes or removes them. They are plain links to the ordinary sites, and your own ones stay in the browser.
- **Reshape a site.** Point at a block that is in the way and hide it for good, or everything like it. You can also make its text larger or smaller, widen it, pin it to the top, or dim it until the pointer is over it. For the whole site there are the width and size of the text, and a calm look without animations and videos that start by themselves. Start with the button in the side panel, or right-click the page; a shortcut can be set at `chrome://extensions/shortcuts`. fnq shows how many blocks a rule touches before it is kept, and says so when a rule finds nothing any more. The panel switches rules off one by one or shows the original for a while. fnq asks the browser for access to one site at a time. The rules are encrypted on your Mac, and only the names of these sites are also known to the browser itself.
- **Copy page for AI** (`⌃⇧C`) puts a clean Markdown version of the page on the clipboard. Hidden text and form fields are left out.
- **The local antivirus** checks every finished download on your Mac, inside archives, installers and disk images too. Known malware moves to a quarantine, and you can put it back or erase it. Files and folders can be checked by hand as well.
- **A sign next to selected text** offers to read it aloud, translate it, put it on a board of your choice as a quote, or make it a task or a sticker. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites. fnq takes the text only when you pick an action. It can be hidden on single sites, and it stays away from text fields. macOS translates on your Mac, between Russian, English and about twenty other languages (macOS 15 or later). The first time it asks to download them.
- **Clear sight** gives all sites a look that suits your eyes: a dark background, and letters as heavy, large and far apart as you need. You find it in about a minute by saying which of two samples is clearer, and you can keep two looks, with lenses or glasses and without. Pictures and videos stay as they are. `⌃⇧E` gives a site its own look back. `⌃⇧R`, or *Clean reading* in the menu of a page, opens only its text in one large column, with a button for reading aloud. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites. Clean reading from the menu works without that.
- **Every table is alive.** Pick any table or list of cards on a site, from the menu of the page, the panel or a shortcut that you set at `chrome://extensions/shortcuts`. Its fields become columns. Sort by one or several, filter, and add columns of your own with plain formulas such as `Price ÷ Area`. The site's own elements change places, so links and buttons go on working, and `Esc` puts everything back. Or see the list as a table of fnq's own, with groups and totals. Rows that the site loads later join in, and further pages are collected only when you ask, ten at a time. Export to Excel and Numbers (XLSX), CSV and Markdown, to the clipboard or onto a board. A setup can be remembered for a site, encrypted, and without any of the rows. No access to all sites is needed, unless you want fnq to offer remembered setups by itself. Lists inside frames are not supported yet.
- **Clean uploads** take the place, date, camera, author and other hidden details out of photos (JPG, PNG, WebP, HEIC) and PDFs on their way to a site. HEIC photos arrive there as JPG. The file on your Mac stays as it is. What cannot be cleaned is kept back until you decide. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites.
- **Video on top.** Leave a tab with a playing video, and the video goes on in a small window over your other tabs and apps. You can move it, resize it, pause and seek. It is off until you turn it on in fnq's settings on the new tab. It needs access to all sites and one entry in the browser's own settings, and fnq shows you where. The window is the browser's, so it works on `https` sites, for videos with sound. To allow the usual video sites at once, close the browser and run `node tools/allow-video.mjs "<profile folder>"`.
- **Up to five tabs side by side.** Press *Side by side* in the panel, the columns button on the new tab, or right-click any page, and pick the tabs. Each gets a window of its own, in columns over the whole screen, and nothing loads again. The same button, or a right click on any page, brings them back into one window, in their old order and folders.
- **Read aloud** in the menu of selected text reads it in a natural voice, in Russian and English, at up to 2.5× speed. The voice works on your Mac and sends your text nowhere. It is optional, see [Reading aloud](#reading-aloud).
- **The new tab** has one field for everything: open tabs, folders, notes, archived tabs, history, addresses and Google. It also saves quick notes to the board.
- **A calendar** opens in the side panel from the new tab or the panel itself. Events can last whole days, repeat and remind you, and they are kept encrypted in fnq. If you want, connect the calendars of your Mac, with iCloud, Google and other accounts that you have added there. Pick which ones to show, and change their events right in the panel. fnq sees no passwords and sends nothing to the network: macOS does the synchronizing. It asks once whether "fnq Calendar" may use your calendars. Agents get no tool for your events, and that small app answers only fnq in a browser that its developer has signed.
- **Time, weather and the moon** stand in one line above the logo of the new tab. The moon is drawn in its real phase, and a full moon comes with its folk name, such as Strawberry Moon or Hunter's Moon. A click shows the forecast, when the sun and the moon rise and set, and the planets of the night. See [Weather and sky](#weather-and-sky).
- **The real sky** lies behind the new tab: the stars as they stand over your place at this minute. The constellation next to the pointer comes out with its name. The logo turns with the sky, takes a nudge from every letter you type, and flies to a star when you press Enter. It asks nobody, rests when nothing moves, and has a switch in the settings of fnq.
- **The planetarium** shows the sky over your city or any place you name: 5,000 stars, the 88 constellations, the Milky Way, the sun, the moon in its real light and the planets, for any moment from 1900 to 2100. Turn it, zoom, search, let time run, and click something to learn when it rises. Or switch to the flight: the sun, the planets, the moon and Saturn's rings where they are at that moment, with a camera that flies to them, compressed or at the true scale. Open it from the card behind that line, or type *sky* into the field of the new tab.
- **Tasks and stickers** stand at the side of the new tab. Add, tick, change and remove them, and bring back what you removed. Give a task a day, and it waits under “Later” until that day comes. They lie on an ordinary board, so search and export know them. In a narrow window they open from a button.
- **Statistics.** Reading time by day and by book, the daily goal, time at the computer and the browser's part of it, answers to flashcards and what was blocked, for a week, a month, a year or all time. The sums are kept without a time limit in the encrypted store on your device. You can save them as a CSV file, and delete a period or everything. Visited sites and names of other programs are not recorded.
- **What was blocked.** The same column counts blocked ads, trackers, requests to dangerous sites and harmful downloads. It is off until you turn it on.
- **Codex and Claude Code** can work in the browser: read and open tabs, click, type, and manage folders, notes and tasks. See below.
- **Show it once, fnq repeats it.** Record the way to your phone bill once, and from then on it lies in its folder on the first of the month. See [Repeated steps](#repeated-steps).
- **The tab archive** puts away tabs you have not opened for as long as you choose, and keeps them searchable. It is off until you turn it on.
- **Watch a piece of a page.** Right-click a page or press the eye in the side panel, point at a price, a size or a list, and choose how often fnq looks, from every 30 minutes to once a week. When a number changes or crosses your limit, or a list has new entries, macOS tells you what it was and what it is, and the panel keeps the history. fnq knows the piece by several signs and says that it did not find it rather than show a wrong value. See [Watching and changes](#watching-and-changes).
- **What changed since last time.** Come back to a page that you have read, and the button of fnq shows how many places are new. The side panel lists them with removed words struck through, and a click leads to the place in the page. It is off until you turn it on in fnq's settings.
- **Close duplicate tabs** with one click, and bring them back with another. **Peek at link** in the context menu shows a page in a small window. A shortcut for the last used tab can be set at `chrome://extensions/shortcuts`.
- **Backups** go to a folder or a disk, to iCloud Drive, to Google Drive, or to all of them, every day, once a week or by hand. They are encrypted before they leave your Mac and open with your recovery code. They are off until you turn them on. See [Backups](#backups).
- **Google** is the default search, without sending what you type before you press Enter.

Folders, boards with their files and archived tabs are encrypted with a key kept in the macOS Keychain. **Without that key only a backup brings the data back**, so turn [backups](#backups) on. Exported files are not encrypted.

Books are encrypted as well. A book is somebody else's file, so a separate program without access to your files, the network or other programs reads it. Scripts in a book never run, and its pictures from the internet are not loaded. Books with copy protection do not open, and fnq does not remove the protection. Books locked with a password do not open yet. Deleting a book on the shelf does not touch the file it came from.

Films, music and photos stay where they are on the disk, and fnq never changes them. It keeps only their names, places, marks and small covers, encrypted. A media file is somebody else's file as well: separate programs without the network and without access to your files take it apart, and get only the one file that is open. Files with copy protection do not play.

The vault is a separate file with its own key. **If you lose both Touch ID on this Mac and the recovery code, nobody can open it**, so keep the code on paper. The vault has not had an outside security audit.

The star tells a site nothing about the vault. A password that you typed waits for your answer in the memory of `fnq-host` for at most five minutes, and never on the disk or in the browser's storage. After a sign-in fnq offers it only once the site's password field is gone, so a wrong password is not offered as a rule, but a site can look signed in when it is not. A new password is offered a few seconds after you send it, and you decide whether the site took it. A site can also make fnq offer nonsense, and nothing is saved until you click. Frames inside a page get no star and no offer, and a site with an unusual button may get no offer. Sites that you never want to be asked about are stored by name and without encryption.

The antivirus uses the malware rules that Apple ships with macOS and a few of its own. It sends nothing anywhere. Files are read by a separate program that has no access to your files, the network or other programs. It knows known threats and cannot catch everything, so it adds to macOS protection and does not replace it. fnq can only check a download once it is complete, and what it cannot read is shown as not checked, never as clean. To look inside a disk image, macOS mounts it for a moment, read-only and hidden. fnq does not run in private windows, so downloads there are not checked. Files in quarantine are not encrypted.

Clean uploads also use a separate program without access to your files, the network or other programs, and a second run of it checks each result. They protect from carelessness, not from a site that tries to get around fnq. Names on comments and attached files stay in a PDF, and fnq asks before it goes out. Text under a black box is not looked for. Videos and Word files are not cleaned, and some web editors open files in a way that fnq cannot catch. fnq says so when it notices.

Clear sight reads how a page wants each element to look and puts its own rules over that, on your Mac only. Tabs, the address bar, PDF and sites that paint their text themselves, such as Google Docs, stay as they are. A page can notice that its look was changed. The mode is a help for reading and no medical advice.

### Backups

Turn them on in fnq's settings on the new tab. fnq asks for the recovery code of your vault, or shows you a new code if you have no vault. **Only this code opens the backups.** fnq does not keep it.

- **Inside** are folders, boards with their files, books, flashcards, events, archived tabs and fnq's settings. Your passwords go into the folder unless you turn that off, and into clouds only if you turn that on. A folder that another cloud synchronizes, under `~/Library/CloudStorage`, counts as a cloud.
- **Not inside** are the voices, files in quarantine, what agents may do, the sign-in to Google, and the browser's own history, tabs and cookies.
- Files and books are copied once and shared by all backups, so each new backup is small. fnq checks everything after it is written. The places see sizes, times and random names.
- fnq keeps one backup for each of the last 7 days, 4 weeks and 12 months, or as many as you choose. It removes only its own.
- Backups are made while the browser is open. After three days of failures fnq tells you.
- **Restore** shows what is in a backup before anything changes. Your present data is put aside in `~/Library/Application Support/fnq`, not erased, and fnq starts anew. This works on a new Mac as well. If other browsers with fnq are open, close them first.

For iCloud Drive macOS asks once whether `fnq-icloud` may use it. macOS uploads the files itself, so fnq knows that a backup is in the folder of iCloud Drive, not that it has reached Apple.

Google Drive needs a key of your own, which is free and takes a few minutes in [Google Cloud](https://console.cloud.google.com/):

1. Create a project and [enable the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) in it.
2. Set up the [Google Auth Platform](https://console.cloud.google.com/auth/overview) with any name and the audience *External*. Then choose *Publish app* under [Audience](https://console.cloud.google.com/auth/audience). In testing mode the sign-in would end after 7 days.
3. Under [Clients](https://console.cloud.google.com/auth/clients) create a client of the type *Desktop app* and download its JSON file. Google shows the secret only this once.
4. In fnq's settings choose *Connect* next to Google Drive, pick that file and sign in. Google may warn that it has not verified the app. The app is yours, so you can go on.

fnq asks only for the files that it creates itself (`drive.file`) and cannot see the rest of your Drive. Key and sign-in are kept encrypted on your Mac. To restore on a new Mac, use a key from the same project.

### Watching and changes

- **How fnq looks.** While the browser is open, it loads the page for a few seconds in a muted tab behind the others, so pages drawn by scripts and pages behind your sign-in work. The tab never comes to the front, and its visits are taken out of the history. fnq also reads along when you open the page yourself, and can be told to do only that.
- **Gentle to sites.** At most every 30 minutes, one page at a time, with five minutes between two visits to one site and longer pauses after failures. If a site shows a CAPTCHA, asks to sign in or refuses, fnq stops, tells you once and goes on after you have opened the page. It never tries to get round anything.
- **What is remembered** of pages you read is their text, for up to a year and 2 GB, encrypted in `memory.fnq` on this Mac. A page counts as read after 20 seconds with you there. Banks, mail, chats, health, government and account pages, searches, pages with a password or card field, pages that ask not to be indexed and addresses in your own network are left out. You can forget a page, bar a site or erase everything.
- **A site is not told** that you have been there before: the text is compared outside the page, and marks appear in it only after a click in the panel. Agents get none of it.
- **Access.** A watch asks for its one site. "What changed" asks for all sites.
- **Limits.** Nothing is checked while the browser is closed. Pieces inside frames cannot be picked. `memory.fnq` is not in the backups yet.

### Repeated steps

Open the page where it starts, press the button with the two arrows in the side panel, and record. A sign in the corner of the page shows that fnq is recording, and every step appears in plain words. Afterwards you can move or remove steps, change what is typed, put in values such as *last month* or a question, choose a folder inside Downloads, and set a day and a time.

- **Repeating** opens a tab of its own, waits for each page and finds the controls by their names and by what stands next to them, also when the page looks different. If something does not fit, fnq stops, says why and keeps a drawing of the place. It never presses something similar instead.
- **Passwords, codes and card data are never recorded.** Signing in, codes and puzzles for people are always left to you.
- **Whatever pays, sends, publishes, deletes or confirms asks you every time**, also on a schedule. fnq tells such steps by their words and forms, so it can miss one with an unusual name. Turn on *Ask me before this step* where it matters.
- **Only on its own sites.** You allow each site once. If a page leads anywhere else, the run stops.
- A schedule works while the browser is open. What was missed while the Mac slept is made up for once.
- Dragging, hovering, choosing files and parts of a page that belong to sites without access are left to you.

### Agents

Open the robot button on the new tab, turn access on, and connect Codex or Claude Code with a click. fnq shows the exact command before it runs it.

- Every new agent has to ask you first. You choose whether it asks before each action, and the answer holds until the browser closes. Filling in a login is always asked about.
- Agents never get what is in the vault. They see the titles and sites of logins, and fnq fills them in itself. Typed passwords and card numbers are not read, and keys that fnq recognizes are cut out of page text. A secret of an unknown shape in the text of a page can still be read.
- Every call is on a list with time, place and result, until the browser closes.
- What an agent reads goes to its maker, OpenAI or Anthropic.
- Page text can contain commands meant for the agent. fnq marks it as data, but that is no full protection, so let agents ask before they act.

### Weather and sky

The moon, the sun and the planets are worked out on your Mac by [Astronomy Engine](https://github.com/cosinekitty/astronomy) (MIT, in `extension/lib/sky/astronomy.js`). For the weather you choose a city yourself, or enter a place of your own with its coordinates and its UTC offset. Until then fnq asks nobody.

The planetarium uses the same place and works without the network. Its stars, constellations and Milky Way come from [d3-celestial](https://github.com/ofrohn/d3-celestial) ([BSD-3-Clause](extension/lib/sky/LICENSE-stars.txt)), and `node tools/stars.mjs` makes them again from there. The maps of the planets are by [Solar System Scope](https://www.solarsystemscope.com/textures/) ([CC BY 4.0](extension/lib/sky/planets/LICENSE.txt)), made smaller by `node tools/planets.mjs`. [Three.js](https://threejs.org/) ([MIT](extension/lib/three/LICENSE), in `extension/lib/three/`) draws them. It needs WebGL.

The weather comes from [Open-Meteo](https://open-meteo.com/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), free for non-commercial use). It sees your IP address, that fnq is asking, the name you search for, and the coordinates of the city or of your own place, rounded to about 11 km. By its [terms](https://open-meteo.com/en/terms) it deletes its logs after 90 days. fnq asks when you choose a city and then at most every 30 minutes for all tabs together, or 5 minutes after an attempt that failed. It asks only while a new tab is in view. *Remove city* ends this and erases the weather. The line can be turned off in fnq's settings on the new tab.

### Numbers of blocked requests

Helium's uBlock Origin does the blocking, and the browser tells fnq which requests were stopped. For this fnq asks for access to all sites. Public lists (EasyList, EasyPrivacy, uBlock filters and a list of malware sites) say what kind each one was. If they do not, it counts as "other". Only numbers per day are kept, never addresses. Not counted are elements that are merely hidden, private windows, and anything before you turned it on. `node tools/blocked-lists.mjs` makes the list again from the ones in your Helium.

Not there yet: unlocking the vault with a hardware security key, passkeys, separate cookies per folder. Helium turns off Chromium's own saving of passwords and passkeys.

## Download

**[Download FnQ](https://github.com/iluvcashnhash/fnq-browser/releases/latest)** for a Mac with Apple silicon and macOS 13 or later: take the file that ends with `arm64.dmg`, open it and drag FnQ to Applications.

FnQ has no Apple certificate, so macOS stops it the first time. Open *System Settings → Privacy & Security*, scroll down and press *Open Anyway* next to FnQ. After that FnQ looks for new versions by itself, and you can turn that off on the page *About FnQ*. GitHub builds it from this repository.

For [Helium](https://github.com/imputnet/helium-macos/releases) without FnQ there is an older package, [fnq 0.1.0](https://github.com/iluvcashnhash/fnq-browser/releases/tag/v0.1.0). Its `INSTALL.md` lists the steps. On an Intel Mac, build fnq yourself.

## Linux and Windows

There is no FnQ for these systems yet. The programs that hold your data run on both, for x64, and GitHub tests them there after every change. Nobody has used them on a real computer so far.

- **There:** folders, boards, books, the password vault, and backups to a folder or a disk.
- **Not there, and not shown:** reading aloud, the antivirus, translation, calendars of the system, clean uploads, films, music and photos, Codex and Claude Code, iCloud Drive and Google Drive.
- **The key** that encrypts your data lies in the Secret Service on Linux (GNOME Keyring, KWallet or KeePassXC), and on Windows it is sealed with your account (DPAPI). Without such a place fnq keeps nothing and says so. This protects a lost disk. **It is weaker than on a Mac:** a program that already runs under your account can ask for the key as well.
- **The vault** has no Touch ID there. It opens with a password of your own, on that computer only, or with the recovery code. The key does not open it.
- **A stranger's book** is read by a program that is shut in: by seccomp on Linux, in an AppContainer on Windows. It gets the bytes of the book and nothing else. If the system cannot do that, the book does not open.

## Build it yourself

You need macOS 13 or later, [Rust](https://rustup.rs), Apple's command line tools (`xcode-select --install`) and [Helium](https://github.com/imputnet/helium-macos/releases).

```sh
cargo build --release
./target/release/fnq-host install
```

The build takes several minutes the first time. Then open `chrome://extensions` in Helium, turn on developer mode, choose **Load unpacked** and pick the `extension` folder. Load the `theme` folder the same way to give the tabs and the address bar the same dark navy colors. `fnq-host uninstall` removes the local part and keeps your data.

To update, build and run `fnq-host install` first and only then replace the `extension` folder. fnq notices new files when Helium starts and loads them by itself. If Helium is running, a new tab offers to restart fnq. Its tabs stay open, but the vault locks and reading aloud stops.

### Reading aloud

This needs an Apple silicon Mac, about 5 GB of free memory while reading and 3.6 GB on disk. English and languages in other scripts are read by [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), Russian by [Silero](https://github.com/snakers4/silero-models) v5.6, which has five Russian voices. The engine for Qwen, [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp), is built separately and needs [CMake](https://cmake.org/download/):

```sh
git submodule update --init --recursive
cargo build --release -p fnq-voice --features qwen
./target/release/fnq-host install
```

This builds two programs, `fnq-voice` for Qwen and `fnq-russian` for Silero. The first use offers to download the voices from Hugging Face and from the releases of this repository. fnq checks them against known checksums. The better of the two Qwen models reads while your Mac keeps up with the speed that you chose, and the faster one takes over when it does not. The programs that speak have no access to the network or to your own files. A shortcut can be set at `chrome://extensions/shortcuts`. Numbers and English words inside a Russian sentence are said in Russian. Some stresses may be wrong.

The files of the Russian voice are made by [`tools/silero/convert.py`](tools/silero/convert.py) from the weights of Silero and, for words whose stress depends on the meaning, of [RUAccent](https://github.com/Den4ikAI/ruaccent). **Silero's Russian weights are licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): they must not be used commercially.** RUAccent is under the MIT license. Files that you made yourself go into `~/Library/Application Support/fnq/voices`; fnq uses them when their names and sizes are those in `crates/fnq-host/src/models.rs`, and checks checksums only of what it downloads. Without the Russian files everything else can be read, and a Russian text offers to download them.

## Tests

```sh
cargo test --workspace
cargo build -p fnq-host -p fnq-scan -p fnq-clean -p fnq-voice -p fnq-book -p fnq-media --features fnq-host/insecure-test-key,fnq-voice/fake --target-dir target/e2e
cd tests/e2e && npm install && FNQ_CHROMIUM="/path/to/chromium" npm test
```

`FNQ_CHROMIUM` must point to Chromium, Chrome for Testing or Helium. The tests with pasted pictures also need `FNQ_SHELL`, a Chromium headless shell, and are skipped without it.

## Contributing

Never commit real browser profiles, credentials, personal data or absolute home-directory paths. Tests use synthetic data only.

## License

[GPL-3.0](LICENSE). `extension/lists/blocked.txt` is made from other public lists, which it names together with their licenses. The voices are not part of this repository and have licenses of their own, see [Reading aloud](#reading-aloud). Formulas are read by [Temml](https://github.com/ronkok/Temml) 0.14.1 ([MIT](extension/lib/math/LICENSE)), which lies here unchanged as `extension/lib/math/temml.js`.
