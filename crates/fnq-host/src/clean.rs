//! Files on their way to a site: passes them to the sandboxed cleaner and lets a second, fresh
//! start of it look at the result. HEIC photos first become JPEG in a program of their own.
//!
//! This program never looks into a file itself. Nothing is written to the disk.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::prelude::BASE64_STANDARD;
use fnq_core::new_id;
use fnq_shut::memory_kb;
use fnq_wire::clean::{Answer, MAX_CLEAN, MAX_CLEANED, Part, Problem, Report};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::antivirus::SANDBOX;
use crate::install::{cleaner_path, heic_path};
use crate::{Failure, Output, reply};

const TIME: Duration = Duration::from_secs(20);
const MEMORY_KB: u64 = 2 * 1024 * 1024;
/// All files together that wait here, before and after cleaning.
const MOST: usize = 3 * MAX_CLEAN as usize;
/// A page that was closed does not come back for its file.
const FORGOTTEN: Duration = Duration::from_secs(300);
/// The browser takes 1 MB at once, and base64 makes the bytes longer.
const PIECE: usize = 512 * 1024;
/// macOS reads HEIC with a video decoder outside of the program, and shares memory with it.
/// Without these it reports success and gives a black picture.
const HEIC_NEEDS: &str = r#"
(allow file-read-metadata (path-ancestors (param "SCAN")))
(allow mach-lookup (xpc-service-name "com.apple.coremedia.videodecoder"))
(allow iokit-open-user-client (iokit-user-client-class "IOSurfaceRootUserClient"))
"#;
/// A picture of one dot that carries a note. If this does not come out clean, nothing does.
const SAMPLE: &[u8] = b"\x89PNG\x0d\x0a\x1a\x0a\x00\x00\x00\x0dIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x00\x00\x00\x00:~\x9bU\x00\x00\x00\x09tEXtAuthor\x00me\x06 p\xfa\x00\x00\x00\x0aIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum CleanRequest {
    /// Whether cleaning works at all on this computer.
    CleanReady {},
    CleanOpen {},
    CleanPut { id: String, data: String },
    /// Answers when the file is finished. It can then be fetched.
    CleanRun { id: String },
    CleanGet { id: String, offset: usize },
    CleanDrop { id: String },
}

struct Held {
    data: Vec<u8>,
    touched: Instant,
    /// Only a finished file may be fetched, so a mistake elsewhere cannot hand back the original.
    finished: bool,
}

type Files = Arc<Mutex<HashMap<String, Held>>>;

pub struct Service {
    out: Output,
    files: Files,
    /// One file after another. Large ones together would use up the memory.
    turn: Arc<Mutex<()>>,
}

/// A thread that failed leaves nothing half done behind.
fn lock<T>(of: &Mutex<T>) -> MutexGuard<'_, T> {
    of.lock().unwrap_or_else(PoisonError::into_inner)
}

fn failure(code: &'static str) -> Failure {
    Failure { code, message: code.into() }
}

impl Service {
    pub fn new(out: Output) -> Self {
        Service { out, files: Files::default(), turn: Arc::default() }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let request = match serde_json::from_value(request) {
            Ok(r) => r,
            Err(e) => return self.say(id, Err(Failure { code: "invalid", message: e.to_string() })),
        };
        let result = match request {
            CleanRequest::CleanReady {} => return self.later(id, || if ready() { Ok(json!({})) } else { Err(failure("upload_host")) }),
            CleanRequest::CleanRun { id: file } => return self.run(id, file),
            CleanRequest::CleanOpen {} => new_id().map_err(Failure::from).map(|new| {
                let mut files = lock(&self.files);
                files.retain(|_, f| f.touched.elapsed() < FORGOTTEN);
                files.insert(new.clone(), Held { data: Vec::new(), touched: Instant::now(), finished: false });
                json!({ "id": new })
            }),
            CleanRequest::CleanPut { id, data } => self.put(&id, &data),
            CleanRequest::CleanGet { id, offset } => self.get(&id, offset),
            CleanRequest::CleanDrop { id } => {
                lock(&self.files).remove(&id);
                Ok(json!({}))
            }
        };
        self.say(id, result);
    }

