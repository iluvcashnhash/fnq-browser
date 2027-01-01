# Folder lock and incoming links: plan

**Goal:** a folder can be locked behind Touch ID, and links from other programs are sorted into folders.

**Architecture:** `fnq-core` decides what is shut, in one gate in front of `api::handle`. The host asks the person. The extension closes tabs and sorts links.

**Spec:** `docs/design/specs/2027-01-01-lock-and-links-design.md`

## Constraints

- New data goes into new tables (`locks`, `routes`), never into `Record` or `Target`: an older fnq must read everything.
- `unsafe` stays forbidden. No new dependencies.
- Interface texts in `en` and `ru`; new keys begin with `lock` or `incoming`.
- New code in new files, small hooks in shared ones: other branches change `background.js` and `newtab.js`.
- Tests are silent and never touch the real data, Touch ID or the clipboard.
- Commit with `TZ=UTC`. Heavy runs through `lockf -k ~/fnq-browser-backups/heavy.lock`.

## Review focus

1. A request that was forgotten by the gate gives out shut content. The gate matches every `Request` without a catch-all arm, so a new one does not compile until it is placed.
2. A folder inside a shut folder, and its boards, leak through a list that only knows the locked folder itself.
3. Locking while the folder's tabs are the only ones of a window closes the window.
4. The host stops and starts: everything is shut, but the tabs are still open.
5. A restored or self-opened tab is mistaken for a link from outside.

## Task 1: the lock in the core

**Files:** create `crates/fnq-core/src/lock.rs`, `crates/fnq-core/src/api/gate.rs`, `crates/fnq-core/tests/lock.rs`; change `lib.rs`, `store.rs`, `api.rs`, `flash.rs`.

**Produces:**
- `Error::Shut`, code `folder_locked`.
- `Desktop::can_confirm() -> bool` (false) and `Desktop::confirm() -> Result<bool>` (`NotHere`).
- `lock::Opened` (what is open, in memory), `Store::share(Arc<Opened>)`.
- `lock::Closed::read(&Store)`, `.folder(id)`, `.board(Option<&str>)`.
- Requests `lock_set {id,on}`, `lock_open {id}` → `{cancelled}` or `{}`, `lock_shut {}`, `lock_state {}` → `{shut:[{id,name,color}]}`, `lock_keep {id,tabs}`, `lock_tabs {id}` → `{tabs}`.
- `folder_list` rows: `lock: "shut"|"open"`, `kept: n`; a shut one has no items; folders inside it are left out.

- [ ] Tests first, one behaviour each: a locked folder lists without items and its insides are gone; every kind of request about it fails with `folder_locked` (items, shelves, boards, cards by id, arrange, move, delete); search, board list, trash list, shelf find, flashcards and export leave it out; a refused question opens nothing; opening gives everything back; `lock_shut` shuts it again; a second store on the same file is shut; kept tabs are written while shut and read only while open; removing the lock asks; without `can_confirm` no folder can be locked; deleting a folder drops its lock.
- [ ] See them fail, write the code, see them pass: `cargo test -p fnq-core`.
- [ ] Commit.

## Task 2: the host asks the person

**Files:** change `crates/fnq-host/mac/helper.swift`, `src/desktop.rs`, `src/main.rs`; create `src/lock.rs`.

- [ ] `fnq-mac confirm`: `LAContext.evaluatePolicy(.deviceOwnerAuthentication)`, exit 2 when cancelled.
- [ ] Test build: a file `confirm` in the data folder with the text `no` refuses.
- [ ] `open_store()` shares one `Opened`; `lock_open` and `lock_set` with `on:false` run on a thread of their own; the first opening starts the watch for screen lock and sleep, which shuts all and announces `folders`.
- [ ] `cargo test -p fnq-host`, build with the test features, commit.

## Task 3: the lock in the browser

**Files:** create `extension/lib/lock.js`, `tests/e2e/lock.test.mjs`; change `background.js`, `lib/folders.js`, `lib/folder-menu.js`, `lib/home.js`, `panel.js`, `space.js`, `lib/system.js`, `_locales`.

**Produces:** `folders.closeShut(shut) -> {id: sites[]}`; `lock.settle()`, `lock.open(id, windowId) -> boolean`, `lock.start()`, `lock.actions`.

- [ ] Browser tests first: locking closes the group and the folder and board pages and keeps the window; the card shows a lock and no content; a click asks and opens; a refusal opens nothing; the kept tabs come back by one button; switching with the keys skips a shut folder; an agent-like `switch` without asking fails; idle and a restarted host shut it.
- [ ] Write, pass, commit.

## Task 4: rules and links

**Files:** create `crates/fnq-core/src/routes.rs`, `extension/lib/incoming.js`, `extension/route.html`, `route.js`, `tests/e2e/incoming.test.mjs`; change `store.rs`, `api.rs`, `manifest.json`, `background.js`, `lib/folder-menu.js`, `_locales`.

**Produces:** `route_list {}` → `{routes:[{site,folder}]}` (without shut folders), `route_set {site,folder|null}`, `route_for {url}` → `{folder,shut}` or null.

- [ ] Core tests first: the closest site wins; `www.` and case do not matter; a deleted folder takes its rules; shut folders are not listed but still found.
- [ ] Browser tests first: a tab opened from outside goes into the folder of its site; one opened by fnq or typed does not; without a rule the sign appears and its window moves the tab and can remember the site; a shut folder asks, and a refusal leaves the tab.
- [ ] Write, pass, commit.

## Task 5: the whole

- [ ] All Rust tests, then all browser tests through the queue.
- [ ] Old reads new: the installed commit reads and rewrites data that has locks and rules.
- [ ] Look at the screens in pictures. Update `docs/features.md`.
