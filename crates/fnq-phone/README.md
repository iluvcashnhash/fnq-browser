# fnq-phone

The core of fnq for the iPhone and Android apps: [`fnq-core`](../fnq-core) behind a small interface for Swift and Kotlin. On a computer the extension talks to `fnq-host`; in an app it talks to this library, with the same requests and the same encrypted data. What a phone cannot do (pick an app of a computer, write an export into Documents) answers with the error `only_computer`. Books are not linked in: their reader is not shut in on a phone yet.

## Building

GitHub builds both with `.github/workflows/phone-core.yml` and keeps them for 14 days as `core-ios` and `core-android`. An app's own workflow runs the same scripts. Rust 1.96.0 is what they are tried with.

| | iPhone | Android |
|---|---|---|
| Script | `mobile/core/build-ios.sh` | `mobile/core/build-android.sh` |
| Needs | macOS with Xcode, `jq` for the tests | Linux or macOS, the NDK in `ANDROID_NDK_HOME` |
| Targets for `rustup` | `aarch64-apple-ios`, `aarch64-apple-ios-sim` | `aarch64-linux-android`, `x86_64-linux-android` |
| Makes | `mobile/core/out/ios/FnqCore.xcframework` and `FnqCore.swift` | `mobile/core/out/android/jniLibs/{arm64-v8a,x86_64}/libfnq_phone.so` and `kotlin/browser/fnq/core/fnq_phone.kt` |
| Runs on | iOS 17 and later | Android 8 (API 26) and later, with pages of 4 and 16 KB |

**iPhone:** add `FnqCore.xcframework` (it is linked into the app, not embedded) and compile `FnqCore.swift` in the app's own target. **Android:** `jniLibs` and `kotlin` are source folders of the app's module, and it needs JNA as an `aar`: `net.java.dev.jna:jna:5.19.1@aar`. With R8, keep `com.sun.jna.**` and `browser.fnq.core.**`.

