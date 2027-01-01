# FnQ for Android

A private browser with fnq's folders and boards, on the engine of Firefox (GeckoView). It needs Android 8 or later on a phone with a 64-bit chip.

**State: an early build for trying.** It has been tried only in an emulator at GitHub, never on a real phone.

## Where things are

| Folder | Holds |
|---|---|
| `logic/` | what needs no phone: addresses, tabs, history, sealed files, the questions to the core, the icons, the sky, who may speak to the core, the exchange with the computer, reading a code out of a picture |
| `madeup/` | a made-up core, for quick tests of the questions to the core without a phone |
| `app/` | the engine and the screens. `src/pages` makes a built-in extension for the engine out of `mobile/pages`, the computer's board |
| `../core`, `../../crates/fnq-phone` | the real core in Rust, and how it gets to Kotlin |
| `tools/` | fetch the pinned tools, check them, run them |

`PLAN.md` says what was decided and why.

## With the computer

"Connect to the computer" exchanges folders, bookmarks, boards and cards with fnq on a computer in the same Wi-Fi, through `pair` and `exchange` of `../../crates/fnq-phone`. The app reads the code from the computer's screen with the camera, or takes it as text. Then it exchanges when the person asks, and by itself when the app is opened: at most every 10 minutes, only in a Wi-Fi or on a cable, and without a word if the computer does not answer.

**Nobody from outside has checked the protection of this connection**, neither `snow` (the Noise protocol) nor what fnq builds on it. The app says so on its screen.

- The code is a secret. It is hidden in its field, never written down or logged, and taken off the clipboard after it was pasted. Pictures of the camera are searched in memory and thrown away.
- The camera is asked for when "Scan the code" is pressed, and the app works without one.
- The exchange lives as long as the app does. If Android stops the app in the background, the connection breaks, nothing is half done, and the next exchange goes on.
- An undo is only for the phone. After it nothing begins by itself until "Exchange now" is pressed.

## Building

Everything is built at GitHub by `.github/workflows/phone-android.yml`, on every push to `feat/phone-android`. On a Linux computer with JDK 21, Node 22 or later, the Android SDK (`ANDROID_HOME`), its NDK (`ANDROID_NDK_HOME`) and Rust 1.96.0 with the targets `aarch64-linux-android` and `x86_64-linux-android`:

```bash
tools/platform.sh
../core/build-android.sh
tools/gradle.sh :logic:test :madeup:test
tools/gradle.sh :app:assembleArm64Debug
tools/look-at-apk.sh app/build/outputs/apk/arm64/debug/app-arm64-debug.apk
```

The tests in an emulator need KVM:

```bash
tools/gradle.sh :app:assembleX64Debug :app:assembleX64DebugAndroidTest
mkdir -p out/x64 && cp $(find app/build/outputs/apk -path '*x64*' -name '*.apk') out/x64/
tools/emulator.sh 36
tools/tests.sh out/x64 out/seen TasksTest SitesTest "PicturesTest words=ru"
```

`ComputerTest`, `AccessTest` and `PicturesTest` also need a made-up computer beside the emulator, which reaches it as `10.0.2.2`:

```bash
cargo run -p fnq-phone --example desk_android &
```

It prints a code that can be pasted into the app by hand. `ScanTest` needs an emulator with a camera: `FNQ_CAMERA=yes tools/emulator.sh 36` hangs `tools/camera/code.png` up in front of it.

Gradle, the Android platform, the emulator, uBlock Origin and every library are pinned by version and checksum. For the libraries the list is `gradle/verification-metadata.xml`. To change a library: change `gradle/libs.versions.toml`, delete that file and push. The build then fails on purpose, makes a new list, and compares it with the checksums that the sources publish. Look at the comparison before you commit the list.

The app is signed with a debug key that every build makes anew. So a new build does not install over an older one: remove the older one first, and with it everything that it kept.

