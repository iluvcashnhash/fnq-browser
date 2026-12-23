# Clean uploads design

Status: stages 1 (photos and PDFs) and 2 (HEIC to JPG) are built on the branch and not installed. The owner approved both on 2026-12-23. Smaller PDFs are not built yet. The measurements are from 2026-12-23.

## Why

A photo tells a site where and when it was taken and with which phone. A PDF tells who wrote it and with what. The owner wants fnq to take this out on the way to the site, and to turn HEIC into JPG and make a PDF smaller in the same step.

Accepted by the owner on 2026-12-23: both ideas, on the device only, and the file on the disk is never changed. Decided by the owner on the same day: fnq cleans by itself and does not ask each time, and HEIC always goes out as JPG. Everything else here is the builder's proposal.

**Success:** the owner uploads as always, and the site gets a clean file. **Failure, even if everything else works:** the owner believes that a file was cleaned when it was not.

## The one rule

**A photo or a PDF goes out by itself only when it is clean. Otherwise fnq keeps it back, says why, and waits for a click.**

Some ways of uploading cannot be caught, see the table below. There fnq says that it did not clean, wherever it can notice.

## What the person sees

Off until turned on in fnq's settings on the new tab. The new tab offers it once, and an answer takes the offer away for good. After that a small dark card of fnq appears at the upload field, or at the place of the drop:

| Case | The card says | Buttons |
|---|---|---|
| Takes longer than 0.3 s | Cleaning photo.jpg… | Don't send |
| Cleaned | photo.jpg went out without location, date and camera | Next one as it is · Not on this site |
| Nothing found in it | Nothing private found in photo.jpg | none |
| HEIC | photo.heic went out as a JPG without location, date and camera | Next one as it is |
| Large PDF | report.pdf: 18 MB, or 4 MB with smaller pictures | Smaller · Full size · Don't send |
| Signed PDF | This PDF is signed. Cleaning would break the signature. **It has not been sent.** | Send as it is · Don't send |
| Could not be cleaned | photo.jpg could not be cleaned: the file is damaged. **It has not been sent.** | Send as it is · Don't send |
| PDF with comments or attached files | Cleaned, but names on comments stay. **It has not been sent.** | Send · Don't send |
| Whole folder | fnq cannot clean a whole folder. **It has not been sent.** | Next one as it is · OK |
| Video, GIF, Word and similar | fnq does not clean videos. It went out as it was. | none |

- The good messages leave after four seconds. A card that waits for an answer stays.
- "Went out" means that the page has the file. fnq cannot know what the site does with it next.
- Several files get one card with a row for each file that needs an answer. All of them wait until every row is answered, because a site gets them together. "Send as it is" counts for its own row only, and the others still go out clean. "Don't send" stops all of them.
- The card stands at the field. If the field is hidden or its frame is too small, it stands at the bottom right of the whole page.
- "Full size" is still cleaned.
- Files with nothing to say about, such as ZIP or text, pass without a card.

### Sending the original on purpose

1. **Hold Option** while clicking the upload button or while dropping. Nothing is changed, and the card says so.
2. **"Next one as it is"** on the card. It counts for one upload in this tab and lasts five minutes. The owner then picks the file again, because fnq cannot take back what the page already has.
3. **"Not on this site"** turns it off there. These sites are listed in fnq's settings and can be brought back.

## Automatic or an offer

| Approach | Gain | Cost |
|---|---|---|
| **Clean by itself, ask only when something is lost (chosen by the owner)** | Cannot be forgotten. No extra click for most files | Someone who wants the date in the photo has to say so |
| An offer beside the field, for every file | Full control | One click for each upload. A forgotten click sends the location |
| Clean by itself and say nothing | Quietest | The owner cannot tell whether it worked |

An offer cannot simply stand there while the upload runs: many sites send a file the moment they get it. So every question means holding the file back, and that should stay rare.

## What is taken out

| File | Taken out | Stays |
|---|---|---|
| JPG | EXIF, XMP, IPTC, comments, the small preview, extra pictures, everything after the end of the picture | The picture bit by bit, colors, **orientation** |
| PNG, WebP | EXIF, XMP, text and time fields | The picture, colors, animation, orientation |
| HEIC | Everything, by making a new JPG | The picture, turned upright |
| PDF | Author, title, program, dates, XMP, private data of programs, earlier versions inside the file, the EXIF of photos inside it | Text, links, forms, bookmarks |

