# Address bar, part 2: fnq's finds in the browser. Implementation plan


**Goal:** What fnq finds stands in the address bar in the agreed order, and a row opens what it names.

**Architecture:** The browser asks fnq through the events of `chrome.omnibox` and gets one answer as JSON. It makes rows of it, scores them together with its own and puts all in order (`fnq_order.cc`, plain C++). A row that is no page carries an action of the engine, which sends the row back to fnq. The code that loads pages stays as it is.

**Tech Stack:** Chromium 159 C++, JavaScript modules, `node --test`, `clang++`.

**Spec:** [`../specs/2027-01-01-address-bar-design.md`](../specs/2027-01-01-address-bar-design.md)

## Global Constraints

- Only fnq's id is asked. `ExperimentalOmniboxLabs` stays off, and no keyword `fnq` is registered.
- No event in a private window, in keyword search, or for text that begins with `!` or `@`.
- Before typing fnq gets an empty text, never the address of the page.
- Enter waits for a pending answer at most 120 ms.
- The patch is the last in `series`. No build is started.

## Review Focus

- An answer for another text, or for another window, must not be shown.
- Rows of a folder that has just been locked must not flash up at the next use.
- fnq is missing, slow or answers nonsense: the browser's own rows stay, Enter works.
- More typing after Enter was pressed must not open the old row.
- The service worker has slept: the row that comes back must be enough to open it.

## The answer

`suggest([{ content: JSON, description: "fnq" }])` with `{ text, rows, sum: { text, copy } | null, fix: { text, found } | null }`. `text` is what was asked. A row has `kind`, `title`, `note`, `url`, `extra` (also searched), `visits`, and for fnq whatever it needs to open it. Back comes `onActionExecuted({ actionName, content })`: `open`, `back` or `tab`, and the JSON of the row.

### Task 1: The order in C++

**Files:** create `engine/chromium/components/omnibox/browser/fnq_order.{h,cc}`, `engine/tools/order.test.mjs`

**Produces:** `fnq::Words`, `fnq::Score`, `fnq::Order(rows, meant) -> indices`. The test makes a small program of the cases in `tests/e2e/address-order.json` and runs it.

- [x] Test, failing; code; pass; commit.

### Task 2: The engine

**Files:** create `engine/chromium/components/omnibox/browser/fnq_rows.{h,cc}`, `engine/patches/address-bar.patch`; modify `engine/patches/series`, `engine/tools/layer.py` (manifest key `omnibox`)

**Produces:** `UnscopedExtensionProvider::{FnqWaits, SetFnqAnswer, ArrangeFnq}`, `UnscopedExtensionProviderDelegate::{StartFnq, GetFnqOpener}`.

- [x] Code; the patch applies on a clean tree with all others; no new errors of the compiler in any changed file; commit.

### Task 3: fnq's side

**Files:** create `extension/lib/address/answer.js`, `extension/lib/address/keep.js`, `tests/e2e/address-answer.test.mjs`; modify `look.js` (`extra`), `background.js`

**Produces:** `answerTo(text, data, { language, ownTab, folder, history }) -> answer`, `start({ call, open })`, `forget()`.

- [x] Tests, failing; code; pass; commit.

## Left for part 3

Actions that the new tab page draws itself or that need the side panel (*New folder*, the shelves, the vault, the calendar and others), *Close the folder*, pictures and marks in the rows, the headings before typing, `⌥⏎ ⇧⏎ ⌘⏎`, the button with the corrected text, and the field on the new tab. Chromium's own shortcuts to settings, such as clearing the history, no longer appear while typing and could become actions of fnq.
