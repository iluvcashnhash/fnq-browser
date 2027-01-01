# FnQ for Android (A1): plan

> **For agentic workers:** carried out in one session with superpowers:executing-plans, test first. Steps use checkboxes.

**Goal:** a private browser with FnQ's folders and boards on Android, built and tried at GitHub only.

**Architecture:** two Gradle modules. `:logic` is plain Kotlin without Android: what the core is asked, tabs, history, addresses, icons, the sky. `:app` is Compose around GeckoView. fnq's own page (the board) lives in a built-in extension and reaches the core through one door, `Bridge`, which checks who asks.

**Tech stack:** Kotlin, Compose, GeckoView 162.0.20261218144139, uBlock Origin 1.78.2, Gradle 9.9.4, Android plugin 9.5.3.

**Spec:** `docs/design/specs/2026-12-27-phones-design.md`, plan `docs/design/plans/2026-12-27-phones.md` (piece A1), screens `docs/mockups/phone.html`. This file lies here because the piece may change only `mobile/android/` and its workflow.

## Global constraints

- Application id `browser.fnq.FnQ`, name FnQ, `minSdk 26`, `targetSdk 36`, 16 KB pages. Debug signing only, and no lasting key.
- Only `mobile/android/` and `.github/workflows/phone-android.yml` are changed. Nothing runs on the Mac except reading.
- Everything from the network is pinned by version and checksum: Gradle, every library (`gradle/verification-metadata.xml`), uBlock Origin, emulator and system images.
- The app speaks only to sites that the person opens and to Google for a search. No telemetry, reports, account, or preloading.
- Private tabs write nothing. History and open tabs are sealed. `allowBackup` is off.
- Nothing is asked at the first start. Targets are at least 48 dp. Russian and English.
- Tests use made-up data and no outside network: the emulator's engine is sent through a proxy inside the test, which plays all sites and writes down every address that the engine asks for.

## Review focus

1. A site tries to reach the board's page or the core: frames, scripts, navigation, messages. It gets nothing, and the core is not asked. (Task 6)
2. The key is gone or cannot be opened while data exists: an error with a way to try again, never new empty data over the old. (Task 3)
3. The system kills the app or the engine's process while tabs are open: tabs are there again, private ones are not. (Task 5)
4. An address from another app is not a web address (`file:`, `javascript:`, `moz-extension:`, `intent:`): not opened. (Tasks 2, 5)
5. The core answers an error or cannot be opened: the screen says so and what was typed stays. (Tasks 4, 7)

## Files

| File | Holds |
|---|---|
| `tools/gradle.sh`, `tools/ublock.sh`, `tools/emulator.sh` | get the pinned tools, check them, run them |
| `logic/…/Core.kt`, `Fnq.kt`, `Model.kt` | the door to the core and the typed questions to it |
| `logic/…/Address.kt`, `Shared.kt` | what a typed or received text means |
| `logic/…/Tabs.kt`, `History.kt`, `Sealed.kt` | open tabs, visits, sealed files |
| `logic/…/Icons.kt`, `Sky.kt`, `Blocked.kt` | `ui.svg`, the stars, the count |
| `madeup/…/MadeUpCore.kt` | the made-up answerer |
| `app/…/engine/` | `Engine` (runtime, blocker, quiet settings), `Page` (one live tab), `Bridge`, `Downloads`, `Prompts` |
| `app/…/data/` | `StorageKey`, `Store` (core, history, tabs) |
| `app/…/ui/` | one file for each screen, `Theme`, `Bar`, `Parts` |
| `app/src/main/assets/pages/` | the built-in extension with the board's page |
| `app/src/androidTest/` | `TestWeb` (the proxy), the tasks of the design, pictures |

## Tasks

### 1. A build that can be trusted
- [ ] `tools/gradle.sh <args>`: Gradle 9.9.4, sha256 `b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b`.
- [ ] `verification-metadata.xml` made at GitHub, compared with the checksums that the sources publish, then kept in git. A build with an unknown library fails.
- [ ] `tools/ublock.sh`: 1.78.2, sha256 `8e2ab7a5…8d10fe`, and one change of a default, `autoUpdate: false`. It fails if that line is not there exactly once.
- [ ] Workflow with three jobs side by side after the build: logic, APKs, emulator. The APK job checks alignment to 16 KB and writes down sizes.

