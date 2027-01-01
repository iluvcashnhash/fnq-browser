# A lock for folders, and links from other programs

Approved on 1 January 2027. The idea comes from looking at other open browsers: Zen locks its spaces, Velair and Arx sort the links that come from other programs.

## The lock

- The owner locks a folder from its menu. Its name, color and look stay to be seen, with a lock beside them.
- While it is shut, fnq does not give out what is in it: not on the folder's page, not in search, not on its boards, not in the export, not to agents, and not its flashcards. The folders inside it are not shown at all.
- Nothing can be added to it, changed or removed while it is shut, and it cannot be deleted.
- When it shuts, its open tabs close and are remembered with it. Once it is open again one click brings them back. What was typed into a form on those pages is lost.
- It opens with Touch ID, or the password of the Mac. It shuts when the screen locks, when the Mac sleeps, after five minutes without anybody at the computer, and when the browser starts anew.
- Removing the lock asks the same question as opening.
- Only on a Mac.

**What it is not.** It keeps away a person who sits down at the Mac. It is not a second encryption. The browser's history and its list of recently closed tabs still know the pages, and the memory of read pages keeps them too. Books stay on the shelf. Backups hold everything, encrypted as before. An older fnq that shares the data does not know the lock and shows the whole folder.

## Links from other programs

- A folder can name sites. A link of such a site that comes from another program opens in that folder. `github.com` covers `gist.github.com` too, and the closest name wins.
- If the folder is shut, fnq asks for Touch ID. A refusal leaves an ordinary tab.
- A link without a rule opens as before, and a small sign on the page offers to put it into a folder, with a tick for "always for this site". The list of folders is in a window of fnq's own, so the page never sees their names. The sign needs access to the site; without it there is none.
- Rules are by site only. An extension cannot know which program sent a link.

## Approaches

- **Where the lock sits.** Hiding in the interface only would be quick, but search and agents would walk past it. A key of its own for every folder would be the strongest, but backups and older programs would have to change with it. **Chosen:** `fnq-host` refuses and leaves out what is shut.
- **Which links came from outside.** A change of the browser itself could name the sending program. **Chosen:** the extension, which learns from the browser that a page was opened from outside, and needs no new build of the engine to be written.

## Parts

- `fnq-core`: tables `locks` and `routes`, sealed like the others; an older fnq does not touch them. One gate in front of every request decides, by the folder that the request is about. Which folders are open is kept in memory only.
- `fnq-host`: asks macOS through `fnq-mac confirm`, and shuts everything when the screen locks or the Mac sleeps.
- Extension: `lib/lock.js` closes and remembers tabs; `lib/incoming.js` sorts the links.

Adds the permission `webNavigation`.
