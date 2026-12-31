# Signing in and saving logins: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a star in login and code fields that fills from the vault, and an offer to save or update a login after signing in.

**Architecture:** a script in web pages shows the star and reports typed logins. The service worker (`lib/login.js`) ties them to a tab and opens fnq's window (`login.html`). `fnq-host` keeps a waiting password in memory, decides what to ask and does every write.

**Tech stack:** JavaScript modules without a build step, Manifest V3, Rust, `node:test` with Playwright.

**Spec:** [design](../specs/2026-12-23-login-fill-design.md). Read it with this plan: rules are not repeated here.

## Global constraints

- No new permissions, network requests or dependencies. Off until turned on. Dark only. All text in `_locales/en` and `_locales/ru`.
- A password never goes to `chrome.storage`, a log, an error text or a page of fnq. Replies to web pages are `{ ok: {} }` or an error code, nothing else.
- Waiting password: 5 minutes. Remembered login of a tab: 10 minutes. Sign-in judged after 30 seconds at most, a field gone for 1 second, a new password after 3 seconds.
- New code in new files, small hooks in shared ones.
- Tests are silent. Builds and test runs go one at a time through the lock that all sessions on this Mac share. Split them into parts when they run long.
- Commit with `TZ=UTC`, by path, on `feat/login-fill`. Installing and pushing need the owner's yes.

Host tests: `cargo test -p fnq-core --test hold`. Browser tests: build once as in the README, then `FNQ_CHROMIUM=… node --test tests/e2e/<file>`.

## Files

| File | For |
|---|---|
| `crates/fnq-core/src/vault_hold.rs` (new) | The waiting password and what to ask |
| `crates/fnq-core/src/vault_api.rs`, `crates/fnq-host/src/vault.rs` | New requests; screen lock wipes |
| `extension/login-fields.js` (new) | Finds name, password and code fields. Runs in pages, puts `fnqFields` into fnq's own world |
| `extension/login-page.js` (new) | The star, and noticing what was sent |
| `extension/lib/login.js` (new) | The worker's part |
| `extension/login.html`, `login.css`, `login.js` (new) | The window |
| `extension/lib/fill.js`, `background.js`, `lib/options.js`, `manifest.json` | Hooks |

## Review focus

- **Two browser windows or profiles at once:** an offer opens in the window of its own tab, never in another one. (Task 6)
- **The worker or host restarts while an offer waits:** the mark goes away and the window says that the time is over, without an error. (Task 6)
- **A login with an empty name or a very long password** (over 10,000 characters): the first can be saved, the second is not offered. (Tasks 2 and 6)
- **A page that builds its fields late or replaces them while typing** (React): the star moves along, and the typed text still counts. (Tasks 3 and 5)
- **A page with thousands of changing elements:** watching takes no more than 5 ms per 100 ms in the test page. (Task 3)

---

### Task 1: The trial

- [x] Run on 2026-12-23, see [its results](../experiments/2026-12-23-login-window/README.md).

### Task 2: The host

**Files:** create `crates/fnq-core/src/vault_hold.rs`, `crates/fnq-core/tests/hold.rs`; modify `vault_api.rs`, `lib.rs`, `crates/fnq-host/src/{vault,main,key}.rs`, `crates/fnq-host/Cargo.toml`.

**Interfaces (requests and answers):**

- `vault_hold { site, username, password, fresh }` → `{ offer }`. `fresh` means a new password was set. Needs no open vault.
- `vault_offer { offer }` → `{ ask, site, username, fresh, logins: [{ id, title, username }] }`, `ask` one of `none`, `save`, `update`, `pick`, `locked`. Does not count as use of the vault.
- `vault_keep { offer, login: id | null, username }` → `{ done: "saved" | "updated" | "same" }` or `{ exists: { id, title, username } }`. With `login` the name of that login stays and `username` is ignored.
- `vault_drop { offer: id | null }` → `null`; `null` wipes all.
- `vault_for_site { site }` → `{ logins: [{ id, title, username, otp }] }`, `otp` a boolean.
- `vault_fill_code { id, origin }` → `{ code }`, or `wrong_site`.
- `Session::shut()`: `lock()` and wipe all waiting passwords. The screen lock and `vault_lock` use it, the idle timer keeps using `lock()`. `Session::tick` also wipes what is older than `HOLD_MS`.

