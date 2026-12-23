//! Reads files, passes them to the sandboxed scanner and acts on the answer.
//!
//! The scanner gets bytes only. It cannot open files, use the network, start
//! programs or reach the Keychain, so a file that takes it over gains nothing.

use std::collections::HashMap;
use std::fs::{self, File, Metadata};
use std::io::{self, BufRead, BufReader, BufWriter, Read, Seek, Write};
use std::os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

use fnq_core::api::{Desktop, Pick};
use fnq_core::{new_id, quarantine};
use fnq_wire::{Finding, MAX_FILE, Reason, Rules};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desktop::Mac;
use crate::install::{private_dir, scanner_path};
use crate::{Failure, data_dir, open_store, reply, storage};

/// Long enough for a large app, short enough to notice a trap.
const TIME: Duration = Duration::from_secs(240);
const MEMORY_KB: u64 = 3 * 1024 * 1024;
const MAX_FILES: u64 = 500_000;
/// Apple ships hundreds of rules. Far fewer means that they could not be read.
const FEWEST_RULES: usize = 100;
/// A result that can still be acted on, for this many checks.
const REMEMBERED: usize = 100;
/// One line from the scanner. It may be under the control of a harmful file.
const MAX_LINE: u64 = 64 * 1024;
const MAX_VOLUMES: usize = 16;

