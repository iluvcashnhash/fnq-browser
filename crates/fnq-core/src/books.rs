//! The shelf: books with their text, pictures, places and marks.
//!
//! A book comes in as finished parts. This code only seals, finds and hands them out.

use base64::prelude::{BASE64_STANDARD, Engine};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::api::{MAX_NAME, clip, save_folder};
use crate::files::{self, Writer};
use crate::model::{Book, Color, Mark, Span, Spot, Target};
use crate::store::{Record, Store};
use crate::{Error, Result, new_id};

/// Bytes of all bodies and texts together, so that a trap cannot fill the memory.
const MAX_TEXT: usize = 300 * 1024 * 1024;
/// Measured as JSON. Marks travel in one reply together with the contents.
const MAX_MARKS: usize = 300_000;
const MAX_TOC: usize = 250_000;
const MAX_QUOTE: usize = 5_000;
const MAX_NOTE: usize = 10_000;
const MAX_HITS: usize = 300;
/// Letters shown around a found place.
const AROUND: usize = 60;
/// Bytes of a picture in one reply.
const PIECE: u64 = 700_000;

#[derive(Clone, Copy)]
enum Leaf {
    Index = 0,
    Body = 1,
    Text = 2,
    Cover = 3,
}

/// What the reader needs to know before it opens a part.
#[derive(Default, Serialize, Deserialize)]
struct Index {
    /// Title, level, and the place unless it is unknown.
    toc: Vec<(String, u8, Option<Spot>)>,
    parts: Vec<Part>,
    pictures: Vec<Option<Picture>>,
}

/// Letters in the part, and then its size as a page, or whether the next part goes on without a break.
#[derive(Serialize, Deserialize)]
struct Part(u32, f32, f32, u8);

/// Where the picture lies among the others, what it is, and its size.
#[derive(Serialize, Deserialize)]
struct Picture(u64, u64, String, u32, u32);

fn aad(book: &str, kind: Leaf, at: u32) -> Vec<u8> {
    leaf_place(book, kind as u8, at)
}

/// Ties a sealed leaf to its book and its place there.
pub(crate) fn leaf_place(book: &str, kind: u8, at: u32) -> Vec<u8> {
    [b"leaf:", book.as_bytes(), &[kind], &at.to_le_bytes()].concat()
}

fn leaf(store: &Store, book: &str, kind: Leaf, at: u32) -> Result<Zeroizing<Vec<u8>>> {
    let sealed: Option<Vec<u8>> = store
        .db()
        .prepare_cached("SELECT sealed FROM leaves WHERE book = ?1 AND kind = ?2 AND at = ?3")?
        .query_row(params![book, kind as u8, at], |r| r.get(0))
        .optional()?;
    store.unseal_part(&aad(book, kind, at), &sealed.ok_or(Error::NotFound)?)
}

/* ---------- a new book ---------- */

/// What the program that reads books says about one.
#[derive(Debug, Default, Deserialize)]
pub struct Facts {
    pub format: String,
    pub paged: bool,
    pub title: String,
    pub author: String,
    pub lang: String,
}

/// Collects a book. Nothing of it can be seen before [`Import::finish`], and nothing is left if that never comes.
pub struct Import<'a> {
    store: &'a Store,
    id: String,
    leaves: Vec<(Leaf, u32, Vec<u8>)>,
    size: usize,
    index: Index,
    units: u64,
    pictures: Writer<'a>,
}

impl<'a> Import<'a> {
    pub fn new(store: &'a Store) -> Result<Self> {
        Ok(Import { store, id: new_id()?, leaves: Vec::new(), size: 0, index: Index::default(), units: 0, pictures: Writer::new(store)? })
    }

    fn add(&mut self, kind: Leaf, at: u32, plain: &[u8]) -> Result<()> {
        self.size += plain.len();
        if self.size > MAX_TEXT {
            return Err(Error::Invalid("the book is too large"));
        }
        self.leaves.push((kind, at, self.store.seal(&aad(&self.id, kind, at), plain)?));
        Ok(())
    }

    pub fn cover(&mut self, mime: &str, bytes: &[u8]) -> Result<()> {
        let cover = json!({ "mime": image(mime)?, "data": BASE64_STANDARD.encode(bytes) });
        self.add(Leaf::Cover, 0, cover.to_string().as_bytes())
    }

    pub fn picture(&mut self, number: usize, mime: &str, width: u32, height: u32, bytes: &[u8]) -> Result<()> {
        if number > 100_000 {
            return Err(Error::Invalid("too many pictures"));
        }
        let from = self.pictures.size();
        self.pictures.push(bytes)?;
        if self.index.pictures.len() <= number {
            self.index.pictures.resize_with(number + 1, || None);
        }
        self.index.pictures[number] = Some(Picture(from, bytes.len() as u64, image(mime)?.into(), width, height));
        Ok(())
    }

