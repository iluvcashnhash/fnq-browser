<img src="extension/icons/fnq.svg" width="96" alt="fnq logo: six curved throws from one point">

# fnq-browser

**fnq** stands for *fast and cute*: a private, secure, open-source desktop browser. macOS comes first.

> Status: early preview. The fnq layer works on top of [Helium](https://github.com/imputnet/helium), a private Chromium browser. fnq's own browser build comes later.

## Goals

- **Private by default.** No telemetry, no account, and no built-in AI assistant. You can let your own Codex or Claude Code in, and only if you want to.
- **Secure.** Local data is encrypted on your device, and engine security updates come first.
- **Fast.** Quick to start, light on memory, driven from the keyboard.
- **Permanent folders** that hold local apps, websites and saved windows side by side.
- **A local board** for notes, outlines and mind maps, one shortcut away and kept for the long term.

## What works today

- **Folders** keep sites, whole windows, apps and files. Pick tabs from any open window, or keep a window as a whole and open it again with one click. Swipe in the side panel, or press `⌃.` and `⌃,`, to move between them like macOS desktops. Right-click a folder on the new tab or in the panel to rename, recolor, move or delete it, keep its open tabs, or put them to sleep.
- **A page for every folder.** A click on a folder shows its open and saved tabs, its notes, and its files and apps together. One field finds things and adds them. Select several to open, save, move or remove them; every removal can be undone right away, and files on your Mac are never deleted. Everything works from the keyboard: `/` for the field, arrows to move, Space to select, `⌥` with an arrow to reorder, F2 to rename, Delete to remove.
- **Folder looks.** Give a folder an avatar (a sign, an emoji or your own picture), a color and a background. Pictures are made small and kept encrypted.
- **Vertical tabs and window modes.** Each window has its own modes in the side panel: Tabs (a vertical list), Folder (only tabs of the current folder), Quiet (no sound) and Full screen. Combine them as you like and save a combination as a set. A click on the window's name lists all windows, the previous one first; a shortcut for it can be set at `chrome://extensions/shortcuts`. The browser's own tab strip stays on top until fnq has its own build.
- **The board** (`⌃⇧B`) is an endless canvas. Write cards in Markdown and connect them, draw with a pen or a marker, build shapes, arrows and polygons, write anywhere, and drop or paste pictures, video, sound, PDF and any other file up to 500 MB. Hold still at the end of a stroke and it becomes an even line, circle or polygon. Undo, layers, snapping to a grid, search and trash are there too, and `?` in the toolbar lists the keys.
- **A note looks the way it will be read while you write it.** Headings, bold, italic, highlight, lists, tasks, quotes, code and links have buttons and keys, and Markdown signs work as you type. Photos, video, sound and any other file stand between the lines: choose, paste or drop them. Text that you paste from a page keeps its look, and brings no pictures or scripts of the site along. Underneath it stays Markdown.
- **Text on the board** has six fonts, any size, bold, italic, underline, strike-through, alignment, a color and a filled background. Drag a corner to make it larger or smaller, and a side to set where the lines break.
- **Several boards.** Make as many as you like and switch with the menu at the top left or with `[` and `]`. Every folder has its own board as well. Export makes a new folder each time, with cards as Markdown, drawings as SVG and files as they were.
- **The password vault** keeps logins, cards and addresses. It opens with Touch ID or a recovery code, locks itself, imports the CSV file that Chromium browsers export, makes one-time codes, and lists weak and repeated passwords. A login is filled in only when you click, and only on its own site.
- **Signing in from the field.** A star in the fields for a name, a password or a one-time code opens fnq's own window with your logins for that site. A click fills one in, and you press the site's button yourself. After you type a login that works, fnq offers to save it, or to update the one it has. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites. A shortcut can be set at `chrome://extensions/shortcuts`.
- **The board opens next to the page** you are reading, in the browser's split view, for taking notes along the way. From a new tab it opens as a tab of its own.
- **Books.** The button in the top left corner of the new tab opens a shelf. Add files with a click or drop them on the page: EPUB, FB2 (also zipped), MOBI, AZW3, PDF, DjVu, TXT in old encodings too, Markdown, HTML, RTF, DOCX, ODT and CBZ. The reader has contents, search, bookmarks, colored marks and notes, and keeps your place. Turn pages or scroll, and choose the font, size, margins and color. PDF, DjVu and CBZ keep their look.
- **Listen to books.** Start a book with the headphones on the shelf or from any place in the reader, close its tab and go on with something else. A small player stays in a corner of fnq's pages, and over web pages too if you allow it: pause, sentence back and forward, next chapter, speed and a sleep timer. Reading and listening share one place. The text follows the voice, and after a pause the voice goes on where you have read to. Chapters that you have heard or read are marked in the contents. The voice gets a text that can be said: it skips notes, page numbers and imprints, and says short words, units and centuries in full, in Russian and English.
- **Books work with the rest of fnq.** Put a quote on the board next to the book with a link back to its place, make tasks and stickers from the text, keep books in folders, and find them from the new tab.
- **A daily reading goal** can stand next to the shelf's button. You choose the minutes. It is off until you turn it on with the clock on the shelf, and the numbers stay on your Mac.
- **A chat at the side.** One button in the side panel opens ChatGPT, Codex or Gemini next to the page. These are the ordinary sites with your own account, and fnq tells them nothing about the page. A shortcut can be set at `chrome://extensions/shortcuts`.
- **Shortcuts to AI chats.** A row in the corner of the new tab leads to ChatGPT, Claude, Grok, Gemini and Perplexity. They are plain links to the ordinary sites.
- **Copy page for AI** (`⌃⇧C`) puts a clean Markdown version of the page on the clipboard. Hidden text and form fields are left out.
- **The local antivirus** checks every finished download on your Mac, inside archives, installers and disk images too. Known malware moves to a quarantine, and you can put it back or erase it. Files and folders can be checked by hand as well.
- **A sign next to selected text** offers to read it aloud, put it on the board as a quote, or make it a task or a sticker. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites. fnq takes the text only when you pick an action. It can be hidden on single sites, and it stays away from text fields.
- **Clean uploads** take the place, date, camera, author and other hidden details out of photos (JPG, PNG, WebP, HEIC) and PDFs on their way to a site. HEIC photos arrive there as JPG. The file on your Mac stays as it is. What cannot be cleaned is kept back until you decide. It is off until you turn it on in fnq's settings on the new tab, because it needs access to all sites.
- **Video on top.** Leave a tab with a playing video, and the video goes on in a small window over your other tabs and apps. You can move it, resize it, pause and seek. It is off until you turn it on in fnq's settings on the new tab. It needs access to all sites and one entry in the browser's own settings, and fnq shows you where. The window is the browser's, so it works on `https` sites, for videos with sound. To allow the usual video sites at once, close the browser and run `node tools/allow-video.mjs "<profile folder>"`.
- **Up to five tabs side by side.** Press *Side by side* in the panel, the columns button on the new tab, or right-click any page, and pick the tabs. Each gets a window of its own, in columns over the whole screen, and nothing loads again. The same button, or a right click on any page, brings them back into one window, in their old order and folders.
- **Read aloud** in the menu of selected text reads it in a natural voice, in Russian and English, at up to 2.5× speed. The voice works on your Mac and sends your text nowhere. It is optional, see [Reading aloud](#reading-aloud).
- **The new tab** has one field for everything: open tabs, folders, notes, archived tabs, history, addresses and Google. It also saves quick notes to the board.
- **Tasks and stickers** stand at the side of the new tab. Add, tick, change and remove them, and bring back what you removed. They lie on an ordinary board, so search and export know them. In a narrow window they open from a button.
- **What was blocked.** The same column counts blocked ads, trackers, requests to dangerous sites and harmful downloads. It is off until you turn it on.
- **Codex and Claude Code** can work in the browser: read and open tabs, click, type, and manage folders, notes and tasks. See below.
- **The tab archive** puts away tabs you have not opened for as long as you choose, and keeps them searchable. It is off until you turn it on.
- **Close duplicate tabs** with one click, and bring them back with another. **Peek at link** in the context menu shows a page in a small window. A shortcut for the last used tab can be set at `chrome://extensions/shortcuts`.
- **Google** is the default search, without sending what you type before you press Enter.

Folders, boards with their files and archived tabs are encrypted with a key kept in the macOS Keychain. **Without that key the data cannot be recovered**, so export your boards from time to time. Exported files are not encrypted.

Books are encrypted as well. A book is somebody else's file, so a separate program without access to your files, the network or other programs reads it. Scripts in a book never run, and its pictures from the internet are not loaded. Books with copy protection do not open, and fnq does not remove the protection. Books locked with a password do not open yet. Deleting a book on the shelf does not touch the file it came from.

The vault is a separate file with its own key. **If you lose both Touch ID on this Mac and the recovery code, nobody can open it**, so keep the code on paper. The vault has not had an outside security audit.

The star tells a site nothing about the vault. A password that you typed waits for your answer in the memory of `fnq-host` for at most five minutes, and never on the disk or in the browser's storage. After a sign-in fnq offers it only once the site's password field is gone, so a wrong password is not offered as a rule, but a site can look signed in when it is not. A new password is offered a few seconds after you send it, and you decide whether the site took it. A site can also make fnq offer nonsense, and nothing is saved until you click. Frames inside a page get no star and no offer, and a site with an unusual button may get no offer. Sites that you never want to be asked about are stored by name and without encryption.

The antivirus uses the malware rules that Apple ships with macOS and a few of its own. It sends nothing anywhere. Files are read by a separate program that has no access to your files, the network or other programs. It knows known threats and cannot catch everything, so it adds to macOS protection and does not replace it. fnq can only check a download once it is complete, and what it cannot read is shown as not checked, never as clean. To look inside a disk image, macOS mounts it for a moment, read-only and hidden. fnq does not run in private windows, so downloads there are not checked. Files in quarantine are not encrypted.

Clean uploads also use a separate program without access to your files, the network or other programs, and a second run of it checks each result. They protect from carelessness, not from a site that tries to get around fnq. Names on comments and attached files stay in a PDF, and fnq asks before it goes out. Text under a black box is not looked for. Videos and Word files are not cleaned, and some web editors open files in a way that fnq cannot catch. fnq says so when it notices.

### Agents

Open the robot button on the new tab, turn access on, and connect Codex or Claude Code with a click. fnq shows the exact command before it runs it.

- Every new agent has to ask you first. You choose whether it asks before each action, and the answer holds until the browser closes. Filling in a login is always asked about.
- Agents never get what is in the vault. They see the titles and sites of logins, and fnq fills them in itself. Typed passwords and card numbers are not read, and keys that fnq recognizes are cut out of page text. A secret of an unknown shape in the text of a page can still be read.
- Every call is on a list with time, place and result, until the browser closes.
- What an agent reads goes to its maker, OpenAI or Anthropic.
- Page text can contain commands meant for the agent. fnq marks it as data, but that is no full protection, so let agents ask before they act.

### Numbers of blocked requests

Helium's uBlock Origin does the blocking, and the browser tells fnq which requests were stopped. For this fnq asks for access to all sites. Public lists (EasyList, EasyPrivacy, uBlock filters and a list of malware sites) say what kind each one was. If they do not, it counts as "other". Only numbers per day are kept, never addresses. Not counted are elements that are merely hidden, private windows, and anything before you turned it on. `node tools/blocked-lists.mjs` makes the list again from the ones in your Helium.

Not there yet: unlocking the vault with a hardware security key, passkeys, separate cookies per folder. Helium turns off Chromium's own saving of passwords and passkeys.

## Download

[Releases](https://github.com/iluvcashnhash/fnq-browser/releases) have a ready package for Macs with Apple silicon, with the voice engine inside. `INSTALL.md` in the package lists the steps. You need macOS 13 or later and [Helium](https://github.com/imputnet/helium-macos/releases).

GitHub builds the package from this repository. It has no Apple certificate, so macOS blocks it until you allow it once, as `INSTALL.md` describes. On an Intel Mac, build fnq yourself.

## Build it yourself

You need macOS 13 or later, [Rust](https://rustup.rs), Apple's command line tools (`xcode-select --install`) and [Helium](https://github.com/imputnet/helium-macos/releases).

```sh
cargo build --release
./target/release/fnq-host install
```

The build takes several minutes the first time. Then open `chrome://extensions` in Helium, turn on developer mode, choose **Load unpacked** and pick the `extension` folder. Load the `theme` folder the same way to give the tabs and the address bar the same dark navy colors. `fnq-host uninstall` removes the local part and keeps your data.

To update, build and run `fnq-host install` first and only then replace the `extension` folder. fnq notices new files when Helium starts and loads them by itself. If Helium is running, a new tab offers to restart fnq. Its tabs stay open, but the vault locks and reading aloud stops.

### Reading aloud

This needs an Apple silicon Mac, about 5 GB of free memory while reading and 3.3 GB on disk. The speech engine, [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp), is built separately and needs [CMake](https://cmake.org/download/):

```sh
git submodule update --init --recursive
cargo build --release -p fnq-voice --features qwen
./target/release/fnq-host install
```

The first use offers to download the voices, [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), from Hugging Face. fnq checks them against known checksums. The better of the two models reads while your Mac keeps up with the speed that you chose, and the faster one takes over when it does not. The program that speaks has no access to the network or to your own files. A shortcut can be set at `chrome://extensions/shortcuts`. Russian has no native speaker among the voices, so some stresses may be wrong.

## Tests

```sh
cargo test --workspace
cargo build -p fnq-host -p fnq-scan -p fnq-clean -p fnq-voice -p fnq-book --features fnq-host/insecure-test-key,fnq-voice/fake --target-dir target/e2e
cd tests/e2e && npm install && FNQ_CHROMIUM="/path/to/chromium" npm test
```

`FNQ_CHROMIUM` must point to Chromium, Chrome for Testing or Helium. The tests with pasted pictures also need `FNQ_SHELL`, a Chromium headless shell, and are skipped without it.

## Contributing

Never commit real browser profiles, credentials, personal data or absolute home-directory paths. Tests use synthetic data only.

## License

[GPL-3.0](LICENSE). `extension/lists/blocked.txt` is made from other public lists, which it names together with their licenses.
