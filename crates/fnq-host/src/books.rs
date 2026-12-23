//! Brings books to the shelf and draws the pages of those that keep their look.
//!
//! A book is somebody else's file. The program that reads it gets bytes only: it cannot open
//! files, use the network or start programs.

use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{self, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use base64::prelude::{BASE64_STANDARD, Engine};
use fnq_core::api::Desktop;
use fnq_core::books::{Facts, Import, Original, claim, get, known, summary};
use fnq_core::files::{self, Writer};
use fnq_core::model::{Book, Spot};
use fnq_core::store::Store;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::antivirus::memory_kb;
use crate::desktop::{Mac, pick_books};
use crate::{Failure, install, open_store, reply, storage};

const MAX_BOOK: u64 = 512 * 1024 * 1024;
/// Long enough for thousands of pages, short enough to notice a trap.
const TIME: Duration = Duration::from_secs(300);
const MEMORY_KB: u64 = 3 * 1024 * 1024;
/// One page that takes longer will not come any more.
const DRAWING: Duration = Duration::from_secs(40);
/// Nobody has turned a page for so long.
const IDLE: Duration = Duration::from_secs(120);
const MAX_HEAD: u32 = 64 * 1024;
const MAX_BLOB: u32 = 128 * 1024 * 1024;
/// As base64 this fits into one message to the browser.
const PIECE: usize = 700_000;
/// Second halves of large pages that nobody has asked for yet.
const RESTS: usize = 6;

const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "BOOK")))
(allow file-read* (literal (param "BOOK")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/random") (literal "/dev/urandom"))
(allow sysctl-read)
"#;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum BookRequest {
    /// Shows the system picker and adds everything that was picked.
    BookPick {},
    /// Adds a file that has been uploaded.
    BookAdd { file: String, name: String },
    BookPage { id: String, page: u32, width: u32 },
    /// The next piece of a page that did not fit into one answer.
    BookRest { key: u64 },
    BookClose { id: String },
}

/// Requests that belong here and not to the core.
pub fn handles(op: &str) -> bool {
    matches!(op, "book_pick" | "book_add" | "book_page" | "book_rest" | "book_close")
}

struct State {
    out: crate::Output,
    /// Names of the files that are being read now, for the shelf to show.
    work: Mutex<Vec<String>>,
    painters: Mutex<HashMap<String, Arc<Mutex<Option<Painter>>>>>,
    next: AtomicU64,
    rests: Mutex<VecDeque<(u64, Vec<u8>)>>,
}

pub struct Service(Arc<State>);

/// The data under these locks is simple enough to stay right after a panic.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Service {
    pub fn new(out: crate::Output) -> Self {
        let state = Arc::new(State { out, work: Mutex::default(), painters: Mutex::default(), next: AtomicU64::new(1), rests: Mutex::default() });
        let watched: Weak<State> = Arc::downgrade(&state);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let Some(state) = watched.upgrade() else { break };
                state.tidy();
            }
        });
        Service(state)
    }

    pub fn handle(&self, id: u64, request: Value) {
        let state = Arc::clone(&self.0);
        std::thread::spawn(move || {
            let result = serde_json::from_value(request)
                .map_err(|e| Failure { code: "invalid", message: e.to_string() })
                .and_then(|r| state.run(r));
            let _ = reply(&state.out, id, result);
        });
    }
}

/// The browser has closed.
impl Drop for Service {
    fn drop(&mut self) {
        lock(&self.0.painters).clear();
    }
}

fn failure(code: &str) -> Failure {
    let (code, message) = match code {
        "book_protected" => ("book_protected", "the book is protected"),
        "book_password" => ("book_password", "the book asks for a password"),
        "book_unknown" => ("book_unknown", "this kind of file is not known"),
        "book_large" => ("book_large", "the book is too large"),
        "book_empty" => ("book_empty", "there is nothing to read in the file"),
        "book_page" => ("book_page", "the page could not be drawn"),
        _ => ("book_broken", "the file is broken"),
    };
    Failure { code, message: message.into() }
}

