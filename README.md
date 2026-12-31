<div align="center">
  <img src="extension/icons/fnq.svg" width="104" alt="The star of FnQ: six curved throws from one point">
  <h1>FnQ</h1>
  <p><b>Fast and cute: a private desktop browser with permanent folders, boards and an encrypted vault.</b></p>
  <p>
    <a href="https://github.com/iluvcashnhash/fnq-browser/actions/workflows/build.yml"><img src="https://github.com/iluvcashnhash/fnq-browser/actions/workflows/build.yml/badge.svg?branch=main" alt="Tests on macOS"></a>
    <a href="https://github.com/iluvcashnhash/fnq-browser/actions/workflows/systems.yml"><img src="https://github.com/iluvcashnhash/fnq-browser/actions/workflows/systems.yml/badge.svg?branch=main" alt="Tests on Linux and Windows"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-2b3a67" alt="License: GPL-3.0"></a>
  </p>
  <p><a href="#download">Download</a> · <a href="docs/features.md">All features</a> · <a href="#how-it-is-built">How it is built</a> · <a href="docs/building.md">Build it yourself</a></p>
</div>

![The new tab of FnQ: folders, tasks and the night sky](docs/images/new-tab.webp)

FnQ is a complete browser of its own: Chromium underneath, the privacy patches of [Helium](https://github.com/imputnet/helium) on top, and a workspace built into it that keeps tabs, notes, books and passwords in one place. All of it is encrypted on your computer. There is no account, no telemetry and no built-in AI assistant.

## What makes it different

| | |
|---|---|
| **Folders instead of a hundred tabs** | A folder holds sites, whole windows, apps, files, books and repositories, nested as deep as you like. The tab strip shows one folder at a time, and up to five tabs stand side by side. |
| **Boards** | An endless canvas for notes, drawings, mind maps, formulas and files. Open it next to a page and drag quotes onto it, each with a link back to its place. |
| **A vault** | Passwords, cards and one-time codes behind Touch ID, with a recovery code. It fills in logins from the field on the site. |
| **A library** | Reads EPUB, FB2, MOBI, PDF, DjVu and more, and plays films, music and photos, including formats that Chromium cannot open. |
| **Read aloud** | Natural voices in Russian and English that run on your own Mac and send your text nowhere. |
| **Sites on your terms** | Sort and filter any table, hide or resize any block, follow a price, repeat recorded steps, or switch every site to a look that is easy on weak eyes. |
| **A sky for a new tab** | The real stars over your city at this minute, a planetarium, and a flight through the solar system. |
| **Backups** | Encrypted before they leave the computer, to a disk, iCloud Drive or Google Drive. |

![A board with notes, a drawing and links between cards](docs/images/board.webp)

![The planetarium: constellations and planets over a city](docs/images/planetarium.webp)

Everything else, with the limits of each part, is in [All features](docs/features.md).

## Download

| System | State |
|---|---|
| **macOS 13 or later, Apple silicon** | The browser is finished and in daily use. Its first public version is about to come out on the [releases page](https://github.com/iluvcashnhash/fnq-browser/releases). |
| **Linux and Windows, x64** | fnq's own programs run and are tested on both. The browser around them is being prepared. |
| **iPhone and Android** | Early apps in the branches `feat/phone-ios` and `feat/phone-android`, tried in simulators only. |

The image for the Mac ends with `arm64.dmg`: open it and drag FnQ to Applications. FnQ has no Apple certificate yet, so macOS stops it the first time. Open *System Settings → Privacy & Security*, scroll down and press *Open Anyway*. After that FnQ updates itself with signed updates.

Until then there is [fnq 0.1.0](https://github.com/iluvcashnhash/fnq-browser/releases/tag/v0.1.0), an early preview that runs as an extension in Helium.

## How it is built

```mermaid
flowchart LR
  subgraph App["FnQ, one app"]
    E["Engine<br>Chromium + Helium + fnq's patches"]
    U["Workspace<br>JavaScript, no framework"]
    H["fnq-host<br>Rust"]
    S["Shut-in helpers<br>books, media, antivirus, voice"]
    E --- U
    U -- "native messaging" --> H
    H -- "bytes only" --> S
  end
  H --> D[("Encrypted data")]
  H --> K["Key in the system's key store"]
```

- **Engine.** FnQ is a thin layer of patches in C++ and not a rewritten copy, so a new Helium with security fixes can be taken over quickly. A workflow looks for one every day. See [`engine/`](engine/README.md).
- **Core in Rust.** Storage, encryption, the vault, backups and search live in small crates in [`crates/`](crates). `unsafe` is forbidden everywhere but in two of them, which talk to the voice engine and to Windows.
- **Foreign files are never trusted.** Books, films and downloads are taken apart by separate programs without network, without access to your files and with a limit of memory: `sandbox-exec` on macOS, seccomp on Linux, an AppContainer on Windows. A test program tries to break out on every change.
- **Interface** in plain JavaScript, HTML and CSS, in English and Russian, usable from the keyboard.
- **Tests.** About 400 tests in Rust and more than 800 in a real browser. GitHub builds the whole browser, tries the finished app, and lets it update itself, also with a forged update that it has to refuse.

| Folder | Holds |
|---|---|
| [`engine/`](engine) | patches, branding, packaging and signed updates of the browser |
| [`crates/`](crates) | the core and the helper programs in Rust |
| [`extension/`](extension) | the workspace that is built into the browser |
| [`tests/e2e/`](tests/e2e) | tests that drive a real browser |
| [`docs/design/`](docs/design) | design documents and plans |

## Privacy and security

- Folders, boards, books and archived tabs are encrypted with a key from the Keychain. **Without that key only a backup brings them back.**
- The vault is a separate file with its own key. **If you lose both Touch ID on this Mac and the recovery code, nobody can open it.** It has not had an outside security audit.
- What goes to the network is listed for each feature in [All features](docs/features.md): weather if you pick a city, voices if you download them, updates from this repository.
- An optional link lets coding agents of your own work in the browser over MCP. It is off by default, asks before it acts, and never shows them what is in the vault.

## Contributing

Bug reports and ideas are welcome in the [issues](https://github.com/iluvcashnhash/fnq-browser/issues). [Build it yourself](docs/building.md) has the steps and the tests. Never commit real browser profiles, credentials, personal data or absolute home paths: tests use made-up data only.

## License

[GPL-3.0](LICENSE). FnQ stands on [Chromium](https://www.chromium.org), [Helium](https://github.com/imputnet/helium) and [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium). `extension/lists/blocked.txt` is made from other public lists, which it names together with their licenses. The voices are not part of this repository and have licenses of their own, see [Reading aloud](docs/building.md#reading-aloud): the Russian one must not be used commercially. Formulas are read by [Temml](https://github.com/ronkok/Temml) 0.14.1 ([MIT](extension/lib/math/LICENSE)), which lies here unchanged as `extension/lib/math/temml.js`.
