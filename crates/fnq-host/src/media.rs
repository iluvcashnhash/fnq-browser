//! Lets the player reach films, sounds and photos on the disk, and the programs that take them apart.
//!
//! A page never says a path. It names an entry that came from the system's own picker, from a file that
//! was dropped, or from the shelf, and at most the name of a neighbour in the same folder.
//!
//! A film is somebody else's file. The programs that read it get it open for reading, or as bytes. They
//! cannot open anything else, use the network or start programs.

use std::collections::{HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::fd::OwnedFd;
use std::os::unix::fs::{FileExt, OpenOptionsExt};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::prelude::{BASE64_STANDARD, Engine};
use fnq_core::api::Desktop;
use fnq_core::books::claim;
use fnq_core::files;
use fnq_core::media::{Facts, Kind, Media, get, learn, moved, put, summary, whole};
use fnq_shut::memory_kb;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::desktop::{System, pick_media};
use crate::{Failure, install, open_store, reply, storage};

/// As base64 this fits into one message to the browser.
const PIECE: usize = 700_000;
const MEMORY_KB: u64 = 1536 * 1024;
/// Somebody who comes back later begins anew at the same place.
const IDLE: Duration = Duration::from_secs(300);
/// No single answer takes longer. Listening to a whole sound does, but tells that it goes on.
const ANSWER: Duration = Duration::from_secs(60);
const MAX_PHOTO: u64 = 500 * 1024 * 1024;
const MAX_SHEET: u64 = 32 * 1024 * 1024;
const MAX_FOLDER: usize = 20_000;
const OPEN_FILES: usize = 24;
const RESTS: usize = 12;
const MAX_HEAD: u32 = 1024 * 1024;
const MAX_BLOB: u32 = 256 * 1024 * 1024;
const NOFOLLOW: i32 = 0x100;
const NONBLOCK: i32 = 0x4;

const VIDEO: &[&str] = &[
    "mp4", "m4v", "mov", "qt", "webm", "mkv", "mk3d", "avi", "divx", "wmv", "asf", "flv", "f4v", "ts", "m2ts", "mts", "mpg", "mpeg", "mpe", "m2v", "vob", "3gp", "3g2", "ogv", "rm", "rmvb", "mxf",
];
const AUDIO: &[&str] = &[
    "mp3", "m4a", "m4b", "m4r", "aac", "flac", "wav", "wave", "aif", "aiff", "aifc", "ogg", "oga", "opus", "wma", "ape", "wv", "tta", "mpc", "ac3", "eac3", "dts", "mka", "caf", "au", "w64", "amr",
    "awb", "mp2", "mp1", "dsf", "dff", "weba", "ra",
];
const PHOTO: &[&str] = &[
    "jpg", "jpeg", "jpe", "jfif", "png", "gif", "webp", "avif", "heic", "heif", "hif", "tif", "tiff", "bmp", "ico", "icns", "jxl", "jp2", "j2k", "psd", "tga", "exr", "hdr", "dng", "cr2", "cr3", "crw", "nef",
    "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "srw", "raw", "rwl", "3fr", "fff", "iiq", "mrw", "erf", "gpr", "x3f",
];
const SHEET: &[&str] = &["srt", "vtt", "ass", "ssa", "lrc"];

const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "PROGRAM")))
(allow file-read* (literal (param "PROGRAM")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/random") (literal "/dev/urandom"))
(allow sysctl-read)
"#;
/// macOS decodes and encodes with programs of its own, and shares memory with them. It also looks at the
/// folder of the program that asks. Without these it crashes, or gives black pictures and reports success.
const APPLE_NEEDS: &str = r#"
(allow file-read-metadata (path-ancestors (param "PROGRAM")))
(allow file-read-data (literal (param "FOLDER")))
(allow mach-lookup (xpc-service-name "com.apple.coremedia.videodecoder") (xpc-service-name "com.apple.coremedia.videoencoder"))
(allow iokit-open-user-client (iokit-user-client-class "IOSurfaceRootUserClient"))
"#;

/// Pictures straight from a sensor are developed on the graphics chip. Only the program for them may use it.
const RAW_NEEDS: &str = r#"
(allow iokit-open-user-client (iokit-user-client-class "AGXDeviceUserClient"))
(allow mach-lookup (xpc-service-name "com.apple.MTLCompilerService"))
"#;
const RAW: &[&str] =
    &["dng", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "srw", "raw", "rwl", "3fr", "fff", "iiq", "mrw", "erf", "gpr", "x3f"];

/// Which of the programs draws a photo. Small copies have one of their own, so that a large photo does not hold them up.
fn drawer(name: &str, small: bool) -> &'static str {
    if name.rsplit_once('.').is_some_and(|(_, end)| RAW.contains(&end.to_ascii_lowercase().as_str())) {
        "raw"
    } else if small {
        "small"
    } else {
        "large"
    }
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum What {
    Files,
    Folder,
    /// Subtitles or lyrics for the film that is open.
    Sheet,
    /// The same film at another place.
    Again,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum MediaRequest {
    MediaPick { what: What, id: Option<String> },
    /// Looks for a file that was dropped onto a page. `hash` is of its first and last bytes.
    MediaFind { name: String, size: u64, modified: i64, hash: String },
    MediaOpen { id: String, name: Option<String> },
    MediaFolder { id: String },
    MediaRead { id: String, name: Option<String>, from: u64, size: u64 },
    MediaProbe { id: String },
    /// A file of subtitles in the folder, or its bytes.
    MediaSheet { id: Option<String>, name: Option<String>, data: Option<String> },
    MediaText { who: String, id: String, track: u32, at: f64, next: Option<u64> },
    MediaKey { who: String, id: String, track: u32, at: f64, decode: bool },
    MediaStart { who: String, id: String, video: Option<u32>, audio: Option<u32>, at: f64, decode: bool },
    MediaMore { who: String, what: String },
    MediaWave { who: String, id: String, points: u32 },
    MediaPicture { id: String, name: String, most: u32, small: bool, notes: bool },
    MediaRest { key: u64 },
    /// Puts an uploaded picture next to the photo that it was made of.
    MediaKeep { id: String, name: String, file: String, r#as: String },
    /// A picture for the shelf, for a film that has none of its own.
    MediaPoster { id: String, data: String },
    MediaClose { who: String },
}

/// Requests that belong here and not to the core.
pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "media_pick" | "media_find" | "media_open" | "media_folder" | "media_read" | "media_probe" | "media_sheet" | "media_text" | "media_key" | "media_start" | "media_more" | "media_wave" | "media_picture"
            | "media_rest" | "media_keep" | "media_poster" | "media_close"
    )
}

type Slot = Arc<Mutex<Option<Worker>>>;

struct State {
    out: crate::Output,
    /// Files that were read a moment ago: entry, neighbour, file, size.
    files: Mutex<VecDeque<(String, Option<String>, Arc<File>, u64)>>,
    /// By page and purpose.
    workers: Mutex<HashMap<(String, &'static str), Slot>>,
    rests: Mutex<VecDeque<(u64, Vec<u8>)>>,
    next: AtomicU64,
}

pub struct Service(Arc<State>);

/// The data under these locks is simple enough to stay right after a panic.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Service {
    pub fn new(out: crate::Output) -> Self {
        let state = Arc::new(State { out, files: Mutex::default(), workers: Mutex::default(), rests: Mutex::default(), next: AtomicU64::new(1) });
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
        lock(&self.0.workers).clear();
    }
}

fn failure(code: &str) -> Failure {
    let (code, message) = match code {
        "media_unknown" => ("media_unknown", "this kind of file is not known"),
        "media_locked" => ("media_locked", "the file is protected"),
        "media_missing" => ("media_missing", "the file is not at its place"),
        "media_picture" => ("media_picture", "the picture could not be read"),
        "media_gone" => ("media_gone", "the reading was ended"),
        "media_exists" => ("media_exists", "a file has this name already"),
        "media_denied" => ("media_denied", "macOS does not let the browser read this folder"),
        _ => ("media_broken", "the file is broken"),
    };
    Failure { code, message: message.into() }
}

fn denied(e: &io::Error) -> Failure {
    failure(if e.kind() == io::ErrorKind::PermissionDenied { "media_denied" } else { "media_missing" })
}

fn kind_of(name: &str) -> Option<Kind> {
    let end = name.rsplit_once('.')?.1.to_ascii_lowercase();
    let has = |list: &[&str]| list.contains(&end.as_str());
    // Hidden files on foreign disks have the names of others with a dot in front, and nothing to see inside.
    if name.starts_with('.') {
        None
    } else if has(VIDEO) {
        Some(Kind::Video)
    } else if has(AUDIO) {
        Some(Kind::Audio)
    } else {
        has(PHOTO).then_some(Kind::Photos)
    }
}

fn is_sheet(name: &str) -> bool {
    !name.starts_with('.') && name.rsplit_once('.').is_some_and(|(_, end)| SHEET.contains(&end.to_ascii_lowercase().as_str()))
}

/// Numbers inside of names count as numbers: 2 comes before 10.
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    let key = |s: &str| {
        let mut out: Vec<(bool, u128, char)> = Vec::new();
        for c in s.to_lowercase().chars() {
            match (c.to_digit(10), out.last_mut()) {
                (Some(d), Some((true, n, _))) => *n = n.saturating_mul(10).saturating_add(d.into()),
                (Some(d), _) => out.push((true, d.into(), '0')),
                (None, _) => out.push((false, 0, c)),
            }
        }
        out.into_iter().map(|(digit, n, c)| if digit { ('0', n) } else { (c, 0) }).collect::<Vec<_>>()
    };
    key(a).cmp(&key(b)).then_with(|| a.cmp(b))
}

/// The names in a folder that the player can do something with.
fn list(folder: &Path) -> io::Result<Vec<String>> {
    let mut out: Vec<String> = std::fs::read_dir(folder)?.flatten().take(200_000).filter_map(|e| e.file_name().into_string().ok()).filter(|n| kind_of(n).is_some() || is_sheet(n)).take(MAX_FOLDER).collect();
    out.sort_by(|a, b| natural(a, b));
    Ok(out)
}

/// A file of this folder, and nothing that a name could lead to elsewhere.
fn neighbour(folder: &Path, name: &str) -> Result<PathBuf, Failure> {
    if name.is_empty() || name.contains(['/', '\0']) || (kind_of(name).is_none() && !is_sheet(name)) {
        return Err(fnq_core::Error::Invalid("not a name").into());
    }
    Ok(folder.join(name))
}

fn folder_of(m: &Media) -> &Path {
    let path = Path::new(&m.path);
    if m.kind == Kind::Photos { path } else { path.parent().unwrap_or(path) }
}

fn path_of(m: &Media, name: Option<&str>) -> Result<PathBuf, Failure> {
    match name {
        Some(name) => neighbour(folder_of(m), name),
        None if m.kind == Kind::Photos => Err(fnq_core::Error::Invalid("a folder has no bytes").into()),
        None => Ok(m.path.clone().into()),
    }
}

/// Only real files: a pipe would wait for ever, and a link in the folder could lead anywhere.
fn open_file(path: &Path, links: bool) -> Result<(File, u64), Failure> {
    let file = OpenOptions::new().read(true).custom_flags(if links { NONBLOCK } else { NONBLOCK | NOFOLLOW }).open(path).map_err(|e| denied(&e))?;
    let meta = file.metadata().map_err(storage)?;
    if meta.is_file() { Ok((file, meta.len())) } else { Err(failure("media_missing")) }
}

impl State {
    fn run(&self, request: MediaRequest) -> Result<Value, Failure> {
        match request {
            MediaRequest::MediaPick { what, id } => self.pick(what, id),
            MediaRequest::MediaFind { name, size, modified, hash } => find(&name, size, modified, &hash),
            MediaRequest::MediaOpen { id, name } => {
                let store = open_store()?;
                let m = get(&store, &id)?;
                if m.kind == Kind::Photos {
                    if !Path::new(&m.path).is_dir() {
                        return Err(failure("media_missing"));
                    }
                    return Ok(whole(&put(&store, Path::new(&m.path), Kind::Photos, System.now_ms())?));
                }
                let path = path_of(&m, name.as_deref())?;
                open_file(&path, name.is_none())?;
                let kind = match &name {
                    Some(name) => kind_of(name).filter(|k| *k != Kind::Photos).ok_or(failure("media_unknown"))?,
                    None => m.kind,
                };
                Ok(whole(&put(&store, &path, kind, System.now_ms())?))
            }
            MediaRequest::MediaFolder { id } => {
                let m = get(&open_store()?, &id)?;
                let folder = folder_of(&m);
                let (mut files, mut sheets, mut size) = (Vec::new(), Vec::new(), 0);
                for name in list(folder).map_err(|e| denied(&e))? {
                    // The answer has to fit into one message.
                    size += name.len() * 2 + 50;
                    if size > PIECE {
                        break;
                    }
                    match kind_of(&name) {
                        Some(kind) => {
                            let meta = std::fs::symlink_metadata(folder.join(&name)).ok().filter(std::fs::Metadata::is_file);
                            if let Some(meta) = meta {
                                let changed = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
                                files.push(json!([name, kind, meta.len(), changed]));
                            }
                        }
                        None => sheets.push(name),
                    }
                }
                Ok(json!({ "files": files, "sheets": sheets }))
            }
            MediaRequest::MediaRead { id, name, from, size } => {
                let (file, whole) = self.file(&id, name.as_deref())?;
                let mut bytes = vec![0; size.min(PIECE as u64).min(whole.saturating_sub(from)) as usize];
                file.read_exact_at(&mut bytes, from).map_err(|_| failure("media_missing"))?;
                Ok(json!({ "size": whole, "data": BASE64_STANDARD.encode(bytes) }))
            }
            MediaRequest::MediaProbe { id } => self.probe(&id),
            MediaRequest::MediaSheet { id, name, data } => {
                let bytes = match (id, name, data) {
                    (Some(id), Some(name), None) => {
                        let (file, size) = self.file(&id, Some(&name))?;
                        whole_file(&file, size, MAX_SHEET)?
                    }
                    (None, None, Some(data)) => BASE64_STANDARD.decode(data).map_err(|_| fnq_core::Error::Invalid("not base64"))?,
                    _ => return Err(fnq_core::Error::Invalid("one of both").into()),
                };
                self.sheet(&bytes)
            }
            MediaRequest::MediaText { who, id, track, at, next } => {
                // Reading for texts goes on in turns, and previews come between them. So they have programs of their own.
                self.ask(&who, "text", Some(&id), next.is_none(), json!({ "do": "text", "track": track, "at": at, "next": next })).and_then(|(head, bytes)| {
                    let cues: Value = serde_json::from_slice(&bytes).map_err(|_| failure("media_broken"))?;
                    Ok(json!({ "next": head["next"], "cues": cues }))
                })
            }
            MediaRequest::MediaKey { who, id, track, at, decode } => {
                let (mut head, bytes) = self.ask(&who, "look", Some(&id), false, json!({ "do": "key", "track": track, "at": at, "decode": decode }))?;
                if let Some(head) = head.as_object_mut() {
                    head.remove("id");
                }
                Ok(self.piece(head, bytes))
            }
            MediaRequest::MediaStart { who, id, video, audio, at, decode } => {
                let order = json!({ "do": "start", "video": video, "audio": audio, "at": at, "decode": decode });
                let (head, _) = self.ask(&who, "play", Some(&id), false, order)?;
                Ok(json!({ "video": head["video"], "audio": head["audio"], "silent": head["silent"] }))
            }
            MediaRequest::MediaMore { who, what } => {
                let (head, bytes) = self.ask(&who, "play", None, false, json!({ "do": "more", "what": what }))?;
                Ok(json!({ "until": head["until"], "end": head["end"], "data": BASE64_STANDARD.encode(bytes) }))
            }
            MediaRequest::MediaWave { who, id, points } => {
                let (head, bytes) = self.ask(&who, "wave", Some(&id), true, json!({ "do": "wave", "points": points }))?;
                Ok(json!({ "loudness": head["loudness"], "length": head["length"], "peaks": BASE64_STANDARD.encode(bytes) }))
            }
            MediaRequest::MediaPicture { id, name, most, small, notes } => {
                let (file, size) = self.file(&id, Some(&name))?;
                let bytes = whole_file(&file, size, MAX_PHOTO)?;
                let (mut head, bytes) = self.draw(drawer(&name, small), json!({ "do": "picture", "most": most.min(20_000), "small": small, "notes": notes }), &bytes)?;
                if let Some(head) = head.as_object_mut() {
                    head.remove("id");
                }
                Ok(self.piece(head, bytes))
            }
            MediaRequest::MediaRest { key } => {
                let mut rests = lock(&self.rests);
                let at = rests.iter().position(|(k, _)| *k == key).ok_or(fnq_core::Error::NotFound)?;
                let bytes = rests.remove(at).map(|(_, b)| b).unwrap_or_default();
                drop(rests);
                Ok(self.piece(json!({}), bytes))
            }
            MediaRequest::MediaKeep { id, name, file, r#as } => self.keep(&id, &name, &file, &r#as),
            MediaRequest::MediaPoster { id, data } => {
                let bytes = BASE64_STANDARD.decode(data).map_err(|_| fnq_core::Error::Invalid("not base64"))?;
                let (head, bytes) = self.draw("small", json!({ "do": "picture", "most": 480, "small": false, "notes": false }), &bytes)?;
                let mime = head["mime"].as_str().ok_or(failure("media_picture"))?;
                Ok(summary(&learn(&open_store()?, &id, None, Some((mime, &bytes)))?))
            }
            MediaRequest::MediaClose { who } => {
                lock(&self.workers).retain(|(w, _), _| *w != who);
                Ok(Value::Null)
            }
        }
    }

    /// Opening the store asks the Keychain, so a file that is being read stays open.
    fn file(&self, id: &str, name: Option<&str>) -> Result<(Arc<File>, u64), Failure> {
        {
            let mut files = lock(&self.files);
            if let Some(at) = files.iter().position(|f| f.0 == id && f.1.as_deref() == name)
                && let Some(found) = files.remove(at)
            {
                let out = (Arc::clone(&found.2), found.3);
                files.push_front(found);
                return Ok(out);
            }
        }
        let path = path_of(&get(&open_store()?, id)?, name)?;
        let (file, size) = open_file(&path, name.is_none())?;
        let file = Arc::new(file);
        let mut files = lock(&self.files);
        files.push_front((id.into(), name.map(Into::into), Arc::clone(&file), size));
        files.truncate(OPEN_FILES);
        Ok((file, size))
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

    fn pick(&self, what: What, id: Option<String>) -> Result<Value, Failure> {
        let paths = pick_media(what)?;
        let store = open_store()?;
        match (what, paths.first()) {
            (_, None) => Ok(json!({ "added": [] })),
            (What::Sheet, Some(path)) => {
                let (file, size) = open_file(path, true)?;
                let mut out = self.sheet(&whole_file(&file, size, MAX_SHEET)?)?;
                out["name"] = json!(path.file_name().and_then(|n| n.to_str()));
                Ok(out)
            }
            (What::Again, Some(path)) => {
                let m = get(&store, &id.ok_or(fnq_core::Error::NotFound)?)?;
                let good = if m.kind == Kind::Photos { path.is_dir() } else { path.is_file() && path.to_str().and_then(kind_of).is_some_and(|k| k != Kind::Photos) };
                if !good {
                    return Err(failure("media_unknown"));
                }
                lock(&self.files).retain(|f| f.0 != m.id);
                Ok(json!({ "added": [summary(&moved(&store, &m.id, path)?)] }))
            }
            _ => take(&store, &paths),
        }
    }

    fn probe(&self, id: &str) -> Result<Value, Failure> {
        let (file, _) = self.file(id, None)?;
        // Nobody else needs this program, so it ends at once.
        let mut worker = Worker::start(&file, false)?;
        let (mut head, cover) = worker.ask(json!({ "do": "probe" }), ANSWER)?;
        drop(worker);
        let facts: Facts = Facts {
            title: head["title"].as_str().unwrap_or_default().into(),
            artist: head["artist"].as_str().unwrap_or_default().into(),
            album: head["album"].as_str().unwrap_or_default().into(),
            length: head["length"].as_f64().unwrap_or(0.0),
        };
        let small = if cover.is_empty() { None } else { self.draw("small", json!({ "do": "picture", "most": 480, "small": false, "notes": false }), &cover).ok() };
        let picture = small.as_ref().and_then(|(h, b)| Some((h["mime"].as_str()?, &b[..])));
        let m = learn(&open_store()?, id, Some(&facts), picture)?;
        head["pictured"] = json!(!cover.is_empty());
        head["entry"] = whole(&m);
        if let Some(head) = head.as_object_mut() {
            head.remove("id");
        }
        Ok(head)
    }

    fn sheet(&self, bytes: &[u8]) -> Result<Value, Failure> {
        let program = install::media_path().map_err(storage)?;
        let mut child = Running(sandboxed(&program, "sheet", "").map_err(storage)?.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(storage)?);
        let (Some(mut input), Some(mut output)) = (child.0.stdin.take(), child.0.stdout.take()) else { return Err(failure("media_broken")) };
        let _ = input.write_all(bytes);
        drop(input);
        let (head, cues) = frame(&mut output).map_err(|_| failure("media_broken"))?;
        if let Some(code) = head["error"].as_str() {
            return Err(failure(code));
        }
        // The page gets them in pieces as well, because lyrics are short but films are long.
        let mut out = self.piece(json!({ "kind": head["kind"], "title": head["title"] }), cues);
        out["pieces"] = json!(true);
        Ok(out)
    }

    /// Asks one program of a page. `id` tells which file to open if it does not run yet.
    fn ask(&self, who: &str, purpose: &'static str, id: Option<&str>, fresh: bool, order: Value) -> Result<(Value, Vec<u8>), Failure> {
        let key = (who.to_owned(), purpose);
        if fresh {
            lock(&self.workers).remove(&key);
        }
        let slot = Arc::clone(lock(&self.workers).entry(key).or_default());
        let mut worker = lock(&slot);
        if id.is_some() && worker.as_ref().is_none_or(|w| w.id.as_deref() != id) {
            *worker = None;
        }
        if worker.is_none() {
            let id = id.ok_or(failure("media_gone"))?;
            let (file, _) = self.file(id, None)?;
            let mut new = Worker::start(&file, matches!(purpose, "play" | "look"))?;
            new.id = Some(id.into());
            *worker = Some(new);
        }
        let Some(w) = worker.as_mut() else { return Err(failure("media_gone")) };
        let answer = w.ask(order, ANSWER);
        if w.dead {
            *worker = None;
        }
        answer
    }

    /// Photos are drawn by programs that serve all pages.
    fn draw(&self, which: &'static str, order: Value, bytes: &[u8]) -> Result<(Value, Vec<u8>), Failure> {
        let slot = Arc::clone(lock(&self.workers).entry((String::new(), which)).or_default());
        let mut worker = lock(&slot);
        if worker.is_none() {
            *worker = Some(Worker::draws(which == "raw")?);
        }
        let Some(w) = worker.as_mut() else { return Err(failure("media_picture")) };
        let answer = w.send(order, bytes, ANSWER);
        if w.dead {
            *worker = None;
        }
        answer.map_err(|_| failure("media_picture"))
    }

    fn keep(&self, id: &str, name: &str, file: &str, wanted: &str) -> Result<Value, Failure> {
        let store = open_store()?;
        let m = get(&store, id)?;
        let folder = folder_of(&m).to_owned();
        if kind_of(wanted) != Some(Kind::Photos) || wanted.contains(['/', '\0', ':']) || wanted.len() > 200 {
            return Err(fnq_core::Error::Invalid("not a name").into());
        }
        claim(&store, file)?;
        let result = (|| {
            let size = files::keep(&store, file)?;
            let mut new = Vec::new();
            for part in 0..size.min(MAX_PHOTO).div_ceil(files::PART as u64) {
                new.extend_from_slice(&files::get(&store, file, part)?);
            }
            // What the camera wrote goes along. If that fails, the picture itself is still right.
            let (old, old_size) = self.file(id, Some(name))?;
            let old = whole_file(&old, old_size, MAX_PHOTO)?;
            let split = new.len();
            let dressed = self.draw("large", json!({ "do": "dress", "split": split }), &[&new[..], &old].concat());
            let bytes = dressed.map(|(_, b)| b).ok().filter(|b| !b.is_empty()).unwrap_or(new);
            let (stem, end) = wanted.rsplit_once('.').unwrap_or((wanted, "jpg"));
            for n in 1..1000 {
                let name = if n == 1 { wanted.to_owned() } else { format!("{stem} {n}.{end}") };
                // Never writes over anything.
                match OpenOptions::new().write(true).create_new(true).open(folder.join(&name)) {
                    Ok(mut out) => {
                        if let Err(e) = out.write_all(&bytes) {
                            let _ = std::fs::remove_file(folder.join(&name));
                            return Err(storage(e));
                        }
                        return Ok(json!({ "name": name }));
                    }
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(e) => return Err(denied(&e)),
                }
            }
            Err(failure("media_exists"))
        })();
        let _ = files::remove(&store, file);
        result
    }

    fn tidy(&self) {
        lock(&self.workers).retain(|_, slot| {
            // Locked means that it is just being used, but not that it may take all the memory.
            let Ok(slot) = slot.try_lock() else { return true };
            slot.as_ref().is_some_and(|w| w.used.elapsed() < IDLE && w.children.iter().all(|c| memory_kb(c.0.id()) < MEMORY_KB))
        });
    }
}

/// Makes entries for what was picked. All photos of a folder are one entry.
fn take(store: &fnq_core::store::Store, paths: &[PathBuf]) -> Result<Value, Failure> {
    let now = System.now_ms();
    let (mut added, mut failed): (Vec<Value>, Vec<Value>) = (Vec::new(), Vec::new());
    let mut add = |path: &Path, kind: Kind, seen: Option<&str>| -> Result<(), Failure> {
        let m = put(store, path, kind, now)?;
        let mut out = summary(&m);
        if let Some(seen) = seen {
            out["seen"] = json!(seen);
        }
        if added.iter().all(|a| a["id"] != out["id"]) {
            added.push(out);
        }
        Ok(())
    };
    for path in paths {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        if path.is_dir() {
            match first_in(path, 3) {
                Some((folder, first, kind)) => add(&if kind == Kind::Photos { folder } else { folder.join(&first) }, kind, (kind == Kind::Photos).then_some(first.as_str()))?,
                None => failed.push(json!({ "name": name, "code": "media_empty" })),
            }
            continue;
        }
        match (kind_of(name), path.parent()) {
            (Some(Kind::Photos), Some(folder)) => add(folder, Kind::Photos, Some(name))?,
            (Some(kind), _) => add(path, kind, None)?,
            _ => failed.push(json!({ "name": name, "code": "media_unknown" })),
        }
    }
    Ok(json!({ "added": added, "failed": failed }))
}

/// What a folder is about: films first, then whatever there is more of. An album in folders for its discs begins with the first.
fn first_in(folder: &Path, deep: usize) -> Option<(PathBuf, String, Kind)> {
    let names = list(folder).ok()?;
    let of = |kind: Kind| names.iter().filter(move |n| kind_of(n) == Some(kind));
    let (songs, photos) = (of(Kind::Audio).count(), of(Kind::Photos).count());
    let kind = if of(Kind::Video).next().is_some() && photos < 10 * of(Kind::Video).count() {
        Kind::Video
    } else if songs * 5 >= photos && songs > 0 {
        // Covers lie next to the songs.
        Kind::Audio
    } else {
        Kind::Photos
    };
    if let Some(name) = of(kind).next() {
        return Some((folder.into(), name.clone(), kind));
    }
    if deep == 0 {
        return None;
    }
    let mut folders: Vec<String> = std::fs::read_dir(folder).ok()?.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).filter_map(|e| e.file_name().into_string().ok()).filter(|n| !n.starts_with('.')).take(200).collect();
    folders.sort_by(|a, b| natural(a, b));
    folders.iter().find_map(|f| first_in(&folder.join(f), deep - 1))
}

fn whole_file(file: &File, size: u64, most: u64) -> Result<Vec<u8>, Failure> {
    if size > most {
        return Err(failure("media_broken"));
    }
    let mut bytes = vec![0; size as usize];
    file.read_exact_at(&mut bytes, 0).map_err(|_| failure("media_missing"))?;
    Ok(bytes)
}

/* ---------- files that were dropped ---------- */

const EDGE: u64 = 64 * 1024;

/// Of the first and the last bytes. The page does the same with what it was given.
fn hash_of(file: &File, size: u64) -> io::Result<String> {
    let mut hash = Sha256::new();
    let mut bytes = vec![0; size.min(EDGE) as usize];
    file.read_exact_at(&mut bytes, 0)?;
    hash.update(&bytes);
    let last = size - bytes.len() as u64;
    file.read_exact_at(&mut bytes, last)?;
    hash.update(&bytes);
    Ok(BASE64_STANDARD.encode(hash.finalize()))
}

/// A page is told the bytes of a dropped file, but not where it lies. So it is looked for by its name, and only the very same bytes count.
fn find(name: &str, size: u64, modified: i64, hash: &str) -> Result<Value, Failure> {
    if name.is_empty() || name.contains(['/', '\0', '\n']) || kind_of(name).is_none() {
        return Err(failure("media_unknown"));
    }
    let same = |path: &Path| {
        let Ok(meta) = std::fs::metadata(path) else { return false };
        let changed = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
        meta.is_file() && meta.len() == size && (changed - modified).abs() < 2000 && open_file(path, true).is_ok_and(|(f, size)| hash_of(&f, size).is_ok_and(|h| h == hash))
    };
    #[cfg(not(feature = "insecure-test-key"))]
    let usual: Vec<PathBuf> = ["Downloads", "Desktop", "Movies", "Music", "Pictures", "Documents"].iter().map(|f| crate::home().map(|h| h.join(f))).collect::<io::Result<_>>().map_err(storage)?;
    // A test must not look around in the owner's folders.
    #[cfg(feature = "insecure-test-key")]
    let usual: Vec<PathBuf> = vec![crate::data_dir().map_err(storage)?.join("drop")];
    let mut path = usual.iter().map(|f| f.join(name)).find(|p| same(p));
    if path.is_none() && !cfg!(feature = "insecure-test-key") {
        let safe: String = name.chars().flat_map(|c| if matches!(c, '\'' | '"' | '\\' | '*') { vec!['\\', c] } else { vec![c] }).collect();
        let out = Command::new("/usr/bin/mdfind").args(["-0", &format!("kMDItemFSName == '{safe}'")]).stderr(Stdio::null()).output().map_err(storage)?;
        path = out.stdout.split(|b| *b == 0).filter_map(|p| std::str::from_utf8(p).ok()).filter(|p| p.starts_with('/')).take(200).map(PathBuf::from).find(|p| same(p));
    }
    match path {
        Some(path) => take(&open_store()?, &[path]),
        // The page then plays the bytes that it has, and nothing is remembered.
        None => Err(failure("media_missing")),
    }
}

/* ---------- the programs ---------- */

/// Ends together with whoever holds it.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn sandboxed(program: &Path, mode: &str, more: &str) -> io::Result<Command> {
    let program = program.canonicalize()?;
    let folder = program.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut c = Command::new("/usr/bin/sandbox-exec");
    c.arg("-D")
        .arg(format!("PROGRAM={}", program.display()))
        .arg("-D")
        .arg(format!("FOLDER={}", folder.display()))
        .args(["-p", &[SANDBOX, more].concat()])
        .arg(&program)
        .arg(mode)
        .env_clear()
        .current_dir("/");
    Ok(c)
}

/// Runs one program, and the one of macOS beside it if there may be something to decode.
struct Worker {
    children: Vec<Running>,
    line: UnixStream,
    id: Option<String>,
    used: Instant,
    next: u64,
    dead: bool,
}

fn end(s: UnixStream) -> Stdio {
    OwnedFd::from(s).into()
}

impl Worker {
    fn start(file: &File, decodes: bool) -> Result<Self, Failure> {
        let run = || -> io::Result<Self> {
            let (line, theirs) = UnixStream::pair()?;
            let mut children = Vec::new();
            let errors = if decodes {
                let (one, other) = UnixStream::pair()?;
                children.push(Running(sandboxed(&install::apple_path()?, "video", APPLE_NEEDS)?.stdin(end(other)).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?));
                end(one)
            } else {
                Stdio::null()
            };
            children.insert(0, Running(sandboxed(&install::media_path()?, "serve", "")?.stdin(Stdio::from(file.try_clone()?)).stdout(end(theirs)).stderr(errors).spawn()?));
            Ok(Worker { children, line, id: None, used: Instant::now(), next: 1, dead: false })
        };
        run().map_err(storage)
    }

    fn draws(raw: bool) -> Result<Self, Failure> {
        let run = || -> io::Result<Self> {
            let (line, theirs) = UnixStream::pair()?;
            let child = Running(sandboxed(&install::apple_path()?, "pictures", &[APPLE_NEEDS, if raw { RAW_NEEDS } else { "" }].concat())?.stdin(end(theirs)).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?);
            Ok(Worker { children: vec![child], line, id: None, used: Instant::now(), next: 1, dead: false })
        };
        run().map_err(storage)
    }

    /// Orders to the reader are lines.
    fn ask(&mut self, mut order: Value, time: Duration) -> Result<(Value, Vec<u8>), Failure> {
        let id = self.number(&mut order);
        let sent = writeln!(self.line, "{order}");
        self.answer(sent, id, time)
    }

    /// Orders to the program of macOS carry bytes.
    fn send(&mut self, mut order: Value, bytes: &[u8], time: Duration) -> Result<(Value, Vec<u8>), Failure> {
        let id = self.number(&mut order);
        let head = order.to_string();
        let start = [&(head.len() as u32).to_le_bytes()[..], &(bytes.len() as u32).to_le_bytes(), head.as_bytes()].concat();
        let _ = self.line.set_write_timeout(Some(time));
        let sent = self.line.write_all(&start).and_then(|()| self.line.write_all(bytes));
        self.answer(sent, id, time)
    }

    fn number(&mut self, order: &mut Value) -> u64 {
        self.next += 1;
        self.used = Instant::now();
        order["id"] = json!(self.next);
        self.next
    }

    fn answer(&mut self, sent: io::Result<()>, id: u64, time: Duration) -> Result<(Value, Vec<u8>), Failure> {
        let result = sent.and_then(|()| self.line.set_read_timeout(Some(time))).and_then(|()| {
            loop {
                let (head, bytes) = frame(&mut self.line)?;
                // Everything else only says that the work goes on.
                if head["id"] == id && head["done"].is_null() {
                    return Ok((head, bytes));
                }
            }
        });
        self.used = Instant::now();
        match result {
            Ok((head, bytes)) => match head["error"].as_str() {
                Some(code) => Err(failure(code)),
                None => Ok((head, bytes)),
            },
            Err(_) => {
                self.dead = true;
                Err(failure("media_broken"))
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_in_names_count() {
        let mut names = ["Track 10.mp3", "track 2.mp3", "Track 1.mp3"];
        names.sort_by(|a, b| natural(a, b));
        assert_eq!(names, ["Track 1.mp3", "track 2.mp3", "Track 10.mp3"]);
    }

    #[test]
    fn only_raw_photos_reach_the_graphics_chip() {
        assert_eq!([drawer("a.NEF", true), drawer("a.dng", false), drawer("a.heic", true), drawer("dng.jpg", false)], ["raw", "raw", "small", "large"]);
        assert!(RAW.iter().all(|end| PHOTO.contains(end)));
    }

    #[test]
    fn names_lead_nowhere_else() {
        let folder = Path::new("/x");
        assert!(neighbour(folder, "a.jpg").is_ok());
        for bad in ["../a.jpg", "", "a/b.jpg", "id_rsa", ".hidden.jpg", "a\0.jpg"] {
            assert!(neighbour(folder, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn links_and_pipes_are_no_neighbours() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("real.jpg"), b"x").unwrap();
        std::os::unix::fs::symlink("/etc/hosts", dir.path().join("link.jpg")).unwrap();
        assert!(open_file(&dir.path().join("real.jpg"), false).is_ok());
        assert!(open_file(&dir.path().join("link.jpg"), false).is_err());
        assert!(open_file(dir.path(), true).is_err());
    }

    #[test]
    fn a_folder_is_about_what_is_in_it() {
        let dir = tempfile::tempdir().unwrap();
        let touch = |name: &str| {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"x").unwrap();
        };
        assert!(first_in(dir.path(), 3).is_none());
        touch("CD 2/1.mp3");
        touch("CD 1/2.mp3");
        touch("CD 1/cover.jpg");
        assert_eq!(first_in(dir.path(), 3), Some((dir.path().join("CD 1"), "2.mp3".into(), Kind::Audio)));
        touch("a.jpg");
        assert_eq!(first_in(dir.path(), 3), Some((dir.path().into(), "a.jpg".into(), Kind::Photos)));
    }
}
