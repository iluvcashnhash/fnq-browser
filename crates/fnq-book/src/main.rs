//! Gets one book on standard input and answers on standard output.
//!
//! Input: the length of the name, the name, the length of the book, the book. Lengths are 32 and
//! 64 bits, little endian. With `pages`, orders follow as lines of JSON until the input ends.
//! Output: frames of two 32-bit lengths, JSON, and bytes that belong to it.

use std::io::{self, BufRead, Read, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::sync_channel;

use fnq_book::images::{self, Picture};
use fnq_book::open::{Book, Flow, PageTo, Paged, open};
use fnq_book::{Error, Result};
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_NAME: u32 = 4096;
const MAX_BOOK: u64 = 512 * 1024 * 1024;
/// Written pictures of one book.
const MAX_PICTURES: usize = 400 * 1024 * 1024;
/// Written as JSON.
const MAX_BODY: usize = 900_000;
const COVER: u32 = 480;
const WIDEST: u32 = 4000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Order {
    id: u64,
    page: usize,
    width: u32,
}

fn main() -> ExitCode {
    // Before a single byte of the book is read.
    if let Err(e) = fnq_shut::enter() {
        eprintln!("fnq-book: {e}");
        return fnq_shut::NOT_SHUT.into();
    }
    let mode = std::env::args().nth(1).unwrap_or_default();
    // Nested files need more room than the first thread has.
    let work = std::thread::Builder::new().stack_size(64 * 1024 * 1024).spawn(move || match mode.as_str() {
        "read" => run(read),
        "pages" => run(pages),
        _ => Err(io::Error::other("usage: fnq-book read | pages")),
    });
    match work.map(std::thread::JoinHandle::join) {
        Ok(Ok(Ok(()))) => ExitCode::SUCCESS,
        _ => ExitCode::FAILURE,
    }
}

type Input = io::StdinLock<'static>;

fn run(work: fn(Input, &str, Vec<u8>) -> io::Result<Result<()>>) -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut length = [0; 4];
    input.read_exact(&mut length)?;
    let mut name = vec![0; u32::from_le_bytes(length).min(MAX_NAME) as usize];
    input.read_exact(&mut name)?;
    let mut length = [0; 8];
    input.read_exact(&mut length)?;
    let size = u64::from_le_bytes(length);
    if size > MAX_BOOK {
        return frame(&json!({ "error": Error::Large.code() }), &[]);
    }
    let mut bytes = Vec::with_capacity(size as usize);
    input.by_ref().take(size).read_to_end(&mut bytes)?;
    match work(input, &String::from_utf8_lossy(&name), bytes)? {
        Ok(()) => Ok(()),
        Err(e) => frame(&json!({ "error": e.code() }), &[]),
    }
}

fn frame(head: &Value, bytes: &[u8]) -> io::Result<()> {
    let head = head.to_string();
    let mut out = io::stdout().lock();
    out.write_all(&(head.len() as u32).to_le_bytes())?;
    out.write_all(&(bytes.len() as u32).to_le_bytes())?;
    out.write_all(head.as_bytes())?;
    out.write_all(bytes)?;
    out.flush()
}

fn send(head: Value, picture: &Picture) -> io::Result<()> {
    let mut head = head;
    head["mime"] = json!(picture.mime);
    head["width"] = json!(picture.width);
    head["height"] = json!(picture.height);
    frame(&head, &picture.bytes)
}

fn read(_: Input, name: &str, bytes: Vec<u8>) -> io::Result<Result<()>> {
    let (format, book) = match open(name, bytes) {
        Ok(found) => found,
        Err(e) => return Ok(Err(e)),
    };
    let meta = match &book {
        Book::Flow(flow) => flow.meta.clone(),
        Book::Pages(pages) => pages.meta(),
    };
    let clip = |t: String| t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect::<String>();
    let paged = matches!(book, Book::Pages(_));
    frame(&json!({ "book": { "format": format, "paged": paged, "title": clip(meta.title), "author": clip(meta.author), "lang": clip(meta.lang) } }), &[])?;
    let toc = match book {
        Book::Flow(flow) => read_flow(flow)?,
        Book::Pages(pages) => read_pages(&*pages)?,
    };
    frame(&json!({ "done": true }), &serde_json::to_vec(&toc)?)?;
    Ok(Ok(()))
}

fn part(at: usize, body: &str, text: &str, more: Value) -> io::Result<()> {
    let mut head = json!({ "part": at, "body": body.len(), "units": text.encode_utf16().count() });
    if let (Some(head), Value::Object(more)) = (head.as_object_mut(), more) {
        head.extend(more);
    }
    frame(&head, &[body.as_bytes(), text.as_bytes()].concat())
}