pub(crate) const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "SCAN")))
(allow file-read* (literal (param "SCAN")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/random") (literal "/dev/urandom"))
(allow sysctl-read)
"#;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum AvRequest {
    AvStatus {},
    /// Checks a finished download and moves it away if it is known malware.
    AvCheckDownload { path: PathBuf },
    /// Lets the person pick something. Nothing is moved without asking.
    AvCheckFile {},
    AvCheckFolder {},
    AvQuarantine { check: String },
    AvList {},
    AvRestore { id: String },
    AvErase { id: String },
}

struct Suspect {
    /// What goes into quarantine: the harmful file, or the app that it belongs to.
    path: PathBuf,
    file: PathBuf,
    seen: Identity,
    rule: String,
    inside: String,
}

pub struct Service {
    out: crate::Output,
    state: Arc<State>,
}

#[derive(Default)]
struct State {
    /// One check at a time, so that several downloads do not fill the memory.
    busy: Mutex<()>,
    suspects: Mutex<HashMap<String, Suspect>>,
    stop: Arc<AtomicBool>,
}

/// When to give up: time is over, or the browser has gone.
#[derive(Clone)]
struct Limit {
    until: Instant,
    stop: Arc<AtomicBool>,
}

impl Limit {
    fn after(time: Duration) -> Self {
        Limit { until: Instant::now() + time, stop: Arc::default() }
    }

    fn over(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || Instant::now() > self.until
    }
}

impl Service {
    pub fn new(out: crate::Output) -> Self {
        std::thread::spawn(clear_leftovers);
        Service { out, state: Arc::default() }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let (out, state) = (Arc::clone(&self.out), Arc::clone(&self.state));
        std::thread::spawn(move || {
            let result = serde_json::from_value(request)
                .map_err(|e| Failure { code: "invalid", message: e.to_string() })
                .and_then(|r| state.run(r));
            let _ = reply(&out, id, result);
        });
    }
}

/// The browser has closed. A running check ends and puts away what it has mounted.
impl Drop for Service {
    fn drop(&mut self) {
        self.state.stop.store(true, Ordering::Relaxed);
        // Never released, so nothing new starts before the program ends.
        std::mem::forget(self.state.busy.lock());
    }
}

impl State {
    fn run(&self, request: AvRequest) -> Result<Value, Failure> {
        let dir = data_dir().map_err(storage)?.join("quarantine");
        match request {
            AvRequest::AvStatus {} => {
                let updated = rules_dir()
                    .and_then(|d| fs::metadata(d.join(RULES)).ok()?.modified().ok())
                    .and_then(|t| Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64));
                Ok(json!({ "rules": updated }))
            }
            AvRequest::AvCheckDownload { path } => {
                if fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file()) {
                    return Err(fnq_core::Error::Invalid("not a file").into());
                }
                let (mut answer, suspect) = self.check(&path)?;
                if let Some(suspect) = suspect {
                    // A failed move must not hide the warning.
                    match self.isolate(&dir, &suspect) {
                        Ok(()) => answer["moved"] = json!(true),
                        Err(e) => {
                            answer["move_error"] = json!(e.code);
                            answer["check"] = json!(self.remember(suspect)?);
                        }
                    }
                }
                Ok(answer)
            }
            AvRequest::AvCheckFile {} => self.check_picked(Pick::File),
            AvRequest::AvCheckFolder {} => self.check_picked(Pick::AnyFolder),
            AvRequest::AvQuarantine { check } => {
                let suspect = self.suspects()?.remove(&check).ok_or(fnq_core::Error::NotFound)?;
                let result = self.isolate(&dir, &suspect);
                if result.is_err() {
                    self.suspects()?.insert(check, suspect);
                }
                result.map(|()| Value::Null)
            }
            AvRequest::AvList {} => {
                let items = quarantine::list(&open_store()?, &dir)?;
                Ok(json!(items.iter().map(|q| json!({
                    "id": q.id, "name": q.name, "from": q.from.to_string_lossy(), "rule": q.rule, "inside": q.inside, "when": q.when,
                })).collect::<Vec<_>>()))
            }
            AvRequest::AvRestore { id } => {
                let path = quarantine::restore(&open_store()?, &dir, &id)?;
                Ok(json!({ "path": path.to_string_lossy() }))
            }
            AvRequest::AvErase { id } => {
                quarantine::erase(&open_store()?, &dir, &id)?;
                Ok(Value::Null)
            }
        }
    }

    fn suspects(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, Suspect>>, Failure> {
        self.suspects.lock().map_err(|_| storage(io::Error::other("suspects lock")))
    }

    fn remember(&self, suspect: Suspect) -> Result<String, Failure> {
        let id = new_id()?;
        let mut suspects = self.suspects()?;
        if suspects.len() >= REMEMBERED {
            suspects.clear();
        }
        suspects.insert(id.clone(), suspect);
        Ok(id)
    }

    fn check_picked(&self, what: Pick) -> Result<Value, Failure> {
        let Some(path) = Mac.pick(what)? else { return Ok(json!({ "cancelled": true })) };
        let (mut answer, suspect) = self.check(&path)?;
        if let Some(suspect) = suspect {
            answer["check"] = json!(self.remember(suspect)?);
        }
        Ok(answer)
    }

    fn check(&self, path: &Path) -> Result<(Value, Option<Suspect>), Failure> {
        let _turn = self.busy.lock().map_err(|_| storage(io::Error::other("scan lock")))?;
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let missing = || Failure::from(fnq_core::Error::NotFound);
        if !path.is_absolute() {
            return Err(missing());
        }
        let limit = Limit { until: Instant::now() + TIME, stop: Arc::clone(&self.stop) };
        for _ in 0..3 {
            let before = Identity::of(&fs::symlink_metadata(path).map_err(|_| missing())?);
            let mut report = scan(path, &limit);
            // Someone may have replaced the file while it was being read.
            if fs::symlink_metadata(path).is_ok_and(|now| Identity::of(&now) != before) {
                continue;
            }
            let suspect = report.source.take().map(|(file, seen)| Suspect {
                path: whole(path, &file),
                file,
                seen,
                rule: report.rule.clone(),
                inside: report.inside.clone(),
            });
            return Ok((report.json(&name), suspect));
        }
        Ok((Report::unchecked(Reason::Changed).json(&name), None))
    }

    fn isolate(&self, dir: &Path, suspect: &Suspect) -> Result<(), Failure> {
        let _turn = self.busy.lock().map_err(|_| storage(io::Error::other("scan lock")))?;
        let now = fs::symlink_metadata(&suspect.file).map_err(|_| fnq_core::Error::NotFound)?;
        if Identity::of(&now) != suspect.seen {
            return Err(Failure { code: "file_changed", message: "the file has changed since the check".into() });
        }
        private_dir(dir).map_err(storage)?;
        quarantine::isolate(&open_store()?, dir, &suspect.path, &suspect.rule, &suspect.inside, Mac.now_ms())?;
        Ok(())
    }
}

