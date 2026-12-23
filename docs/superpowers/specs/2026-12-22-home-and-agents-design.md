# Home page and agents design

## Why

The owner asked for four things: a convenient link to Codex and Claude Code, folders that can be told
apart at a glance, stickers and tasks at the side of the new tab, and honest numbers about what was blocked.

## Decided by the owner

- Codex and Claude Code may do **everything except see the body of secrets**: read tabs, open, close, click and type, and manage folders, notes and tasks.
- The rest of this design was shown to the owner with a sketch and accepted with that answer.
- This is a link to the owner's own agents. fnq still has no assistant of its own.

## Folders

A folder may carry a `look`: an avatar (a sign from fnq's set, an emoji or a picture) and a cover (plain, tinted, solid or a picture).
Pictures are made smaller in the page and lie encrypted next to the pictures of the boards. A folder without a `look` stays as it was.

## The space of a folder

A click on a folder opens a page of its own. The owner accepted it with a mockup on 2026-12-23.

- **Together on one page:** open and saved tabs, the notes of the folder's board, and files, programs and searches. Every block can take the whole width. In a narrow window they stand in one column.
- **One field** searches in the folder and adds to it: an address becomes a site, words become a note or a saved search. What Enter will do is always written under the field.
- **Several things at once** can be opened, saved, moved to another folder and removed. Removing always offers to undo it.
- **Sites are not opened by themselves.** Opening a folder used to open up to 20 saved sites. Now it shows the page, and a button opens them all.
- **Files.** One that is picked stays where it is, and the folder keeps its path. One that is dropped or pasted is copied, encrypted, onto the folder's board, because the browser does not tell where it came from. Removing either never touches the file on the Mac.
- **The page lives in the folder's tab group**, once per window. The board stays as it is; the page only reads and writes its cards.
- **Undo** of removed items is kept in the host's memory, so that no page can name a path for the host to open.

## Stickers and tasks

They are ordinary cards on a board of their own, so search, trash and export work already.
Tasks are one card with a Markdown checklist. The column stands at the right of the new tab. In a narrow window it opens from a button.

## What was blocked

- Helium's uBlock Origin does the blocking. fnq sees every request that was stopped (`ERR_BLOCKED_BY_CLIENT`) or swapped for an empty script, through `webRequest`. This was tried in Helium 0.23.4.1.
- Which kind it was comes from the public lists that Helium ships: ads, trackers, dangerous sites. `tools/blocked-lists.mjs` puts them into one readable file. The malware list also names 150 000 single files on shared hosts. Those are left out because of their size. What the lists do not name by address is "other". Harmful files come from fnq's antivirus.
- Only numbers per day are kept, on the device, never addresses.
- It is off until the owner turns it on, because the browser must let fnq see the addresses of all requests.
- Not counted: elements that are only hidden, requests before it was turned on, private windows.

## Agents

```
Codex / Claude Code -- starts --> fnq-host agent   (MCP over stdio)
                                     | unix socket, only while access is on
                                  fnq-host         (started by the browser)
                                     | native messaging
                                  service worker   asks the owner, acts, writes the log
```

- **Off by default.** Without access there is no socket. There is never a network port, so sites cannot reach it.
- **Asking.** The first use by a program opens a window that names the agent and the app that really started it. The owner picks: ask before every action, do not ask, or refuse. The answer holds until the browser closes. "Stop" ends it at once.
- **Always asked,** in either mode: filling in a saved login.
- **Secrets.** Agents get titles and sites of logins, never usernames, passwords, codes, cards, addresses or keys. fnq fills a login itself. Values of password, card and code fields are never read, and a field that fnq filled in or that ever was a password field stays unreadable, also after "show password". A site may still write the username on its own page after signing in. A password that fnq filled in, private keys, common access tokens and card numbers are cut out of everything an agent receives. There is no tool for screenshots or for running code in a page, because both would go around this.
- **Pages are not trusted.** Page text is handed over marked as data, and fnq's own pages and the browser's pages are out of reach.
- **Log.** Every call is listed with time, agent, action, place and result. It lives in memory until the browser closes, like the antivirus results.
- **Connecting.** fnq shows the exact command (`codex mcp add`, `claude mcp add`) and runs it only on a click. It edits no settings files itself.

Limits: an agent that already runs commands on this Mac can do what the owner can do, with or without fnq. What an agent reads goes to its maker's cloud. Cutting out tokens works on known shapes only. Clicks are made by script, and a few sites ignore those.

## Approaches considered

| Approach | Gain | Cost |
|---|---|---|
| **MCP server inside `fnq-host` (chosen)** | One program for both agents, uses the browser the owner is signed in to | A socket that needs care |
| Chrome's remote debugging port | Ready-made tools | Any program on the Mac gets everything, passwords included |
| A chat inside fnq | Nothing to connect | The owner decided against a built-in assistant |

| Kind of blocked request | Gain | Cost |
|---|---|---|
| **Public lists shipped with fnq (chosen)** | Works offline, can be checked | Some requests end up in "other" |
| Read uBlock Origin's counters | Exact | Another extension cannot read them |
| Count inside fnq's own build | Exact | Needs stage 2 |
