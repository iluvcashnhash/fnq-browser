# FnQ on the iPhone: plan of piece I1

It lies here and not in `docs/`, because this piece may change only `mobile/ios/` and `.github/workflows/phone-ios.yml`.
What the app is for and how it looks: `docs/superpowers/specs/2026-12-27-phones-design.md`, `docs/mockups/phone.html`.

**Goal:** a private browser with FnQ's folders and boards that is built and tried in the simulator at GitHub.

**Architecture:** one Swift package. `FnqKit` holds everything that can be decided without a screen, `FnqApp` the screens and WebKit.
The package also builds on a Mac with only the command line tools, so logic, blocking and the bridge are tried there, and the
screens are drawn into pictures without a simulator. A thin app and a share extension around it are made into a project by XcodeGen at GitHub.

**Versions:** iOS 17 or later. GitHub's `macos-26` image (20261215) has Xcode 26.6 as default and simulators for iOS 26.2, 26.4 and 26.5, none older.
Built with 26.6; the code stays within what 26.3 knows, the newest Xcode for macOS 15. The package keeps to Swift 5.10 and language mode 5.

## Decisions

| Question | Answer |
|---|---|
| Tests | The command line tools have neither XCTest nor Testing, so `swift test` cannot run on such a Mac. The tests are a program: `swift run fnq-checks`, the same at GitHub |
| Icons, stars, shared words | Taken from `extension/` by `tools/shared.sh` before a build, not committed a second time |
| Data of fnq | Only through `Core.ask`. Open tabs and history are the phone's own: sealed files next to the core's, key derived from the storage key |
| The bridge | Only the web view of the board has it. The handler asks who calls: main frame, scheme `fnq-page`, host `app`. Web views of sites know neither the scheme nor the handler |
| Count at the shield | WebKit does not tell an app what a list has blocked. A script in a world of its own sees which pictures, scripts and styles failed to load; the app counts those that a rule of its lists really names. What it cannot see (`fetch`, pictures of a style sheet, frames) is not counted: the number may be too low, never too high |
| Private tabs | One store that is never written, for as long as one private tab is open. Not in history, not in the kept tabs, covered before the system takes its picture of the app |
| Sharing into a folder | The extension cannot open the core. It seals what it got with a key of its own that lies in the shared Keychain group, and the app puts it into the folder. The storage key never reaches the extension |
| Default browser | Needs Apple's permission and the paid program. Until then: share sheet and `fnq://open?url=…` |
| Apple's warning about fraudulent sites | Off: it asks Google through Apple about pages, and the design lets the app speak only to sites that the person opens |

## Files

```
Package.swift
Sources/FnqKit/      Core, StandIn, Fnq (typed requests), Model, Address, Tabs, Sealed, History, Rules, Tasks, Words, Opening, Door, Sky
Sources/FnqApp/      Look, Icons, Sky, Bar, Home, Page, TabsView, FolderView, BoardView, CardsView, ConnectView, sheets, Browser (WebKit), Bridge, State
Sources/fnq-rules/   lists of EasyList -> rules of WebKit
Sources/fnq-checks/  tests, and with --pictures the screens as PNG
App/ Share/          the app and the extension: a few lines each, Info.plist, texts of the system's questions
UITests/             the list of tasks in the simulator, with pictures; site/ is the made-up site
tools/               shared.sh, lists.sh
project.yml          for XcodeGen
```

## Interfaces

```swift
public protocol Core: AnyObject, Sendable { func ask(_ request: String) -> String }       // {"op":…} -> {"ok":…} | {"error":{code,message}}
public protocol CoreMaker { func newKey() -> Data; func open(dir: URL, key: Data) throws -> Core; func copies(dir: URL) throws -> [Copy]
                            func takeCopy(snapshot: URL, parts: URL, code: String, into: URL) throws -> Taken; var version: String { get } }
public final class Fnq   // await fnq.folders(), .addSite(…), .cards(board:), .saveCard(…) … on a queue of its own
public struct Tabs       // open, close, select, folder's tabs, last closed private tab -> true
public struct Trail      // where the person is and what "back" does
```

## Tasks

1. **Kit.** Tests first for: address or search; tabs by folder and private ones; the way back; requests and answers with every error code of the core;
   tasks in the card; plural words; sealed files (wrong key, changed byte, cut off); opening (no key but data: an error and nothing is written); the door between extension and app.
2. **Rules.** A line of a list -> a rule of WebKit, or left out. Tests: anchors, `^`, `*`, `$domain`, types, third party, exceptions, hiding, lines that WebKit cannot do;
   WebKit itself compiles the result; a page in a real `WKWebView` is blocked and counted; a picture that is only missing is not counted.
3. **Browser and bridge.** Real `WKWebView` tests for review focus 5: a site has no handler, cannot load `fnq-page:`, cannot frame it, and a forged message from a foreign frame is refused.
4. **Screens** against the mockup, drawn on the Mac first.
5. **Project, workflow, UI tests** with the design's tasks: open a site, save it in a folder, select text, find it on the board; private tab leaves nothing; pictures of every screen.
6. **The real core** once `feat/phone-core` is there: merge, `mobile/core/build-ios.sh`, the same made-up data through the same requests.
7. **README** and hand-over.
