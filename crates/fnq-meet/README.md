# fnq-meet

Joins the folders, shelves, boards and cards of a phone and a computer, with their files. Works over anything that reads and writes. Nothing here opens a port or looks for a device: that is the caller's part.

`snow` (the Noise protocol) has never been audited, and neither has this crate. Say so wherever it is offered.

## The computer (`fnq-host`)

```rust
// The page "Phone" is open: a new code, good for five minutes and one phone. A new call ends the last code.
let (mut link, code) = Link::invite(&store, "Name of the computer", vec!["192.168.1.5:47123".into(), "name.local:47123".into()], now)?;
// Or only for phones that were paired before.
let mut link = Link::listen("Name of the computer");

// For every connection, one after another, in a thread that has opened a `Store` of its own:
let report = link.serve(stream, &store, now, |question| ask_the_person(question))?;
```

- `now` is the time in milliseconds since 1970, like everywhere in fnq.
- Listen only while the page is open or a phone is connected. Whoever has neither a valid code nor a known key gets not a single byte; `serve` answers `Error::Stranger`. (Somebody who has recorded the first message of a known phone in the same network and sends it again gets the 50 bytes of an answer that they cannot read, and no further.)
- `serve` reads until the other side says something. **Set timeouts on the socket** (about 30 seconds: a stranger may connect and say nothing, while a phone always goes on at once), and take the next connection only when this one has ended.
- **Right before each backup** call `before_backup(&store)`. It writes a new number into the data. Only with that can a phone that begins with this backup prove from where it goes on.
- The closure is called when an exchange would remove more than 20 things, or more than half (and more than 5) of what is in a folder or on a board, here or on the phone. A card of whose words none stays counts too, and so does an item or a bookmark that would lead elsewhere. Every exchange is counted by itself. It may wait for the person as long as it likes. It answers `Remove`, `Keep` (nothing gets removed, all the rest is exchanged) or `Stop` (nothing changes anywhere). The page can go away meanwhile: then answer `Stop`.
- After an exchange with `added + changed + removed > 0`, tell the open pages to read their lists again. An open card that has changed has a new `rev`, so saving the old text gives `conflict`, as with two windows.
- `Report::finished == false`: the computer has written, and the phone has not said that it has too. Nothing has to be done. The next exchange makes up for it.

## The phone (`fnq-phone`)

```rust
let mut link = Link::accept(&store, &text_of_the_code, "Name of the phone", now)?;   // after reading a code
let mut link = Link::known(&store, &peer.id)?;                                        // a computer from `peers`
for address in link.addresses() { /* connect; the first that answers is the stream */ }
let report = link.exchange(stream, &store, now)?;
```

- After an error, connect and call `exchange` again on the same `Link`. **While a code is being used, try at least twice:** if the connection broke in the middle of pairing, the phone cannot know whether the computer has heard its name, so it tries with the code and without it in turn. If both fail, a new code has to be read.
- The read timeout must be long (10 minutes) once `exchange` runs, because the person at the computer may be thinking about a question. Connecting may have a short one.
- `Error::Stopped`: the person at the computer has said no. An old or used code shows as `Error::Broken`, because the computer says nothing at all.
- Right after the phone's data came out of a backup, before anything else changes it, call `took_copy(&store)`. If it is a backup of the computer that gets paired, the first exchange also knows what was removed since. Without it, or if the computer did not call `before_backup`, the first exchange adds everything of both sides and removes nothing.

## Both

| | |
|---|---|
| `peers(&store)` | The paired devices: name, time of the last exchange (`seen`, 0 for none), addresses |
| `forget(&store, id)` | Ends a pair. What was exchanged stays |
| `undo(&store, now)` | Takes back the last exchange that has changed something **here**, once. What was changed since then stays |
| `kept(&store, now)` | What exchanges have replaced (`before`) in the last 30 days, the newest first |
| `bring_back(&store, kept.id, &(row.table, row.id), now)` | One row of that. If something else is in its place now, both stay |

