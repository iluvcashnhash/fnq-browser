# Listening to books: implementation plan

**Goal:** a book sounds while the person works elsewhere in the browser, with one place for reading and listening.

**Architecture:** the hidden page leads the book (`Aloud`), asks the host for parts through the service worker, turns them into phrases (`spoken`) and hands them to the existing `Reader`. One small script draws the player on fnq's pages and, when allowed, over sites.

**Spec:** `docs/superpowers/specs/2026-12-23-audio-books-design.md`

## Global constraints

- Workspace rules: edition 2024, `unsafe_code = "forbid"`, native replies under 1 MB. Every text of the interface in Russian and English. No `innerHTML`.
- The title of a book is never stored outside the encrypted database. Unencrypted storage holds only the number of the book that sounds, the corner of the player and its switch.
- The hidden page may ask the host for `voice_*`, and for `book_get`, `book_part`, `book_place` of the book that sounds. Nothing else.
- A web page gets no message about the book. The script in its own world gets title, chapter and state, and only a trusted click counts.
- Sentence splitting in `lib/speech.js` stays as it is, because another branch works on it.

## Review focus

1. The person scrolls away while the voice plays: the saved place stays with the voice, and a pause and resume does not jump.
2. A sentence that goes on over the end of a page is said as one, and its mark lies on both pages.
3. A scan of thousands of pages without words answers at once that there is nothing to read.
4. The book is deleted, or the host stops, while it sounds.
5. The worker sleeps while the book is paused for an hour: one click goes on.

## Tasks

Each task ends with its tests passing and a commit.

1. **`lib/book/spoken.js`.** `spoken(body, { part, paged, lang, around, carry }) → { phrases, carry }`, a phrase is `{ text, lang, rest, from, to }` with places `[part, letter]`; `carry` is a sentence that the page did not end. `lib/book/words.js`: the rules for abbreviations, numbers of centuries, units, addresses (`say(line, lang)`), on a text that remembers its places. Tests: `spoken.test.mjs`, one per row of the table in the spec, ru and en, and "every phrase lies where its words are printed".
2. **`Reader`.** `start(list, settings, { at, more, passed })`: a ready list, more phrases on demand without a gap, `passed(i)` for a phrase that was heard to its end. A phrase of a wrong length is made once more, then left out. Tests in `speech.test.mjs`.
3. **Host.** `Book.heard: Vec<(u32, u32, u32)>` (`#[serde(default)]`), `book_place` takes `heard` and joins it; `book_get` returns it. Tests in `books.rs`.
4. **`lib/book/aloud.js`.** `Aloud`: `start(id, at)`, `resume()`, `chapter(by)`, `sleep(what)`, state `{ id, title, cover, chapter, from, to, done, next, sleep }`; saves the place every 5 s and at pause, stop, chapter, end. Tests in `aloud.test.mjs` with a made-up voice and clock.
5. **Worker.** `lib/reading.js`: `listen({ id, at })`, orders `chapter`, `sleep`, the offer to go on, counting for the daily goal, the book's requests.
6. **Reader page.** `lib/book/voice.js` follows the voice; "To the voice" and "Listen from here"; `moved()` leaves the place alone while the voice leads; headphones and check marks in the contents; "listening" on the shelf.
7. **Small player.** `mini.js` (one classic script, own shadow root) on fnq's pages; `lib/mini.js` in the worker for sites, switch in the column of the new tab, question at the first start, sign on fnq's button.
8. **Checks.** e2e `listen.test.mjs` in Chromium and Helium, the whole suite, pictures, README.