impl State {
    fn run(&self, request: BookRequest) -> Result<Value, Failure> {
        match request {
            BookRequest::BookPick {} => {
                let paths = pick_books()?;
                let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                lock(&self.work).extend(paths.iter().map(|p| name(p)));
                self.tell();
                let (mut added, mut failed) = (Vec::new(), Vec::new());
                for path in &paths {
                    match self.take_in(&name(path), |store| upload(store, path)) {
                        Ok(book) => added.push(book),
                        Err(e) => failed.push(json!({ "name": name(path), "code": e.code })),
                    }
                }
                Ok(json!({ "added": added, "failed": failed }))
            }
            BookRequest::BookAdd { file, name } => {
                lock(&self.work).push(name.clone());
                self.tell();
                self.take_in(&name, |store| {
                    claim(store, &file)?;
                    Ok(file)
                })
            }
            BookRequest::BookPage { id, page, width } => self.page(&id, page, width),
            BookRequest::BookRest { key } => {
                let mut rests = lock(&self.rests);
                let at = rests.iter().position(|(k, _)| *k == key).ok_or(fnq_core::Error::NotFound)?;
                let bytes = rests.remove(at).map(|(_, b)| b).unwrap_or_default();
                drop(rests);
                Ok(self.piece(json!({}), bytes))
            }
            BookRequest::BookClose { id } => {
                lock(&self.painters).remove(&id);
                Ok(Value::Null)
            }
        }
    }

    fn tell(&self) {
        let _ = crate::notice(&self.out, &json!({ "event": "books", "work": *lock(&self.work) }));
    }

    /// Reads one file, whose name is on the list of work already.
    fn take_in(&self, name: &str, original: impl FnOnce(&Store) -> Result<String, Failure>) -> Result<Value, Failure> {
        let result = open_store().and_then(|store| {
            let file = original(&store)?;
            let result = add(&store, &file, name);
            if !matches!(result, Ok((_, false))) {
                // Unknown, broken or on the shelf already.
                let _ = files::remove(&store, &file);
            }
            let (book, known) = result?;
            let mut out = summary(&book);
            out["known"] = json!(known);
            Ok(out)
        });
        let mut work = lock(&self.work);
        if let Some(at) = work.iter().position(|n| n == name) {
            work.remove(at);
        }
        drop(work);
        self.tell();
        result
    }

    fn page(&self, id: &str, page: u32, width: u32) -> Result<Value, Failure> {
        let slot = Arc::clone(lock(&self.painters).entry(id.to_owned()).or_default());
        let order = self.next.fetch_add(1, Ordering::Relaxed);
        let answer = {
            // Whoever comes second waits here for the program that the first one starts.
            let mut painter = lock(&slot);
            if painter.as_ref().is_none_or(|p| p.gone.load(Ordering::Relaxed)) {
                *painter = None;
                *painter = Some(Painter::start(id)?);
            }
            let Some(painter) = painter.as_mut() else { return Err(failure("book_page")) };
            painter.ask(order, page, width)?
        };
        let (head, bytes) = match answer.recv_timeout(DRAWING) {
            Ok(answer) => answer?,
            Err(why) => {
                if why == RecvTimeoutError::Timeout {
                    *lock(&slot) = None;
                }
                return Err(failure("book_page"));
            }
        };
        Ok(self.piece(json!({ "mime": head["mime"], "width": head["width"], "height": head["height"] }), bytes))
    }

    /// Answers the beginning and keeps the rest until it is asked for.
    fn piece(&self, mut out: Value, mut bytes: Vec<u8>) -> Value {
        let rest = bytes.split_off(bytes.len().min(PIECE));
        out["data"] = json!(BASE64_STANDARD.encode(&bytes));
        out["next"] = Value::Null;
        if !rest.is_empty() {
            let key = self.next.fetch_add(1, Ordering::Relaxed);
            out["next"] = json!(key);
            let mut rests = lock(&self.rests);
            rests.push_back((key, rest));
            while rests.len() > RESTS {
                rests.pop_front();
            }
        }
        out
    }

    fn tidy(&self) {
        lock(&self.painters).retain(|_, slot| {
            // Locked means that it is just being used.
            let Ok(slot) = slot.try_lock() else { return true };
            slot.as_ref().is_some_and(|p| {
                !p.gone.load(Ordering::Relaxed) && (p.used.elapsed() < IDLE || !lock(&p.waiting).is_empty()) && memory_kb(p.child.0.id()) < MEMORY_KB
            })
        });
    }
}