    /// `body` is JSON. Parts come in their order.
    pub fn part(&mut self, body: &str, text: &str, size: Option<(f32, f32)>, goes_on: bool) -> Result<()> {
        // Everything that is stored must be readable later.
        serde_json::from_str::<serde::de::IgnoredAny>(body)?;
        let at = self.index.parts.len() as u32;
        let units = text.encode_utf16().count() as u32;
        self.units += u64::from(units);
        let (width, height) = size.unwrap_or_default();
        self.index.parts.push(Part(units, width, height, goes_on.into()));
        self.add(Leaf::Body, at, body.as_bytes())?;
        self.add(Leaf::Text, at, text.as_bytes())
    }

    /// Answers the book, and whether it was there already: the same file can arrive twice at once.
    /// `name`, `hash` and `file` belong to the original, which has been stored before.
    pub fn finish(mut self, facts: Facts, toc: Vec<(String, u8, Option<Spot>)>, original: Original, now: i64) -> Result<(Book, bool)> {
        if self.index.parts.is_empty() {
            return Err(Error::Invalid("the book is empty"));
        }
        let mut room = MAX_TOC;
        self.index.toc = toc
            .into_iter()
            .map(|(title, level, to)| (clip(&title, MAX_NAME), level, to))
            .take_while(|(title, ..)| {
                let size = title.len() + 40;
                room = room.saturating_sub(size);
                room > 0
            })
            .collect();
        let index = serde_json::to_vec(&self.index)?;
        self.add(Leaf::Index, 0, &index)?;
        let pictures = if self.pictures.size() > 0 { Some(self.pictures.finish()?) } else { None };
        let stem = match original.name.rsplit_once('.') {
            Some((stem, _)) if !stem.is_empty() => stem.strip_suffix(".fb2").unwrap_or(stem),
            _ => &original.name,
        };
        let title = facts.title.trim();
        let book = Book {
            id: self.id,
            title: clip(if title.is_empty() { stem } else { title }, MAX_NAME),
            author: clip(facts.author.trim(), MAX_NAME),
            lang: clip(facts.lang.trim(), 20),
            format: clip(&facts.format, 20),
            paged: facts.paged,
            file: original.file,
            name: clip(&original.name, MAX_NAME),
            bytes: original.bytes,
            hash: original.hash,
            pictures,
            cover: self.leaves.iter().any(|l| matches!(l.0, Leaf::Cover)),
            parts: self.index.parts.len() as u32,
            units: self.units,
            place: Spot::default(),
            done: 0.0,
            heard: Vec::new(),
            marks: Vec::new(),
            added: now,
            opened: 0,
        };
        let stored = self.store.write(|s| {
            if let Some(old) = known(s, &book.hash)? {
                return Ok(Some(old));
            }
            let mut insert = s.db().prepare("INSERT INTO leaves (book, kind, at, sealed) VALUES (?1, ?2, ?3, ?4)")?;
            for (kind, at, sealed) in &self.leaves {
                insert.execute(params![book.id, *kind as u8, at, sealed])?;
            }
            s.put(&book.id, &Record::Book(book.clone()))?;
            Ok(None)
        });
        if let (Err(_) | Ok(Some(_)), Some(pictures)) = (&stored, &book.pictures) {
            let _ = files::remove(self.store, pictures);
        }
        Ok(match stored? {
            Some(old) => (old, true),
            None => (book, false),
        })
    }
}

/// The file as it came.
pub struct Original {
    pub name: String,
    pub file: String,
    pub bytes: u64,
    pub hash: String,
}

fn image(mime: &str) -> Result<&str> {
    if matches!(mime, "image/png" | "image/jpeg") { Ok(mime) } else { Err(Error::Invalid("not a picture")) }
}

/// Takes an uploaded file for a new book. Files that something else uses are refused, because
/// the file of a book that fails is removed again.
pub fn claim(store: &Store, file: &str) -> Result<()> {
    if store.media()?.contains(file) {
        return Err(Error::Invalid("the file belongs to something else"));
    }
    files::keep(store, file).map(drop)
}

/// The book that was made from the same file.
pub fn known(store: &Store, hash: &str) -> Result<Option<Book>> {
    Ok(store.books()?.into_iter().find(|b| b.hash == hash))
}

/* ---------- requests ---------- */

pub fn get(store: &Store, id: &str) -> Result<Book> {
    match store.get(id)? {
        Record::Book(b) => Ok(b),
        _ => Err(Error::NotFound),
    }
}

/// What the shelf shows.
pub fn summary(b: &Book) -> Value {
    json!({
        "id": b.id, "title": b.title, "author": b.author, "format": b.format, "paged": b.paged, "name": b.name, "bytes": b.bytes,
        "cover": b.cover, "parts": b.parts, "units": b.units, "place": b.place, "done": b.done, "marks": b.marks.len(), "added": b.added, "opened": b.opened,
    })
}