- [ ] Write failing tests in `tests/hold.rs`, with the `Fake` desktop of `tests/vault.rs` moved to `tests/common/mod.rs`:
  - `every_row_of_the_table`: `none`, `save`, `update`, `pick` with one and with several logins, `locked`. Names `" Ann@x.com "` and `"ann@x.com"` are one name; `www.` is ignored; `http` and `https` are two sites; the trash does not count.
  - `an_update_keeps_the_rest`: title, note, code key, sites and name stay, and the old password is first in `old`.
  - `a_known_name_is_not_saved_twice`: `login: null` with a known name gives `exists` and writes nothing; with the same password `same`.
  - `another_sites_login_cannot_be_updated`: `wrong_site`, nothing written.
  - `the_waiting_password_goes_away`: after `HOLD_MS`, after `vault_drop`, `vault_lock` and `shut()`, `vault_offer` gives `not_found`. After an idle lock it is still there.
  - `no_answer_shows_the_password`: neither answers nor `{:?}` of the session's parts hold it.
  - `an_empty_name_works_and_a_huge_password_does_not`: 10,001 characters give `invalid`.
  - `codes_go_only_to_their_own_site`.
- [ ] Run, see them fail. Implement. Run `cargo test -p fnq-core`: all pass.
- [ ] Feature `trial-data` in `fnq-host`: data folder `fnq-trial`, Keychain service `fnq-browser-trial`. `compile_error!` together with `insecure-test-key`. Unit test under the feature: `data_dir()` ends in `fnq-trial`. Check that nothing in `tools/package` or `.github` uses it.
- [ ] Commit.

### Task 3: Fields and the star

**Files:** create `extension/login-fields.js`, `extension/login-page.js`, `tests/e2e/login.test.mjs`; modify `extension/lib/fill.js`, `extension/background.js` (`fill`).

**Interfaces:**

- `fnqFields.login({ loose }) → { username, password } | null` (elements or `undefined`). `loose` keeps today's wide rule for the panel, the star uses the strict one.
- `fnqFields.code() → HTMLInputElement[] | null`: one field, or 4 to 8 boxes. `fnqFields.isCode(input) → boolean`.
- `fnqFields.put(input, value)`: sets a value as `fill.js` does now and adds the field to `fnqHidden`.
- `fillLogin(login)` and new `fillCode(code)` in `lib/fill.js` use `fnqFields`; callers inject `login-fields.js` into the same document first.
- The page sends `{ login: "star", what: "login" | "code" }`.
- Element name `fnq-login`, closed shadow root, `popover = "manual"`, like `helper-page.js`.

- [ ] Write failing tests with test pages: password form; name only with `autocomplete=username`; name only on `/signin`; newsletter (no star); registration with `new-password` (no star); hidden and covered fields from the `LOGIN` page of `harness.mjs`; one code field; six boxes; PIN, CVC, postal and discount fields (no star); a field added after 500 ms; a field replaced while focused; a "show password" button in the field (the star does not overlap it); `star.click()` by the page does nothing; Tab reaches the star.
- [ ] Test `watching_is_cheap`: a page that changes 2,000 elements every 100 ms for 3 seconds; time spent in fnq's callback, measured by a counter the test puts into the copied file, stays under 5%.
- [ ] Implement, run, and run `run.test.mjs` and `agents.test.mjs`, which cover today's filling. Commit.

### Task 4: The window, filling and codes

**Files:** create `extension/lib/login.js`, `extension/login.{html,css,js}`; modify `background.js`, `lib/options.js`, `manifest.json` (command `login-fill` without a key), `vault.js` (opens with a site filled in: `vault.html?add=<origin>`), `_locales`; test `tests/e2e/login.test.mjs`.

**Interfaces:**

