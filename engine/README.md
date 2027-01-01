# FnQ, the browser

*Fast and Cute FnQ*, in the Dock just **FnQ**, is [Helium](https://github.com/imputnet/helium) with fnq built in. Nothing has to be installed on top.

> Status: ready for Macs with Apple silicon, see [Download](../README.md#download). Linux and Windows are being built, see [Linux](#linux) and [Windows](#windows).

## How it is made

Helium is a set of patches on Chromium, and it gets a new version about twice a week, most of them with security fixes. So FnQ is not a rewritten copy. It is a layer that lies on Helium: small patches and files of its own. For a new version of Helium, `helium.txt` gets another commit, and the layer goes on top again. A patch that no longer fits stops the build.

| Part | What it does |
|---|---|
| `helium.txt` | the commit of `helium-macos` that FnQ is built from |
| `patches/` | our changes to the engine, in the order of `series` |
| `chromium/` | our new files, copied into the source tree |
| `branding/` | the star in every form that the browser needs |
| `prepare.sh` | lays all this on a fresh checkout of `helium-macos` |
| `package.sh` | puts fnq's programs into the finished app, signs and packs it |
| `tools/try-app.mjs` | starts the finished app with empty data and looks at what is ours in it |
| `updates.pub` | the public half of the key that signs updates |
| `publish.sh` | gives a finished build to everybody who has FnQ |
| `tools/finished.mjs` | decides whether a finished build may be given to people as it is |
| `tools/feed.mjs` | keys, signatures and the list from which FnQ learns of a new version |
| `tools/watch.mjs` | looks once a day for a new Helium and has FnQ built on it |
| `tools/try-update.mjs` | lets copies of the finished app update themselves, also with a forged and a broken update |
| `tools/open-pak.py` | makes a copy of the app in which tests see the closed parts of fnq on pages |
| `tools/tree.py` | a small source tree for writing a patch, without a hundred gigabytes of Chromium |

## What is different from Helium

- **Name.** App, menus, settings and translations say FnQ, and internal pages are at `fnq://`. Helium's own tool renames Chromium's texts, and `tools/brand.py` only gives it another name. Where Helium's services, servers or authors are meant, their name stays. Its licenses and credits stay too.
- **Apart from Helium.** Own bundle (`browser.fnq.FnQ`), own folder for profiles, own key in the Keychain. Both browsers can run next to each other.
- **fnq inside.** The `extension/` folder is packed into the browser, as Helium does it with uBlock Origin. The same files lie in the app once more, because the browser looks for the scripts that run on sites on the disk. It keeps its id. The rights that the extension asks for later are there from the start, but it gets no more than its manifest names, and none of the special rights of a built-in part.
- **fnq's programs inside.** They are in `Contents/Helpers`, and the browser looks there first. The data stays where it was, in `~/Library/Application Support/fnq`, so folders, boards, books and passwords are the same as with the extension in Helium. Two small programs, for the calendar and for iCloud Drive, are copied to the data folder, because macOS ties the owner's permission to the exact program.
- **Updates of its own.** Helium's updater (Sparkle) asks our repository and not Helium's server, see below. The switch is on the page "About FnQ".
- **No crash reports.** They stay on the Mac.
- **Google is the first search.** It can be changed in the settings.
- **One folder in the tab strip.** The strip shows the tabs of one folder, and the others wait next to it as small signs with their names. A cross closes a folder, and for a moment it can be brought back.
- **fnq's button stands apart.** It is behind a line at the end of the extensions and says "Tools". A second click closes the panel. If fnq has a question about the tab, such as whether to save a login, the click shows that, and the panel stays. Its name is the title of the action in the manifest. In a narrow window only the icon is left.
- **A splash of a second and a half** when the browser starts.
- **A film instead of the setup page.** New people see fnq's own page (`extension/welcome.html`): six short scenes to play with, and in the last one they move in from another browser. Passwords and cards go straight into fnq's vault. Bookmarks, history and extensions are brought by Helium's setup page, which works for the film in a tab in the background; what is asked and what came of it stand after the `#` of its address (`patches/film.patch`). No other extension may open that address. Helium's services stay off, except that extensions are fetched through its server if somebody chooses to bring them. The setup page itself is still at `fnq://setup`.

## Build

GitHub builds it: a push to a branch `build/*` starts `.github/workflows/fnq-engine.yml`. It takes many hours, in parts of up to six. The files that our patches change are compiled first, so a mistake shows early.

The app has no Apple certificate. macOS asks before its first start.

## Linux

Linux x64 is built from `helium-linux`, which lies on the same Chromium with the same patches of Helium as `helium-macos`. `.github/workflows/fnq-engine-linux.yml` does it, started by a push to `feat/engine-linux` or by hand, and it never publishes anything.

| Part | What it does |
|---|---|
| `helium-linux.txt` | the commit of `helium-linux` that FnQ is built from |
| `linux/patches/` | what only Linux needs, laid over `patches/` |
| `linux/build.sh`, `linux/in-container.sh` | the steps of the build, in Helium's own container |
| `linux/programs.sh`, `linux/package.sh` | fnq's programs, and the `.deb` and the AppImage |
| `linux/try-install.sh` | installs the `.deb` on clean systems |
| `tools/try-patches.sh` | sees in a minute whether all patches still fit |
| `tools/try-restart.mjs` | sees that folders and boards are there after a restart |

`prepare.sh` knows by the checkout which system it is for. The Mac gets exactly the same layer as without all this.

- **Names.** The program, its icon and its `.desktop` file are called `fnq-browser`. The `.deb` puts it into `/opt/fnq-browser`. The profile is in `~/.config/browser.fnq.FnQ`, and the key of the browser's own passwords is called "FnQ Safe Storage", so nothing is shared with Helium or Chromium.
- **fnq's programs** are in `fnq/` next to the browser, with the file that names them. The browser looks there first, before any other place. The files of the extension that it needs on the disk are in `resources/fnq/`.
- **No updates yet.** Nothing updates FnQ on Linux, and the settings say so.
- **Ubuntu since 23.10** lets only programs that it knows shut pages in. The `.deb` brings the rule for that. The AppImage asks once for the password to add it.
- It needs glibc 2.35 or newer: Ubuntu 22.04, Debian 12.

What nobody has tried on a real computer is listed in [the plan](../docs/design/plans/2026-12-31-engine-linux.md).

## Windows

Windows x64 is built from `helium-windows` in the same way. `.github/workflows/fnq-engine-windows.yml` does it, started by a push to `feat/engine-windows` or by hand, and it never publishes anything.

| Part | What it does |
|---|---|
| `helium-windows.txt` | the commit of `helium-windows` that FnQ is built from |
| `windows/patches/` | what only Windows needs, laid over `patches/` |
| `windows/steps.py`, `windows/runner.ps1` | the steps of the build, and what one of GitHub's computers needs for them |
| `windows/programs.sh`, `windows/package.sh` | fnq's programs, and the installer and the zip |
| `windows/installer.nsi` | the window that installs FnQ |
| `windows/stand-in.sh` | a released Helium in place of the browser, to try the packing in minutes |
| `windows/try-install.ps1` | installs and removes it, and sees that only the person's data stays |

- **Names.** The program is `FnQ.exe`. Everything is in `%LOCALAPPDATA%\FnQ Browser`, the profile in `User Data` there, and the registry has names of its own, so nothing is shared with Helium or Chromium.
- **fnq's programs** are in `fnq\` next to `chrome.dll`, in the folder of the version, with the file that names them. fnq's data is in `%LOCALAPPDATA%\fnq` and stays when the browser is removed.
- **No updates yet.** Nothing updates FnQ on Windows, and the settings say so.
- **Not signed.** SmartScreen warns before the first start.

What nobody has tried on a real computer is listed in [the plan](../docs/design/plans/2027-01-01-engine-windows.md).

## Updates

A copy of FnQ looks at every start and once a day at `appcast-mac-arm64.xml` in our release `updates`. If there is a newer version, it downloads the image, checks its signature (Ed25519) and offers a restart. GitHub sees the address on the network, as with every download, and nothing else is sent.

- **`stable` is what people have.** Only builds of `stable` and `engine/*` can be published, and only if they contain all of `stable`.
- **A new version of fnq:** push it to `build/*`, and try the app that comes out. Then move `stable` to it and start the workflow "Give a finished FnQ to people" on `stable` with the number of that run. People get the very file that was tried. After the build only texts, tests and the tools for publishing may change on `stable`, or the workflow refuses. Text for people lies in `docs/releases/browser/<version>.md`.
- **Without a trial by hand:** start the workflow "FnQ, the browser" on `stable` with `publish`. It builds everything anew.
- **If GitHub refuses to make the release** because the commit has other workflows than `main`, push the tag `mac-<version>` to the built commit first and start it again.
- **A new Helium:** `.github/workflows/engine-watch.yml` makes a branch `engine/<version>-<stable>` once a day if there is one, has it built, tried and published, and then `stable` moves. After four failures the run itself fails, and GitHub writes a mail. A fix goes to `stable`, and the next day there is a new try.
- **All these workflows must also be on `main`.** GitHub does not start them by the clock or by hand otherwise. After 60 days without any commit GitHub stops the clock.
- **The key.** `node engine/tools/feed.mjs new-key <file>` makes it once. The public half goes to `updates.pub`. The secret half goes to GitHub as `FNQ_UPDATE_SECRET` in the environment `updates`, open to `stable` and `engine/*` only, and a copy stays in a safe place. If it is lost, no copy of FnQ can be updated any more. If somebody else gets it, they can sign updates.
- **The number.** The last part of a version is the number of the run at GitHub, so it always grows, and the list never goes back.
- Without an Apple certificate macOS takes every version for a new program and can ask again for the Keychain, the camera and the like.

## Test

The usual tests also run on the fnq that is built in: `FNQ_INSIDE=1 FNQ_CHROMIUM=<app>/Contents/MacOS/FnQ`. The app must be a copy with programs built for tests (`fnq-host bundle`), or it would use the real data. Tests that change a file of the extension need `tools/open-pak.py`, or do not suit.

## Next

One at a time, each as a patch of its own: four or five tabs in one window, and videos that stay on top without a visit to the settings.