pub(crate) fn whole(store: &Store, id: &str) -> Result<Value> {
    let book = get(store, id)?;
    let index: Index = serde_json::from_slice(&leaf(store, id, Leaf::Index, 0)?)?;
    let mut out = summary(&book);
    out["lang"] = json!(book.lang);
    out["marks"] = json!(book.marks);
    out["heard"] = json!(book.heard);
    out["toc"] = json!(index.toc);
    out["sizes"] = if book.paged {
        // Only the shape matters, and thousands of long numbers would not fit into one message.
        let height = |p: &Part| if p.1 > 0.0 && p.2 > 0.0 { (1000.0 * p.2 / p.1).round().clamp(1.0, 1e6) as u32 } else { 1414 };
        json!(index.parts.iter().map(|p| (p.0, 1000, height(p))).collect::<Vec<_>>())
    } else {
        json!(index.parts.iter().map(|p| (p.0, p.3)).collect::<Vec<_>>())
    };
    Ok(out)
}

pub(crate) fn cover(store: &Store, id: &str) -> Result<Value> {
    get(store, id)?;
    Ok(serde_json::from_slice(&leaf(store, id, Leaf::Cover, 0)?)?)
}

pub(crate) fn part(store: &Store, id: &str, at: u32) -> Result<Value> {
    get(store, id)?;
    let body: Value = serde_json::from_slice(&leaf(store, id, Leaf::Body, at)?)?;
    let mut used = Vec::new();
    pictures(&body, &mut used);
    let mut sizes = serde_json::Map::new();
    if !used.is_empty() {
        let index: Index = serde_json::from_slice(&leaf(store, id, Leaf::Index, 0)?)?;
        for number in used {
            if let Some(Some(p)) = index.pictures.get(number as usize) {
                sizes.insert(number.to_string(), json!([p.3, p.4]));
            }
        }
    }
    Ok(json!({ "body": body, "pictures": sizes }))
}

/// The numbers of all pictures in a part: `["img", {"src": 3}]`.
fn pictures(node: &Value, out: &mut Vec<u64>) {
    let Some(list) = node.as_array() else { return };
    if list.first().and_then(Value::as_str) == Some("img") {
        out.extend(list.get(1).and_then(|a| a["src"].as_u64()));
    }
    list.iter().for_each(|n| pictures(n, out));
}

pub(crate) fn picture(store: &Store, id: &str, number: u32, from: u64) -> Result<Value> {
    let book = get(store, id)?;
    let index: Index = serde_json::from_slice(&leaf(store, id, Leaf::Index, 0)?)?;
    let Some(Some(Picture(start, length, mime, ..))) = index.pictures.get(number as usize) else { return Err(Error::NotFound) };
    let size = length.checked_sub(from).filter(|s| *s > 0).ok_or(Error::NotFound)?.min(PIECE);
    let bytes = files::slice(store, book.pictures.as_deref().ok_or(Error::NotFound)?, start + from, size as usize)?;
    Ok(json!({ "mime": mime, "data": BASE64_STANDARD.encode(bytes), "next": (from + size < *length).then_some(from + size) }))
}

/// The answer has no text in it, because places are saved all the time.
pub(crate) fn edit(store: &Store, id: &str, f: impl FnOnce(&mut Book) -> Result<()>) -> Result<Value> {
    store.write(|s| {
        let mut book = get(s, id)?;
        f(&mut book)?;
        s.put(id, &Record::Book(book.clone()))?;
        Ok(summary(&book))
    })
}

/// More pieces than this come only from somebody who jumps through the book for days. The shortest ones go.
const MAX_HEARD: usize = 2000;

