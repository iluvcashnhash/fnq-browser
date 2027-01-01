# FnQ on iPhone and Android

The owner asked on 2026-12-27 for a plan of both apps and for their development. What the owner has decided stands under [Decisions](#decisions); everything else is the builder's choice.

## Why

FnQ's folders and boards live on one computer. On the way, the person reads and collects in another browser, and nothing of it gets into the folders. The phone app is for people who use FnQ on a computer: the same folders and boards in the pocket, and a private browser around them. Without a computer it is a complete browser too.

It fails if it loses a note, if anything leaves the devices unencrypted, if it needs an account or a server, or if the engine stays old because nobody releases an update.

## The first version

Screens: `docs/mockups/phone.html`.

| Has | Has not yet |
|---|---|
| Tabs that belong to folders, private tabs, history, downloads, find in page | Extensions chosen by the person |
| Address field with Google, as on the computer | Reading aloud, translation |
| Blocking of ads and trackers, with a count | Antivirus, "Clear sight" |
| Folders inside folders, saved tabs, windows, bookmarks | Changing the look of folders |
| Boards as a canvas and as a list, notes, tasks, pictures from the phone | Drawing with all tools of the computer |
| "To the board" for selected text, with its source | Flashcards, calendar, statistics |
| Sharing a link or text from other apps into a folder | Tablets with a layout of their own |
| Data from a backup, and exchange with the computer over Wi-Fi | Exchange in the background |
| Russian and English | |

Books and the password vault are the second version. What the first cannot show (books, films, flashcards, saved apps and files of the Mac) stays untouched in the data and is named as "on the computer".

**Rules for both apps**

- No telemetry, no crash reports, no account, no assistant. The app speaks only to sites that the person opens, to Google for a search, to the person's own computer, and on Android once a day to GitHub to ask for a new version.
- Private tabs write nothing to the disk and are gone when the last one is closed.
- History stays on the phone, encrypted, and is not exchanged.
- The data of fnq is kept out of the phone's own cloud backup.
- Nothing is asked at the first start. The app opens on the home page; connecting the computer is one line there that goes away for good once it is answered.

## Look and navigation

Dark navy as in `extension/ui.css`, the same colors for folders, the white star. The system's own font, sheets and gestures.

- **Everything for the thumb.** Below: the address field, and under it five keys: back (books on the home page, once there are any), board, star, tabs, more.
- **The star is home.** The home page has the real sky, the star, "Where to?", folders, and today's tasks.
- **A folder is a place, as on the computer.** Tabs are shown by folder. Swiping sideways over the lower bar goes to the next folder, as between desktops of the Mac. The folder's color stands before the address.
- **A folder's page** lists all it holds under one field that finds and adds.
- **A board** opens as a canvas, on small screens with a list next to it for reading and writing.
- Targets are at least 44 points high. Larger letters of the system, VoiceOver and TalkBack, and less motion are respected.

## Approaches

### The engine on Android

1. **GeckoView, the engine of Firefox.** *Recommended.* Made for browsers: private sessions, separate storage for each session, protection against trackers, and extensions that come inside the app, so uBlock Origin can do the blocking. It builds on usual machines. The price: the engine lies inside the app (about 94 MB for arm64), and Mozilla releases every two weeks with fixes in between. So a machine has to watch for new versions, build and test them. It is not Chromium, so a few sites will behave differently from the computer.
2. **The system's WebView.** Small, and Android keeps it up to date. But no extensions, no isolation of sites from each other, and blocking that misses redirects. For a browser whose point is safety that is too little. It stays the way out if GeckoView's updates become too much.
3. **A Chromium of our own**, as on the computer. The best fit in name, and extensions would be possible. It needs Linux with more than 100 GB of free disk, which GitHub's free machines (14 GB) do not have, and a new version every two weeks. Helium has no Android version. Possible later with a rented machine; the interface of the app hides the engine behind one door so that it can be changed.

### The engine on the iPhone

There is no choice: WebKit (`WKWebView`). Apple allows other engines only in the EU and Japan, under tests and duties that a project of one person cannot meet. Blocking uses WebKit's own lists of rules.

### How the apps are made

1. **Native apps over one Rust core.** *Chosen.* SwiftUI and Compose for the interface; the data, encryption, joining and exchange once, in Rust, from `crates/`. The canvas of the boards is the page that the computer has already (`extension/board.html`), because it talks to the core through one small file and uses hardly anything of the browser.
2. One interface for both (Flutter, React Native). Less code at first, but the hard part of a browser is the engine's view, gestures and system windows, and those stay separate anyway.
3. The pages of the extension for everything. The fastest start, but tabs, address field and sheets made of web pages feel slow and strange on a phone.

### How data gets to the phone and back

1. **Straight between computer and phone, in the same network.** *Chosen, with 2 as the first step.* The phone reads a code from the computer's screen once. No server, no account.
2. **From a backup.** The format exists: encrypted, opened with the recovery code, already in the owner's iCloud or Google Drive. It goes one way only, and no phone lets an app choose a whole folder in Google Drive, so there it works by copying the backup to the phone.
3. A shared encrypted folder in the person's cloud. Works far from home, but both sides write at different times into something that neither controls. Possible later on top of the same joining.

## The shared core

| Part | Phone |
|---|---|
| `fnq-core`: storage, folders, boards, shelves, search, vault, backup format | the same code |
| `fnq-book`: reading of books | the same code, second version. For the App Store without `boko` (somebody else's GPL code) |
| `extension/board.*`, `lib/canvas/`, `lib/rich*`, `icons/`, `_locales/`, `lib/sky/` | the same files behind a small stand-in for `chrome` |
| `fnq-host`, `fnq-scan`, `fnq-voice`, `fnq-media`, `fnq-clean`, `sandbox-exec`, helpers in Swift | not used |
| Chromium patches (`engine/`) | not used |

**`crates/fnq-phone`** is the only thing that the apps see, through UniFFI (Swift and Kotlin):

- `Core.open(dir, key)`: `key` is the 32-byte storage key. The app keeps it: in the Keychain of the iPhone (`WhenUnlockedThisDeviceOnly`), on Android sealed with a key of the Android Keystore.
- `core.ask(request) -> answer`: the same JSON as between the extension and `fnq-host`, answered by `fnq_core::api::handle`. So screens, tests and the board's page use one language on all systems.
- `core.copies(dir)`, `core.takeCopy(dir, name, code)`: backups.
- `core.pair(code)`, `core.exchange(listener)`, `core.forget(peer)`: the computer.

Errors keep the codes of `fnq_core::Error::code`. Calls block, and the apps make them away from the interface.

A phone has no `sandbox-exec`. A backup or a book is somebody else's file until it is proven, so parsing stays in safe Rust (`unsafe_code = "forbid"`), under limits of size. Before books come to the phone, their reader gets a process of its own on Android (`isolatedProcess`). `fnq-shut`, which shuts the reader in on computers, refuses on a phone and does not pretend; only the program of `fnq-book` calls it, the library does not. So the first version does not link `fnq-book` at all, and a test of `fnq-phone` holds that. An iPhone app cannot start a process of its own: how a book is shut in there is open, and books do not come to the iPhone until it is settled.

## Joining two states

`crates/fnq-meet` joins what the phone has and what the computer has. It needs no change in how folders and cards are written, so a computer with an older fnq does not disturb it. It reads and writes the storage through one new file of `fnq-core` (`rows.rs`): the plain rows of the tables that are exchanged. Each side seals with its own key.

- For every partner fnq remembers the state on which both last agreed, sealed, in a file of its own next to the data (`meet.fnq`). Compared with that, each side shows what it has added, changed and removed.
- Changed on one side: taken over. Removed on one side and unchanged on the other: removed. Removed here and changed there: stays.
- A folder is joined piece by piece: name, color, parent, and its items one by one.
- A card is joined in two halves, its text and its place. If both sides changed the text, it is joined line by line; where both changed the same lines, the later text stays and the other becomes a card next to it. No text is ever dropped.
- Pictures and files never change, so a missing one is fetched once.
- Kinds that one side does not know are left alone and not sent.
- What an exchange replaces or removes is kept for 30 days, and the last exchange can be undone.
- If an exchange would remove more than 20 things, or more than half of a folder, the person is asked first.
- One side, the computer, does the joining and sends the result back, so both end with the same state. An interrupted exchange changes nothing.
- A phone that took its data from a backup of this computer uses the backup as the last agreed state. Otherwise the first exchange adds everything of both.

Exchanged: folders, bookmarks and shelves, boards, cards, tasks and their files. Not exchanged: history, open tabs, settings, sign-ins, the vault. The vault gets its own exchange in the second version, only while both sides are unlocked.

## The way between the devices

- The computer listens only while the page "Phone" is open or a phone is connected to it, and only as long as the browser is open.
- The code on the screen holds the computer's public key, a one-time secret, its address and its name in the network. It is valid for five minutes and for one phone.
- The connection is the Noise protocol (`snow`): `XXpsk3` for pairing, `KK` afterwards. An unknown device gets no answer at all. The key on each side lies in the sealed storage.
- The computer does not announce itself in the network. The phone tries the last address, then the name (`….local`). If neither works, the code is read again.
- The phone exchanges when the app is opened in the home network and when the person asks. The system asks once whether the app may use the local network, at the moment of pairing and with a reason.
- On the computer the paired phones are listed with the time of the last exchange and can be removed.

`snow` has never been audited, and neither has this design. That is said in the notes of the first release.

## Tests

- **Core:** all rules of joining, thousands of random changes on two sides with an interrupted connection (afterwards both sides are equal and no text is lost), a broken or foreign partner, the oldest supported fnq reading the data afterwards.
- **iPhone:** logic in a Swift package; screens on the simulator at GitHub.
- **Android:** logic on the JVM; screens in the emulator at GitHub (Linux with KVM).
- **Both:** the same made-up data, the same list of tasks: open a site, save it in a folder, select text, find it on the board, exchange, find it on the other side.
- Made-up data only. Nothing touches the owner's data, Keychain or accounts.
- The simulator has no local-network question, no real Secure Enclave and no real speed. Whatever was not seen on a real phone is listed as such in every report and every release.

## Builds and releases

- Branches `feat/phone-*`, workflows `phone-*.yml`. They run for changes in `mobile/`, the crates of the core and the shared pages, never on `build/*`, `stable` or `main`, and does not touch the releases for the computer.
- **Android:** once a person has tried it on a real phone, a signed APK (arm64) at GitHub, and an own check for new versions. The signing key is made like the key for updates and stays with the owner. A workflow looks daily for a new GeckoView, builds, tests and asks for the owner's yes. From some day in 2027 Android demands that developers register also outside Google Play (25 USD and proof of identity, or a free account for up to 50 devices).
- **Google Play later:** 25 USD, identity checked, the legal name and country are shown, 12 testers for 14 days.
- **iPhone:** first the simulator, then the owner's own phone with a free Apple ID, where an app runs for 7 days. Everything further needs the Apple Developer Program (99 USD a year): TestFlight, App Store, being the default browser, service workers on sites, filling in passwords in other apps. In the App Store the seller is shown with the legal name.
- From April 2027 the App Store takes only apps built with Xcode 27. Releases are built at GitHub then.

**GPL and the App Store.** Apple's terms add limits that the GPL forbids, but the holder of the copyright may allow them. All commits are the owner's, so the owner can add a permission for app stores to the license, as others have done. That is a decision about the license and is asked before the first upload, together with a rule for contributions. Foreign GPL code cannot be covered: `boko` stays out of the iPhone app, and the blocking rules there come from EasyList and EasyPrivacy, which may be used under CC BY-SA, not from the lists of uBlock Origin.

## Work in pieces

| Piece | Files it may change | Needs |
|---|---|---|
| **C1** core for phones: `fnq-phone`, both languages, backups, shared pages | `crates/fnq-phone/`, `mobile/pages/`, one line each in `Cargo.toml` and `.gitignore`, `Cargo.lock` | the port of `crates/` as far as it makes `fnq-core` build for phones |
| **C2** joining and exchange | `crates/fnq-meet/`, `crates/fnq-core/src/rows.rs` and its line in `lib.rs`, one line in `Cargo.toml`, `Cargo.lock` | nothing |
| **C3** the computer's side | `crates/fnq-host/src/phone.rs`, a hook in `main.rs`, `extension/phone.*`, a line in the options, messages | C2 and the end of the port |
| **I1** iPhone: browser, home, folders, boards | `mobile/ios/` | C1 |
| **A1** Android: the same | `mobile/android/` | C1 |
| **I2, A2** exchange with the computer on the phone | their folders | C2 |
| **W** builds and tests | `.github/workflows/phone-core.yml`, `phone-ios.yml`, `phone-android.yml`, one for each piece | |

Heavy builds on the Mac go one at a time through the lock. C1 and C2 run side by side. The apps begin with the browser itself behind a stand-in for the core and take the real one when C1 is ready.

## Risks

| Risk | What is done |
|---|---|
| Joining loses or doubles data | Random tests, undo, a question before large removals, first tries only with copies of data |
| GeckoView gets old | A daily watch; if no release came for 30 days, the app says so |
| Blocking on the iPhone is weaker than on the computer | Said openly; the count shows only what is really blocked |
| Apple refuses the app or the entitlement | The app is useful without the store only to the owner; no money is spent before a version that the owner likes |
| Changes to the shared pages for the computer break the phone | The phone's tests open these pages; `phone-core.yml` runs when they change |
| The computer's firewall asks about incoming connections, or blocks them | Tried on the owner's Mac before anything is promised; the page "Phone" says what to allow |
| A phone that began from a backup holds the storage key of the computer | It lies only in the phone's Keychain or Keystore, never in the phone's cloud backup; said on the connecting screen. A lost phone is removed from the list, and the design of a change of the key comes with the vault's exchange |
| Xcode 26.3 may not install on an iPhone with iOS 27 | Found out at the first trial; the other way is a file built at GitHub |
| Emulators are too heavy for the Mac | Emulators and simulators run at GitHub |

## Decisions

The owner chose on 2026-12-27:

- **The first version has the exchange over Wi-Fi.** This narrows the earlier "no sync": straight between the owner's own devices, encrypted, without a server. Books and passwords come in the second version.
- **Android uses GeckoView**, the engine of Firefox.
- **Builds and tests run at GitHub.** Branches `feat/phone-*` may be pushed to the public repository. Nothing is downloaded to the Mac.
- **For trying there is an iPhone and no Android phone.** The Android app is tried in the emulator only, and is not released before a person has tried it on a real phone.

Still the owner's, asked when the time comes: the paid Apple program, the permission for app stores in the license, how the app gets onto the iPhone for the first trial (Xcode 26.3 on the Mac, or a file built at GitHub), the key that signs the Android app, any release.

The builder chose: native apps over one Rust core; the canvas of the boards as the page of the computer; Noise for the connection; history and open tabs are not exchanged; phone branches start from `7e4dc24`, the tip of `feat/port-programs`. They first started from `f463140`; but `fnq-core` there has code for the Mac only that is not gated (`quarantine.rs`), so it would not compile for a phone, and the port has gated it. The port is public at GitHub already, with the three commits of the prepared release inside it, so starting there publishes nothing new. The port is not merged anywhere yet: if it changes, the phone branches merge the change in.

## Facts and where they come from

Read on 2026-12-27.

- Engines on the iPhone: [App Review 2.5.6](https://developer.apple.com/app-store/review/guidelines/), [EU](https://developer.apple.com/support/alternative-browser-engines/), [Japan](https://developer.apple.com/support/alternative-browser-engines-jp/). Default browser: [requirements](https://developer.apple.com/documentation/xcode/preparing-your-app-to-be-the-default-browser).
- Apple accounts: [comparison](https://developer.apple.com/support/compare-memberships/), [enrollment and names](https://developer.apple.com/support/enrollment/). Extensions in browsers on WebKit: [iOS 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/). Separate stores of site data: [iOS 17](https://developer.apple.com/documentation/webkit/wkwebsitedatastore).
- Xcode: [table](https://developer.apple.com/support/xcode/). Which one runs depends on the version of macOS. [iOS 27 SDK from April 2027](https://developer.apple.com/news/?id=k1mtkt1k).
- Local network on Apple systems: [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy). Accepting connections needs no permission, announcing and connecting do.
- GPL: [FSF on the App Store](https://www.fsf.org/news/2010-05-app-store-compliance/) (2010), [an exception of another project](https://github.com/nextcloud/ios/blob/master/COPYING.iOS), [GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#GPLIncompatibleLibs). No lawyer has looked at this.
- GeckoView: [versions](https://maven.mozilla.org/maven2/org/mozilla/geckoview/geckoview/maven-metadata.xml), [two-week rhythm](https://blog.mozilla.org/sumo/2026/08/19/firefox-new-release-cadence-and-what-to-expect/), [extensions inside the app](https://mozilla.github.io/geckoview/javadoc/mozilla-central/org/mozilla/geckoview/WebExtensionController.html), [separate storage](https://mozilla.github.io/geckoview/javadoc/mozilla-central/org/mozilla/geckoview/GeckoSessionSettings.Builder.html). How well full isolation of sites works on phones is not confirmed. The app sets it itself (`setWebContentIsolationStrategy`) and measures.
- WebView: [processes](https://chromium.googlesource.com/chromium/src/+/main/docs/process_model_and_site_isolation.md), [limits of blocking](https://developer.android.com/reference/android/webkit/WebViewClient).
- Chromium for Android: [needs](https://chromium.googlesource.com/chromium/src/+/main/docs/android_build_instructions.md), [two-week rhythm](https://developer.chrome.com/blog/chrome-two-week-start), [GitHub's machines](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [Helium for Android asked for](https://github.com/imputnet/helium/issues/3001).
- Google Play: [account](https://support.google.com/googleplay/android-developer/answer/6112435), [what is shown](https://support.google.com/googleplay/android-developer/answer/13628312), [testers](https://support.google.com/googleplay/android-developer/answer/14151465), [target API 36](https://developer.android.com/google/play/requirements/target-sdk). Registration outside Play: [FAQ](https://developer.android.com/developer-verification/guides/faq).
- Local network on Android 17: [permission when targeting API 37](https://developer.android.com/privacy-and-security/local-network-permission). Emulator at GitHub: [KVM](https://github.blog/changelog/2024-04-02-github-actions-hardware-accelerated-android-virtualization-now-available/).
- [UniFFI](https://github.com/mozilla/uniffi-rs) (MPL-2.0), [cargo-ndk](https://github.com/bbqsrc/cargo-ndk), [snow](https://docs.rs/crate/snow/latest) (not audited).
- That Google Drive offers no whole folders on Android comes from reports of 2017 to 2021 only.