fn read_flow(mut flow: Flow) -> io::Result<Vec<Value>> {
    if let Some(cover) = flow.cover.take().and_then(|c| images::decode(&c)).and_then(|c| images::cover(&c)) {
        send(json!({ "cover": true }), &cover)?;
    }
    // Decoding takes most of the time, so it is shared between the processors.
    let names = std::mem::take(&mut flow.done.pictures);
    let mut known = vec![false; names.len()];
    let next = AtomicUsize::new(0);
    let (out, pictures) = sync_channel::<(usize, Option<Picture>)>(4);
    std::thread::scope(|scope| -> io::Result<()> {
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get().min(6)) {
            let (out, next, names, load) = (out.clone(), &next, &names, &flow.load);
            scope.spawn(move || {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(name) = names.get(at) else { break };
                    if out.send((at, load(name).and_then(|b| images::anew(&b)))).is_err() {
                        break;
                    }
                }
            });
        }
        drop(out);
        let mut size = 0;
        for (at, picture) in pictures {
            if let Some(picture) = picture.filter(|p| size + p.bytes.len() <= MAX_PICTURES) {
                size += picture.bytes.len();
                known[at] = true;
                send(json!({ "picture": at }), &picture)?;
            }
        }
        Ok(())
    })?;
    let mut toc: Vec<Value> = flow.toc.iter().filter(|t| !t.title.trim().is_empty()).map(|t| {
        let place = t.to.as_ref().and_then(|name| flow.done.place(name).or_else(|| flow.done.place(name.split('#').next()?)));
        json!([t.title.trim(), t.level, place])
    }).collect();
    if toc.iter().all(|t| t[2].is_null()) {
        let top = flow.done.heads.iter().map(|h| h.level).min().unwrap_or(1);
        toc = flow.done.heads.iter().map(|h| json!([h.title, h.level - top, h.place])).collect();
    }
    for at in 0..flow.done.len() {
        let ready = flow.done.take(at, &known);
        // It would not fit into one message. The words matter more than their looks.
        let body = if ready.body.len() > MAX_BODY { plain(&ready.text) } else { ready.body };
        part(at, &body, &ready.text, if ready.goes_on { json!({ "goes_on": true }) } else { json!({}) })?;
    }
    toc.truncate(5_000);
    Ok(toc)
}

/// The text of a part as bare paragraphs, with every letter in its place.
fn plain(text: &str) -> String {
    let mut at = 0;
    let lines: Vec<Value> = text.split_terminator('\n').map(|line| {
        let block = json!(["p", { "o": at }, line]);
        at += line.encode_utf16().count() + 1;
        block
    }).collect();
    json!(lines).to_string()
}

fn read_pages(pages: &dyn Paged) -> io::Result<Vec<Value>> {
    if let Some(cover) = pages.draw(0, COVER).and_then(|c| images::cover(&c)) {
        send(json!({ "cover": true }), &cover)?;
    }
    for at in 0..pages.pages() {
        let page = pages.text(at);
        let (mut text, mut units) = (String::new(), 0);
        let mut spans = Vec::with_capacity(page.spans.len());
        // Five digits are a hundredth of a pixel.
        let short = |v: f32| (f64::from(v) * 1e5).round() / 1e5;
        for span in &page.spans {
            if !text.is_empty() {
                text.push(if span.joined { ' ' } else { '\n' });
                units += 1;
            }
            let mut entry = json!([units, short(span.x), short(span.y), short(span.width), short(span.height), span.text]);
            if span.turn.abs() > 0.5
                && let Some(list) = entry.as_array_mut()
            {
                list.push(json!(span.turn.round()));
            }
            spans.push(entry);
            text.push_str(&span.text);
            units += span.text.encode_utf16().count();
        }
        let links: Vec<Value> = page.links.iter().map(|l| {
            let to = match &l.to {
                PageTo::Page(p) => json!([p, 0]),
                PageTo::Web(url) => json!(url),
            };
            json!([l.place.map(short), to])
        }).collect();
        let body = json!({ "spans": spans, "links": links }).to_string();
        // A page like this is too large for one message. It can be seen, but not selected.
        let body = if body.len() > 600_000 { r#"{"spans":[],"links":[]}"#.into() } else { body };
        part(at, &body, &text, json!({ "size": [page.width, page.height] }))?;
    }
    Ok(pages.toc().into_iter().filter(|t| !t.0.is_empty()).take(5_000).map(|(title, level, page)| json!([title, level, page.map(|p| [p, 0])])).collect())
}

fn pages(input: Input, name: &str, bytes: Vec<u8>) -> io::Result<Result<()>> {
    let pages = match open(name, bytes) {
        Ok((_, Book::Pages(pages))) => pages,
        Ok(_) => return Ok(Err(Error::Unknown)),
        Err(e) => return Ok(Err(e)),
    };
    for line in input.lines() {
        let Ok(order) = serde_json::from_str::<Order>(&line?) else { continue };
        let picture = (order.page < pages.pages()).then(|| pages.draw(order.page, order.width.clamp(16, WIDEST))).flatten();
        match picture.and_then(|p| images::write(&p)) {
            Some(picture) => send(json!({ "id": order.id }), &picture)?,
            None => frame(&json!({ "id": order.id, "error": Error::Broken.code() }), &[])?,
        }
    }
    Ok(Ok(()))
}
