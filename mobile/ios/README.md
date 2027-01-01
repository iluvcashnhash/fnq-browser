# FnQ for iPhone

A browser with fnq's folders, tabs and boards, for iOS 17 and later. Bundle id `browser.fnq.FnQ`. Pages are drawn by WebKit, because Apple allows nothing else outside the European Union and Japan. The look is that of [docs/mockups/phone.html](../../docs/mockups/phone.html), the plan of this piece is [PLAN.md](PLAN.md).

## What is where

| | |
|---|---|
| `Sources/FnqKit` | Everything without a screen: requests to the core, tabs, history, addresses, sealed files, keys, words, EasyList's rules in the form of WebKit |
| `Sources/FnqApp` | The screens, the web views, the shield, downloads, the bridge for fnq's own page |
| `Sources/fnq-checks` | The tests of both, as a program, because Apple's command line tools have neither XCTest nor Testing |
| `App/Main` | The app: it puts the real core, the Keychain and the places on the disk together |
| `App/Share` | "Share" in other apps |
| `App/UITests` | The app in a simulator, used like a person does it, and the site for it |
| `App/project.yml` | The Xcode project is made from it and is not in git |

## Building

GitHub does all of it with `.github/workflows/phone-ios.yml` at every push to `feat/phone-ios`. It keeps the pictures of all screens (`pictures`) and the app (`FnQ-unsigned`) for 14 days, signs nothing and publishes nothing.

Without Xcode, with the command line tools only:

```sh
tools/check.sh                      # builds and tests; `tools/check.sh board` only what has "board" in its name
# Also with the real core, and with a made-up computer over a real connection (cargo build -p fnq-phone --example talk --example desk):
FNQ_TALK=../../target/debug/examples/talk FNQ_DESK=../../target/debug/examples/desk tools/check.sh
tools/check.sh --pictures pictures  # draws the screens, roughly: the system's own parts look different on a Mac
```

