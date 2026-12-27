# Releases of FnQ for macOS, Linux and Windows

Approved by the owner on 2026-12-27: each system comes out when it is ready, the Mac first. Everything is built and released at GitHub.

## Why

FnQ works on the Mac, and nobody can download it yet. On Linux and Windows there is no FnQ at all.

## What people get

| System | Computers | Form | Updates |
|---|---|---|---|
| macOS 13 or later | Apple silicon | image (`.dmg`) | by itself |
| Windows | x64 | installer, marked as a preview | by itself |
| Linux | x64 | AppImage and `.deb`, marked as a preview | says that there is a new version |

The first previews for Linux and Windows have the browser, folders, boards, books and the vault. Reading aloud, the antivirus, translation and the calendar come later.

## Rules

- People get exactly the file that was tested and that a person has tried. It is not built once more for the release.
- Nothing comes out without the owner's yes. The one exception was approved on 2026-12-26: a new Helium under an unchanged `stable`, if all tests pass.
- A system comes out only if folders, boards and the vault work on it. A browser that forgets them is not released.
- Before the first preview for Linux or Windows a person tries it on such a computer.

## Not now

Macs with Intel, Windows and Linux on ARM, app stores, certificates of Apple and Microsoft.

## Approaches

1. **Each system when it is ready, the Mac first.** *Chosen.* People on Macs do not wait.
2. All three on one day. The finished Mac version would wait for two that have to be written.
3. Linux and Windows at once without fnq's programs. Folders and boards would not be kept, so it would be FnQ by name only.

## The Mac

Today only a build of `stable` itself can be published, so after the trial build the same thing would be built for another half day and come out untried. Instead a new workflow takes a finished build by its number and gives it to people. It refuses a build that failed, that comes from elsewhere, or that differs from `stable` in anything that lies in the app.

## Linux and Windows

One project each for the browser, and one before them for fnq's programs.

1. **fnq's programs** (`crates/`). What belongs to one system goes behind one door each: where the key of the data is kept, how a program is shut in while it reads foreign files, how files and apps are opened, how the browser finds the programs. The Mac keeps its behaviour. GitHub runs the tests on all three systems at every change.
2. **Linux.** Our layer on `helium-linux`, built in parts as on the Mac.
3. **Windows.** Our layer on `helium-windows`, with WinSparkle and the key that signs updates on the Mac.

Each of them gets its own plan. To be settled there by the builder: the store of the key (the Secret Service on Linux, DPAPI on Windows), and what stands in for Touch ID.
