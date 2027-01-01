# Window modes design

## Why

The owner wants vertical tabs, a fast way to move between windows that are set up differently, and modes that combine freely. The likely use is one window per kind of work.

## What it does

- **Modes of one window**, switched on and off in the side panel:
  - **Tabs:** a vertical list with search, close, pin and drag to reorder. It takes the place of the folder pages; the folder rail stays.
  - **Folder:** the list shows only the current folder's tabs. Pinned tabs belong to every folder and stay visible. This mode is a filter of the list, so turning it on turns Tabs on, and turning Tabs off turns it off.
  - **Quiet:** tabs of the window are muted, also new ones and ones moved in. Turning it off leaves alone the tabs that a person muted.
  - **Full screen.**
- **Sets:** any combination can be saved under a name and applied with one click.
- **Window switcher:** a small window with all windows and their modes. The previous window is first and already selected, so the shortcut and Enter flip between two windows. Arrows, Enter and Escape work. It opens from the window's name and from a command.
- **Memory:** sets are kept in the extension's local storage, unencrypted. They hold only a name and four flags. Window names and modes live until the browser closes.

## Limits

- An extension cannot hide the browser's own tab strip or change Helium's layout. Hiding it per window needs fnq's own build.
- Chromium lets an extension suggest four shortcuts and all four are taken, so the switcher's shortcut is set once by hand.
- The browser opens a side panel only after a click or a key press. The switcher opens it for a window with Tabs on.

## Approaches

| Approach | Gain | Cost |
|---|---|---|
| **In the extension (chosen by the owner)** | Works now, separate modes per window | The strip on top stays |
| fnq's own build | The strip can be hidden per window | A large separate stage |