    fn say(&self, id: u64, result: Result<Value, Failure>) {
        let _ = reply(&self.out, id, result);
    }

    fn later(&self, id: u64, work: impl FnOnce() -> Result<Value, Failure> + Send + 'static) {
        let (out, turn) = (Arc::clone(&self.out), Arc::clone(&self.turn));
        std::thread::spawn(move || {
            let turn = lock(&turn);
            let result = work();
            drop(turn);
            let _ = reply(&out, id, result);
        });
    }

    fn put(&self, id: &str, data: &str) -> Result<Value, Failure> {
        let part = BASE64_STANDARD.decode(data).map_err(|_| failure("invalid"))?;
        let mut files = lock(&self.files);
        let all: usize = files.values().map(|f| f.data.len()).sum();
        let file = files.get_mut(id).filter(|f| !f.finished).ok_or_else(|| failure("not_found"))?;
        if all + part.len() > MOST || file.data.len() + part.len() > MAX_CLEAN as usize {
            return Err(failure("too_large"));
        }
        file.data.extend(part);
        file.touched = Instant::now();
        Ok(json!({}))
    }

    fn get(&self, id: &str, offset: usize) -> Result<Value, Failure> {
        let mut files = lock(&self.files);
        let file = files.get_mut(id).filter(|f| f.finished).ok_or_else(|| failure("not_found"))?;
        file.touched = Instant::now();
        let end = offset.saturating_add(PIECE).min(file.data.len());
        let part = file.data.get(offset..end).ok_or_else(|| failure("invalid"))?;
        Ok(json!({ "data": BASE64_STANDARD.encode(part) }))
    }

    fn run(&self, id: u64, name: String) {
        let files = Arc::clone(&self.files);
        self.later(id, move || {
            let data = {
                let mut files = lock(&files);
                let file = files.get_mut(&name).filter(|f| !f.finished).ok_or_else(|| failure("not_found"))?;
                std::mem::take(&mut file.data)
            };
            match whole(&data) {
                Ok((report, clean)) => {
                    let converted = is_heic(&data);
                    let size = clean.len();
                    // Gone, if the person changed their mind meanwhile.
                    let mut files = lock(&files);
                    let file = files.get_mut(&name).ok_or_else(|| failure("not_found"))?;
                    *file = Held { data: clean, touched: Instant::now(), finished: true };
                    Ok(json!({ "state": "clean", "size": size, "kind": report.kind, "converted": converted, "removed": report.removed, "stays": report.stays }))
                }
                Err(problem) => {
                    lock(&files).remove(&name);
                    Ok(json!({ "state": "kept", "reason": problem }))
                }
            }
        });
    }
}

fn ready() -> bool {
    whole(SAMPLE).is_ok_and(|(report, _)| report.removed.contains(&Part::Author))
}

fn whole(data: &[u8]) -> Result<(Report, Vec<u8>), Problem> {
    if is_heic(data) {
        let (told, jpeg) = ask(Job::Convert, data)?;
        let (report, clean) = cleaned(&jpeg)?;
        // What macOS wrote into the JPEG itself is nothing that the owner had in there.
        return if report.shape == told.shape { Ok((Report { removed: told.removed, ..report }, clean)) } else { Err(Problem::NotConverted) };
    }
    cleaned(data)
}

/// The family that HEIC belongs to. The program for it looks closer.
fn is_heic(data: &[u8]) -> bool {
    data.get(4..8) == Some(b"ftyp")
}

fn cleaned(data: &[u8]) -> Result<(Report, Vec<u8>), Problem> {
    if data.is_empty() {
        return Err(Problem::Damaged);
    }
    let (report, clean) = ask(Job::Clean, data)?;
    let (again, _) = ask(Job::Check, &clean)?;
    if agrees(&report, &again) { Ok((report, clean)) } else { Err(Problem::NotClean) }
}

/// The second look must find the same picture or the same pages, and nothing more to take out.
fn agrees(first: &Report, second: &Report) -> bool {
    first.kind == second.kind && first.shape == second.shape && first.stays == second.stays && second.removed.is_empty()
}