Both files are made by [UniFFI](https://mozilla.github.io/uniffi-rs/) 0.33.0 out of this crate. Without the feature `bindings` the crate is plain Rust, so `cargo test -p fnq-phone` needs nothing new.

## Calling it

`mobile/core/try/main.swift` and `Try.kt` do all of this and run at GitHub against the finished libraries.

```swift
let core = try Core.open(dir: folder, key: key)              // Kotlin: Core.open(folder, key)
let answer = core.ask(request: #"{"op":"folder_list"}"#)     // {"ok":…} or {"error":{"code":…,"message":…}}
```

| | |
|---|---|
| `newKey()` | 32 random bytes for new data. |
| `Core.open(dir, key)` | Opens the data in the folder `dir` (`data.fnq` and `data.files`), or makes new data in an empty one. |
| `core.ask(request)` | Takes one request of `fnq_core::api::Request` as JSON and answers with JSON. It never throws. |
| `copies(dir)` | The backups in a folder, the latest first: `name`, `made` (milliseconds), `source` (which fnq made it). |
| `takeCopy(snapshot, parts, code, into)` | Opens the backup file `snapshot`, whose parts lie in the folder `parts`, with the recovery code, into the empty folder `into`. Gives the `key` of the data and a `summary` as JSON. |
| `version()` | The version of this crate. |
| `core.pair(code, name)` | Pairs with the computer whose code was read and exchanges with it. `name` is what the computer will call the phone. Gives `Exchanged`. |
| `core.exchange(computer)` | Exchanges with a paired computer, by its `id`. Gives `Exchanged`. |
| `core.stopExchange()` | Breaks off the exchange that runs, from another thread. |
| `core.computers()` | The paired computers: `id`, `name`, `seen` (time of the last exchange, 0 for none). |
| `core.forgetComputer(id)` | Ends the pair on the phone. What was exchanged stays. |
| `core.undoExchange()` | Takes back on this phone what the last exchange has changed here. |

- **Every call blocks**, some for seconds. Make them away from the interface. One `Core` may be asked from many threads; it answers one after another.
- **One `Core` for one folder.** The app and its extensions (sharing, for example) must not open the same folder at the same time without agreeing on it.
- **Never call `newKey` when there is data.** Keep the key in the Keychain (`ThisDeviceOnly`) or sealed by the Android Keystore. If the key is gone, call `open` with an empty key: with data it fails with `key_missing`, and the app offers a backup or joining a computer. Data is never replaced by new data.
- **Taking a backup:** pick or copy the snapshot and its parts to where the app can read them, call `takeCopy` into a new folder, store the key, and only then put the folder in the place of the data. If anything is wrong, `into` is left empty and nothing else has been touched. Keep the old folder until the new one has opened.
- **An exchange** takes from a second to many minutes: the person at the computer may be asked something, and files have to come. `ask` works meanwhile. Let the person break it off. Afterwards read all lists again and call the board's `onEvent`. Only one runs at a time.
- **Undoing is only for the phone.** The next exchange brings the same again. Say so, and offer to forget the computer.
- The system asks whether the app may use the local network when the first connection is made. If the person says no, every exchange ends with `meet_unreachable`.
- A file goes in and out in parts of 512 KB as Base64 (`file_begin`, `file_put`, `file_get`), as the extension does it.

### Errors

A failure is `Failure.Failed` with a `code` for the app's words and a `reason` for the log. The reason may hold paths of the phone, so it is not for reports.

| Code | When |
|---|---|
| `key_missing` | There is data, but the key given is empty. |
| `decrypt` | The key does not fit the data, or the data was changed. |
| `data_missing` | `data.files` has files, but the database that names them is gone or empty. |
| `invalid` | A key that has not 32 bytes; a request that fnq does not know. |
| `storage` | The disk is full or the database cannot be read. |
| `only_computer` | Only fnq on a computer can do this. |
| `not_found`, `conflict`, … | Answers of the core, see `Error::code` in `fnq-core`. The extension's messages have words for them: `error_<code>`. |
| `meet_bad_code` | This is no code of fnq on a computer. |
| `meet_unreachable` | No address of the computer has answered: another network, the browser is closed there, a firewall, or the phone may not use the local network. |
| `meet_broken` | The connection broke, or the code is old or used, or the computer does not know this phone. It never says which, because it answers nobody whom it does not know. |
| `meet_stopped` | The person at the computer has said no. |
| `meet_broken_off` | `stopExchange` was called. |
| `meet_busy` | An exchange is running already. |
| `meet_other_computer` | The code comes from this very data. |
| `meet_they_are_old`, `meet_we_are_old` | The computer or the phone needs a newer fnq. |
| `meet_rules` | The other side says something that no fnq says. |
| `not_empty` | `takeCopy`: the folder `into` has something in it. |
| `bad_code`, `wrong_code` | `takeCopy`: this is no recovery code; it is one, but not of this backup. |
| `backup_missing`, `backup_incomplete` | `takeCopy`: the snapshot is not there; one of its parts is not there. |
| `backup_broken` | `takeCopy`: something in it was cut off or changed. |
| `backup_full`, `backup_denied`, `backup_failed` | `takeCopy` and `copies`: no room, no permission, another trouble with files. |

## The board's page and its transport

`node mobile/pages/build.mjs [out]` makes `mobile/pages/out/`: `board.html` of the extension with all that it loads, and in front of it `messages.js`, `phone.js` (stands in for `chrome`), `touch.js` (fingers) and `phone.css`. Nothing in `extension/` is changed for it. The page asks no network for anything, and its content security policy forbids it.

Show it with an address that has an origin of its own (`fnq://board/board.html`, an extension of GeckoView), never as `file:`: it consists of modules. `board.html?folder=<id>` opens a folder's board or another board, `&card=<id>` a card on it. Files need their right types, `text/javascript` above all.

Before the page's scripts run, the app gives it

```js
globalThis.fnqTransport = {
  send(text),   // → Promise<text>
  onEvent(fn),  // the app calls fn when something has changed; called once, while the page loads
};
```

An app that cannot run a script of its own that early builds the page with it: `build.mjs out --first bridge.js`.

**`send`** gets a request as text and answers with text. If `op` begins with `phone_`, the app does it itself. Everything else goes to `core.ask` as it is, and its answer goes back as it is.

| Request | What the app does | Answer |
|---|---|---|
| `{"op":"phone_open","url":"https://…"}` | Opens it in a tab. Only `http:`, `https:`, `mailto:` and `tel:` come from links, but the app checks that again: a card may come from anywhere. | `{"ok":null}` |
| `{"op":"phone_open","url":"data:…;base64,…","name":"plan.pdf"}` | Shows the file or offers to save it. At most 32 MB. `name` is missing when the page only wants to show it. It is a stranger's file: never open it as a page of the app. | `{"ok":null}` |
| `{"op":"phone_copy","text":"…"}` | Puts the text on the clipboard. It comes only if the page may not do that itself. | `{"ok":null}` |
| any other `phone_…` | Nothing. | `{"error":{"code":"invalid","message":"…"}}` |

- Every promise must settle. If it is rejected, or the answer is no JSON of this kind, the page says that the data does not answer.
- Several requests are on their way at once. The answers may come in any order, because each has its own promise.
- **`onEvent`**: the app calls `fn('{"event":"data"}')` (or with the object itself) after the data has changed in any other way than through this page: an exchange, sharing into a folder, a native screen. The board then draws what is new, but not under a hand that is writing. What the page changes itself it knows already. The app's native screens learn of that in `send`.
- **Only this page may reach the transport**, never a site. Check in the app where each message comes from.
- Files are chosen by `<input type="file" multiple>`. WKWebView does that by itself; with GeckoView the app answers the prompt.
- The page keeps small things (the tool in hand, the last board) in `localStorage`.

## Tests

```sh
cargo test -p fnq-phone
cargo build -p fnq-phone --example talk && node --test mobile/pages/pages.test.mjs
```

The second needs `npm ci` in `tests/e2e` and a browser of Playwright. `FNQ_ENGINE=webkit` or `firefox` takes another engine, `FNQ_BROWSER` a browser of your own, `FNQ_SHOTS` a folder for pictures.

At GitHub the Rust tests of `fnq-core` and `fnq-phone` also run in the simulator of an iPhone and in emulators with Android 8 and with pages of 16 KB. The tests of the vault are left out on Android, which forbids the hard link that the vault is made with; no request of the apps reaches the vault. **Nobody has tried any of this on a real phone yet.**