/// The app or installer that a file belongs to, because without that file it is only
/// broken. Any other folder stays: it may hold the person's own work.
fn whole(picked: &Path, file: &Path) -> PathBuf {
    const BUNDLES: [&str; 9] = ["app", "pkg", "mpkg", "workflow", "scptd", "appex", "kext", "prefpane", "saver"];
    let is_bundle = |p: &Path| p.extension().is_some_and(|e| BUNDLES.contains(&e.to_string_lossy().to_lowercase().as_str()));
    let inside = file.ancestors().take_while(|p| p.starts_with(picked));
    inside.filter(|p| is_bundle(p)).last().unwrap_or(file).into()
}

/// Tells whether a path still leads to the same, unchanged file.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
struct Identity(u64, u64, u64, i64, i64);

impl Identity {
    fn of(m: &Metadata) -> Self {
        Identity(m.dev(), m.ino(), m.len(), m.mtime(), m.mtime_nsec())
    }
}

/* ---------- one check ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Verdict {
    Clean,
    Unchecked,
    Suspicious,
    Match,
}

#[derive(Debug)]
struct Report {
    verdict: Verdict,
    rule: String,
    inside: String,
    reason: Option<Reason>,
    files: u64,
    /// The file on disk that holds the malware.
    source: Option<(PathBuf, Identity)>,
}

impl Report {
    fn new() -> Self {
        Report { verdict: Verdict::Clean, rule: String::new(), inside: String::new(), reason: None, files: 0, source: None }
    }

    fn unchecked(reason: Reason) -> Self {
        let mut report = Report::new();
        report.skip(reason, "");
        report
    }

    fn skip(&mut self, reason: Reason, path: &str) {
        // The first gap is the one to explain.
        self.reason.get_or_insert(reason);
        self.raise(Verdict::Unchecked, "", path);
    }

    fn raise(&mut self, verdict: Verdict, rule: &str, path: &str) {
        if verdict > self.verdict {
            self.verdict = verdict;
            self.rule = rule.into();
            self.inside = path.into();
        }
    }

    fn json(&self, name: &str) -> Value {
        let verdict = match self.verdict {
            Verdict::Clean => "clean",
            Verdict::Unchecked => "unchecked",
            Verdict::Suspicious => "suspicious",
            Verdict::Match => "match",
        };
        json!({ "name": name, "verdict": verdict, "rule": self.rule, "inside": self.inside, "reason": self.reason, "files": self.files })
    }
}

fn scan(path: &Path, limit: &Limit) -> Report {
    let Some(rules) = read_rules() else { return Report::unchecked(Reason::NoRules) };
    let Ok(mut child) = start() else { return Report::unchecked(Reason::Crashed) };
    let report = converse(&mut child, path, &rules, limit);
    let _ = child.kill();
    let _ = child.wait();
    report
}

fn start() -> io::Result<Child> {
    let scanner = scanner_path()?;
    Command::new("/usr/bin/sandbox-exec")
        .arg("-D")
        .arg(format!("SCAN={}", scanner.canonicalize()?.display()))
        .args(["-p", SANDBOX])
        .arg(scanner.canonicalize()?)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
}

fn converse(child: &mut Child, path: &Path, rules: &Rules, limit: &Limit) -> Report {
    let mut report = Report::new();
    let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Report::unchecked(Reason::Crashed);
    };
    std::thread::scope(|scope| {
        let feeder = scope.spawn(move || Feed::new(stdin, limit.clone()).run(path, rules));
        let (tell, findings) = sync_channel(64);
        scope.spawn(move || {
            let mut stdout = BufReader::new(stdout);
            loop {
                let mut line = Vec::new();
                let read = stdout.by_ref().take(MAX_LINE).read_until(b'\n', &mut line);
                let Some(finding) = read.ok().and_then(|_| serde_json::from_slice::<Finding>(&line).ok()) else { break };
                if tell.send(finding).is_err() {
                    break;
                }
            }
        });
        let mut done = false;
        let mut matched = None;
        let mut look = Instant::now();
        loop {
            // Looked at on every turn: a busy scanner must not escape its limits.
            let mut stop = limit.over().then_some(Reason::Timeout);
            if look.elapsed() > Duration::from_millis(500) {
                look = Instant::now();
                stop = stop.or_else(|| (memory_kb(child.id()) > MEMORY_KB).then_some(Reason::TooBig));
            }
            if let Some(reason) = stop {
                report.skip(reason, "");
                done = true;
                break;
            }
            match findings.recv_timeout(Duration::from_millis(500)) {
                Ok(Finding::Match { rule, path, file }) => {
                    report.raise(Verdict::Match, &rule, &path);
                    matched = Some(file);
                    done = true;
                    break;
                }
                Ok(Finding::Suspicious { rule, path }) => report.raise(Verdict::Suspicious, &rule, &path),
                Ok(Finding::Skipped { reason, path }) => report.skip(reason, &path),
                Ok(Finding::Done { files, rules }) => {
                    done = true;
                    report.files = files;
                    if rules < FEWEST_RULES {
                        report.skip(Reason::NoRules, "");
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
        // Ends the scanner, and with it a feeder that is still writing to it.
        let _ = child.kill();
        drop(findings);
        match feeder.join() {
            Ok((gaps, mut sent)) => {
                for (reason, path) in gaps {
                    report.skip(reason, &path);
                }
                let at = matched.and_then(|m| usize::try_from(m).ok()).filter(|m| *m < sent.len());
                report.source = at.map(|m| sent.swap_remove(m));
            }
            Err(_) => done = false,
        }
        if !done {
            report.skip(Reason::Crashed, "");
        }
    });
    report
}

pub(crate) fn memory_kb(pid: u32) -> u64 {
    Command::new("/bin/ps")
        .args(["-o", "rss=", "-p", &pid.to_string()])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok())
        .unwrap_or(0)
}

/* ---------- rules ---------- */

