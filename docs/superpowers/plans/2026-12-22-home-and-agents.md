# Home page and agents implementation plan

**Goal:** folder looks, stickers and tasks, blocked-request numbers, and an MCP link for Codex and Claude Code.
**Architecture:** the extension decides and acts; `fnq-host` stores data and carries agent calls between a unix socket and the browser.
**Spec:** [design](../specs/2026-12-22-home-and-agents-design.md)

## Global constraints

- No network requests, no telemetry. Text in English and Russian. Dark theme only. Tests use synthetic data.
- Agent settings of Codex and Claude Code change only on a click by the owner.
- A reply of the host stays under 1 MB.
- New code goes into new files; shared files get small hooks, because another session edits them.

## Tasks

- [x] **1. Agent bridge in Rust.** `agent.rs` (`Service`: `agent_on`, `agent_off`, `agent_reply`), `mcp.rs` (`fnq-host agent`), `agent_tools.json`, `agent_setup.rs` (`agent_apps`, `agent_connect`, `agent_disconnect`).
- [x] **2. Agent side in the extension.** `lib/agents.js` (consent, dispatch, log), `lib/page-tools.js` (look, click, type), `lib/redact.js`, `agents.html`.
- [x] **3. Blocked numbers.** `lists/`, `lib/blocked.js` (`kindOf(url)`, day counts), a script that makes the lists.
- [x] **4. Folder looks.** `Folder.look`, `folder_look`, picture files counted as used, `lib/look.js` with the dialog.
- [x] **5. Stickers and tasks.** `home` (one op that makes the board and the task card), `lib/tasks.js`, `lib/home.js`, the side column.
- [x] **6. README, main design notes, screenshots wide and narrow, whole test run in Chromium and Helium.**
- [x] **7. The page of a folder.** `items_remove`, `items_restore`, `items_move`; `openPage`, `openIn`, `moveTabs` in `lib/folders.js`; `space.html`, `space.js`, `space.css`; `lib/paper.js` shared with the stickers; `tests/e2e/space.test.mjs`.

## Review focus

- An agent asks for a tab that shows fnq's vault or a browser page: refused.
- A page navigates between "look" and "click": the click fails instead of hitting something else.
- The password that fnq filled in is echoed by the page: cut out.
- Access is turned off while a call waits for the owner: the call ends with an error and nothing happens.
- Old folders without a `look` open unchanged.
- A sticker or task is changed in two windows: nothing is lost silently.