fn time() -> Duration {
    #[cfg(feature = "insecure-test-key")]
    if let Some(ms) = std::env::var("FNQ_TEST_CLEAN_MS").ok().and_then(|ms| ms.parse().ok()) {
        return Duration::from_millis(ms);
    }
    TIME
}

#[derive(Clone, Copy)]
enum Job {
    Convert,
    Clean,
    Check,
}

/// One start of a program for one file.
fn ask(job: Job, data: &[u8]) -> Result<(Report, Vec<u8>), Problem> {
    let mut child = start(job).map_err(|_| Problem::Crashed)?;
    let answer = converse(&mut child, data);
    let _ = child.kill();
    let ended = child.wait();
    let answer = answer?;
    if !ended.is_ok_and(|status| status.success()) {
        return Err(Problem::Crashed);
    }
    let line = answer.iter().position(|b| *b == b'\n').ok_or(Problem::Crashed)?;
    match serde_json::from_slice(&answer[..line]) {
        Ok(Answer::Done(report)) => Ok((report, answer[line + 1..].to_vec())),
        Ok(Answer::Failed(problem)) => Err(problem),
        Err(_) => Err(Problem::Crashed),
    }
}

fn start(job: Job) -> io::Result<Child> {
    let (program, more, argument) = match job {
        Job::Convert => (heic_path()?, HEIC_NEEDS, "convert"),
        Job::Clean => (cleaner_path()?, "", "clean"),
        Job::Check => (cleaner_path()?, "", "check"),
    };
    let program = program.canonicalize()?;
    Command::new("/usr/bin/sandbox-exec")
        .arg("-D")
        .arg(format!("SCAN={}", program.display()))
        .args(["-p", &[SANDBOX, more].concat()])
        .arg(&program)
        .arg(argument)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
}

fn converse(child: &mut Child, data: &[u8]) -> Result<Vec<u8>, Problem> {
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else { return Err(Problem::Crashed) };
    let until = Instant::now() + time();
    std::thread::scope(|scope| {
        scope.spawn(move || stdin.write_all(data));
        let (tell, answers) = channel();
        scope.spawn(move || {
            let mut answer = Vec::new();
            let read = stdout.take(MAX_CLEANED + 64 * 1024).read_to_end(&mut answer);
            let _ = tell.send(read.map(|_| answer));
        });
        let result = loop {
            match answers.recv_timeout(Duration::from_millis(250).min(until.saturating_duration_since(Instant::now()))) {
                Ok(Ok(answer)) => break Ok(answer),
                Ok(Err(_)) | Err(RecvTimeoutError::Disconnected) => break Err(Problem::Crashed),
                Err(RecvTimeoutError::Timeout) if Instant::now() >= until => break Err(Problem::Timeout),
                Err(RecvTimeoutError::Timeout) if memory_kb(child.id()) > MEMORY_KB => break Err(Problem::TooBig),
                Err(RecvTimeoutError::Timeout) => {}
            }
        };
        // A cleaner that has answered ends by itself, and how it ended counts.
        while result.is_ok() && matches!(child.try_wait(), Ok(None)) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        // Ends any other one, and with it the threads that still talk to it.
        let _ = child.kill();
        result
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use fnq_wire::clean::{Kind, Shape, Stay};

    use super::*;

    #[test]
    fn the_second_look_must_agree() {
        let shape = Shape::Picture { width: 4, height: 3, orientation: 6 };
        let first = Report { kind: Kind::Jpeg, shape, removed: BTreeSet::from([Part::Location]), stays: BTreeSet::new() };
        let good = Report { removed: BTreeSet::new(), ..first.clone() };
        assert!(agrees(&first, &good));
        assert!(!agrees(&first, &first), "something was still there");
        assert!(!agrees(&first, &Report { shape: Shape::Picture { width: 4, height: 3, orientation: 1 }, ..good.clone() }));
        assert!(!agrees(&first, &Report { kind: Kind::Png, ..good.clone() }));
        assert!(!agrees(&first, &Report { stays: BTreeSet::from([Stay::Comments]), ..good.clone() }));
        let pages = |n| Report { kind: Kind::Pdf, shape: Shape::Pages(n), ..good.clone() };
        assert!(agrees(&pages(3), &pages(3)) && !agrees(&pages(3), &pages(2)));
    }
}
