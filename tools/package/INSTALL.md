# Installing fnq

fnq is an early preview. It works on top of [Helium](https://github.com/imputnet/helium-macos/releases), which you install first. You need macOS 13 or later and a Mac with Apple silicon.

1. Move this folder to a place where it can stay, for example your home folder. Helium loads fnq from here each time, so do not delete it later.
2. The programs have no Apple certificate, and macOS blocks them at first. If you trust this package, open Terminal, type `cd ` with a space, drop this folder on the window, press Enter and run:

   ```sh
   xattr -dr com.apple.quarantine .
   ./fnq-host install
   ```

3. Open `chrome://extensions` in Helium and turn on developer mode. Choose **Load unpacked** and pick the `extension` folder. Do the same with the `theme` folder if you want the dark navy colors.
4. Restart Helium.

**Your data.** Folders, boards, books and archived tabs are encrypted with a key in the macOS Keychain. Without that key nobody can recover them, so export your boards from time to time. For the password vault, write the recovery code down on paper.

**Reading aloud** is optional and downloads 3.3 GB of voices when you first use it.

**Updating.** Run the two commands above in the folder of the new version. Then replace the contents of the old `extension` folder with the new ones and restart Helium. Do not go back to an older version: it may not know newer data.

**Removing.** Run `./fnq-host uninstall` and remove fnq at `chrome://extensions`. Your data stays in `~/Library/Application Support/fnq`.

fnq is free software under the GPL-3.0, see `LICENSE`. The source code is at https://github.com/iluvcashnhash/fnq-browser. `THIRD-PARTY.txt` lists the work of others in the programs.