const RULES: &str = "XProtect.yara";

/// macOS updates these rules itself. The folder differs between versions.
fn rules_dir() -> Option<PathBuf> {
    ["/private/var/protected/xprotect", "/Library/Apple/System/Library/CoreServices"]
        .iter()
        .map(|d| Path::new(d).join("XProtect.bundle/Contents/Resources"))
        .filter_map(|d| Some((fs::metadata(d.join(RULES)).ok()?.modified().ok()?, d)))
        .max()
        .map(|(_, d)| d)
}

fn read_rules() -> Option<Rules> {
    let dir = rules_dir()?;
    Some(Rules { files: fs::read(dir.join(RULES)).ok()?, scripts: fs::read(dir.join("XPScripts.yr")).unwrap_or_default() })
}

/* ---------- reading what is to be checked ---------- */

type Gaps = Vec<(Reason, String)>;
type Sent = Vec<(PathBuf, Identity)>;

struct Feed {
    out: BufWriter<ChildStdin>,
    limit: Limit,
    files: u64,
    gaps: Gaps,
    /// Where each part that went to the scanner lives on disk.
    sent: Sent,
    /// The disk image that is being read now.
    image: Option<(PathBuf, Identity)>,
}

/// The scanner has gone, or time is up. The reading side knows why.
struct Gone;

impl Feed {
    fn new(stdin: ChildStdin, limit: Limit) -> Self {
        Feed { out: BufWriter::with_capacity(1 << 20, stdin), limit, files: 0, gaps: Vec::new(), sent: Vec::new(), image: None }
    }

    /// Returns what could not be read, and what was sent.
    fn run(mut self, path: &Path, rules: &Rules) -> (Gaps, Sent) {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if !fs::symlink_metadata(path).is_ok_and(|m| m.is_file() || m.is_dir()) {
            self.gap(Reason::Unreadable, &name);
        }
        if fnq_wire::write_rules(&mut self.out, rules).is_ok() && self.path(path, &name).is_ok() {
            let _ = self.out.flush();
        }
        (self.gaps, self.sent)
    }