**Undoing is only for this device.** It never removes anything on another one, so the next exchange brings back what that one still has. Tell the person, and offer to remove the pair.

`Error::code()` gives a name for a translated message: `meet_broken`, `meet_stranger`, `meet_bad_code`, `meet_other_computer`, `meet_stopped`, `meet_rules`, `meet_they_are_old`, `meet_we_are_old`, or one of the core.

There is no progress yet: with many files the first exchange takes long and says nothing. Files that have arrived stay after an error, and the rest goes on from the last whole half-megabyte.

## The code on the screen

`FNQ1.` and then base64url without padding of these bytes:

| Bytes | |
|---|---|
| 32 | public key of the computer (X25519) |
| 32 | one-time secret |
| 1 + n | name of the computer: length, UTF-8, at most 60 bytes |
| 1 + n, 1 to 6 times | addresses `host:port`, the best one first; IPv6 in square brackets |

With a short name and two addresses that is about 170 characters. The text is a secret as long as it is valid: whoever has it can pair a phone. Show it as a picture, never log it.

## The way

- The first byte is 1 (with a code) or 2 (known). Then come Noise messages, each after its length in two bytes, big-endian. Inside, a message has its length in four bytes and may go over many Noise messages. All rows of one side may have 64 MB. A message is JSON, or a part of a file.
- With a code: `Noise_XXpsk0+psk3_25519_ChaChaPoly_SHA256`. Known: `Noise_KK_25519_ChaChaPoly_SHA256`. Prologue: `fnq-meet 1`.
- Plain `XXpsk3` would make the computer answer the first message of anybody. With `psk0` the first message already proves that the phone has read the code.
- The order of the messages stands at the top of `src/exchange.rs`.

## What is written where

- **`meets` in `data.fnq`:** for each partner a mark with the exchange on whose result this data goes on. It changes in one transaction with the rows, so data from a backup brings an old mark, and then nothing counts as agreed and nothing gets removed. Under `copies` lie the numbers of the backups that this data has lived through.
- **`meet.fnq`, `meet.files`** next to the data: keys, partners, the last agreed state (only on the computer), and what was replaced. Sealed with the key of the data. They do not belong into a backup: the private key must stay on its device.

The computer writes first and the phone after it. No protocol can make both do it in the same instant. If the connection breaks between the two, the computer still has the state that the phone had sent, and the next exchange goes on from there.

## Rules of joining

What one side has changed is taken over. What one side has removed goes, unless the other side has changed it. Then:

- **Folders** are joined by name, color, picture, parent, and item by item. A removed folder, board or group into which the other side has put something, or in which it has changed something, stays as a whole.
- **Cards** are joined by text, place, size and lines apart from each other. A text that both have changed is joined line by line. Where both have changed the same lines, there are two cards. Cards thrown away count as removed.
- **Both have changed the same small thing** (a name, a color, a place): the computer's stays. If the computer's data came back from a backup and the phone goes on from a later exchange, the phone's stays.
- **Home tasks** of two devices that have never met become one list.
- **The same page** saved in the same folder by both is there once. Programs and files are not compared: the same path on two computers can be something else.
- **Rows of a newer fnq** that one side cannot read, broken rows, and ids that belong to a book or something else on the other side stay on each side as they are. `Report::left_alone` counts them.
- **Programs and files** open with a click. The computer never takes one from a phone, and the phone cannot make one lead elsewhere; it can rename, move and remove them. One that the phone has from another computer stays on the phone, and `left_alone` counts it. The computer remembers which these are, so they count as removed on neither side.
- Addresses other than `http` and `https` are not taken from the other side.

`tests/rules.rs` has a test for each of them.

## Tests

`cargo test -p fnq-meet`. More random changes: `FNQ_MEET_SEED=7 cargo test -p fnq-meet --test random`. With an old fnq on the same data: see `tests/old.rs`.