- Orientation is written back as the only EXIF field. A photo is not compressed again.
- **Color profiles keep only the numbers for the colors.** The profile of a screen, which screenshots can carry, holds its name and serial number. Checked with the real profile of a Mac: the number is gone and no color changed. Usual profiles such as sRGB stay as they are.
- In a PDF, paths such as `C:\Users\name\photo.jpg` in links and descriptions lose their folders. A page that was taken out, but to which a link still leads, is not carried over.
- The new file carries the time of cleaning instead of the time of the original. **The name stays**, because sites show it.
- A PDF that claims to be PDF/A keeps only that claim, or offices would refuse it.
- **Not taken out of a PDF:** names on comments, attached files, and text hidden under a black box. With comments or attachments the PDF waits for a click. Also not looked into: comments in small pictures that are written straight into a page, paths in the text layer for screen readers, and streams packed with LZW. Hidden text is not looked for, and the switch in the settings says so.
- HEIC becomes a JPG of quality 0.9 with the ending `.jpg`. Depth, HDR brightness and Live Photo motion are lost, transparent parts become white, and the file can grow. Of a file with several pictures only the main one goes out. The colors stay in Display P3, as phones store them.
- A smaller PDF: only pictures above 200 dpi are brought to 150 dpi, and text stays text. fnq offers it from 5 MB on, and only if a third or more is saved.
- **Name and type decide at once whether a file is stopped**, because its content cannot be read that fast. ZIP, text and videos pass untouched, with the browser's own event. What was stopped is then read by its content. A photo under a wrong name passes, and fnq looks afterwards and says that it was not cleaned.
- Photos in other formats (TIFF, AVIF, RAW) count as "could not be cleaned" and are kept back.
- Largest file: 100 MB. A larger photo or PDF counts as "could not be cleaned".

## Which uploads can be caught

Measured with made-up files on local pages, in Chromium 156 and in Helium 0.23.4.1 (Chromium 159), each headless with a temporary profile. A local server looked at the bytes that arrived. "Simple" only listens on the page. "Full" is the way proposed here.

| Way | Simple | Full |
|---|---|---|
| Upload field, button that opens it, label, `showPicker()`, several files | clean | **clean** |
| Page that listens first, or looks every 5 ms | clean | **clean** |
| Form, sent later or by the page after the choice | clean | **clean** |
| Form, sent while fnq is still cleaning | arrives empty | **clean**, sent when ready |
| The same, but sent by a script with `form.submit()` | arrives empty | arrives empty |
| Field that was never put into the page | **original** | **clean** |
| Field that the page takes out while the person still chooses | **original** | **clean** (found and fixed after the experiment) |
| Field inside a component (open or closed shadow root) | **original** | **clean** |
| Frames: same site, other site, `srcdoc`, sandboxed | clean | **clean** |
| Page rewritten with `document.open()` | **original** | **clean** |
| Drop that is read as files or items | clean | **clean** |
| Drop that is read with `webkitGetAsEntry()` or `getAsFileSystemHandle()` | nothing arrives | **clean** |
| Drop on the field itself or inside a closed component | nothing arrives | **clean** |
| Paste of a picture, read by the page (paste was measured in Chromium only) | not measured | **clean** |
| Paste of a picture into rich text | not measured | **clean** |
| Paste of a picture together with formatted text (from a web page or a table) | not measured | passes untouched, see below |
| Tab that was open before fnq was turned on | **original** | clean, but **original** if the page listens for `input` at the window |
| Whole folder, chosen | clean, folder names lost | the same, so it is kept back |
| Whole folder, dropped | nothing arrives | the same, so it is kept back |
| Page that accepts only real events (`isTrusted`) | nothing arrives | nothing arrives |
| `navigator.clipboard.read()` | not measured | **original** |

**Cannot be caught by an extension:**

- **`showOpenFilePicker()`.** Used by editors in the browser. It gives the page a link to the file itself, with no event. This was not measured, because the test tool blocks that window. fnq should not clean here anyway: an editor may write back into the same file, and then the original would change. fnq notices the call and says that it did not clean.
- **Sites that insist on real events.** The original does not leak, but the upload fails, and fnq cannot see that. "Not on this site" helps.
- **Private windows, the browser's own pages and other programs.** fnq does not run there.
- **A site that tries to get around fnq.** This protects from carelessness, not from a hostile site. The site would still need the owner to choose a file.

