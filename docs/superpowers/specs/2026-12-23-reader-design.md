# Books and documents

The owner wants a fast reader inside fnq, a bookshelf on the home page, and to do "everything and a bit more" with electronic books and documents. The design and a mockup were shown and approved on 23 December 2026.

## Goals

1. **Stage 1, reading.** A shelf behind a button in the top left corner of the new tab. A reader for EPUB, FB2 (also zipped), MOBI, AZW3, PDF, DjVu, TXT, Markdown, HTML, RTF, DOCX, ODT and CBZ. Contents, search, bookmarks, highlights, notes, saved place, look settings, keyboard. Reading aloud, quotes on the board, tasks, stickers, folders and the home search work with books.
2. **Stage 2, documents.** Marks, signature picture, forms, page order, merge and split, password and permanent redaction in PDF.
3. **Stage 3, more.** Text recognition for scans, conversion, text editing, comparison of versions, export of notes.

The result is shown to the owner after each stage. This document fixes stage 1. Stages 2 and 3 get their own short design when they begin.

## Not goals

- Opening protected (DRM) books. fnq says that the book is protected and does nothing more.
- Old binary DOC, Pages, CHM and KFX. The message names the formats that work.
- The publisher's own fonts and page design in flowing books. The reader's look wins.
- Certificate signatures, and editing PDF text the way Word does.

## Approaches

- **A ready JavaScript reader** (foliate-js, pdf.js): much is done already, but parsing would run in a page that can ask for everything fnq stores, and the owner asked for Rust.
- **A separate native window:** the fastest drawing, but split view, the board, the reading voice and the side panel could not work with it.
- **Chosen: a Rust program for parsing, an extension page for reading.** The page receives only a small, fixed set of elements, so nothing in a book can run.

## Parts

**`fnq-book`** is a program of its own, started through `sandbox-exec` like `fnq-scan`: no files, no network, no other programs. It gets the bytes of one book on standard input. It has limits for time, memory and unpacked size.

- A *flowing* book (EPUB, FB2, MOBI, AZW3, TXT, Markdown, HTML, RTF, DOCX, ODT) is turned once, when it is added, into parts: safe elements as JSON, plain text, and pictures. Opening it later needs no parsing, and only the part on the screen is loaded.
- A *paged* book (PDF, DjVu, CBZ) keeps its pages. When it is added, the text of all pages is taken out for search. Pages are drawn on demand by a program that stays while the book is open and leaves after two minutes of silence.

**`fnq-core`** keeps the book. The record `Book` holds the title, author, place, marks and look of the cover. A table `leaves` holds the sealed parts. Pictures and the untouched original are sealed files, as on the boards. The original on the disk is never changed.

**`fnq-host`** starts the program, feeds it and stores what comes back.

**The extension** gets `lib/shelf.js` on the new tab and the page `book.html`.

## Daily goal

The owner asked for it on 2026-12-23. Right of the shelf's button a ring shows the minutes read today out of the minutes wanted, and a check mark once they are reached. It is off at first. The clock on the shelf and a click on the ring set any number of minutes, show the last seven days and turn it off. Time counts while a book is in view and somebody moved in it in the last three minutes, or while the voice reads it. Only seconds per day are kept, for 60 days, in the extension's own storage.

## A place in a book

`part` and `offset`, counted in UTF-16 units of the part's plain text. A part is a chapter, a piece of a very long chapter, or a page. Every text block carries the offset of its beginning, so Rust and the page always mean the same letter. Bookmarks, highlights, search hits, links from cards and the voice all use it. The address is `book.html?id=<book>&at=<part>.<offset>`.

Pages of flowing books are counted by letters (1 500 to a page), so the number does not change with the font.

## Safety

- Element and attribute names come from a fixed list in Rust, and the page checks them against its own list again. No styles, scripts, forms, frames or addresses of pictures from the book survive. Links to the web open only after a click, in a tab of their own.
- Archives: at most 20 000 entries, 1 GB unpacked in all, 64 MB for one text. Names are only looked up, never used as paths.
- Pictures from books are decoded and encoded again in the sandbox, at most 2400 pixels wide, so the page never shows the book's own bytes.
- SVG in books is left out.
- Entities in XML files are not expanded.

## What must hold

- A book with a mistake in it opens as far as possible. A file that cannot be read says why.
- Adding the same file twice opens the first one.
- Deleting asks first, and removes the text, pictures and the encrypted copy. Cards made from quotes stay, and their link says that the book is gone.
- A folder or card that points to a book survives without it.