### 2. Logic without a phone
**Produces:** `Address.of(text): Go` (`Open(url)` or `Search(url)`), `Address.fromOutside(uri): String?`, `Address.shown(url): String`; `Shared.of(subject, text): Shared`; `Tabs` with `open, close, undo, select, move, inFolder(folder), next(folder, by)`; `Sealed(file, key).read()/write(bytes)`; `History.visit/find/forget`; `Icons.of(svg): Map<String, List<Shape>>`; `Sky.stars(time, place, width, height)`.
- [ ] Tests first for each. Among them: `Address.fromOutside("javascript:1") == null`; `яндекс.рф` opens and `яндекс погода` searches; a tab closed by mistake comes back to its place; a private tab never appears in what `Tabs.keep()` writes; a sealed file with one changed byte is refused; Sirius stands where `sky/objects.js` puts it, within half a degree.

### 3. The key
**Produces:** `StorageKey.open(): ByteArray`, `KeyLost`.
- [ ] Tests in the emulator: the key is the same after a new start; the file on the disk does not contain it; data without a key throws `KeyLost` and changes nothing.

### 4. The core
**Consumes:** `ask(request: String): String` of the plan. **Produces:** `interface Core { fun ask(request: String): String }`, `Fnq` with `folders, boards, cards, shelf, home, addSite, addMark, note, …`, `CoreError(code)`.
- [ ] Tests against `MadeUpCore`, which refuses what the real core refuses: unknown fields, a wrong `rev`, addresses that are not `http(s)`. The same tests run against the real core when it is there.

### 5. The browser
- [ ] `Engine`: strict protection, cookies kept apart by site, `contextId` = `fnq-<folder>`, HTTPS first, quiet settings.
- [ ] Tests in the emulator: after the start and a minute of rest the proxy has seen no address outside the page; two folders have different cookies; a private tab's cookie and address are nowhere in the app's files after it closes; the count equals the number of requests that the page made and the proxy did not see.
- [ ] Measured: memory with each way of isolating sites, written into the README.

### 6. The bridge
**Produces:** `Bridge(core).mayAsk(sender): Boolean`, `answer(message): JSONObject`.
- [ ] Test on the JVM for every kind of sender. Test in the emulator: a hostile page knows the extension's address and gets nothing by frame, script, fetch, navigation or message, and the core's counter stays at zero. fnq's own page gets its answer.

### 7. The screens
- [ ] Home, page, tabs, folder, board (canvas and list), history, downloads, connecting, the more-menu, sharing from another app.
- [ ] The design's list in the emulator, as one test: open a site, save it in a folder, select text, "to the board", find it on the board. A picture of every screen, in Russian; home and page also in English and with letters of 200 %.
- [ ] TalkBack: every control has a name (checked over the whole tree); less motion: no movement when the system's animations are off.

### 8. The real core
- [ ] When `feat/phone-core` is ready: merge, `mobile/core/build-android.sh`, `MadeUpCore` only in tests, the board's real page.

### 9. Told
- [ ] `README.md`: how it is built, sizes, memory, what only an emulator has seen, what is missing.

## Decided here

- **Filter lists come with the app and are not fetched by it**, because the app may speak only to opened sites. New lists come with new versions. Lists for one language (Russian, German and others) and the one for phones are not packed, so they stay off until a person turns them on in the settings of uBlock Origin, which then fetches them.
- **No safe-browsing lists of Google**, for the same reason. The price is said in the README.
- **Web push is off**: it would hold a connection to Mozilla.
- **The exchange with the computer (A2)**
  - ZXing core 3.5.4 reads the codes: plain Java without other libraries. Google's reader for codes needs Play services or sends statistics. The camera is opened with Camera2, which Android has itself; CameraX would bring several libraries for what is one file here.
  - No address of its own (`fnq://pair?…`) hands the code over, because another app could claim the same address and catch the secret.
  - No service keeps the app alive in the background during an exchange. It would need a notification and a permission, and a break does no harm.
  - The app targets API 36. From API 37 on an app has to ask for `ACCESS_LOCAL_NETWORK` before it may reach the computer; raising the target needs that question, asked when the person connects. `res/xml/network.xml` stays as it is: the core uses plain sockets, which it does not concern.
  - What a site has kept for a folder (cookies, sign-ins) is deleted when the folder is deleted on the phone, but not when an exchange removes the folder, because the exchange can be undone.
- At most six tabs are alive; others keep their state and load again when shown. Private tabs always stay alive, because their data exists only in memory.