With Xcode 26, [XcodeGen](https://github.com/yonaskolb/XcodeGen) 2.49.1, Rust 1.96.0 and Node, from the top of the repository:

```sh
mobile/core/build-ios.sh                    # the core in Rust, 13 minutes the first time
node mobile/pages/build.mjs mobile/ios/pages  # the board's page
mobile/ios/tools/lists.sh                   # EasyList and EasyPrivacy, from their repository at one commit
mobile/ios/tools/project.sh && open mobile/ios/App/FnQ.xcodeproj
```

The launch argument `-fnq-trial` starts a debug build with made-up data in a new folder, and `-fnq-rest 2` lets it exchange by itself after two seconds instead of five minutes. A release build knows neither.

To try the exchange in a simulator, start a made-up computer: `cargo run -p fnq-phone --example desk -- <empty folder> 47201`. It prints a code, which goes into the field "Or paste the code as text". What else it can do stands at the top of `crates/fnq-phone/examples/desk.rs`.

## Onto a real iPhone without the paid program

**Nobody has done any of this yet.** Every way needs an Apple Account, and the last step has to be done by the owner of the phone. Apple's limits for a free account: the app runs for 7 days and then has to be signed and installed again, and a phone takes three such apps at most. The data stays if the app is installed over the old one with the same account.

| Way | What it needs | What speaks for or against it |
|---|---|---|
| **Xcode** on any Mac | Xcode 26 (about 12 GB to load, 40 GB on the disk), a cable once, developer mode switched on in the iPhone (Settings, Privacy & Security). In Xcode: sign in, choose the "Personal Team" for `FnQ` and `Share`, change both bundle ids and the group `group.browser.fnq.FnQ` to names of your own (also in `Shelf` in `Keychain.swift`), run | Nobody but Apple in between. Best way for a first try, also on a borrowed Mac |
| **Sideloadly** or **AltStore Classic** on a Mac or a PC | The file `FnQ-unsigned.ipa` from GitHub, the program, developer mode on the iPhone. AltStore signs anew by itself while the computer is on in the same Wi-Fi | No Xcode and little room on the disk. But a program of somebody else gets the Apple Account: better a separate one made for it. It also decides whether the group for sharing works |
| **SideStore** | As above for the first time, afterwards the phone signs anew without a computer | The same trust, and it leads the phone's own connection through a small VPN |

The app group is allowed for free accounts ([Apple's table](https://developer.apple.com/help/account/reference/supported-capabilities-ios)). If it is missing all the same, everything works except "Share": it says that fnq has to be opened first.

With the paid program (99 dollars a year) come TestFlight, installs for a year, the App Store, and the question to Apple whether fnq may be the phone's default browser.

## How it keeps things

- **Data** lie in Application Support, encrypted by the core. The key lies in the Keychain: only while the phone is unlocked, only on this phone. Data, tabs, history and what sites keep stay out of the phone's backup. Whoever moves to another iPhone opens a backup of the computer there. Downloads lie in Documents, are seen in the Files app and do go into the phone's backup.
- **A key that is missing is never replaced** while there is data. The app says so and offers a backup.
- **Private tabs** share a store that is only in memory. It goes with the last of them. Neither history nor the list of tabs nor the picture that iOS takes of the app knows them.
- **Only fnq's own page reaches the core.** It has a web view of its own and the scheme `fnq-page:`, which no other web view knows. The bridge asks besides who calls: the page itself, not one inside it. Tests: "bridge: …".
- **"Share" cannot open fnq's data.** It has a key of its own, seals what it got, and the app fetches it.
- **`fnq://open?url=…`** opens a page of the web and nothing else, because any site or app can call it.
- **No connection of its own**, except to the person's own computer. Even Apple's question to Google whether a site is known for fraud is off, because it would send parts of addresses. So fnq does not warn of such sites. The address bar shows the real host, and that is all.

## The exchange with the computer

The core does it: [`fnq-phone`](../../crates/fnq-phone/README.md) calls, [`fnq-meet`](../../crates/fnq-meet/README.md) joins. `Exchange.swift` decides when, `LinkScreen.swift` shows it, `Scanner.swift` reads the code.

**Nobody has audited the protection of this connection**, neither the Noise library `snow` nor the exchange itself. The app says so on the screen for connecting.

- **The code is a secret.** The app takes only texts that begin with `FNQ1.`, from its own scanner or from a field that hides what is in it and is emptied at once. The code is not written anywhere. There is no address `fnq://…` for it, because another app could catch that.
- **The camera** is asked for when somebody presses "scan". Its picture goes to the screen and nowhere else.
- **The name** that the computer sees is "iPhone" until the person writes another one. The app does not read the phone's own name.
- **By itself** the app exchanges when it is opened and a computer is paired, at most once in five minutes. If the computer is not there, it says nothing. After an undoing it waits until the person presses "Exchange now", because the exchange would bring everything back.
- **In the background** iOS gives an app about half a minute. Then the exchange is broken off. Nothing is half done, and the next one goes on.
- **What is being written stays.** A card that the exchange has changed or removed meanwhile does not take the text with it: the text is joined, lies next to the other one, or comes back to the board.

## Blocking

`tools/lists.sh` puts EasyList and EasyPrivacy together from their sources. © [The EasyList authors](https://easylist.to/), taken under CC BY-SA 3.0. The app names them, and the lists with their license lie in the app. The phone turns them into rules of WebKit at the first start and keeps the result. On GitHub's Macs that took 28 to 84 seconds; until then nothing is blocked, and the shield is pale.

- What WebKit cannot do is left out: popups, scriptlets, `:has-text` and the like. Of the lists taken now, 113,380 rules block, 1,416 allow, 24,038 hide something, and 3,970 lines are left out.
- **The count shows only what surely was blocked:** a picture, script, style or film that failed to load and that a rule of the lists names. Requests of scripts, frames and fonts are blocked but not counted, because WebKit tells nobody about them.
- New lists come only with a new version of the app.

## What is missing

- How far an exchange has come. The core does not say it yet, so the screen shows only that it runs and for how long.
- The list of what exchanges have replaced in the last 30 days. The core keeps it, and only the last exchange can be undone in the app.
- Books, music, passwords, reader, translation, `.onion`. Books and other things of the computer are shown in a folder, but do not open.
- "Default browser": only Apple can allow it, for members of the paid program. Until then links come through "Share".
- The licenses of the Rust crates are not listed in the app. That has to be done before anybody else gets it.
- Some sites that work offline or send messages: Apple gives service workers only to default browsers.
- iPad: it runs, but nobody has looked at it.

## What is tried and what is not

- **By tests on a Mac:** all of `FnqKit`, its requests also with the real core, and the web views, the shield and the bridge with the WebKit of macOS. The exchange with a made-up core, and with two real ones over a real connection inside one computer.
- **Only in a simulator (iPhone 17, iOS 26):** the app as a whole, with the real core: opening a site, saving it in a folder, selecting text and finding it on the board; private tabs, downloads, blocking, sharing into a folder, and what is still there after a restart.
- **The exchange in the simulator,** against `desk`, a made-up computer on the same Mac with the real core: folders and cards in both directions, the same card changed on both sides, an exchange by itself when the app is opened again, breaking off, undoing, forgetting, an old code, a computer that is not there. The code came as text, because a simulator has no camera. In 50 seconds in the background the simulator never stopped the app, so nobody has seen how iOS ends an exchange. What the app says then is tried with a made-up core only. There is no simulator with iOS 17 at GitHub, so the oldest system that it is built for is untried.
- **By nobody: the exchange with a real computer.** Neither reading a code with the camera, nor the system's question about the local network, nor a real Wi-Fi, nor the page "Phone" of the computer.
- **By nobody:** a real iPhone. So nobody knows how fast the lists are made there, how much memory many tabs take, how it feels under a finger, whether the camera and the microphone work for sites, how a backup out of iCloud Drive arrives, and what VoiceOver really says.
