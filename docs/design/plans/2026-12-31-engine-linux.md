# FnQ for Linux: the browser

Step 2 of "Linux and Windows" in [the releases](../specs/2026-12-27-releases-design.md). fnq's programs came first, see [their design](../specs/2026-12-27-programs-on-three-systems-design.md).

## Goal

A `.deb` and an AppImage for Linux x64 that a person can try: the browser with fnq inside, its name and its star, and folders and boards that survive a restart.

## How

1. **The same layer, and a second list of patches.** All patches for the Mac also fit `helium-linux`, because both build the same Chromium with the same patches of Helium. What concerns the updater and the Keychain lies in files or conditions that Linux does not compile. So nothing is left out, and `engine/linux/patches` comes on top:
   - `linux-name-and-folders.patch`: the program `fnq-browser`, its `.desktop` file, icon, profile folder and key. It cannot be called `fnq`, because `fnq/` next to it is the folder with fnq's programs.
   - `linux-fnq-program.patch`: the browser finds the program in `fnq/` next to it, before it looks anywhere else.
   - `linux-updates.patch`: the settings say that nothing updates FnQ here, and the switch for the parts of the browser is back.
2. **Helium's container and Helium's steps.** `engine/linux/build.sh` calls the functions of `helium-linux/scripts/shared.sh`. The container is made once in a run and used by every part.
3. **The build in parts.** GitHub's free computers have four processors and six hours. Each part stops by itself and hands its folder to the next one, up to ten times. The archive keeps exact times, or the next part would begin anew.
4. **Cheap things first.** Before the long build: the patches on a small tree, the packing with an empty browser and its installation on Ubuntu 22.04, Debian 12 and Ubuntu 24.04, `gn gen`, and then the files that fnq changes.
5. **Trying it.** The finished packages are installed on the same clean systems and show a page. On Ubuntu 24.04 the browser starts with pages shut in. A copy with programs for tests goes through `try-app.mjs`, a restart, and the tests of folders, boards, shelves and kept windows.

## Decisions

- **Packed by our own script** and not by Helium's, which is full of its name and needs two more tools. An AppImage is a small program with a file system behind it, so `mksquashfs` and one download, pinned by its checksum, are enough.
- **fnq's programs are built on Ubuntu 22.04**, so that they start on systems with glibc 2.35 or newer. The packing refuses anything newer.
- **No `chromedriver`** in the packages. Helium brings it, but nobody needs it to browse.
- **A profile for AppArmor**, as Helium does it. Without it the browser does not start on Ubuntu since 23.10.
- **No signature on the packages.** `sha256.txt` lies next to them.

## What nobody has tried on a real computer

GitHub's computers have no screen and no person, so these have never been seen working:

- **A window of FnQ on Linux at all**: the strip with folders, the splash, the button "Tools", the film for new people, on X11 and on Wayland, with GNOME, KDE and others, with fractional scaling and with the system's own title bar.
- **The graphics card**: NVIDIA, AMD, Intel, and decoding of films by them.
- **The icon and the name** in the dock, in the menu of programs and in the list of windows, and FnQ as the default browser.
- **The browser's own key** in GNOME Keyring and in KWallet under its new name.
- **fnq in a real desktop**: the windows for choosing files, opening files and programs from folders, the vault after the lock of the screen, the clipboard under Wayland. The [list of the programs](../specs/2026-12-27-programs-on-three-systems-design.md#what-nobody-has-tried-on-a-real-computer) still holds.
- **The AppImage as a person opens it**: at GitHub it is unpacked first, and never mounted by FUSE. The question for the password that adds the rule for AppArmor has never been answered by a person, and neither has the case that the AppImage is moved afterwards.
- **Moving in from another browser** on Linux, also from Flatpak and Snap.
- **Other systems** than Ubuntu 22.04 and 24.04 and Debian 12: Fedora, Arch, openSUSE, and systems where unprivileged user namespaces are off.
- **An upgrade** from one `.deb` to the next while the browser is open.
- **Sound, camera, microphone, sharing the screen, printing, and input methods** such as Chinese.
- Helium and FnQ next to each other for a longer time.

## Left out

- A repository for `apt`, and a notice that there is a new version. The design wants the notice before the first release.
- Linux on ARM, `.rpm`, Flatpak and Snap.
- `engine-watch.yml` does not look for a new `helium-linux` yet. `helium-linux.txt` has to move together with `helium.txt`, or the shared patches could fit one and not the other.
- Everything that fnq's first previews on Linux do not have: reading aloud, the antivirus, translation, the calendar, the player.