**Passes on purpose, without a card:** when the clipboard also holds formatted text, the browser pastes the text and the picture is only a spare. Holding that back would turn a copied table into a picture. A picture copied alone from a web page is cleaned.

**Left out of the first version on purpose:** `navigator.clipboard.read()`, which mostly carries screenshots (fnq notices it and says that it did not clean), and `form.submit()` during cleaning, where the site gets an empty field and never the original. Both would need more changes in the page's own world.

### Real sites

The owner asked for simple sites without an account. Tried on 2026-12-23 with made-up files, once through the field and once by a drop, with and without the "full" way, in the same two browsers. Looked at: what the scripts of the page could read, what the browser sent (its own network log), and the page at the end. The cleaning itself was a stand-in that only overwrites a mark in the file.

| Site | File | Without fnq, sent | With "full", sent | Did the site take the file? |
|---|---|---|---|---|
| jimpl.com | JPG | original | **only the cleaned one** | Yes, shows the photo |
| squoosh.app | JPG | nothing, works in the page | nothing; the page got **only the cleaned one** | Yes, opens the photo |
| ilovepdf.com | PDF | original | **only the cleaned one** | Yes, shows the page |
| smallpdf.com | PDF | original | **only the cleaned one** | Yes, shows the page |
| tinypng.com | JPG | original | **only the cleaned one** | No, "Something went wrong", and the same without fnq |

- TinyPNG says nothing about fnq, because it refused the made-up photo either way. The reason is not known.
- Jimpl refused the upload through the field when a second one ran at the same time, also without fnq. Alone it worked in both browsers.
- Sites with an account (mail, chats, networks) are **not tried**. They may be stricter.

Not tried yet: a real drag from Finder, sites with an account, and the choice window itself. If a site accepts only JPG, macOS greys out HEIC files in that window. So fnq adds HEIC to the field's list just before the window opens and takes it back right after. The tests see the list change; the real window has still to be looked at.

## Which access is needed

Access to all sites, the same as the sign next to selected text and the numbers of blocked requests. If it was given already, the browser does not ask again. The switch is still a separate one. There are no new permissions.

Unlike the sign, this must start before the page does and needs a small part in the page's own world, for the fields and drops that are otherwise missed. A page can see that part, so a site can tell that fnq is there.

Kept are only the switch and the names of the sites where it is off. No file names, no list of uploads.

## How it works

1. `extension/upload-page.js` runs in every frame from `document_start`. It stops the event before the page sees it and empties the field, so nobody can read the original meanwhile.
2. The bytes go through the worker to fnq-host in parts of 512 KB, as files of the board do. There and back took about 50 ms for 5 MB and 600–700 ms for 100 MB, and up to 1.4 s when the test program had to start first.
3. fnq-host starts `fnq-clean` in a sandbox and passes bytes through pipes. Nothing is written to the disk.
4. The answer is **checked again** before it counts as clean, see below.
5. The page gets a new file and new events, with the Option key and the position as they were.

### Parts

| File | Job |
|---|---|
| `crates/fnq-clean` | Reads and writes the formats. Knows bytes only |
| `crates/fnq-host/src/clean.rs` | Starts the sandbox, time and memory limits. Never reads a file itself |
| `extension/upload-page.js` | Catches, holds, shows the card in a closed shadow root. In the top page it also shows cards for frames, which the worker passes on |
| `extension/upload-main.js` | The small part in the page's own world |
| `extension/lib/upload.js` | Switch, sites, passing bytes on |

Shared files get one import and one call each, and the settings (`extension/lib/options.js`) get one more part.

### Tools

- **JPG, PNG, WebP:** own code that takes the file apart by its segments. A trial on a made-up 6 MB photo took 14 ms, kept the orientation, and every pixel was the same.
- **HEIC:** the browser itself cannot read it (measured), but macOS can. Nothing has to be downloaded.
- **PDF:** own code, and `flate2` for unpacking, which fnq has already. Nothing was downloaded. It starts at the root of the document, copies only what can be reached from there, and leaves out what is not known to be needed. The library lopdf was planned first, but it copies everything that it does not know.
- **Not for PDF:** drawing the pages anew with macOS. In the trial the link was lost, the EXIF of the photo inside **stayed**, and macOS added its own version and the date.

