# Listening to books

**Status: agreed with the owner on 2026-12-23.**

The owner wants to start a book as audio and go on working in the browser: a small player over the pages, progress that listening moves too, a text made fit for the voice, and one place for reading and listening. It builds on stage 1 of [the reader](2026-12-23-reader-design.md) and comes before stage 2.

## What is there already

The reader can speak from any place and marks the sentence that is heard. But the page of the book leads: when its tab is closed, the voice stops at the end of its piece. The text goes to the voice almost as it stands. Only the place on the screen is saved.

## What the owner will see

1. **Start.** The sound button in the reader, or "Listen" on the shelf. The tab of the book may then be closed.
2. **The small player** lies in a corner of the page in front: cover, chapter, pause. With the pointer on it, it opens: a sentence back and forward, the next chapter, speed, a sleep timer (15, 30, 60 minutes or the end of the chapter), "open the book", close. It can be dragged to any corner and stays there. Closing it pauses the book, and the place is kept.
3. **In the book** the text follows the voice. Who scrolls away stays where they are, and a button "To the voice" leads back.
4. **Progress.** Chapters that were heard to their end get headphones in the contents, chapters that were read get a check mark. The shelf shows one progress and "listening" on the book that sounds.
5. **Back to reading.** The book opens at the sentence that was heard last. Sound begins at the sentence that is on the screen.

## One place

- A place is a letter in the text of the book, `[part, letter]`, never a page number or a second of sound. It exists already as `Book.place`, and no second one is added.
- While the voice plays, it leads, and scrolling in the book does not change the place. While it is silent, the page leads. The last one that moved wins.
- The voice saves its place every few seconds and at every pause, stop, chapter and end. After a crash at most a few seconds are heard twice.
- `Book.heard` is new: joined spans of what was heard, `[part, from, to]`. A span is added when a sentence was heard to its end, so jumping over a chapter does not mark it.

## Who leads

- **Chosen: the hidden page** that owns the speakers also leads the book. It lives as long as there is sound, whatever happens to tabs and to the service worker. It asks for the next part, prepares it, and reports the place.
- The page of the book leads, as now: the book stops when its tab is closed or put to sleep.
- The service worker leads: the browser ends it after 30 quiet seconds.

The hidden page may ask the host only for `voice_*` today. It gets three more requests, and only for the book that sounds: a part, the contents, and saving the place.

## The player over the pages

- It needs access to the sites, the same optional permission as the sign next to selected text, and has a switch of its own. fnq asks once, when a book is first started, and says why.
- It is there only while a book sounds or is paused, and only in the tab in front. It lies in a closed shadow root and takes only clicks that a person made. A page can notice that something of fnq is there, but not which book it is.
- **Without access** nothing is lost: the player in the side panel, the same small player on fnq's own pages (new tab, board, folder, book), and a sign on fnq's button. It also covers pages where the browser lets no extension in.
- Looked at and left out: the browser's floating window (picture in picture). It would float over other programs too, but closes with the tab that opened it.
- The media keys of the keyboard: tried while building. Not promised.

## Text for the voice

A function without any browser in it, `spoken(body)`, turns a part into phrases: `{ text, from, to, rest }`. `from` and `to` are letters of the book, `rest` is the pause behind it. The voice answers with the number of the phrase, so nothing depends on the spoken words being the same as the printed ones. Stress marks, which another branch adds on the way to the voice, fit in between.

| In the book | For the voice |
| --- | --- |
| Number of a footnote, and the note itself | left out |
| Page numbers, running heads (lines that repeat at the edge of pages) | left out |
| Words cut at the end of a line, soft hyphens | joined |
| Headings | a pause before and after |
| `* * *`, rules, empty lines | a pause |
| Small table (up to 3 columns and 12 rows) | row by row |
| Larger table, code, a formula that cannot be said | "Here is a table", "Here is code", "Here is a formula" |
| Web address | the name of the site. The words of a link stay |
| Picture | its caption |
| Contents, index, imprint (ISBN, UDC) | left out |
| `2010 г.)`, `т. е.`, `стр.`, `№`, `%`, `XIX в.` | whole words, in the right case where the words around tell it; left alone when unsure |
| Control and private signs, rows of dots, broken letters | left out |

**When the voice still stumbles:** a phrase whose sound is much too short or too long is made once more, then left out. One bad phrase never stops a book.

## Order of work

1. `spoken()` with tests on every row of the table, in Russian and English.
2. The hidden page leads; place and `heard` are saved; marks in the contents and on the shelf.
3. The small player on fnq's pages, then over the sites.
4. Sleep timer.

## What must hold

- Closing the book's tab, sleeping service worker, another tab, another window: the voice goes on, and the place is right.
- Reading a selection aloud pauses the book, and afterwards one click goes on with it.
- The daily goal counts listening once, also with the book open.
- After a restart of the browser the player offers to go on, and does not start by itself.
- A book without words (a scan, a comic) says that there is nothing to read aloud.
