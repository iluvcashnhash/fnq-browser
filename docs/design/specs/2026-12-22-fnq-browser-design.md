# fnq-browser design

## Why

Replace Comet as a daily browser: keep what a full Chromium browser can do, drop the
vendor that sits between the user and the web, and add places where work stays put.

## Decisions made by the owner

- **Engine:** Chromium, on top of [Helium](https://github.com/imputnet/helium), with a Rust core. License GPL-3.0.
- **Search:** Google, from both the address bar and the new tab.
- **Folders:** permanent, holding sites, searches, apps and files. You move between them the way you move between macOS desktops.
- **Board:** opens with a shortcut and with a good-looking icon at the side.
- **Several boards,** and a board takes any kind of media, drawing and geometric shapes, not only cards.
- **Local antivirus,** built in.
- **No built-in AI assistant.** Only buttons that copy page content, ready to paste into an AI, and a link for the owner's own Codex and Claude Code. It is off by default. See [Home page and agents](2026-12-22-home-and-agents-design.md).

## Non-goals

No telemetry, no account, no cloud sync, no agent of fnq's own.

## Approaches considered

| Approach | Gain | Cost |
|---|---|---|
| **Helium + Rust core (chosen)** | Extensions and Chromium features stay; follows Chrome releases closely | GPL-3.0; own builds are heavy |
| CEF + Rust shell | No Chromium build | Browser features must be rebuilt; new stable branches arrive later |
| WebKit + Rust | Smallest | Partial Chrome extension support |

## Stages

1. **fnq layer (this plan).** An extension plus a Rust native host, running on stock Helium.
2. **Own build.** Helium's patches plus fnq's: the layer becomes a built-in component, folders get real desktop-style sliding, updates are signed. Releases are built on CI, because a local build embeds home-directory paths.
3. **Vault.** Local passwords, cards and addresses unlocked with Touch ID or a hardware security key, and a user-run importer. See [Vault unlock](#vault-unlock-stage-3). Helium turns off Chromium's password saving, so until then passwords need a password manager extension.
4. **Local antivirus.** Downloads are checked on the device. See [Local antivirus](#local-antivirus-stage-4).

Later ideas: per-folder cookies, folder snapshots with rollback, a log of who each site contacted, a command palette, sleeping folders.

## Stage 1 architecture

```
side panel / new tab / overview / board  (extension pages, no remote code)
                 | runtime messages
          service worker  -- tab groups, commands, page copy
                 | native messaging (stdio, one allowed extension id)
             fnq-host  -- macOS pickers, `open`, Keychain
                 |
             fnq-core  -- records, search, encryption -> SQLite file
```

- **Encryption.** Every record is sealed with XChaCha20-Poly1305 under a random 256-bit key in the macOS Keychain. The record id is authenticated, so records cannot be swapped. Only random ids and sizes are visible on disk.
- **Missing key.** If the data file exists and its key does not, fnq stops with an error. It never makes a new key over old data.
- **Apps and files.** The page never sends a path. The host shows the macOS picker, saves the choice and later opens only saved paths, without a shell.
- **Links.** Only `http` and `https` can be saved as sites.
- **Page copy.** fnq asks for a site's permission when it is first needed. Form field values are never copied.
- **Conflicts.** A card has a revision. Saving over a newer revision fails instead of losing text.
- **Deleting.** Cards go to the trash. Deleting a folder moves its cards to the shared board. Deleting a board moves its cards to the trash.

In stage 1 a folder is a Chromium tab group: switching expands one and collapses the rest. A folder that is not open yet opens with its own page (`space.html`) and not with all its sites, see `2026-12-22-home-and-agents-design.md`.
An extension cannot hide the other groups or animate the tab strip. That needs stage 2.

## Boards and canvas

The owner asked for several boards and for a board that takes any media, drawing and shapes. The rest is the builder's choice.

- **One kind of record.** A drawing, a shape, a text or a file is a card with an `art` part. Search, trash, undo, moving between boards and export therefore work for all of them.
- **Where a card lives.** `card.folder` holds the id of a folder or of a board. Without an id the card is on the shared board.
- **Files.** The extension sends a file to the host in parts of 512 KB, and each part is sealed on its own. Its number and the file's id are authenticated, so parts cannot be swapped. A file leaves the disk when the last card that uses it is erased from the trash. Uploads that were never finished are removed after a day.
- **Showing files.** Pictures, video, sound and PDF are shown. Everything else, HTML and files that only pretend to be a picture included, is kept as plain bytes that can be saved back to the Mac but not opened inside fnq.
- **Undo** changes the screen at once and saves in the same order in the background. Reading, exporting or deleting a board waits for that saving.
- **Speed.** Only what changed is drawn again, and files load when they come into view. A test draws on a board with 1,500 strokes.
- **Limits.** 500 MB for one file, 10,000 points for one stroke. A video that Chromium cannot decode is kept as a file.

## Look

The owner asked for the style of Comet in fnq's dark navy. fnq takes the layout ideas (icon rail, one large input with a mode switch, thin borders, a round light button) and none of Comet's logos, texts or code. There is one theme, and it is dark. The colorful board icon is the only bright spot. `theme/` colors the browser's own tabs and toolbar; their shape can change only in fnq's own build.

## Password vault (stage 3)

Built. The owner asked for the vault; the choices below are the builder's.

- **File.** `vault.fnq` is separate from folders and cards and is locked by default. Records are sealed the same way as cards.
- **Methods as recipients.** Each unlock method has a P-256 key pair. Its slot holds the master key encrypted to the public half (ephemeral ECDH, HKDF-SHA256, XChaCha20-Poly1305). fnq can therefore replace the master key without having every method at hand, in one database transaction. The trusted list of public keys is sealed inside the vault, so editing the readable slots table gains nothing.
- **Several browser profiles** may use the vault at once. Each write first checks that the key is still current.
- **Touch ID.** The private key lives in the Secure Enclave and needs Touch ID or the Mac password for each unlock. A small Swift helper does this. Tried: it works without Apple Developer signing.
- **Recovery code.** 150 random bits plus a checksum. Nothing is written to disk until the code is typed back. A new code replaces the master key. A vault always keeps a recovery code.
- **Locking.** After 5 idle minutes, on sleep, on screen lock, and when the browser closes. Typing counts as use. Every open window then hides its secrets, and text that was not saved is dropped, because keeping it would mean keeping secrets.
- **Filling.** Only on a click, only when scheme, host and port match (`www.` is the one allowed difference), only visible fields of the main page, and never submitted. The native host checks the site, not the page.
- **Copying.** The host copies, marks the text as concealed for clipboard managers, keeps it off other devices and clears it after 45 seconds.
- **Cards.** The security code from the back is not stored.
- **Import.** The person picks a CSV export. Nothing is shortened. Entries without a web address or with a very long note are counted and left out, and fnq then advises checking the file first. fnq offers to delete the file, which holds passwords in plain text.
- **Limits.** A program running as the same user can read what is on screen or in memory while the vault is open. fnq has had no outside audit.

## Vault unlock with a security key (stage 3)

The owner asked for unlocking with a hardware security key. The rest of this section is a proposal.

- **Key slots.** The vault format has them already. A security key becomes one more slot.
- **Hardware slot.** The security key computes a secret with FIDO2 `hmac-secret` over USB. HKDF turns it into the key that wraps the master key. Checking only that the key was touched is not enough, because a touch gives no encryption key. The security key's PIN is required.
- **An addition to Touch ID.** Several security keys can be enrolled, and fnq suggests enrolling two. Hardware-only mode needs a confirmed recovery code first.
- **Leaving a method behind.** Removing a slot protects against later use of that method, not against someone who already copied the old file and can open its slot. Turning on hardware-only mode, or removing a lost key, therefore makes a new master key and encrypts the data again.
- **Folders and the board** already use one random key, kept in the Keychain. It can become a master key with slots later, so their storage format does not need to change now.

Open questions, answered by a trial on a real security key:

- Library: [`ctap-hid-fido2`](https://github.com/gebogebogebo/ctap-hid-fido2) (MIT) and [`authenticator`](https://github.com/mozilla/authenticator-rs) (MPL-2.0, used by Firefox) both contain `hmac-secret` code. Neither has been tried here.
- Whether current macOS lets a program without Apple Developer signing talk to the key over USB. If it does not, hardware unlock depends on signing.

## Local antivirus (stage 4)

The owner asked for a built-in local antivirus. It is built as follows.

- **What it does.** Every finished download is checked on the device. Archives (zip, tar, gz, bz2, xz, 7z), installer packages and disk images are checked inside. A file or a folder can also be picked by hand.
- **Rules.** macOS already keeps Apple's XProtect rules on every Mac and updates them itself. fnq reads those files, so it ships no foreign rule set, needs no rule license and makes no network request. fnq adds a few rules of its own, such as the EICAR test file, a script that asks for the password and takes the keychain, and programs named like documents.
- **What stays local.** Files, names and checksums are never sent anywhere. Recent results live in memory until the browser closes.
- **On a match.** A download moves to the quarantine folder without any permissions, and fnq names the rule. It can be put back or erased. A file that was picked by hand moves only on a click, and one that is merely suspicious never moves. From a picked folder only the harmful file goes, or the app or installer around it, because the rest may be the person's own work.
- **When a check fails.** A file that is too large, encrypted, broken or changing is "not checked", never "clean". The same goes for a scanner that crashed or found too few rules, for an archive whose index does not match its content, and for a file named like an archive that fnq does not recognise. A file that fits several formats is read as each of them. A check that the browser cut short starts again next time, at most three times.
- **Isolation.** `fnq-host` reads files and sends bytes to `fnq-scan`. That program runs under `sandbox-exec` without files, network, Keychain or other programs, and with limits on time, memory, nesting and unpacked size. Disk images are mounted by macOS itself, read-only and hidden.
- **Limits.** This adds to Gatekeeper and XProtect and does not replace them. An extension can check a file only after the download ends, so someone can open it in Finder first. The extension does not run in private windows, so downloads there are not checked. A disk image is mounted without a click, so its file system reaches the system driver before the person opens it. `sandbox-exec` is marked as deprecated by Apple but still works on macOS 15; fnq's own build should use its own sandbox.

| Engine | Gain | Cost |
|---|---|---|
| **[YARA-X](https://github.com/VirusTotal/yara-x) (chosen)** | Rust, BSD-3-Clause, compiles Apple's rules without errors | Adds several minutes to the first build |
| [ClamAV](https://github.com/Cisco-Talos/clamav) | Comes with its own maintained database | GPL-2.0, so a separate program; a large database to download and keep in memory |

Measured on an Apple silicon Mac: 608 rules load in about 0.35 s, and 84,763 files (16.9 GB) of installed programs gave no false alarm. Detection of live malware was not measured, because fnq never runs or stores live malware for tests.

## Ideas taken from Comet

fnq brings over the best parts of Comet. It takes behavior and layout, never code, artwork or text, because Comet is closed source and this repository is public.

- **One field for everything** on the new tab: open tabs, folders, their items, cards, archived tabs, history, addresses and Google. The search over local things never leaves the device. This is why the extension asks for the `history` permission.
- **Tab archive.** Tabs unused for 1, 3, 7 or 30 days close and stay in an encrypted, searchable list. A tab closes only after the host has stored it. Pinned, playing and open tabs stay. It is off by default, because closing tabs on its own would surprise people.
- **Close duplicates** inside one window and one folder, with undo.
- **Peek at link** from the context menu, and a command that returns to the last used tab.
- **Left out:** the assistant, search through Perplexity, voice and background agents of its own. The shape of tabs and of the address bar needs fnq's own build. Ad and cookie banner blocking comes with Helium.

## Logo

Six throws leave one point and are all bent by the same sideways pull, so each ray is a parabola (`x = vt, y = at²/2`). The mark is white on a dark navy to blue gradient. The 16 px icon has thicker rays.