/// Puts a picked file next to the others, sealed.
fn upload(store: &Store, path: &Path) -> Result<String, Failure> {
    let mut file = File::open(path).map_err(|_| fnq_core::Error::NotFound)?;
    if file.metadata().map_err(storage)?.len() > MAX_BOOK {
        return Err(failure("book_large"));
    }
    let mut sealed = Writer::new(store)?;
    let mut buffer = vec![0; files::PART];
    loop {
        match file.read(&mut buffer).map_err(storage)? {
            0 => break,
            n => sealed.push(&buffer[..n])?,
        }
    }
    if sealed.size() == 0 {
        return Err(failure("book_empty"));
    }
    Ok(sealed.finish()?)
}

fn pieces(store: &Store, file: &str, bytes: u64, mut each: impl FnMut(&[u8]) -> io::Result<()>) -> Result<(), Failure> {
    for part in 0..bytes.div_ceil(files::PART as u64) {
        each(&files::get(store, file, part)?).map_err(storage)?;
    }
    Ok(())
}

/// Answers the book, and whether it was on the shelf before.
fn add(store: &Store, file: &str, name: &str) -> Result<(Book, bool), Failure> {
    let bytes = files::keep(store, file)?;
    if bytes > MAX_BOOK {
        return Err(failure("book_large"));
    }
    let mut hash = Sha256::new();
    pieces(store, file, bytes, |part| {
        hash.update(part);
        Ok(())
    })?;
    let hash = BASE64_STANDARD.encode(hash.finalize());
    if let Some(book) = known(store, &hash)? {
        return Ok((book, true));
    }
    let (mut child, mut input, output) = start("read").map_err(storage)?;
    let guard = Watch::new(child.0.id());
    // If the program refuses early, this fails, and its answer tells why.
    let _ = feed(&mut input, store, file, name, bytes);
    drop(input);
    let result = collect(store, BufReader::new(output), Original { name: name.into(), file: file.into(), bytes, hash });
    let stopped = guard.stop();
    let _ = child.0.kill();
    if stopped && result.is_err() { Err(failure("book_large")) } else { result }
}

fn feed(input: &mut ChildStdin, store: &Store, file: &str, name: &str, bytes: u64) -> Result<(), Failure> {
    let head = [&(name.len() as u32).to_le_bytes()[..], name.as_bytes(), &bytes.to_le_bytes()].concat();
    input.write_all(&head).map_err(storage)?;
    pieces(store, file, bytes, |part| input.write_all(part))?;
    input.flush().map_err(storage)
}

fn collect(store: &Store, mut output: impl Read, original: Original) -> Result<(Book, bool), Failure> {
    #[derive(Deserialize)]
    struct Part {
        body: usize,
        size: Option<(f32, f32)>,
        #[serde(default)]
        goes_on: bool,
    }
    let broken = || failure("book_broken");
    let mut import = Import::new(store)?;
    let mut facts = Facts::default();
    loop {
        // Ends here if the program has died.
        let (mut head, bytes) = frame(&mut output).map_err(|_| broken())?;
        if let Some(code) = head["error"].as_str() {
            return Err(failure(code));
        }
        let (width, height) = (head["width"].as_u64().unwrap_or(0) as u32, head["height"].as_u64().unwrap_or(0) as u32);
        let mime = head["mime"].as_str().unwrap_or_default().to_owned();
        if !head["book"].is_null() {
            facts = serde_json::from_value(head["book"].take()).map_err(|_| broken())?;
        } else if head["cover"] == true {
            import.cover(&mime, &bytes)?;
        } else if let Some(number) = head["picture"].as_u64() {
            import.picture(number as usize, &mime, width, height, &bytes)?;
        } else if head["done"] == true {
            let toc: Vec<(String, u8, Option<Spot>)> = serde_json::from_slice(&bytes).map_err(|_| broken())?;
            return Ok(import.finish(facts, toc, original, Mac.now_ms())?);
        } else {
            let part: Part = serde_json::from_value(head).map_err(|_| broken())?;
            let (body, text) = bytes.split_at_checked(part.body).ok_or_else(broken)?;
            let (body, text) = (std::str::from_utf8(body).map_err(|_| broken())?, std::str::from_utf8(text).map_err(|_| broken())?);
            import.part(body, text, part.size, part.goes_on)?;
        }
    }
}