/// Joins what was heard with what is known already.
pub(crate) fn hear(book: &mut Book, new: Vec<Span>) -> Result<()> {
    if new.iter().any(|Span(part, from, to)| *part >= book.parts || from >= to) {
        return Err(Error::Invalid("not a piece of this book"));
    }
    if new.is_empty() {
        return Ok(());
    }
    book.heard.extend(new);
    book.heard.sort_unstable();
    book.heard.dedup_by(|b, a| {
        let joins = a.0 == b.0 && b.1 <= a.2;
        if joins {
            a.2 = a.2.max(b.2);
        }
        joins
    });
    if book.heard.len() > MAX_HEARD {
        book.heard.sort_by_key(|s| std::cmp::Reverse(s.2 - s.1));
        book.heard.truncate(MAX_HEARD / 2);
        book.heard.sort_unstable();
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewMark {
    id: Option<String>,
    from: Spot,
    to: Spot,
    text: String,
    color: Option<Color>,
    #[serde(default)]
    note: String,
}

pub(crate) fn mark(store: &Store, id: &str, new: NewMark, now: i64) -> Result<Value> {
    store.write(|s| {
        let mut book = get(s, id)?;
        if new.from > new.to || new.to.0 >= book.parts || (new.color.is_some() && new.from == new.to) {
            return Err(Error::Invalid("not a place in this book"));
        }
        let old = match &new.id {
            Some(id) => Some(book.marks.iter().position(|m| m.id == *id).ok_or(Error::NotFound)?),
            None => None,
        };
        let mark = Mark {
            id: new.id.map_or_else(new_id, Ok)?,
            from: new.from,
            to: new.to,
            text: clip(new.text.trim(), MAX_QUOTE),
            color: new.color,
            note: clip(new.note.trim(), MAX_NOTE),
            when: old.map_or(now, |at| book.marks[at].when),
        };
        match old {
            Some(at) => book.marks[at] = mark.clone(),
            None => book.marks.push(mark.clone()),
        }
        book.marks.sort_by_key(|m| (m.from, m.to));
        if serde_json::to_vec(&book.marks)?.len() > MAX_MARKS {
            return Err(Error::Invalid("the book has too many marks"));
        }
        s.put(id, &Record::Book(book))?;
        Ok(json!(mark))
    })
}

pub(crate) fn remove(store: &Store, id: &str) -> Result<Value> {
    store.write(|s| {
        get(s, id)?;
        for mut folder in s.folders()? {
            let before = folder.items.len();
            folder.items.retain(|i| !matches!(&i.target, Target::Book { book } if book == id));
            if folder.items.len() < before {
                save_folder(s, &folder)?;
            }
        }
        s.db().execute("DELETE FROM leaves WHERE book = ?1", [id])?;
        s.delete(id)?;
        Ok(Value::Null)
    })
}

/// Whether an address leads into a book: `chrome-extension://…/book.html?id=…&at=1.20`.
pub(crate) fn is_link(url: &str) -> bool {
    let Some((host, rest)) = url.strip_prefix("chrome-extension://").and_then(|u| u.split_once("/book.html?id=")) else { return false };
    let (id, at) = rest.split_once("&at=").unwrap_or((rest, "0.0"));
    host.len() == 32
        && host.bytes().all(|b| b.is_ascii_lowercase())
        && id.len() == 32
        && id.bytes().all(|b| b.is_ascii_hexdigit())
        && at.len() < 24
        && at.split_once('.').is_some_and(|(a, b)| [a, b].iter().all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())))
}

/* ---------- search ---------- */

/// One letter for one letter, so that places stay the same. Every kind of gap becomes a space.
fn fold(c: char) -> char {
    match c {
        c if c.is_whitespace() => ' ',
        'A'..='Z' => c.to_ascii_lowercase(),
        c if c.is_ascii() => c,
        'Ё' | 'ё' => 'е',
        '’' | 'ʼ' => '\'',
        '«' | '»' | '“' | '”' | '„' => '"',
        '‑' | '–' | '—' => '-',
        c => c.to_lowercase().next().unwrap_or(c),
    }
}

/// Finds the words as they stand, in every part, from the beginning.
pub(crate) fn find(store: &Store, id: &str, query: &str) -> Result<Value> {
    let book = get(store, id)?;
    let words: String = query.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_NAME).map(fold).collect();
    let (mut hits, mut count) = (Vec::new(), 0usize);
    if words.is_empty() {
        return Ok(json!({ "hits": hits, "count": count }));
    }
    let length = |t: &str| t.encode_utf16().count();
    for at in 0..book.parts {
        let text = leaf(store, id, Leaf::Text, at)?;
        let text = std::str::from_utf8(&text).map_err(|_| Error::Decrypt)?;
        let low: String = text.chars().map(fold).collect();
        // Walks through both texts together: the same letter can take a different number of bytes.
        let mut letters = text.char_indices();
        let (mut low_at, mut units) = (0, 0);
        for (found, _) in low.match_indices(&words) {
            count += 1;
            if hits.len() >= MAX_HITS {
                continue;
            }
            for _ in low[low_at..found].chars() {
                units += letters.next().map_or(0, |(_, c)| c.len_utf16());
            }
            low_at = found;
            let from = letters.offset();
            let to = text[from..].char_indices().nth(words.chars().count()).map_or(text.len(), |(i, _)| from + i);
            let before = text[..from].char_indices().rev().take(AROUND).last().map_or(from, |(i, _)| i);
            let after = text[to..].char_indices().nth(AROUND).map_or(text.len(), |(i, _)| to + i);
            hits.push(json!({ "at": [at, units], "length": length(&text[from..to]), "before": text[before..from], "hit": text[from..to], "after": text[to..after] }));
        }
    }
    Ok(json!({ "hits": hits, "count": count }))
}