    fn gap(&mut self, reason: Reason, name: &str) {
        self.gaps.push((reason, name.into()));
    }

    fn path(&mut self, path: &Path, name: &str) -> Result<(), Gone> {
        let Ok(meta) = fs::symlink_metadata(path) else {
            self.gap(Reason::Unreadable, name);
            return Ok(());
        };
        if meta.is_dir() {
            self.folder(path, name)
        } else if meta.is_file() {
            self.file(path, name)
        } else {
            Ok(()) // links lead elsewhere, and devices are not files
        }
    }

    fn folder(&mut self, path: &Path, name: &str) -> Result<(), Gone> {
        let Ok(entries) = fs::read_dir(path) else {
            self.gap(Reason::Unreadable, name);
            return Ok(());
        };
        for entry in entries {
            if self.files >= MAX_FILES || self.limit.over() {
                self.gap(if self.files >= MAX_FILES { Reason::TooMany } else { Reason::Timeout }, name);
                return Err(Gone);
            }
            let Ok(entry) = entry else {
                self.gap(Reason::Unreadable, name);
                continue;
            };
            let inner = entry.file_name();
            self.path(&entry.path(), &format!("{name}/{}", inner.to_string_lossy()))?;
        }
        Ok(())
    }

    fn file(&mut self, path: &Path, name: &str) -> Result<(), Gone> {
        self.files += 1;
        let Ok((mut file, meta)) = open(path) else {
            self.gap(Reason::Unreadable, name);
            return Ok(());
        };
        let own = (path.to_owned(), Identity::of(&meta));
        let source = self.image.clone().unwrap_or_else(|| own.clone());
        // An image inside another one stays closed, and the scanner reports it.
        let image = self.image.is_none() && fnq_wire::is_image(meta.len(), |at, len| {
            let mut part = vec![0; len];
            file.read_exact_at(&mut part, at).ok().map(|()| part)
        });
        // Its files are checked one by one. Double-clicked, a file with one of these
        // names opens as an image and as nothing else, so a large one is not read twice.
        const IMAGES: [&str; 5] = ["dmg", "iso", "cdr", "img", "sparseimage"];
        let ending = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !(image && meta.len() > MAX_FILE && IMAGES.contains(&ending.as_str())) {
            self.send(&mut file, &meta, name, image, source.clone())?;
        }
        // The second half of a file, which older programs run code from.
        if let Ok((mut fork, meta)) = open(&path.join("..namedfork/rsrc"))
            && meta.len() > 0
        {
            self.send(&mut fork, &meta, &format!("{name}/..namedfork/rsrc"), false, source)?;
        }
        if !image {
            return Ok(());
        }
        match Mounted::new(path, &file, &self.limit) {
            Ok(mounted) => {
                for reason in &mounted.gaps {
                    self.gap(*reason, name);
                }
                self.image = Some(own);
                let result = mounted.volumes.iter().try_for_each(|volume| self.path(volume, name));
                self.image = None;
                result
            }
            Err(reason) => {
                self.gap(reason, name);
                Ok(())
            }
        }
    }

    fn send(&mut self, file: &mut File, meta: &Metadata, name: &str, mounted: bool, source: (PathBuf, Identity)) -> Result<(), Gone> {
        if meta.len() > MAX_FILE {
            self.gap(Reason::TooBig, name);
            return Ok(());
        }
        self.sent.push(source);
        fnq_wire::write_header(&mut self.out, name, meta.len(), mounted).map_err(|_| Gone)?;
        let copied = file.rewind().and_then(|()| io::copy(&mut file.take(meta.len()), &mut self.out));
        let reason = match copied {
            Ok(n) if n == meta.len() => {
                if file.metadata().is_ok_and(|now| Identity::of(&now) != Identity::of(meta)) {
                    self.gap(Reason::Changed, name);
                }
                return Ok(());
            }
            Ok(_) => Reason::Changed,
            Err(e) if e.kind() == io::ErrorKind::BrokenPipe => return Err(Gone),
            Err(_) => Reason::Unreadable,
        };
        // The scanner still expects the rest, so this conversation is over.
        self.gap(reason, name);
        Err(Gone)
    }
}

