# What is new in this update

Asked for by the owner on 2027-01-01: after an update FnQ shows what has appeared and explains it. The owner chose live scenes, with a button "Попробовать" where one is possible. The look waits for their word on the mockup, `docs/design/experiments/2027-01-01-whats-new.html`.

## Why

FnQ updates itself and says nothing, so people never learn what they got. About eight updates a month only bring a new engine. If the page came each time, people would close it without reading.

## What people get

- After a restart into a version with something new, one tab "Что нового" opens in front. All other tabs stay as they were.
- On the left are up to five main features (three in the first mockup; the joint release has five), one of them open: a name, two or three sentences, where to find it, "Попробовать". On the right is its scene, which is played by hand. Small things stand in one list below.
- If a feature changes something people are used to, such as keys, it says so under "Теперь иначе".
- It comes once. After that it is opened from the settings of fnq, and then shows everything from the last version that had news.
- Whoever skipped versions sees all they missed, the newest first. More than five main features: the others go to the list.
- New people see the film and never this page for what was there when they came.
- Russian and English. Nothing is loaded from the network, and nobody is told that it was read.

## Rules

- **Only what works.** A feature is listed when it is in the build and has been tried there. Masks and VPN wait for that. What a system lacks (`lib/system.js`, `lib/mask/able.js`) is left out, and if nothing is left, no tab opens.
- **Honest words.** What a feature does not do is said next to it: a mask does not hide the IP address, and FnQ has no VPN servers of its own.
- **A scene is a toy.** It uses made-up data and changes nothing. Only "Попробовать" leads to the real thing, and what needs a permission still asks there.
- Everything can be reached by keyboard. With "Reduce motion" scenes change at once.

## How it works

- `extension/lib/news/list.js` holds the features, newest first: an id that never changes, main or small, what it needs, its scene, where "Попробовать" leads. Texts are in `_locales` under `news_<id>`.
- `chrome.storage.local` keeps the ids that were shown. The version cannot be used: fnq's own number stays 0.1.0, and the number of FnQ also grows when nothing of ours is new.
- The worker looks once in each session of the browser, without holding anything up. It cannot wait for `onStartup`: a browser that loads fnq anew says "installed" at every start instead. It notes the ids before it opens the tab, so a crash cannot bring the page back again and again.
- The film notes all ids when it opens, and while it is open this page does not come. Somebody is new if fnq has kept nothing of the new tab yet. This has to be proven in a real build with a new profile.
- New files: `news.html`, `news.js`, `news.css`, `lib/news/`. Shared files get only small hooks: `background.js`, `welcome.js`, `lib/options.js`, `_locales`, `tests/e2e/package.json`.

| Feature | Scene | "Попробовать" |
|---|---|---|
| Masks | what a site sees changes as masks are put on | `newtab.html#privacy` (made by the session of the masks) |
| VPN for single tabs | three tabs, one goes through a server; switch the server off, and only that tab stops | the same card |
| PDFs in FnQ (Mac) | a click on a file opens it in the browser | turns it on, `pdf_turn`, after the click |
| Address bar | examples type themselves, and the find and the search appear | none: the browser cannot put the cursor there, so "нажми ⌘L" |
| Lock for folders (Mac) | walk away, and what is in the folder is out of sight | the new tab, to choose a folder |
| Links from other programs | none, a small thing | none |
| The cross on upload cards | none, a small thing | none |

## So that nobody forgets

Whoever builds a feature adds its entry in the same branch. The text of each release of our own in `docs/releases/browser/` names the ids that are new in it, or says "none". A test fails if that line is missing, or if an id has no scene or no texts in one of the languages.

## Approaches

1. **A page of its own in fnq with live scenes.** *Chosen.* Most work, and it explains best. It takes the sky and the star from the film.
2. Pictures and text. Quicker, but a picture shows a button and not what it is good for, and pictures grow old with every change of the look.
3. A card on the new tab. Quiet, but the owner does not want the new tab loaded with questions, and there is no room to explain.
4. The notes of the release at GitHub. Nothing to build, but they are in English, need the network and are written for another reader.

## Not in this version

Phones, a history of all versions, and a hint next to each new button.