/// Two lengths, a piece of JSON, and the bytes that belong to it.
fn frame(output: &mut impl Read) -> io::Result<(Value, Vec<u8>)> {
    let mut lengths = [0; 8];
    output.read_exact(&mut lengths)?;
    let [a, b, c, d, e, f, g, h] = lengths;
    let (head, blob) = (u32::from_le_bytes([a, b, c, d]), u32::from_le_bytes([e, f, g, h]));
    if head > MAX_HEAD || blob > MAX_BLOB {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut text = vec![0; head as usize];
    output.read_exact(&mut text)?;
    let mut bytes = vec![0; blob as usize];
    output.read_exact(&mut bytes)?;
    Ok((serde_json::from_slice(&text)?, bytes))
}

/* ---------- the program ---------- */

/// Ends together with whoever holds it.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(mode: &str) -> io::Result<(Running, ChildStdin, std::process::ChildStdout)> {
    let book = install::book_path()?.canonicalize()?;
    let mut child = Command::new("/usr/bin/sandbox-exec")
        .arg("-D")
        .arg(format!("BOOK={}", book.display()))
        .args(["-p", SANDBOX])
        .arg(&book)
        .arg(mode)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let (input, output) = (child.stdin.take(), child.stdout.take());
    let child = Running(child);
    match (input, output) {
        (Some(input), Some(output)) => Ok((child, input, output)),
        _ => Err(io::Error::other("no pipes")),
    }
}

/// Ends a program that takes too long or too much memory. Then its output ends as well.
struct Watch {
    over: Sender<()>,
    thread: std::thread::JoinHandle<bool>,
}

impl Watch {
    fn new(pid: u32) -> Self {
        let (over, end) = channel();
        let thread = std::thread::spawn(move || {
            let started = Instant::now();
            loop {
                match end.recv_timeout(Duration::from_millis(500)) {
                    Err(RecvTimeoutError::Timeout) => {}
                    _ => return false,
                }
                if started.elapsed() > TIME || memory_kb(pid) > MEMORY_KB {
                    // The program is a child that nobody has waited for yet, so the number is still its own.
                    let _ = Command::new("/bin/kill").args(["-9", &pid.to_string()]).status();
                    return true;
                }
            }
        });
        Watch { over, thread }
    }

    /// Whether the program had to be ended.
    fn stop(self) -> bool {
        let _ = self.over.send(());
        self.thread.join().unwrap_or(false)
    }
}

type Drawn = Result<(Value, Vec<u8>), Failure>;

/// Holds one book open and draws its pages.
struct Painter {
    child: Running,
    input: ChildStdin,
    waiting: Arc<Mutex<HashMap<u64, Sender<Drawn>>>>,
    gone: Arc<AtomicBool>,
    used: Instant,
}

impl Painter {
    fn start(id: &str) -> Result<Self, Failure> {
        let store = open_store()?;
        let book = get(&store, id)?;
        if !book.paged {
            return Err(Failure { code: "invalid", message: "this book has no pages".into() });
        }
        let (child, mut input, output) = start("pages").map_err(storage)?;
        feed(&mut input, &store, &book.file, &book.name, book.bytes).map_err(|_| failure("book_page"))?;
        let (waiting, gone) = (Arc::new(Mutex::new(HashMap::<u64, Sender<Drawn>>::new())), Arc::new(AtomicBool::new(false)));
        let (asked, over) = (Arc::clone(&waiting), Arc::clone(&gone));
        std::thread::spawn(move || {
            let mut output = BufReader::new(output);
            while let Ok((head, bytes)) = frame(&mut output) {
                let Some(tell) = head["id"].as_u64().and_then(|id| lock(&asked).remove(&id)) else { continue };
                let _ = tell.send(if head["error"].is_null() { Ok((head, bytes)) } else { Err(failure("book_page")) });
            }
            over.store(true, Ordering::Relaxed);
            // Dropping the senders tells everyone who still waits.
            lock(&asked).clear();
        });
        Ok(Painter { child, input, waiting, gone, used: Instant::now() })
    }

    fn ask(&mut self, order: u64, page: u32, width: u32) -> Result<std::sync::mpsc::Receiver<Drawn>, Failure> {
        let (tell, answer) = channel();
        self.used = Instant::now();
        lock(&self.waiting).insert(order, tell);
        if writeln!(self.input, "{}", json!({ "id": order, "page": page, "width": width })).is_err() || self.gone.load(Ordering::Relaxed) {
            lock(&self.waiting).remove(&order);
            self.gone.store(true, Ordering::Relaxed);
            return Err(failure("book_page"));
        }
        Ok(answer)
    }
}