- `lib/login.js`: `state() → { on, never: string[] }`, `turn(on)`, `allow(site)`, `onChange(fn)`, `PAGES`, `start({ request, fill, fillCode, badge, openVault })`. Registration like `lib/helper.js`, but `allFrames: false` and both page files.
- Window actions, only for pages of fnq: `login_look { tab }` → `{ mode: "fill" | "code" | "offer" | "gone", locked, touch, site, logins, offer }`, `login_unlock { tab }`, `login_pick { tab, id }`.
- `show(tabId)` opens `login.html?tab=<id>` as the popup, or as a small window of 360 × 420 if `openPopup` fails. It gives the browser window the focus only when a click of the person began it.
- Remembered per tab in `chrome.storage.session`: `{ id, site, at, document, name }`. Never a password.

- [ ] Write failing tests. The copy of the extension gets an `openPopup` that throws, so that the small window opens and can be driven:
  - star → locked vault → unlock → list → pick → both fields filled, nothing submitted;
  - name first, password on the next page, the chosen login first in the list;
  - no login: the message and the way into the vault with the site;
  - the code by one click after a filled login, into one field and into six; after 10 minutes or on another site the window opens instead;
  - the page moves on while the window is open: nothing is filled, the window closes;
  - a page that sends the window's actions gets no answer;
  - the messages to the page hold neither names nor numbers of logins;
  - an agent's `look` shows the filled fields and the code field as secret.
- [ ] One test keeps the real `openPopup` and finds the popup with `chrome.runtime.getContexts`.
- [ ] Implement, run, commit.

### Task 5: Noticing a sign-in

**Files:** modify `extension/login-page.js`; test `tests/e2e/offer.test.mjs` (new).

**Interfaces:** the page sends `{ login: "name", username }` for a step without a password, `{ login: "sent", username, password, fresh }`, and `{ login: "fields", password: boolean, code: boolean }` after loading and at every change of these two.

- [ ] Write failing tests on the messages that arrive: typed and pasted text; Enter and a click; a password that fnq filled in (nothing); the same, changed by hand (sent); an agent's `page_type` and `page_click` (nothing); a click on "Forgot password?" and on "show password" (nothing); two fields, three fields, `new-password`, repetition that differs (nothing); a PIN field of type "password" that fits the code rule (not a password); a form that leaves the page at once.
- [ ] Implement, run, commit.

### Task 6: Offers

**Files:** modify `extension/lib/login.js`, `login.js`, `lib/options.js`, `_locales`; test `tests/e2e/offer.test.mjs`.

**Interfaces:** `login_keep { tab, login, username }`, `login_drop { tab }`, `login_never { tab }`; settings action `login_show { site }`.

- [ ] Write failing tests: every answer in the table of the spec through the window; wrong password (no offer); wrong password, then "Forgot password?" (no offer); a page that never reloads; a code step in between (the offer waits); a change form that stays; a redirect to another site; a sign-in window that closes itself (the offer goes to its opener); "Not now"; "Never" and bringing the site back; a closed window leaves the mark, the button opens it again, and after 5 minutes the mark is gone and the button opens the side panel; the window opens by itself once; two browser windows; a stopped host; turning it off with an offer waiting; an inactive window (the mark only, then the window on return).
- [ ] The times of the constraints stand at the top of `lib/login.js` as constants, so that a test can shorten them in its copy.
- [ ] Implement, run, commit.

### Task 7: Texts, review, trying out

- [ ] README: what it does, what it needs, its limits; take "an offer to save a login" out of "Not there yet". Add both test files to `tests/e2e/package.json`.
- [ ] `cargo test --workspace`, `cargo clippy --workspace --all-targets`, all browser tests in parts, in Chromium and in Helium.
- [ ] An independent review of the whole branch with the safety section of the spec in hand. Fix what it finds, with a test for each.
- [ ] Build with `trial-data`, install into a separate profile, and try Touch ID, the look and test pages with the owner.
- [ ] Ask the owner before installing. Back up the vault first. Then five or so real sites, where the owner types and clicks.
