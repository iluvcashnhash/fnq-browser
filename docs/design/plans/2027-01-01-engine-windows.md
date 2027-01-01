# FnQ for Windows: the browser

Step 3 of "Linux and Windows" in [the releases](../specs/2026-12-27-releases-design.md), made the same way as [Linux](2026-12-31-engine-linux.md). fnq's programs came first, see [their design](../specs/2026-12-27-programs-on-three-systems-design.md).

## Goal

An installer and a zip for Windows x64 that a person can try: the browser with fnq inside, its name and its star, and folders and boards that survive a restart.

## Versions

`helium-windows` is at the same commit of Helium as `helium-macos` and `helium-linux`: Helium 0.23.4.1 on Chromium 159.0.8154.112. So Windows is not behind, and all patches of fnq fit as they are. The first job of the workflow compares this at every run and warns if Windows falls behind: an older Chromium has known holes and is not something to give to people.

To move to a newer Helium, change the commit in `engine/helium-windows.txt`, together with `helium.txt` and `helium-linux.txt`.

## How

1. **The same layer, and a second list of patches.** Nothing of the Mac's patches is left out, and `engine/windows/patches` comes on top:
   - `windows-name-and-folders.patch`: the program `FnQ.exe`, the folder `%LOCALAPPDATA%\FnQ Browser`, its own names in the registry, its own id for the taskbar, and its own numbers for the parts that Windows starts.
   - `windows-fnq-program.patch`: the browser finds the program in `fnq\` next to `chrome.dll`, before it looks into the registry.
   - `windows-remove.patch`: removing FnQ also removes its entry for PDF files, which Chromium leaves behind.
   - `windows-updates.patch`: the settings and the setup page say that nothing updates FnQ here, and the switch for the parts of the browser is back.
2. **Helium's steps.** `engine/windows/steps.py` calls the functions of Helium's own scripts. Visual Studio comes with GitHub's computers, and the SDK from Microsoft, pinned by its checksum.
3. **The build in parts.** GitHub's free computers have four processors and six hours. Each part stops by itself and hands its folder to the next one, up to ten times. The archive keeps exact times, and the next part checks that it did, or it would begin anew.
4. **Cheap things first.** Before the long build: the patches on a small tree, fnq's programs, and the packing with a released Helium in place of the browser, which is installed and removed on a clean Windows. Next to the first part, the program that installs the browser is built alone, and the same is tried with the names of FnQ.
5. **Trying it.** The finished installer runs on a clean Windows. The browser starts from there with pages shut in, is removed, and the person's data must still be there and nothing else. A copy with programs for tests goes through `try-app.mjs`, a restart, and the tests of folders, boards, shelves and kept windows.

## Decisions

- **The program is called `FnQ.exe`**, and not `chrome.exe` as in Helium. Chromium's own way to remove a browser deletes what Windows knows of every program with that name, so removing FnQ would also have hurt Helium and Chrome.
- **The folder is `FnQ Browser`** and not `FnQ`. fnq keeps folders, boards and the vault in `%LOCALAPPDATA%\fnq`, and for Windows both names are the same.
- **Chromium's `setup.exe` installs and removes.** It knows the registry, the shortcuts and how to replace a browser that is open. `engine/windows/installer.nsi` is only the window around it, in English and Russian.
- **Only for one person, without an administrator.** Installing for everybody needs services of its own that run with all rights, and nobody has tried them.
- **fnq lies in the folder of the version**, so it comes and goes with the browser. Its data stays, also if the browser is removed with its profile.
- **No files for looking into crashes** (`symbol_level=0`). Crash reports go to nobody, and without them the last step needs less memory.
- **The zip** has the same files. It is not portable: the profile is in the same place as for the installed browser.

## How long it takes

Helium builds the same in 37 minutes on 64 processors. GitHub's free computers have four, and by the first steps each of them is about one and a half times slower. That makes 10 to 15 hours of compiling, so three to five parts of the ten that there are. What could still stop it is the last step, which puts `chrome.dll` together and wants more memory than the 16 GB there; `runner.ps1` adds 16 GB on the disk for that.

Everything before takes about an hour and a half more: the source 13 minutes, the packing of another browser 7, and the program that installs FnQ a little over an hour, next to the first part.

## Not signed

Nothing has a certificate. SmartScreen will say "Windows protected your PC" and hide the way on behind "More info". An antivirus may complain too, and a computer of a company may refuse. A certificate costs money and needs a person or a company behind it. `sha256.txt` lies next to the files.

## What nobody has tried on a real computer

GitHub's computers have no person, so these have never been seen working:

- **A window of FnQ on Windows**: the strip with folders, the splash, the button "Tools", the film for new people, with several screens, with other scales than 100 %, with Windows' own title bar, in the light and the dark look.
- **The graphics card**: NVIDIA, AMD, Intel, and decoding of films by them.
- **SmartScreen, Defender and other antivirus programs** with files that nobody has signed, and a computer of a company with AppLocker.
- **Windows 10 and Windows 11.** GitHub has only Windows Server 2025.
- **The installer with a person**: its pages in both languages, the shortcut on the desktop and in the taskbar, FnQ as the default browser, and the question for the profile when it is removed.
- **A new version over an old one**, above all while the browser is open. Only the same version over itself was tried, with the browser closed.
- **The icon and the name** in the taskbar, in the start menu and in the list of programs, and grouping of windows there.
- **fnq in a real desktop**: the windows for choosing files, opening files and programs from folders, the vault after Win+L, the clipboard history. The [list of the programs](../specs/2026-12-27-programs-on-three-systems-design.md#what-nobody-has-tried-on-a-real-computer) still holds.
- **Moving in from another browser**, above all from Chrome, which ties its passwords to its own program.
- **Films with protection.** Helium has its program signed for them, and FnQ is not.
- **Sound, camera, microphone, sharing the screen, printing, touch, and input methods** such as Chinese.
- Helium and FnQ next to each other for a longer time.

## Left out

- **Updates by themselves.** The design wants them before the first release: WinSparkle is in Helium's source and checks the same kind of key as on the Mac. Only the part for an installation for everybody also asks for a certificate, and FnQ has no such installation. The list of versions for Windows, and trying all of it, are still to do.
- A certificate, an installation for everybody on a computer, Windows on ARM, the Microsoft Store and winget.
- `engine-watch.yml` does not look for a new `helium-windows` yet.
- Everything that fnq's first previews on Windows do not have: reading aloud, the antivirus, translation, the calendar, the player.
