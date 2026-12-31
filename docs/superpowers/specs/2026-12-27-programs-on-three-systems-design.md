# fnq's programs on Linux and Windows

Step 1 of "Linux and Windows" in [the releases](2026-12-27-releases-design.md). The owner chose the points marked with *(owner)* on 2026-12-27.

## Why

Folders, boards, books and passwords are kept by Rust programs that only know macOS. A browser that forgets them is not released, so they come before the browsers for Linux and Windows.

## What people get in the first previews

Linux x64 and Windows x64: folders, boards, books, the vault, and backups to a folder or a disk *(owner)*. Whatever lives in the extension and in `fnq-core` alone comes along: tasks, stickers, statistics, flashcards, tables, watched pages.

**Not there, and not offered:** reading aloud, the antivirus, translation, the calendar, iCloud and Google Drive, the player, cleaning of uploads, HEIC, the agents and cards made by them, taking passwords straight out of other browsers (a file with them can be imported).

## Rules

- The Mac behaves as before. Its code moves behind the doors unchanged.
- A key is never kept unprotected, and foreign files are never read by a program that is not shut in. If the system cannot do it, fnq refuses and says why.
- Data that one system writes, the others and older versions read. No new kinds of records.
- Tests never touch real data, keys or the clipboard of the person who runs them.

## Approaches

1. **One door for each thing that belongs to a system**, with one file per system behind it. *Chosen.* The rest of the code knows no system.
2. `cfg` at every place that differs. Less to move, but nobody could say any more what a system needs, and a missing case would show up as a fault instead of a refusal.
3. Separate programs for Linux and Windows. Three versions of the same logic would drift apart, and they share one format of data.

## The doors

| Door | macOS | Linux | Windows |
|---|---|---|---|
| Key of the data | Keychain | Secret Service (GNOME Keyring, KWallet, KeePassXC) | sealed with DPAPI for this user, in a file next to the data |
| Shutting in a reader of foreign files | `sandbox-exec` | the program gives up its rights before it reads the first byte (seccomp) | AppContainer without any capability, in a job of its own |
| Limit of memory | watched | watched, and a hard limit | hard limit of the job |
| Data folder | `~/Library/Application Support/fnq` | `$XDG_DATA_HOME/fnq` or `~/.local/share/fnq` | `%LOCALAPPDATA%\fnq` |
| Picking | AppleScript | the desktop's own window (portal) | the window of Windows |
| Opening files | `open` | `xdg-open`; programs by `gio launch` | `ShellExecute` |
| Clipboard | hidden from clipboard managers, cleared after 45 s | the same | the same, and kept out of the history and the cloud |
| Leaving the computer | lock and sleep | lock and sleep (logind, screen saver) | lock |
| Where the browser finds the programs | `Contents/Helpers`, `Contents/Resources/fnq` | `fnq/` next to the browser | `fnq\` next to the browser |

**Linux without a Secret Service** (small window managers): `keychain_missing`, with the advice to install GNOME Keyring or KWallet. No file with an open key.

**Shutting in on Linux.** The filter knows a short list of calls: read and write what is open, memory, threads, time, random numbers, ending. Everything else fails: opening files, sockets, starting programs, looking at other processes. It is set before standard input is read; if it cannot be set, the program ends with a code of its own and nothing is read. It needs no rights and no other program, unlike bubblewrap, which Ubuntu 24.04 blocks for programs that it does not know.

**Shutting in on Windows.** The host starts the program in an AppContainer. It sees no files of the person, no network and no other programs, may not start any, and ends together with the host. If any part of this fails, the program is not started.

Both are proved by a program that tries to get out: it must fail to read a file, connect, and start another program, and it must be able to do all three when it is not shut in.

**What is weaker than on the Mac, and said so in the README:** any program that the person starts can ask the Secret Service or DPAPI for the key. macOS asks the person first. The vault does not depend on that key alone.

## The vault

Instead of Touch ID a **password of the person's choice** *(owner)*, on both systems. The recovery code stays the way that always works.

- The password goes through Argon2id (64 MiB, 3 rounds) together with a secret of this computer from the key store. A copied vault, also one from a backup, cannot be opened by guessing passwords; it needs the code.
- Weak passwords are refused by the rule that already marks weak ones in the list.
- In the file it is an unlock slot like that of the Secure Enclave: "a private key that only this computer can use", with a blob that begins with `fnq password 1`. Older versions and Macs already treat such a slot from another computer in the right way: it does not open there, the code does, and turning on Touch ID replaces it.
- New requests `vault_set_password` and `vault_unlock_password`. `vault_status` tells `password: true` if there is one, and `way: "touch" | "password"` for what this computer can do.
- Windows Hello can come later, when somebody can try it on a real computer.

## How the pages know

`extension/lib/system.js` answers one question, `has(name)`, from the system that the browser reports. Pages do not draw what is missing: no greyed buttons. The host answers `not_here` to such a request, should one come from somewhere (a film in a folder of a backup from a Mac).

## How the browser finds the programs

`fnq-host bundle <folder>` puts them there: on macOS into the app as today, otherwise into `<folder>/fnq/`, with `browser.fnq.host.json` that names `fnq-host` beside it. On Windows Chromium takes a path relative to that file. On Linux the next project extends `engine/patches/fnq-program.patch`, as for the Mac. `fnq-host install` registers the programs with another browser: a file on Linux, a key under `HKEY_CURRENT_USER` on Windows.

## Proof

A workflow of its own, on Linux and Windows at every change: tests of all programs in the list above; the key in a real GNOME Keyring and in real DPAPI; the attempts to get out; and the browser tests for folders, boards, books, the vault and backups in Chromium. The Mac runs everything as before.

## Left to the builder

Names of files and codes, the exact list of calls, versions of libraries (none younger than two weeks except for security fixes, checked before use).

## What nobody has tried on a real computer
GitHub's machines have no person at them, so these have never been seen working:
- **The windows for choosing** files and folders: the portal on Linux (GNOME, KDE, wlroots), the system's window on Windows.
- **Opening** a site, file or program from a folder in the person's own apps.
- **A real screen lock and real sleep** closing the vault. On Linux only a made-up signal of GNOME's screen saver was tried; KDE and
  the signals of `logind` not. On Windows fnq looks once a second whether the screen is locked; nobody has locked one.
- **KWallet and KeePassXC** as the store of keys. Only GNOME Keyring was tried. The question of a closed keyring for its password
  has never been answered by a person.
- **The clipboard under Wayland**, and whether Klipper and the clipboard history of Windows really leave passwords out.
- **Another Linux** than Ubuntu 24.04: an older kernel, musl, a Flatpak or Snap browser (a Snap cannot start programs outside itself).
- **Windows 10**, Windows on ARM, a computer of a company with AppLocker, and what Defender and SmartScreen say about unsigned
  programs.
- **FnQ or Helium itself.** Everything ran in Playwright's Chromium with the extension loaded from a folder.
- **A backup carried from a Mac to one of these systems and back.** The format is the same and tested, the trip was not made.
- How big books behave, and the look of the pages with the fonts of these systems on a real screen.

## Known limits
- The key is protected less than on a Mac: any program that runs as the person can ask the Secret Service or DPAPI for it. The vault
  is not opened by that key; its password goes through Argon2id (64 MiB, 3 rounds).
- An older fnq on a Mac that gets a vault with a password takes that password for Touch ID, which fails there; the recovery code opens it.
- Fonts, icons and installers for the two systems belong to the next step.
