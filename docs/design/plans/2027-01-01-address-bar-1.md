# Address bar, part 1: what it knows. Implementation plan


**Goal:** Sums, units, the forgotten layout, the search and the order of the rows, as plain functions with tests.

**Architecture:** Pure modules in `extension/lib/address/` that touch neither `chrome` nor the page, so Node tests them in a second. `lib/score.js` is taken out of `lib/find.js`, so that both fields score alike. The order is described by a file of cases, which the C++ function of part 2 must pass as well.

**Tech Stack:** JavaScript modules, `node --test`.

**Spec:** [`../specs/2027-01-01-address-bar-design.md`](../specs/2027-01-01-address-bar-design.md)

Parts 2 (the way into the address bar) and 3 (look, keys, motion, the field on the new tab) get plans of their own, after the masks have changed how the new tab opens addresses.

## Global Constraints

- Nothing changes for people yet. `newtab.js`, `newtab.html`, `background.js`, `manifest.json` and `_locales` are not touched.
- No network, no currencies. Russian and English.
- Eight rows at most while typing, six before. The search is always first or second.

## Review Focus

- `1,000 * 2` is 2000 in English and 2 in Russian (task 1).
- Dates, phones, versions and addresses are never sums (task 1).
- Very long or deeply nested text must not freeze or throw (task 1).
- Names of programs such as `https`, `html`, `nginx` are not taken for Russian (task 2).
- An often visited page must not push a folder from the first place (task 4).

### Task 1: Sums and units

**Files:** create `extension/lib/address/sum.js`, `tests/e2e/address-sum.test.mjs`

**Produces:** `sum(text: string, language: "ru" | "en") => { text, copy } | null`. `text` is shown, `copy` has neither spaces between thousands nor a unit.

- [x] Tests, failing; code; tests pass; commit.

### Task 2: The forgotten layout

**Files:** create `extension/lib/address/layout.js`, `tests/e2e/address-layout.test.mjs`

**Produces:** `otherLayout(text) => string | null` (null if both alphabets or no letters), `mistyped(text) => boolean`: the text cannot be a word in its own layout and can be one in the other.

- [x] Tests, failing; code; tests pass; commit.

### Task 3: One score, one search over loaded data

**Files:** create `extension/lib/score.js`, `extension/lib/address/look.js`, `tests/e2e/address-look.test.mjs`; modify `extension/lib/find.js` (imports `plain`, `score`, `shownUrl`)

**Produces:** `look(data, text, { ownTab }) => row[]`, every row with `kind`, `title`, `score` and the fields that `find()` gives it; one row for an address, the tab before the bookmark before the rest. `begin(data, { ownTab, folder }) => row[]` for the empty field. `data` has `tabs, folders, boards, cards, archive, books, media, things, actions, pages`, each may be missing.

- [x] Tests, failing; code; tests pass; commit.

### Task 4: The order

**Files:** create `extension/lib/address/order.js`, `tests/e2e/address-order.json`, `tests/e2e/address-order.test.mjs`; add all four tests to `tests/e2e/package.json`

**Produces:** `order({ text, rows, sum, address, fix }) => row[]`. `address` is `{ title, url, typed }`; `typed` says that it was typed in full. `fix` is `{ text, found }`. Search rows are `{ kind: "search", query }`.

- [x] Cases and test, failing; code; tests pass; commit.
