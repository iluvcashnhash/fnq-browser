# Updates of FnQ, and FnQ for Windows

Approved by the owner on 2026-12-26: updates on the Mac first, then Windows. An Apple certificate comes later.

## Why

People download FnQ once and never think of versions again. Helium has about eight releases a month, most of them with security fixes, and today FnQ gets none of them.

## What people get

- FnQ looks for a new version at every start and once a day, downloads it, checks its signature and prepares it.
- As soon as it is ready, a small window at the top of the browser says so, not days later. A restart puts it in; tabs come back.
- A switch on the page "About FnQ" turns this off. It is on from the start and does not depend on Helium's services, which stay off until somebody allows them.
- FnQ asks GitHub and nobody else. GitHub sees an address on the network, as with every download, and nothing about the person is sent.

## Two sources, one way to people

A copy of FnQ cannot take the engine from Helium: that would wipe out everything of ours. So the repository watches Helium, and copies watch the repository.

| What is new | Who notices | What happens |
|---|---|---|
| Helium | the repository, once a day | builds FnQ on it, tests it, publishes it without a person if all is well |
| fnq itself | the owner decides | the branch `stable` moves, the same build and tests, then it is published |

`stable` is what people have. Features that are not finished never get out with a fix of the engine, because that is built from `stable`. A build from any other branch is never published.

## Rules

- Every download is signed with a key of our own (Ed25519). The public half is in the browser. The secret half is known only to GitHub's runs from `stable` and `engine/*`, and the owner keeps a copy.
- The feed never goes back to an older version, also when two builds finish in the wrong order.
- The last number of a version is the number of the build, so it always grows: `0.23.4.57`.
- If Helium changed something under one of our patches, the build stops, nobody gets anything, and the old version goes on working.
- No free Mac at GitHub is not a failure: the build is tried again the next day.

## Known limits

- Without an Apple certificate macOS takes every version for a new program. After an update it can ask again for the Keychain and for permissions such as the camera. The first download must be allowed by hand.
- Versions without an updater, also those built until now, need one download by hand.
- A new version is a download of the whole app, about 110 MB.

## Approaches

1. **Helium's own updater (Sparkle, on Windows WinSparkle), pointed at our repository.** Tested by many apps, signs and checks, already wired into the settings and the restart. *Chosen.*
2. An updater of our own in `fnq-host`. It would have to replace a running app and would be new code at the most dangerous place.
3. Only a notice with a link. Simple, but people would stay on old versions with known holes.

## Windows

A project of its own, with its own design once updates work on the Mac. Agreed for the first version: the browser, folders, boards, books, the vault and updates. Reading aloud, the antivirus, translation and the calendar later. There is no certificate, so Windows warns before the installation.
