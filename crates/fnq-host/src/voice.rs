//! Reading aloud: starts the voice program, passes sentences to it and hands the sound on.
//!
//! Each program holds one model: one of the two of Qwen, or the Russian voice. Text and sound only pass through, and nothing of them is
//! written down.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use base64::prelude::{BASE64_STANDARD, Engine};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Failure, data_dir, install, models, reply, storage};

/// A model takes gigabytes of memory, so it goes when nobody listens.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// A longer sentence is cut by the extension.
const MAX_TEXT: usize = 4000;
/// Far more than one piece of sound.
const MAX_FRAME: u32 = 16 * 1024 * 1024;

/// The voice gets its model. It has no network, and no files of the person.
const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "VOICE")))
(allow file-read* (literal (param "VOICE")) (subpath (param "MODELS")) (literal "/") (subpath "/usr/lib") (subpath "/usr/share")
  (subpath "/System") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/null"))
(allow file-read-metadata)
(allow sysctl-read)
(allow process-info* (target self))
"#;
/// Qwen works on the graphics card. The Russian voice does not need it.
const GRAPHICS: &str = r#"(allow file-read* (subpath "/Library/GPUBundles"))
(allow file-read* file-write* (subpath (string-append (param "CACHE") "/com.apple.metal")) (subpath (string-append (param "CACHE") "/com.apple.metalfe")))
(allow iokit-open)
(allow iokit-get-properties)
(allow mach-lookup (global-name "com.apple.MTLCompilerService") (global-name "com.apple.bsd.dirhelper"))
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Which {
    Good,
    Fast,
    Russian,
}

impl Which {
    /// The two of Qwen take gigabytes, so one makes room for the other. The Russian voice is small and stays:
    /// a text in two languages would load the others again with every sentence.
    fn replaces(self, other: Which) -> bool {
        self != other && self != Which::Russian && other != Which::Russian
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum VoiceRequest {
    VoiceStatus {},
    /// Answers at once. Progress is announced, and `voice_status` tells the numbers.
    VoiceDownload {},
    VoiceDownloadStop {},
    VoiceRemove {},
    /// Loads a model before it is needed.
    VoicePrepare { model: Which },
    /// Answers when the sentence is complete. The sound comes before that, as events with the ticket.
    VoiceSay { ticket: u32, model: Which, text: String, lang: String, voice: String },
    /// Only the named sentences end, so a stop that comes late cannot hit a new text.
    VoiceStop { tickets: Vec<u32> },
}

type Answer = Result<(), Failure>;
type Pending = Arc<Mutex<HashMap<u32, Sender<Answer>>>>;

struct Program {
    child: Child,
    input: ChildStdin,
    pending: Pending,
    gone: Arc<AtomicBool>,
    ordered: Instant,
    used: Instant,
}

#[derive(Default)]
struct Loading {
    active: bool,
    stop: Arc<AtomicBool>,
    error: Option<&'static str>,
    work: Option<std::thread::JoinHandle<()>>,
}

struct State {
    out: crate::Output,
    programs: Mutex<HashMap<Which, Program>>,
    loading: Mutex<Loading>,
}

pub struct Service(Arc<State>);

impl Service {
    pub fn new(out: crate::Output) -> Self {
        let state = Arc::new(State { out, programs: Mutex::default(), loading: Mutex::default() });
        let watched: Weak<State> = Arc::downgrade(&state);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(10));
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
                // The error could quote the text, so it stays general.
                .map_err(|_| Failure { code: "invalid", message: "not a voice request".into() })
                .and_then(|r| state.run(r));
            let _ = reply(&state.out, id, result);
        });
    }
}

/// The browser has closed.
impl Drop for Service {
    fn drop(&mut self) {
        let work = {
            let mut loading = lock(&self.0.loading);
            loading.stop.store(true, Ordering::Relaxed);
            loading.work.take()
        };
        // The download ends its own helper; otherwise that would go on without fnq.
        if let Some(work) = work {
            let _ = work.join();
        }
        lock(&self.0.programs).drain().for_each(|(_, p)| end(p));
    }
}

/// The data under these locks is simple enough to stay right after a panic.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn end(mut program: Program) {
    let _ = program.child.kill();
    let _ = program.child.wait();
}

fn dir() -> Result<PathBuf, Failure> {
    Ok(data_dir().map_err(storage)?.join("voices"))
}

