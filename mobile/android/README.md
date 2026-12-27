# FnQ for Android

A private browser with fnq's folders and boards, on the engine of Firefox (GeckoView). It needs Android 8 or later on a phone with a 64-bit chip.

**State: an early build for trying.** It has been tried only in an emulator at GitHub, never on a real phone.

## Where things are

| Folder | Holds |
|---|---|
| `logic/` | what needs no phone: addresses, tabs, history, sealed files, the questions to the core, the icons, the sky, who may speak to the core |
| `madeup/` | a made-up core that keeps everything in one sealed file. The real one, `crates/fnq-core`, takes its place |
| `app/` | the engine, the screens, and `assets/pages`, the built-in extension with fnq's own board page |
| `tools/` | fetch the pinned tools, check them, run them |

`PLAN.md` says what was decided and why.

## Building

Everything is built at GitHub by `.github/workflows/phone-android.yml`, on every push to `feat/phone-android`. On a Linux computer with JDK 21 and the Android SDK (`ANDROID_HOME`):

```bash
tools/platform.sh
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

Gradle, the Android platform, the emulator, uBlock Origin and every library are pinned by version and checksum. For the libraries the list is `gradle/verification-metadata.xml`. To change a library: change `gradle/libs.versions.toml`, delete that file and push. The build then fails on purpose, makes a new list, and compares it with the checksums that the sources publish. Look at the comparison before you commit the list.

The app is signed with a debug key that every build makes anew. So a new build does not install over an older one: remove the older one first, and with it everything that it kept.