fn open(path: &Path) -> io::Result<(File, Metadata)> {
    const O_NONBLOCK: i32 = 0x4;
    const O_NOFOLLOW: i32 = 0x100;
    let file = File::options().read(true).custom_flags(O_NOFOLLOW | O_NONBLOCK).open(path)?;
    let meta = file.metadata()?;
    Ok((file, meta))
}

/* ---------- disk images ---------- */

/// Runs a tool that a damaged image might hang.
fn limited(command: &mut Command, limit: &Limit) -> io::Result<Output> {
    const MAX_OUTPUT: u64 = 4 * 1024 * 1024;
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let out = child.stdout.take().ok_or_else(|| io::Error::other("no output"))?;
    let reader = std::thread::spawn(move || {
        let mut data = Vec::new();
        out.take(MAX_OUTPUT).read_to_end(&mut data).map(|_| data)
    });
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if limit.over() {
            child.kill()?;
            child.wait()?;
            return Err(io::ErrorKind::TimedOut.into());
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    let stdout = reader.join().map_err(|_| io::Error::other("no output"))??;
    Ok(Output { status, stdout, stderr: Vec::new() })
}

/// Runs an Apple tool that answers with a property list.
fn property_list(command: &mut Command, limit: &Limit) -> Option<Value> {
    let out = limited(command, limit).ok().filter(|o| o.status.success())?;
    let mut convert = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let sent = convert.stdin.take()?.write_all(&out.stdout);
    let json = convert.wait_with_output().ok()?;
    sent.ok()?;
    serde_json::from_slice(&json.stdout).ok()
}

fn hdiutil() -> Command {
    Command::new("/usr/bin/hdiutil")
}

/// Whoever holds this owns everything in the `scan` folder. The system releases it
/// even if the program is killed.
fn own_scan_folder(limit: &Limit) -> Option<(File, PathBuf)> {
    let data = data_dir().ok()?;
    let folder = data.join("scan");
    private_dir(&folder).ok()?;
    let lock = File::options().create(true).truncate(false).write(true).open(data.join("scan.lock")).ok()?;
    while lock.try_lock().is_err() {
        if limit.over() {
            return None;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Some((lock, folder))
}

/// Puts away what a check left behind when the browser was closed in the middle of it.
fn clear_leftovers() {
    if data_dir().is_ok_and(|d| fs::read_dir(d.join("scan")).is_ok_and(|mut left| left.next().is_some()))
        && let Some((_lock, folder)) = own_scan_folder(&Limit::after(Duration::ZERO))
    {
        clear(&folder);
    }
}

/// Only for the owner of the folder.
fn clear(folder: &Path) {
    let limit = Limit::after(Duration::from_secs(30));
    let left: Vec<PathBuf> = fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()).collect();
    if left.is_empty() {
        return;
    }
    let info = property_list(hdiutil().args(["info", "-plist"]), &limit).unwrap_or_default();
    for image in info["images"].as_array().into_iter().flatten() {
        let path = Path::new(image["image-path"].as_str().unwrap_or_default());
        let ours = |dir: &PathBuf| dir.file_name().is_some_and(|id| path.parent().and_then(Path::file_name) == Some(id));
        if left.iter().any(ours)
            && let Some(device) = whole_device(image)
        {
            let _ = limited(hdiutil().args(["detach", "-quiet", "-force", &device]), &limit);
        }
    }
    for dir in left {
        // Only fnq's own copy and empty folders go away, never the content of a volume.
        for part in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let _ = if part.file_type().is_ok_and(|t| t.is_dir()) { fs::remove_dir(part.path()) } else { fs::remove_file(part.path()) };
        }
        let _ = fs::remove_dir(dir);
    }
}

/// Such as `/dev/disk4`. The other names are parts of it, longer or later.
fn whole_device(image: &Value) -> Option<String> {
    let parts = image["system-entities"].as_array()?;
    parts.iter().filter_map(|p| p["dev-entry"].as_str()).min_by_key(|d| (d.len(), *d)).map(str::to_owned)
}

/// A disk image, mounted read-only and out of sight while this value lives.
struct Mounted {
    folder: PathBuf,
    dir: PathBuf,
    volumes: Vec<PathBuf>,
    gaps: Vec<Reason>,
    _lock: File,
}

impl Mounted {
    fn new(image: &Path, file: &File, limit: &Limit) -> Result<Self, Reason> {
        let failed = |reason: Reason| if limit.over() { Reason::Timeout } else { reason };
        let (lock, folder) = own_scan_folder(limit).ok_or_else(|| failed(Reason::Unreadable))?;
        clear(&folder);
        let dir = folder.join(new_id().map_err(|_| Reason::Unreadable)?);
        let mut mounted = Mounted { folder, dir, volumes: Vec::new(), gaps: Vec::new(), _lock: lock };
        private_dir(&mounted.dir).map_err(|_| Reason::Unreadable)?;
        let is = |at: u64, sign: &[u8]| {
            let mut found = vec![0; sign.len()];
            file.read_exact_at(&mut found, at).is_ok() && found == sign
        };
        // Apple's tool goes by the name for formats without a signature of their own.
        let name = if is(0, b"sprs") { "image.sparseimage" } else if is(32_769, b"CD001") { "image.iso" } else { "image.dmg" };
        // Work on a copy, which costs nothing on the same disk. Otherwise an image that
        // the person has open would be shared with this check and ejected after it.
        let copy = mounted.dir.join(name);
        let copied = limited(Command::new("/bin/cp").arg("-c").arg(image).arg(&copy), limit);
        if !copied.is_ok_and(|o| o.status.success()) {
            return Err(failed(Reason::Unreadable));
        }
        let locked = limited(hdiutil().arg("isencrypted").arg(&copy), limit).map_err(|_| failed(Reason::Unreadable))?;
        if String::from_utf8_lossy(&locked.stdout).contains("encrypted: YES") {
            return Err(Reason::Encrypted);
        }
        // Without input, an image that wants its licence accepted stays closed. Nothing is
        // mounted yet, because macOS would ask the person for the password of a locked volume.
        let attached = property_list(
            hdiutil().args(["attach", "-readonly", "-nomount", "-noautoopen", "-noverify", "-plist"]).arg(&copy),
            limit,
        );
        let parts = attached.as_ref().and_then(|a| a["system-entities"].as_array()).ok_or_else(|| failed(Reason::Broken))?;
        let volumes: Vec<&str> =
            parts.iter().filter(|p| p["potentially-mountable"] == true).filter_map(|p| p["dev-entry"].as_str()).collect();
        for device in volumes.iter().take(MAX_VOLUMES) {
            match mounted.volume(device, limit) {
                Ok(volume) => mounted.volumes.push(volume),
                Err(reason) => mounted.gaps.push(failed(reason)),
            }
        }
        if volumes.len() > MAX_VOLUMES {
            mounted.gaps.push(Reason::TooMany);
        }
        if volumes.is_empty() {
            mounted.gaps.push(Reason::Unsupported);
        }
        Ok(mounted)
    }

    fn volume(&self, device: &str, limit: &Limit) -> Result<PathBuf, Reason> {
        let diskutil = || Command::new("/usr/sbin/diskutil");
        let info = property_list(diskutil().args(["info", "-plist", device]), limit).ok_or(Reason::Broken)?;
        if info["Locked"] == true {
            return Err(Reason::Encrypted);
        }
        let point = self.dir.join(format!("volume-{}", self.volumes.len() + self.gaps.len()));
        fs::create_dir(&point).map_err(|_| Reason::Unreadable)?;
        let done =
            limited(diskutil().args(["quiet", "mount", "readOnly", "nobrowse", "-mountPoint"]).arg(&point).arg(device), limit);
        if done.is_ok_and(|o| o.status.success()) { Ok(point) } else { Err(Reason::Broken) }
    }
}

impl Drop for Mounted {
    fn drop(&mut self) {
        clear(&self.folder);
    }
}
