# C1, the core for phones: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the iPhone and Android apps can open fnq's data, ask it everything the extension asks, take data from a backup, and show the computer's board.

**Architecture:** `crates/fnq-phone` is a thin library over `fnq-core`. Its logic is plain Rust; UniFFI hangs on it as the feature `bindings`, so that tests on a computer need no new packages. `mobile/pages/build.mjs` copies the board's page with everything it loads, and `phone.js` gives that page a `chrome` that talks to the core through the app.

**Tech stack:** Rust 1.96, UniFFI 0.33.0, Swift, Kotlin with JNA, Node 24, Playwright's Chromium, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-27-phones-design.md`, piece C1 of `2026-12-27-phones.md`.

## Global constraints

Those of `2026-12-27-phones.md`, and:

- Only `crates/fnq-phone/`, `mobile/core/`, `mobile/pages/`, `.github/workflows/phone-core.yml`, one line each in `Cargo.toml` and `.gitignore`, `Cargo.lock`. Nothing in `extension/` and in the other crates.
- Android from API 26, iOS from 17, arm64 for devices, 16 KB pages.
- One macOS job for a push.

## Decided here

- **Codes of errors.** Those of `fnq_core::Error::code`, and from the core for phones: `only_computer` (files and apps of a computer), `key_missing` (data, but no key was given), `data_missing` (files without the database), `not_empty` (the folder for a backup has something in it), `backup_broken`, `backup_incomplete`, `invalid` (a request that does not read).
- **`Failure`** has one variant in Rust and in both languages: `Failed { code, reason }`. The plan of all phones says `message`, but every error of Kotlin has a `message` already, and the file of UniFFI does not compile with a second one.
- **`ask` never throws.** A panic inside is caught and answered as `storage`, and the core goes on.
- **`data_missing`.** `Store::open` would make an empty database next to old files, and the next upload would sweep these files away. So `Core.open` refuses.
- **The page's addresses.** `chrome.runtime.getURL` answers the addresses of the computer's extension. So links to books and films in cards are known on both sides, and a card made on the phone holds nothing that the computer cannot read.
- **One more thing over the transport:** `{"op":"phone_copy","text":…}`, for WebKit gives a page of an own scheme no clipboard.
- **Fingers.** `touch.js` holds a finger back until it moves 8 points or leaves, so a second finger can join it to zoom. It also makes the long press and the double tap that an iPhone does not tell the page of.
- **The vault does not work on Android yet.** `Vault::create` makes a hard link (`crates/fnq-core/src/vault.rs:131`), which Android forbids. The apps have no requests for the vault, so its tests do not run in the emulator.
- **Not on the phone:** `mini.js` (the player of read-aloud books) is left out of the page. Agents, export and the list of keys are hidden.

## Review focus

1. A backup that is cut off, changed or lacks a part: refused, and the folder is as empty as before. (Task 2)
2. A wrong key, no key, files without the database: an error with a code, and the data opens afterwards with the right key. (Task 1)
3. Text with half an emoji from the page: it reaches the core as valid text. (Task 4)
4. Two fingers on the board: it zooms, and no card moves, opens or gets a stroke. (Task 4)
5. The app has no `fnqTransport`, or it fails: the page says so and does not hang. (Task 4)

---

### Task 0: does `fnq-core` compile for phones

- [x] A workflow with `cargo build` for the devices and `cargo test --no-run` for the simulator and the emulator. Android: yes, as it is.
- [x] iPhone: yes, as it is. No file of `crates/` has to change.

### Task 1: `Core.open` and `ask`

**Files:** create `crates/fnq-phone/{Cargo.toml,src/lib.rs,src/copy.rs,tests/core.rs}`; the `members` line of `Cargo.toml`.

**Produces:**
```rust
pub enum Failure { Failed { code: String, reason: String } }
pub fn new_key() -> Vec<u8>;
pub fn version() -> String;
impl Core { pub fn open(dir: String, key: Vec<u8>) -> Result<Arc<Core>, Failure>; pub fn ask(&self, request: String) -> String; }
```

