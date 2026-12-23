# Signing in and saving logins: design

Status: approved by the owner on 2026-12-23. The [trial](../experiments/2026-12-23-login-window/README.md) is done, the rest is not built.

## Why

The vault fills a login only from the side panel, a new login is typed in by hand, and a one-time code goes through the clipboard. Helium turns off Chromium's own saving of passwords, so nothing else does it. The owner wants to sign in and keep new logins without opening the panel. The need came out of a comparison with the browser Aside on 2026-12-23.

## What it does

**Signing in**

1. A small star of fnq stands in the login field. It appears as soon as the page has such a field, one star at a time: in the focused login field, or else in the first one found.
2. A click opens a small window of fnq at the browser's toolbar. If the vault is locked, Touch ID comes first (or the recovery code, on a Mac without Touch ID).
3. The window lists the logins of this site. A click on one fills it in. The person presses "Sign in" on the page.
4. If the site asks for the name first and the password on the next page, the star works on both. The login chosen in this tab in the last 10 minutes stands first in the list.

With no login for this site the window says so and offers to open the vault, with the site filled in as today.

**One-time code**

If a login with a code key was filled in this tab in the last 10 minutes, and the page is still on a site of that login, the star stands in the code field (see [below](#the-star-in-web-pages)), and one click on it writes the code. Otherwise the star shows only in a field that the page itself marks as `one-time-code`, and it opens the window with the logins of the site that have a code. Six separate boxes get one digit each. Codes from text messages and mail are not part of this.

**Saving**

After a sign-in the window asks "Save this login?" or "Update the password?" It shows the site, the name and dots for the password. For a new login the name can be edited. The answers are:

- **Save** or **Update**. An update keeps the title, the note, the code key and the sites. The old password goes to the login's earlier passwords, as today.
- **Not now** wipes the password at once.
- **Never for this site** wipes it too. The list of these sites is in fnq's settings, where each can be brought back.

Closing the window by a click elsewhere is no answer. The offer stays on fnq's button as a mark until 5 minutes have passed since the sign-in, and a click on the button opens it again. The window opens by itself only once per offer.

**Turning it on.** Off until turned on, like the other parts of fnq that work on all sites: one switch in fnq's settings on the new tab, offered there once. Turning it off takes the stars away and wipes a waiting password.

## Goals, and what it must not become

- Signing in on a saved site takes a click on the star, Touch ID if the vault is locked, and a click on the login.
- A web page never learns whether the vault has a login for it, how many, or for which name, until the person has picked one.
- fnq never fills, saves or sends a form by itself.
- It must not nag: at most one question per sign-in, and none for a login that fnq filled in and nobody changed.

**Not in this work:** passkeys, cards and addresses, offering a password at registration, import from other managers, a check for leaked passwords, sending the form, forms inside a frame of another site, a longer time until the vault locks. Each can come later on its own.

## Approaches

| Where the logins are listed | Gain | Cost |
|---|---|---|
| In the page, under the field | What people know from other browsers | A page can hide or cover the list and lure a click. Research shown in August 2025 took data this way from 10 of 11 password managers |
| **A star in the field, the list in a window of fnq (chosen by the owner)** | The page cannot draw over the list | The eyes move from the field to the toolbar |
| Only the side panel, as now | Exists | Too slow for every day |

## The star, in web pages

- A script in the top page only, in a world of its own, on `http` and `https` pages, registered like the sign next to selected text. The star is in a closed shadow root in the top layer and answers only real clicks.
- **Which fields:** the rules of `fill.js` about visible and reachable fields apply. A password field counts unless it is marked `new-password`, together with the name field before it. A page with a name field alone counts only if the field is marked `username`, or if the form, its button or the address speaks of signing in. A field for a newsletter gets no star.
- The page can see that a star is there, but not what is behind it. The star looks the same whether the vault is locked, empty or has a login. The star of a remembered code tells only a site that has just got that login.
- **What is a code field:** one marked `one-time-code`; a row of 4 to 8 boxes for one character each; or a field for 4 to 8 characters whose name or label speaks of a one-time, verification or two-step code. PIN, card, CVC, postal and discount codes never count. The broad word list in `page-tools.js` is for hiding, not for writing, and is not used here. In doubt there is no star: a missing one costs a copy by hand, a wrong one writes a code in the wrong place. A field of the type "password" that fits this rule is a code field and not a password.
- Fields that appear later are noticed. Watching must not slow a page down: work is bundled and only looks at what changed.
- The star keeps clear of a button that the site has in the same field, such as "show password". It has a name for screen readers and can be reached with the keyboard. A command "Sign in with fnq" does the same as the star. It has no key until the owner sets one.

## The window

- A page of fnq shown as the popup of its toolbar button (`action.setPopup` for that tab, then `action.openPopup`). As soon as it closes, the button opens the side panel again, except while an offer waits.
- **For signing in** it belongs to one tab and one document. If the page moves on, the window closes and fills nothing. **An offer** belongs to the tab. Redirects after a sign-in do not close it, also not to another site, and the window names the site it is about.
- **Touch ID.** In the trial the popup stayed open through it. In case it closes after all, the service worker carries the work: it opens the window again with the list, and a save goes on to its end and shows "✓" on the button.
- **The browser shows a popup only in the window that has the focus.** After Touch ID fnq gives the focus back to that window first. An offer never takes the focus from another app: it waits with its mark on the button and opens when the person returns to the window.
- The page set for a tab is forgotten when the tab moves on, so it is set again while an offer waits.
- **If the popup cannot open,** the same page opens as a small window of its own, like the question about an agent. This is needed for windows without a toolbar, and many sites sign in through exactly such a window. The side panel is no way out: it needs a normal window and the moment of the click.

## Noticing a sign-in

- **What counts as typed:** a password field in which the person really typed or pasted (trusted events). A password that fnq filled in and nobody changed is left out, and so is everything the owner's agents type or click, because their events are not trusted.
- **When it is taken:** at a real click on the form's button or at Enter in the form. Leaving the page in another way does not count, or "Forgot password?" after a wrong guess would lead to an offer. Neither do links and the "show password" button. Site, name and password go to the service worker and straight on to `fnq-host`. The site is the one the browser reports for the sender, never one the page or the script names.
- **Which password:** the field marked `new-password`. Otherwise, of three fields the second. Of two fields the second, whether or not it repeats the first. If the new password and its repetition differ, nothing is offered.
- **When it is offered after a sign-in:** once it seems to have worked: the tab shows a page without a password field, or the field is gone from the same page for a second. While the page asks for a code, the offer waits. If the password field is still there after 30 seconds, or comes back, the password is wiped. In doubt fnq stays silent: a wrong password must not replace a good one.
- **When it is offered after a new password** (a field marked `new-password`, or two and more password fields): 3 seconds after sending, also if the form is still there, because many sites keep showing it. Here fnq asks in doubt, since a new password that is lost is worse than a question too many. The window says "if the site accepted it".
- Both are guesses and will be wrong at times. A new attempt replaces an older one.
- One offer per tab. A tab that is closed takes its offer along, except for a sign-in window that closes by itself: that counts as success, and the offer goes to the tab that opened it.
- **Name:** the field before the password, or the name typed or filled on the step before in the same tab and site. If there is none, the person can type it in the window.

## The waiting password

- It is kept only in the memory of `fnq-host`, in the kind of text that is wiped after use, for at most 5 minutes from the sign-in. It is never written to disk, never in `chrome.storage` and never in a log. The service worker passes it on and keeps no copy. It is not sent back to any page of fnq either.
- An idle vault that locks does not wipe it, or Touch ID could not save it. Locking the screen, the vault's "Lock" button and closing the browser do.
- **What the window asks:**

| Vault | Found | Question |
|---|---|---|
| Open | Same site, name and password | None |
| Open | Same site and name, other password | Update |
| Open | No such name on this site | Save |
| Open | No name known, one login on this site | Update this one, or save as new |
| Open | No name known, several logins | Which one to update, or save as new |
| Locked | Cannot be known | "Save this login?" After Touch ID the rows above apply. "Already saved" if nothing is new. If it is an update, it asks once more, because it replaces something |

**The name decides, and the host checks it again when saving.** An update never changes the name of a login. Whoever wants another name chooses "save as new" and types it there. If the typed name already has a login on this site, nothing is written yet and the window asks whether to update that one.

Names are compared without regard to case and outer spaces. Sites are compared as for filling: same scheme, host and port, and only `www.` may differ. Logins in the trash do not count.

## New requests to the host

All start with `vault_`, so they run in the vault's own service. Names are the builder's to change.

| Request | Does |
|---|---|
| `vault_hold` | Takes a site, name and password for a tab, starts the 5 minutes, answers with an id |
| `vault_offer` | Says what to ask, by the table above. Never contains the password |
| `vault_keep` | Saves as new or updates one login. Checks the site and the name again, and answers `exists` instead of making a second login with the same name |
| `vault_drop` | Wipes one waiting password, or all |
| `vault_for_site` | Logins of one site: id, title, name, whether there is a code. The existing list of the whole vault stays with the vault's own page |
| `vault_fill_code` | The current code, only for a site of this login, like `vault_fill` |

## Safety

- The service worker has a separate, short list of things the script in a page may ask for: "the star was clicked", "this was typed", "a password field is there or gone". The answers hold nothing about the vault. The window's own actions are open only to pages of fnq.
- `vault_fill` stays the only way to a password, with its check of the site in the host. The document is named when filling, so a page that moved on gets nothing.
- A page can lie to its script's surroundings and make fnq offer nonsense. It can not make fnq save it: that takes a click in fnq's window.
- Fields filled by the star are hidden from the owner's agents, like those filled from the panel, and so is a code field. Agents have no tool for the star, the window or the offers. `login_fill` stays as it is and always asks.
- The code no longer goes through the clipboard when the star is used. The panel keeps copying it.
- "Never" sites are stored as host names in the extension's storage, like the sites where the sign next to text is hidden, because they are needed while the vault is locked. They tell a reader of the disk that these sites were visited, as the history does.
- A program that runs as the same user can read memory. That limit of the vault stays.

## First step: a trial

Before the rest, a small throwaway extension in a separate profile, in the installed Helium, answers these. The owner's own profile and vault are not touched: the trial needs no `fnq-host`, and for Touch ID it runs only the small helper, which knows nothing of the vault.

1. Does `action.openPopup` open without a click, for a set window, also when fnq's button is not pinned?
2. Does the popup survive Touch ID, and can it be opened again after it?
3. Does what was typed still reach the service worker when a page is left right after the click?
4. Does the small window work where there is no toolbar?
5. Does the popup of an offer survive a redirect? Values set for one tab may be gone after the page changes.

Answers: the popup opens by itself and survives Touch ID and redirects. Windows without a toolbar need the small window. What this changed is written above.

## Tests

- **Host:** each row of the table, the time limit, screen lock, wrong sites, the trash, and that no answer and no debug text holds the password.
- **Browser, with test pages:** one page and two steps, a page that never reloads, wrong password, "Forgot password?" after a wrong one, change of password with two and three fields and with a form that stays, a sign-in window that closes itself, a code in one field and in six, sign-in through a neighbouring host, a newsletter field, hidden and covered fields, clicks made by a page, a page that covers the star, a page that leaves while the window is open, and an agent that types and clicks.
- **A vault for trying out.** Today every build with real Touch ID opens the real vault, in whatever profile it runs. So a build switch comes first that keeps Touch ID and uses a data folder of its own. It is never part of a release.
- **By hand, before installing:** Touch ID with the owner, on test pages and with that separate vault.
- **By hand, after installing with the owner's yes and a backup of the vault:** five or so real sites with the owner's own accounts. The owner types and clicks, and Claude does not see passwords.

Tests make no sound, and heavy runs go one at a time.

## Order of work

1. The trial.
2. The separate data folder for trying out, then host requests and their tests.
3. Star, window and filling, then codes.
4. Noticing a sign-in, offers and the list of "never" sites.
5. Texts in English and Russian, README, and an independent review of safety.

Installing it into the owner's browser needs a separate yes.

## Left to the builder

How the window looks (dark, in the style of fnq), the exact words, how fields are watched, how files are split. New code goes into new files, with small hooks in shared ones.
