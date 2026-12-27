# fnq's programs on Linux and Windows: plan

> **For agentic workers:** the owner said to begin, so this is carried out in one session, task by task (superpowers:executing-plans).

**Goal:** folders, boards, books, the vault and backups to a folder work on Linux x64 and Windows x64, with all tests of the Mac as green as before.

**Architecture:** one door for each thing that belongs to a system, one file per system behind it. `fnq-shut` shuts in a reader of foreign files. `fnq-windows` is the only place with `unsafe`, for calls to Windows. `fnq-host` keeps the other doors in `src/system/`.

**Tech stack:** Rust 1.96, `seccompiler`, `secret-service` and `zbus` 6, `windows-sys`, `arboard`, `rfd` (Windows only), `argon2`; Node tests in Chromium; GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-27-programs-on-three-systems-design.md`

## Global constraints

- The Mac behaves as before; its code moves unchanged.
- Never an open key, never a reader of foreign files that is not shut in: refuse with a code and say why.
- No new kinds of records or slots. An older fnq reads everything that this one writes.
- Tests use `FNQ_TEST_DIR` and `fnq-host/insecure-test-key`. The real key stores are tried at GitHub only, under a name of their own.
- Only `feat/port-programs` is pushed. `engine/publish.sh`, `engine/tools/finished.mjs` and `fnq-publish.yml` stay as they are.
- Heavy runs on the Mac go through `heavy.lock`.

## Review focus

1. The filter of Linux cannot be set, or the AppContainer cannot be made: nothing of the file is read. (Task 2)
2. A shut-in program opens a file, connects, starts a program: all three fail, and succeed when it is not shut in. (Task 2)
3. No Secret Service: `keychain_missing`, and no key anywhere on the disk. (Task 3)
4. The key exists but cannot be opened (another user, another computer): it is not replaced by a new one. (Task 3)
5. A vault with a password goes to a Mac, to an older fnq, or to another computer: the recovery code opens it, and the password says why it does not. (Task 1)
6. The browser closes within 45 seconds after copying a password: the clipboard is cleared all the same. (Task 4)
7. A request for something that this system lacks: `not_here`, not a crash and not an endless wait. (Task 4)
8. An open page of the Mac looks as before, and no missing feature is drawn on the others. (Task 5)

## Tasks

- [ ] **1. The core.** `Error::{NotHere, WrongPassword, WeakPassword, OtherComputer}`; `vault::{password_method, password_agree, is_password}` (Argon2id, 64 MiB, 3 rounds, with the secret of the computer); `VaultRequest::{VaultSetPassword, VaultUnlockPassword}`; `VaultDesktop::{way, device_secret}`; `vault_status` with `password` and `way`. Quarantine and other browsers' files only on macOS. Free space on every system.
- [ ] **2. `fnq-shut` and `fnq-windows`.** `start(program, args, most_kb) -> Shut { input, output }`, `Shut::ender() -> Ender { kill, memory_kb }`, on Linux `enter()`. The program `fnq-escape` and the test that it does not get out. `fnq-book` calls `enter()` first, `books.rs` uses the door.
- [ ] **3. The key.** `system/{mac,linux,windows}.rs` each with its `Keys`; the errors of `KeyStore` carry a code. A round trip in the real store, run at GitHub.
- [ ] **4. The rest of the host.** `desktop::System`; data folder, picking, opening, clipboard (`fnq-host copy`), watching for the lock, `install` and `bundle`, places. Modules that only the Mac has are left out, and their requests are answered `not_here`.
- [ ] **5. The pages.** `extension/lib/system.js` with `has(name)`; nothing that is missing is drawn; a password for the vault: choosing, unlocking, changing. English and Russian.
- [ ] **6. GitHub.** `.github/workflows/systems.yml`: tests, real key stores, the attempts to get out, browser tests of the scope on both systems.
- [ ] **7. The end.** All tests of the Mac again, the old fnq against data of the new one, README, a note of what nobody has tried.
