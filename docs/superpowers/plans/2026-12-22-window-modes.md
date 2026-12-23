# Window modes implementation plan

**Goal:** vertical tabs, combinable window modes and a window switcher in the extension.
**Architecture:** the service worker owns the state (`lib/modes.js`); the panel and the switcher only show it and send actions.
**Spec:** [design](../specs/2026-12-22-window-modes-design.md)

## Global constraints

- No new permissions, network requests or dependencies. Text in English and Russian. Dark theme only.
- Window names and modes in `storage.session`, sets in `storage.local`.

## Tasks

- [x] **1. `lib/modes.js` and actions.** `look(windowId) -> {name, modes: {tabs, folder, quiet, full}, active, groups}`, `change(windowId, modes)`, `rename(windowId, name)`, `sets()`, `saveSet(name, modes)`, `removeSet(id)`, `list()` with the last used window first, `focus(windowId)`.
- [x] **2. Panel bar:** window name, mode buttons, sets, a dialog for the name and for removing sets.
- [x] **3. `strip.js`:** the vertical list. Rows are kept between updates, so a changing title never eats a click or the focus.
- [x] **4. `windows.html`:** the switcher and the `windows` command.
- [x] **5. README, design notes, tests in `tests/e2e/run.test.mjs`.**

## Review focus

- Modes of one window do not leak into another.
- A tab muted by a person stays muted after Quiet goes off.
- A tab moved out of a quiet window gets its sound back.
- Dragging a tab next to one of another folder moves it to that folder.
- Text typed into the search survives tab updates.