impl State {
    fn run(self: &Arc<Self>, request: VoiceRequest) -> Result<Value, Failure> {
        match request {
            VoiceRequest::VoiceStatus {} => {
                let (dir, loading) = (dir()?, lock(&self.loading));
                let amount = models::amount(&dir);
                let here = |program: io::Result<PathBuf>| program.is_ok_and(|p| p.exists());
                let russian = here(install::russian_path()) && models::installed(&dir, true);
                Ok(json!({
                    "supported": here(install::voice_path()),
                    "installed": models::installed(&dir, false),
                    "russian": russian,
                    "downloading": loading.active,
                    "error": loading.error,
                    "done": amount.done,
                    "total": amount.total,
                }))
            }
            VoiceRequest::VoiceDownload {} => {
                self.download()?;
                Ok(Value::Null)
            }
            VoiceRequest::VoiceDownloadStop {} => {
                lock(&self.loading).stop.store(true, Ordering::Relaxed);
                Ok(Value::Null)
            }
            VoiceRequest::VoiceRemove {} => {
                if lock(&self.loading).active {
                    return Err(Failure { code: "models_busy", message: "the voices are being downloaded".into() });
                }
                lock(&self.programs).drain().for_each(|(_, p)| end(p));
                models::remove(&dir()?)?;
                self.tell_models();
                Ok(Value::Null)
            }
            VoiceRequest::VoicePrepare { model } => {
                self.program(&mut lock(&self.programs), model)?;
                Ok(Value::Null)
            }
            VoiceRequest::VoiceSay { ticket, model, text, lang, voice } => {
                let known = |s: &str| !s.is_empty() && s.len() < 32 && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
                if text.trim().is_empty() || text.chars().count() > MAX_TEXT || !known(&lang) || !known(&voice) {
                    return Err(Failure { code: "invalid", message: "not a sentence".into() });
                }
                self.say(ticket, model, &json!({ "say": { "id": ticket, "text": text, "lang": lang, "voice": voice } }))?;
                Ok(Value::Null)
            }
            VoiceRequest::VoiceStop { tickets } => {
                for program in lock(&self.programs).values_mut() {
                    let known: Vec<u32> = tickets.iter().copied().filter(|t| lock(&program.pending).contains_key(t)).collect();
                    for ticket in known {
                        let _ = writeln!(program.input, "{}", json!({ "stop": ticket }));
                    }
                }
                Ok(Value::Null)
            }
        }
    }

    fn tell_models(&self) {
        let _ = crate::announce(&self.out, "voice_models");
    }

    fn download(self: &Arc<Self>) -> Result<(), Failure> {
        let dir = dir()?;
        let mut loading = lock(&self.loading);
        if loading.active {
            return Ok(());
        }
        let stop = Arc::new(AtomicBool::new(false));
        *loading = Loading { active: true, stop: Arc::clone(&stop), error: None, work: None };
        let state = Arc::clone(self);
        loading.work = Some(std::thread::spawn(move || {
            let result = models::download(&dir, &|| stop.load(Ordering::Relaxed), &|| state.tell_models());
            let mut loading = lock(&state.loading);
            loading.active = false;
            loading.error = result.err().map(|e| e.code).filter(|code| *code != "models_stopped");
            drop(loading);
            state.tell_models();
        }));
        Ok(())
    }

    fn say(self: &Arc<Self>, ticket: u32, model: Which, order: &Value) -> Answer {
        let (tell, answer) = channel();
        {
            let mut programs = lock(&self.programs);
            let program = self.program(&mut programs, model)?;
            lock(&program.pending).insert(ticket, tell);
            if writeln!(program.input, "{order}").is_err() {
                lock(&program.pending).remove(&ticket);
                return Err(crashed());
            }
        }
        let result = answer.recv().unwrap_or_else(|_| Err(crashed()));
        if let Some(program) = lock(&self.programs).get_mut(&model) {
            program.used = Instant::now();
        }
        self.tidy();
        result
    }

    /// Ends programs that nobody needs: idle ones, and at once those of a model
    /// that is no longer asked for.
    fn tidy(&self) {
        let mut programs = lock(&self.programs);
        let over: Vec<Which> = programs
            .iter()
            .filter(|(which, p)| {
                let old = programs.iter().any(|(other, q)| other.replaces(**which) && q.ordered > p.ordered);
                lock(&p.pending).is_empty() && (old || p.used.elapsed() > IDLE)
            })
            .map(|(which, _)| *which)
            .collect();
        for which in over {
            programs.remove(&which).into_iter().for_each(end);
        }
    }

