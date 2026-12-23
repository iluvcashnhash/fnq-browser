# Trial: a window of fnq at the toolbar

`run.mjs` starts Helium with a throwaway profile and extension. It uses neither `fnq-host` nor the vault. Run on 2026-12-23 with Helium 0.23.4.1 (Chromium 159).

| Question | Seen |
|---|---|
| Does the popup open without a click, with the button not pinned? | Yes |
| Does it survive Touch ID? | Yes, it was there before, during and after the prompt |
| Can it be opened after Touch ID? | Not at once: "Cannot show popup for an inactive window". The window needs the focus first |
| Does what was typed arrive when the click leaves the page at once? | Yes, with a form and with a script that changes the address |
| In a window without a toolbar? | No: "Browser window has no toolbar". A small window of its own opens and has the focus |
| Does it survive a redirect? | The popup stays. The page set for the tab is gone afterwards and must be set again |

Not shown by this trial: whether a click elsewhere closes the popup. The clicks here go into the page and not through the system.
