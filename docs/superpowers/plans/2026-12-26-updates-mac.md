# Updates of FnQ on the Mac: plan

> **For agentic workers:** the owner said to begin, so this is carried out in one session, task by task (superpowers:executing-plans).

**Goal:** a copy of FnQ on a Mac finds, checks and installs new versions from our repository by itself, and the repository follows Helium by itself.

**Architecture:** Helium's updater (Sparkle) is switched on by our patch and pointed at one release of our repository, `updates`, that holds only the feed. The build signs the image and writes the feed. A daily run compares Helium's newest release with the branch `stable`.

**Tech stack:** Chromium patches, Node without packages, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-26-updates-design.md`

## Global constraints

- Feed: `https://github.com/iluvcashnhash/fnq-browser/releases/download/updates/appcast-mac-arm64.xml`
- Look every 86400 seconds and at every start. Preference `helium.services.browser_updates`, on from the start, apart from Helium's services.
- Version: `<Helium's three numbers>.<number of the build>`; it must be higher than the one in the feed.
- Published only from `stable` and `engine/*`. Nothing goes to `build/fnq-engine`: another build runs there.
- Tests never touch the owner's browser: own bundle id, own data folder, mock keychain.

## Review focus

1. Two builds finish in the wrong order: the feed must not go back. (Task 2)
2. The image at GitHub is not the one that was signed: the feed must not change. (Tasks 2 and 4)
3. The secret does not belong to the key in the browser: publishing must stop. (Task 2)
4. The feed is missing or damaged: the browser goes on as before. (Task 3)
5. The same Helium was tried and failed: no new 15 hours every day. (Task 5)

## Tasks

- [x] **1. The browser.** `engine/patches/updates.patch`, `engine/tools/layer.py` (puts `engine/updates.pub` in place of `@FNQ_UPDATE_KEY@`, stops without it), `engine/tools/brand.py` (new text and its Russian), `engine/prepare.sh` (`revision.txt` = number of the build), `engine/package.sh` (Sparkle inside, right key, 86400). Proof: the whole series applies to a clean tree, changed files pass the compiler check.
- [x] **2. The feed.** `engine/tools/feed.mjs`: `newKey()`, `sign(file, secret)`, `add({ image, version, url, notes, system, before, secret, key })`, `check({ feed, image, key })`, `isNewer(a, b)`. Tests in `engine/tools/feed.test.mjs`, one for each of 1–3 above and for text that needs escaping.
- [x] **3. A real update.** `engine/tools/try-update.mjs <app>`: a copy of the app looks at a local feed, takes a signed new version, and is that version after it quits. With a wrong signature and with a broken feed it stays what it was.
- [x] **4. Publishing.** Job `publish` in `.github/workflows/fnq-engine.yml`: image first, downloaded again and checked, then the feed, then `stable` moves.
- [x] **5. Following Helium.** `engine/tools/watch.mjs` (`decide(state)` returns `nothing`, `build`, `again` or `tell`), `.github/workflows/engine-watch.yml`, once a day.
- [x] **6. README** of the engine: how updates work, how to release, what macOS asks.

Done on 2026-12-26 without a build of the browser. Still to be seen in the first build: the small window and the switch of task 1, task 3 with FnQ itself (it passed with a copy of Helium 0.23.4.1), and tasks 4 and 5 at GitHub (they passed against a made-up one).