    fn program<'a>(&self, programs: &'a mut HashMap<Which, Program>, model: Which) -> Result<&'a mut Program, Failure> {
        if programs.get(&model).is_some_and(|p| p.gone.load(Ordering::Relaxed)) {
            programs.remove(&model).into_iter().for_each(end);
        }
        // Two models at once only while the other one is still speaking.
        let idle: Vec<Which> = programs.iter().filter(|(w, p)| model.replaces(**w) && lock(&p.pending).is_empty()).map(|(w, _)| *w).collect();
        for which in idle {
            programs.remove(&which).into_iter().for_each(end);
        }
        let program = match programs.entry(model) {
            std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
            std::collections::hash_map::Entry::Vacant(e) => e.insert(self.start(model)?),
        };
        program.ordered = Instant::now();
        program.used = program.ordered;
        Ok(program)
    }

    fn start(&self, model: Which) -> Result<Program, Failure> {
        let dir = dir()?;
        if !models::installed(&dir, model == Which::Russian) {
            return Err(Failure { code: "models_missing", message: "the voices are not downloaded".into() });
        }
        let mut child = command(&dir, model).and_then(|mut c| c.spawn()).map_err(storage)?;
        let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else { return Err(crashed()) };
        let (pending, gone) = (Pending::default(), Arc::new(AtomicBool::new(false)));
        let (out, waiting, over) = (Arc::clone(&self.out), Arc::clone(&pending), Arc::clone(&gone));
        std::thread::spawn(move || {
            let _ = listen(output, &out, &waiting);
            over.store(true, Ordering::Relaxed);
            // Dropping the senders tells everyone who still waits.
            lock(&waiting).clear();
        });
        Ok(Program { child, input, pending, gone, ordered: Instant::now(), used: Instant::now() })
    }
}

fn crashed() -> Failure {
    Failure { code: "voice_crashed", message: "the voice program ended".into() }
}

fn command(dir: &Path, model: Which) -> io::Result<Command> {
    let russian = model == Which::Russian;
    let voice = if russian { install::russian_path()? } else { install::voice_path()? }.canonicalize()?;
    let dir = dir.canonicalize()?;
    // Compiled graphics programs are kept there by macOS. Without them each start takes 20 seconds longer.
    let cache = Command::new("/usr/bin/getconf").arg("DARWIN_USER_CACHE_DIR").output()?.stdout;
    let cache = Path::new(std::ffi::OsStr::from_bytes(cache.trim_ascii_end())).canonicalize()?;
    let mut command = Command::new("/usr/bin/sandbox-exec");
    for (name, value) in [("VOICE", &voice), ("MODELS", &dir), ("CACHE", &cache)] {
        command.arg("-D").arg(format!("{name}={}", value.display()));
    }
    command
        .args(["-p", &if russian { SANDBOX.to_string() } else { [SANDBOX, GRAPHICS].concat() }])
        .arg(&voice)
        .args(match model {
            Which::Russian => vec![dir.clone()],
            Which::Good => vec![dir.join(models::GOOD.name), dir.join(models::CODEC.name)],
            Which::Fast => vec![dir.join(models::FAST.name), dir.join(models::CODEC.name)],
        })
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(command)
}

/// Passes sound on until the program ends.
fn listen(mut output: impl Read, out: &crate::Output, pending: &Pending) -> io::Result<()> {
    loop {
        let mut head = [0; 9];
        output.read_exact(&mut head)?;
        let [a, b, c, d, kind, e, f, g, h] = head;
        let (ticket, length) = (u32::from_le_bytes([a, b, c, d]), u32::from_le_bytes([e, f, g, h]));
        if length > MAX_FRAME {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut bytes = vec![0; length as usize];
        output.read_exact(&mut bytes)?;
        match kind {
            // Under the browser's limit for one message, whatever the engine sends.
            0 if lock(pending).contains_key(&ticket) => {
                for part in bytes.chunks(480_000) {
                    let event = json!({ "event": "voice_sound", "ticket": ticket, "pcm": BASE64_STANDARD.encode(part) });
                    crate::send(out, event.to_string().as_bytes())?;
                }
            }
            1 | 2 => {
                if let Some(tell) = lock(pending).remove(&ticket) {
                    let failed = || Failure { code: "voice_failed", message: "the sentence could not be read".into() };
                    let _ = tell.send(if kind == 1 { Ok(()) } else { Err(failed()) });
                }
            }
            _ => {}
        }
    }
}
