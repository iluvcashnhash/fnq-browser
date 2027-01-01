# Joining and exchange (piece C2): detailed plan

> **For agentic workers:** carried out in one session, test first (superpowers:executing-plans). Belongs to `docs/superpowers/plans/2026-12-27-phones.md`; it lies here because this piece may change only its own files.

**Goal:** a phone and a computer end with the same folders, boards and cards, and no text is ever lost.

**Architecture:** `fnq_core::rows` gives and takes the raw JSON of the exchanged rows. `fnq-meet` joins three such states without touching a store, keeps what it must remember in `meet.fnq`, and carries everything over a Noise channel on any `Read + Write`.

**Tech stack:** Rust 1.96, `snow` 0.10.3 (Apache-2.0 or MIT, never audited), `rusqlite`, `serde_json` with `float_roundtrip`, `sha2`.

## Global constraints

- Changes only `crates/fnq-meet/`, `crates/fnq-core/src/rows.rs`, a line in `lib.rs`, a line in `Cargo.toml`, `Cargo.lock`.
- What is written into `records` can be read by the fnq of `f463140`; anything new gets a table of its own.
- A row that this fnq does not know, or a broken one, is never written, never sent, never removed.
- Made-up data only. Builds and tests go through the lock.

## How it stays whole

1. **One moment decides.** Rows and the mark "this data has agreed on state H with that partner" are written in one transaction of `data.fnq` (table `meets`). `meet.fnq` is written before it and tidied after it. A crash anywhere leaves a mark that fits the rows.
2. **The computer writes first, then the phone.** No protocol can make both write in the same instant. The computer keeps the state that the phone had sent, until it hears that the phone has written too. If the last word gets lost, that state is the common ancestor of both, and the next exchange ends the same.
3. **Changes made while an exchange runs** are joined once more at the moment of writing, inside the transaction.
4. **The mark also protects against old data.** Data that came back from a backup has an old mark or none. Then nothing counts as agreed, and nothing is removed.

## Review focus

1. Both sides changed the same card, and the connection breaks at any step: no text is lost, trying again ends equal. (Task 6)
2. Rows of unknown kinds, broken rows, a row whose id belongs to a book here: left alone, no crash, never written. (Tasks 1, 5)
3. The phone was told "done", the computer was not heard, or the other way round: no doubled cards. (Task 6)
4. The data of one side is an older copy: nothing gets removed on the other. (Task 5)
5. A folder is removed here and something is put into it there: it stays as a whole. (Task 3)
6. A stranger connects, or a used or old code is shown: no byte of an answer. (Task 4)
7. A phone sends an app or file of the computer with another path: not taken over, because a click would open it. (Task 5)
8. One phone and two computers: what only one of them has survives on all three. (Task 5)

## Tasks

- [x] **1. `rows.rs`.** `Table`, `Row`, `all`, `strange`, `sound`, `put`, `remove`, `fields`, files (`files_of`, `has_file`, `begin_file`, `lay_aside`, `take_back`), the mark (`mark`, `set_mark`), `seal`, `unseal`, `beside`. Tests in the file.
- [x] **2. Lines** (`lines.rs`). Three texts joined line by line; both insertions at one place stay; a clash is told, never solved by dropping.
- [x] **3. Joining** (`state.rs`, `join.rs`). One test for every rule.
- [x] **4. The way** (`code.rs`, `channel.rs`). The code, pairing, known partners, strangers, broken frames.
- [x] **5. Memory and exchange** (`ledger.rs`, `exchange.rs`). Mark, agreed states, 30 days, undo, the question, files.
- [x] **6. Hard tests** (`tests/`). A break at every step; thousands of random changes; the fnq of `f463140` as the old side.
- [x] **7. README**, a review by fresh eyes, push, a note for the other sessions.