### Sandbox

Photos and PDFs get the strict sandbox of the antivirus. HEIC needs two more permissions, for the video decoder and for shared picture memory, plus reading the attributes of its own file and the folders above it. So it runs as a separate start with its own profile.

**A trap that was found:** without those permissions macOS reported success and returned a **completely black picture**. The word "done" from macOS is therefore not enough.

### The second check

- A second, fresh start of `fnq-clean` in the strict sandbox does it. fnq-host only gets its short answer.
- The finished file is read again from the start. If anything from the list above is still in it, it is not clean.
- Photos: the size and orientation must match. PDF: the number of pages must match.
- HEIC: before every photo, the same program reads a small built-in sample with known colors. If they are wrong, or if the photo comes out in one single color, it counts as "could not be turned into a JPG". Tried by taking away each permission of the sandbox: every time the photo was refused. The finished JPG then goes through the same cleaning and second check as any other photo.
- No answer in time, a crash, a missing fnq-host or an unknown format inside: "could not be cleaned". The time limit is 20 s, and 60 s for a smaller PDF.

### PDF: signed, locked, unclear

- **Signed:** a signature with a byte range, or a certificate that forbids changes. If fnq is not sure, it treats the PDF as signed.
- **Locked with a password, or with a ban on changes:** kept back. Cleaning would remove the lock.
- fnq never offers "clean anyway" for a signed PDF.
- **Forms made with XFA, and parts that lie in another file:** kept back as a format that fnq does not know.

### Other cases

- After an update of fnq, the old script in an open page gives way to the new one. If there is none yet, it keeps files back instead of letting them through.
- Only real clicks on the card count, and its buttons work half a second after it appears, so a page cannot lure a click onto them.
- A page does not notice clicks and keys on the card. Otherwise a pop-up that closes on a click outside would close together with its field.
- When it is turned on, fnq says that open tabs should be loaded again.

## Approaches

| Approach | Gain | Cost |
|---|---|---|
| **Extension plus a program in a sandbox (recommended)** | Works in today's Helium. Code that reads files is locked away | The gaps in the table |
| Everything in the extension | Works without fnq-host | No HEIC. PDF code would run in the web page |
| Inside fnq's own build | Real events and no visible traces, and probably every way of choosing a file | Has to wait for the build. Chromium has a place for dropped files where companies check uploads; none was found in the code for chosen files, so that needs a patch |

`fnq-clean` can later serve the own build without changes.

## Stages

0. **A trial on real sites**, with made-up files and the scripts of the experiment. Done on 2026-12-23 for simple sites without an account. Sites with an account come before the owner gets stage 1; if an important one refuses the new events, the way is discussed again.
1. **Photos and PDFs are cleaned** (JPG, PNG, WebP, PDF), with the card and all ways of uploading.
2. **HEIC to JPG.**
3. **Smaller PDF.**

Stages 1 to 3 are each useful alone. Videos and Word files carry places and names too and could come next. Not planned: blurring faces, changing file names, cleaning files on the disk, a history of uploads.

## Tests

- Every row of the table becomes a test that looks at the bytes that arrived, in Chromium and Helium.
- `fnq-clean`: made-up files with all eight orientations, places, previews, trailing data, PDFs with links, forms, earlier versions, signatures and passwords; broken and cut files; random bytes.
- The rule itself: with the program missing, crashing, too slow or answering black, no byte of the original may arrive.
- Before the owner gets it: a real drag from Finder and a real choice window.

The experiment is in [`docs/superpowers/experiments/2026-12-23-upload`](../experiments/2026-12-23-upload) and can be run again after a browser update.

## Questions for the owner

1. **Clean by itself, or ask each time?** Answered on 2026-12-23: by itself. fnq asks only when something would be lost.
2. **HEIC: always as JPG, or only where a site does not take HEIC?** Answered on 2026-12-23: always. It is one simple rule. Sending HEIC as HEIC would need cleaning code of its own.
3. **On which three to five sites do you upload photos and PDFs most?** Answered on 2026-12-23: simple ones without an account, chosen by the builder. See "Real sites".