- [x] Tests, each seen failing first:
  - a folder and a card made with `ask` are there after opening again
  - every op that needs a computer (`item_pick_app`, `item_pick_file`, `export`, `item_open` of a file, `shelf_open` of a vault) answers `only_computer`, and `item_open` of a site does not
  - errors keep the core's code (`not_found`, `conflict`); text that is no JSON, an unknown op and an unknown field answer `invalid`
  - a wrong key: `decrypt`; no key with data: `key_missing`; a key of another length: `invalid`; afterwards the right key opens the same data
  - files without `data.fnq`, and with an empty one: `data_missing`, and no new `data.fnq` stands there
  - many threads ask at once
  - two keys differ and have 32 bytes
  - the tree of dependencies has no `fnq-book` and no `fnq-shut`
- [x] Commit, push: the first working `ask`.

### Task 2: `copies` and `take_copy`

**Files:** `crates/fnq-phone/src/copy.rs`, `tests/copy.rs`.

**Produces:**
```rust
pub struct Copy { pub name: String, pub made: i64, pub source: String }
pub struct Taken { pub key: Vec<u8>, pub summary: String }          // summary: JSON of the backup
pub fn copies(dir: String) -> Result<Vec<Copy>, Failure>;           // the latest first
pub fn take_copy(snapshot: String, parts: String, code: String, into: String) -> Result<Taken, Failure>;
```

- [x] Tests: a backup with folders, cards, a picture and a book, taken over, opens with the key that comes back and has all of it; other files in the folder are not named; the backup itself stays as it was.
- [x] Tests of refusal: cut off at many places; one byte changed at many places; a part missing, cut off, changed, swapped with another; a wrong code (`wrong_code`), a mistyped one (`bad_code`); `into` not empty (`not_empty`, and what lies there is untouched). After each, `into` is empty.
- [x] Commit.

### Task 3: both languages, both systems

**Files:** `crates/fnq-phone/{uniffi.toml,src/bin/uniffi-bindgen.rs}`, `mobile/core/{build-ios.sh,build-android.sh}`, `mobile/core/try/{main.swift,Try.kt}`, `.github/workflows/phone-core.yml`, `Cargo.lock`.

**Produces:** `mobile/core/out/ios/{FnqCore.xcframework,FnqCore.swift}`, `mobile/core/out/android/{jniLibs/<abi>/libfnq_phone.so,kotlin/browser/fnq/core/*.kt}`.

- [ ] The packages that UniFFI brings are pinned in `Cargo.lock`.
- [ ] `main.swift` and `Try.kt` open data, ask, catch a `Failure` and take its code. They are compiled against the finished artifacts and run: in the simulator, and on the JVM with the same Kotlin file.
- [ ] The Rust tests run in the simulator and in the emulator (with 16 KB pages, if it starts).
- [ ] `llvm-readelf` shows an alignment of 16384 for every part of every library.
- [ ] Commit.

### Task 4: the board's page

**Files:** `mobile/pages/{build.mjs,phone.js,touch.js,phone.css,words.json,pages.test.mjs}`, `crates/fnq-phone/examples/talk.rs`, a line in `.gitignore`.

**Contract of the transport:** `globalThis.fnqTransport = { send(text) -> Promise<text>, onEvent(fn) }`.

- [x] `build.mjs [out]` follows the imports from `board.html`, copies what it finds, writes `messages.js` from `_locales` and `words.json`, puts a content security policy, `phone.css`, `messages.js` and `phone.js` before the scripts of the page, and fails if the page no longer looks as expected.
- [x] `examples/talk.rs` answers lines on stdin with a real core in a temporary folder. The tests in Chromium talk to it, and to a made-up transport for what a core does not do.
- [x] Tests: a card is made, written, dragged and there after a reload; a picture is put on the board and shown; a change from outside (`onEvent`) shows up; a link, a file, a book of the computer; copying without a clipboard; the review focus points 3 to 5; Russian and English; nothing is asked of any network; the page without `Uint8Array.fromBase64` and `Map.groupBy` (iOS 17).
- [x] Look at pictures of 390 × 844 points.
- [x] Commit.

### Task 5: `crates/fnq-phone/README.md`, everything once more, and the report
