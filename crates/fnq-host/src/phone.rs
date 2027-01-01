//! The computer's side of the exchange of folders and boards with a phone in the same network.
//!
//! What is exchanged, and how both sides prove who they are, lies in [`fnq_meet`]. Here are the port, the limits for
//! strangers, the code on the screen, and the question to the person.
//!
//! - The port is open only while a code is shown, or while a phone is paired and the owner has not turned this off.
//! - Whoever connects has a few seconds for the first message, and nobody waits for anybody meanwhile. Only whole
//!   first messages take turns. A connection that has not proven itself soon is cut, so that no stranger keeps the
//!   owner's phone out.
//! - The code on the screen and the keys are never logged, and nothing of them gets into an error or into the state.

use std::collections::{HashSet, VecDeque};
use std::fs::File;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use fnq_core::rows;
use fnq_core::store::Store;
use fnq_meet::{Answer, Link, Loss, Question, Report};
use qrcodegen::{QrCode, QrCodeEcc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{Failure, Output, notice, open_store, reply, storage};

/// Always the same one, so that a phone finds its computer again and a firewall can have a rule. It lies below the
/// ports that systems give to outgoing connections.
const PORT: u16 = 27_431;
/// How often this looks whether anything has changed without it: another browser, a port that was busy.
const LOOK: Duration = Duration::from_secs(30);
/// How many may be connected and have not had their turn. The newest pushes the oldest out: a phone speaks at once.
const WAITING: usize = 16;
/// A first message is 48 bytes long. None that could be one is longer.
const GREETING: usize = 256;
/// First messages that were answered already. One that comes again was recorded by somebody.
const HEARD: usize = 4096;
/// Names of things that are shown in a question.
const NAMED: usize = 8;

/// How long others may take.
#[derive(Clone, Copy)]
struct Patience {
    /// For the whole first message.
    greeting: Duration,
    /// From then on until it is certain who it is. A phone with many notes reads them all before it goes on.
    proof: Duration,
    /// For every single step of a phone that is known.
    step: Duration,
    /// For the person. The phone waits ten minutes.
    person: Duration,
}

const PATIENCE: Patience = Patience { greeting: Duration::from_secs(5), proof: Duration::from_secs(20), step: Duration::from_secs(30), person: Duration::from_secs(9 * 60) };

/// Everything around the exchange that a test has differently.
struct World {
    dir: PathBuf,
    open: Box<dyn Fn() -> Result<Store, Failure> + Send + Sync>,
    tell: Box<dyn Fn(Value) + Send + Sync>,
    /// What the phone calls this computer.
    name: fn() -> String,
    /// Where a phone finds it, the best place first.
    hosts: fn() -> Vec<String>,
    /// IPv4 alone: an address of IPv6 can often be reached from the whole internet.
    ip: Ipv4Addr,
    port: u16,
    now: Box<dyn Fn() -> i64 + Send + Sync>,
    patience: Patience,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum PhoneRequest {
    PhoneState {},
    /// A new code. It ends the last one, and turns listening on.
    PhoneInvite {},
    PhoneUninvite {},
    PhoneAnswer { id: u64, answer: Said },
    /// Nobody looks any more: the code ends, and a question is answered with Stop.
    PhoneLeave {},
    PhoneForget { id: String },
    PhoneUndo {},
    PhoneTurn { on: bool },
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Said {
    Remove,
    Keep,
    Stop,
}

/// Lies in the data, sealed.
#[derive(Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    off: bool,
    /// The port that the codes have told the phones.
    port: Option<u16>,
}

impl Settings {
    const PLACE: &str = "desk";

    fn load(store: &Store) -> Self {
        // One that cannot be read says nothing about this computer.
        rows::mark(store, Self::PLACE).ok().flatten().and_then(|plain| serde_json::from_slice(&plain).ok()).unwrap_or_default()
    }

    fn save(&self, store: &Store) -> Result<(), Failure> {
        let plain = serde_json::to_vec(self).map_err(|e| Failure { code: "storage", message: e.to_string() })?;
        Ok(rows::set_mark(store, Self::PLACE, Some(&plain))?)
    }
}

fn failure(e: fnq_meet::Error) -> Failure {
    Failure { code: e.code(), message: e.to_string() }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/* ---------- what goes on ---------- */

#[derive(Default)]
struct Now {
    port: Option<Port>,
    /// Another fnq with the same data listens already, or the port is busy.
    trouble: Option<&'static str>,
    /// The data did not open. Asking for its key again and again would show the system's question again and again.
    shut: bool,
    /// Until when the code on the screen is good.
    code: Option<i64>,
    /// With the code inside. Without one there are only phones that are known.
    link: Option<Link>,
    /// Counts the codes, so that an exchange that began before the last one does not bring its own back.
    round: u64,
    waiting: VecDeque<(u64, TcpStream)>,
    connections: u64,
    heard: VecDeque<Vec<u8>>,
    talk: Option<Talk>,
    asked: Option<Asked>,
    questions: u64,
    last: Option<Value>,
}

/// The connection whose turn it is.
struct Talk {
    stream: TcpStream,
    /// It is a phone of the owner, and no stranger.
    proven: bool,
    round: u64,
}

struct Asked {
    id: u64,
    what: Value,
    answer: Option<Answer>,
}

impl Now {
    /// The code is of no use any more, and whoever is just trying one is out.
    fn end_code(&mut self) {
        self.round += 1;
        self.code = None;
        self.link = None;
        if let Some(talk) = self.talk.as_ref().filter(|t| !t.proven) {
            let _ = talk.stream.shutdown(Shutdown::Both);
        }
    }

    fn hang_up(&mut self) {
        for stream in self.waiting.drain(..).map(|w| w.1).chain(self.talk.as_ref().and_then(|t| t.stream.try_clone().ok())) {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }
}

/// An open port, and the turn to have one.
struct Port {
    at: SocketAddr,
    over: Arc<AtomicBool>,
    thread: thread::JoinHandle<()>,
    /// Only one fnq listens for the same data. The lock ends with its file.
    _turn: File,
}

impl Port {
    /// Answers once the port is shut.
    fn shut(self) {
        self.over.store(true, Ordering::SeqCst);
        // Nothing else wakes a thread that waits for a connection.
        let ip = if self.at.ip().is_unspecified() { IpAddr::V4(Ipv4Addr::LOCALHOST) } else { self.at.ip() };
        if TcpStream::connect_timeout(&SocketAddr::new(ip, self.at.port()), Duration::from_secs(2)).is_ok() || self.thread.is_finished() {
            let _ = self.thread.join();
        }
    }
}

struct Desk {
    world: World,
    /// Held by whoever changes whether this listens, and never by an exchange. Taken before `now`.
    store: Mutex<Option<Store>>,
    /// An exchange may take minutes, so it has a connection to the data of its own.
    serving: Mutex<Option<Store>>,
    now: Mutex<Now>,
    news: Condvar,
}

fn opened<'s>(world: &World, store: &'s mut Option<Store>) -> Result<&'s Store, Failure> {
    Ok(match store {
        Some(store) => store,
        None => store.insert((world.open)()?),
    })
}

impl Desk {
    fn new(world: World) -> Arc<Self> {
        Arc::new(Desk { world, store: Mutex::default(), serving: Mutex::default(), now: Mutex::default(), news: Condvar::new() })
    }

    fn tell(&self) {
        (self.world.tell)(json!({ "event": "phone" }));
    }

    /// Before the first code nothing was ever paired, and the data does not have to be opened for that.
    fn is_new(&self) -> bool {
        !self.world.dir.join("meet.fnq").exists()
    }

    fn wait<'a>(&self, now: MutexGuard<'a, Now>, most: Duration) -> MutexGuard<'a, Now> {
        self.news.wait_timeout(now, most).unwrap_or_else(PoisonError::into_inner).0
    }

    /* ---------- when to listen ---------- */

    fn keep(self: &Arc<Self>) {
        loop {
            let most = self.arrange(&mut lock(&self.store));
            drop(self.wait(lock(&self.now), most));
        }
    }

    /// Opens the port or shuts it, whatever is right now. Answers when to look again.
    fn arrange(self: &Arc<Self>, store: &mut Option<Store>) -> Duration {
        let (code, mut news) = {
            let mut now = lock(&self.now);
            let over = now.code.is_some_and(|until| until <= (self.world.now)());
            if over {
                now.end_code();
            }
            (now.code, over)
        };
        let is_open = || lock(&self.now).port.is_some();
        if code.is_some() || self.has_phones(store) {
            if !is_open() {
                let trouble = self.listen(store, false).err().map(|e| e.code);
                let mut now = lock(&self.now);
                news |= trouble.is_none() || now.trouble != trouble;
                now.trouble = trouble;
            }
        } else {
            news |= is_open();
            self.shut();
            lock(&self.now).trouble = None;
        }
        if news {
            self.tell();
        }
        let left = code.map_or(LOOK, |until| Duration::from_millis(u64::try_from(until - (self.world.now)()).unwrap_or_default()));
        left.min(LOOK)
    }

    fn has_phones(&self, store: &mut Option<Store>) -> bool {
        if self.is_new() || lock(&self.now).shut {
            return false;
        }
        match opened(&self.world, store) {
            Ok(store) => !Settings::load(store).off && fnq_meet::peers(store).is_ok_and(|p| !p.is_empty()),
            Err(e) => {
                // Anything else may be over soon.
                lock(&self.now).shut = e.code != "storage";
                false
            }
        }
    }

    /// `any` also takes another port if the usual one is busy. The phones that are paired already do not know that one.
    fn listen(self: &Arc<Self>, store: &mut Option<Store>, any: bool) -> Result<u16, Failure> {
        if let Some(port) = &lock(&self.now).port {
            return Ok(port.at.port());
        }
        let store = opened(&self.world, store)?;
        let turn = File::create(self.world.dir.join("phone.lock")).map_err(storage)?;
        turn.try_lock().map_err(|_| Failure { code: "phone_elsewhere", message: "another fnq with the same data listens".into() })?;
        let mut settings = Settings::load(store);
        let usual = settings.port.unwrap_or(self.world.port);
        let ports = if any { &[usual, self.world.port, 0][..] } else { &[usual] };
        let listener = ports.iter().find_map(|&port| TcpListener::bind((self.world.ip, port)).ok()).ok_or_else(|| Failure { code: "phone_port", message: format!("port {usual} is busy") })?;
        let at = listener.local_addr().map_err(storage)?;
        if settings.port != Some(at.port()) {
            settings.port = Some(at.port());
            settings.save(store)?;
        }
        let over = Arc::new(AtomicBool::new(false));
        let (desk, ends) = (Arc::clone(self), Arc::clone(&over));
        let thread = thread::Builder::new().spawn(move || desk.accept(&listener, &ends)).map_err(storage)?;
        let mut now = lock(&self.now);
        now.port = Some(Port { at, over, thread, _turn: turn });
        now.trouble = None;
        Ok(at.port())
    }

    fn shut(&self) {
        let port = {
            let mut now = lock(&self.now);
            let port = now.port.take();
            if port.is_some() {
                now.hang_up();
            }
            port
        };
        // Without the lock: the thread of the port needs it for its last connection.
        if let Some(port) = port {
            port.shut();
            lock(&self.now).hang_up();
            self.news.notify_all();
        }
    }

    /* ---------- those who come ---------- */

    fn accept(self: &Arc<Self>, listener: &TcpListener, over: &AtomicBool) {
        loop {
            let came = listener.accept();
            if over.load(Ordering::SeqCst) {
                return;
            }
            match came {
                Ok((stream, from)) if is_near(from.ip()) => self.welcome(stream),
                Ok(_) => {}
                // Too many open files, for example. Trying again at once would only keep the computer busy.
                Err(_) => thread::sleep(Duration::from_millis(200)),
            }
        }
    }

    fn welcome(self: &Arc<Self>, stream: TcpStream) {
        let Ok(handle) = stream.try_clone() else { return };
        let n = {
            let mut now = lock(&self.now);
            if now.waiting.len() >= WAITING
                && let Some((_, oldest)) = now.waiting.pop_front()
            {
                let _ = oldest.shutdown(Shutdown::Both);
                self.news.notify_all();
            }
            now.connections += 1;
            let n = now.connections;
            now.waiting.push_back((n, handle));
            n
        };
        let desk = Arc::clone(self);
        let spawned = thread::Builder::new().spawn(move || {
            if let Some(first) = greeting(&stream, desk.world.patience.greeting) {
                desk.meet(n, &stream, first);
            }
            desk.leave(n);
        });
        if spawned.is_err() {
            self.leave(n);
        }
    }

    fn leave(&self, n: u64) {
        lock(&self.now).waiting.retain(|w| w.0 != n);
    }

    /// Waits for its turn. None if the connection was cut meanwhile, or if it is nobody who could get an answer.
    fn turn(&self, n: u64, stream: &TcpStream, first: &[u8]) -> Option<(Option<Link>, u64)> {
        let mut now = lock(&self.now);
        loop {
            let at = now.waiting.iter().position(|w| w.0 == n)?;
            if now.talk.is_none() {
                now.waiting.remove(at);
                break;
            }
            now = self.wait(now, LOOK);
        }
        if now.heard.iter().any(|h| h == first) || (first[0] == BY_CODE && now.code.is_none()) {
            return None;
        }
        now.talk = Some(Talk { stream: stream.try_clone().ok()?, proven: false, round: now.round });
        Some((now.link.take(), now.round))
    }

    fn meet(&self, n: u64, stream: &TcpStream, first: Vec<u8>) {
        let Some((link, round)) = self.turn(n, stream, &first) else {
            return self.news.notify_all();
        };
        let by_code = first[0] == BY_CODE;
        let mut link = link.unwrap_or_else(|| Link::listen("")); // only a new phone hears a name
        let when = (self.world.now)();
        let _ = stream.set_nodelay(true);
        let _ = stream.set_write_timeout(Some(self.world.patience.step));
        let mut serving = lock(&self.serving);
        // A mistake in the program must not keep the turn for ever, or no phone would get through any more.
        let done = catch_unwind(AssertUnwindSafe(|| opened(&self.world, &mut serving).ok().map(|store| {
            let line = Line { desk: self, stream, rest: io::Cursor::new(first.clone()), first, until: Some(Instant::now() + self.world.patience.proof), said: 0 };
            let done = link.serve(line, store, when, |question| self.ask(stream, question, store));
            // The name of the phone may have arrived although the connection broke right after it. Then the code is used.
            let used = by_code && fnq_meet::peers(store).is_ok_and(|all| all.iter().any(|p| p.paired == when));
            (done, used)
        })));
        let done = done.unwrap_or_else(|_| {
            *serving = None;
            lock(&self.now).asked = None;
            None
        });
        drop(serving);
        let _ = stream.shutdown(Shutdown::Both);

        let mut now = lock(&self.now);
        let proven = now.talk.take().is_some_and(|t| t.proven);
        let used = done.as_ref().is_some_and(|d| d.1);
        if now.round == round {
            if used {
                now.code = None;
            } else {
                now.link = Some(link);
            }
        }
        let mut event = json!({ "event": "phone" });
        if let Some((done, _)) = done.filter(|_| proven) {
            let last = outcome(&done, when);
            event["done"] = last.clone();
            event["changed"] = json!(done.is_ok_and(|r| has_changed(&r)));
            now.last = Some(last);
        }
        self.news.notify_all();
        drop(now);
        // Strangers make no news.
        if proven || used {
            (self.world.tell)(event);
        }
    }

    fn proven(&self, by_code: bool) {
        let mut now = lock(&self.now);
        let round = now.round;
        let Some(talk) = &mut now.talk else { return };
        talk.proven = true;
        if by_code && talk.round == round {
            now.code = None;
        }
        drop(now);
        self.tell();
    }

    /* ---------- the person ---------- */

    /// Waits for an answer. Nobody there, a phone that has gone, or a pair that has ended: nothing is changed.
    fn ask(&self, stream: &TcpStream, question: &Question, store: &Store) -> Answer {
        let what = json!({ "name": question.name, "here": losses(&question.here, &names(&question.here, store)), "there": losses(&question.there, &[]) });
        let end = Instant::now() + self.world.patience.person;
        let mut now = lock(&self.now);
        now.questions += 1;
        now.asked = Some(Asked { id: now.questions, what, answer: None });
        drop(now);
        (self.world.tell)(json!({ "event": "phone", "ask": { "name": question.name } }));
        let answer = loop {
            let now = self.wait(lock(&self.now), Duration::from_secs(1));
            if let Some(answer) = now.asked.as_ref().and_then(|a| a.answer) {
                break answer;
            }
            drop(now);
            if Instant::now() >= end || has_gone(stream) {
                break Answer::Stop;
            }
        };
        lock(&self.now).asked = None;
        self.tell();
        answer
    }

    fn run(self: &Arc<Self>, request: PhoneRequest) -> Result<Value, Failure> {
        // These do not wait for anything that goes on.
        match request {
            PhoneRequest::PhoneAnswer { id, answer } => {
                let mut now = lock(&self.now);
                let asked = now.asked.as_mut().filter(|a| a.id == id && a.answer.is_none()).ok_or(fnq_core::Error::NotFound)?;
                asked.answer = Some(match answer {
                    Said::Remove => Answer::Remove,
                    Said::Keep => Answer::Keep,
                    Said::Stop => Answer::Stop,
                });
                self.news.notify_all();
                return Ok(json!({}));
            }
            PhoneRequest::PhoneLeave {} => {
                let mut now = lock(&self.now);
                if let Some(asked) = &mut now.asked {
                    asked.answer.get_or_insert(Answer::Stop);
                    self.news.notify_all();
                }
            }
            _ => {}
        }
        let mut store = lock(&self.store);
        lock(&self.now).shut = false;
        match request {
            PhoneRequest::PhoneInvite {} => return self.invite(&mut store),
            PhoneRequest::PhoneUninvite {} | PhoneRequest::PhoneLeave {} => lock(&self.now).end_code(),
            PhoneRequest::PhoneForget { id } => {
                fnq_meet::forget(opened(&self.world, &mut store)?, &id).map_err(failure)?;
                // It may be this one that is exchanging. Any other one just comes again.
                lock(&self.now).hang_up();
            }
            PhoneRequest::PhoneUndo {} => {
                if self.is_new() {
                    return Err(nothing_to_undo());
                }
                let when = (self.world.now)();
                let done = fnq_meet::undo(opened(&self.world, &mut store)?, when).map_err(|e| if matches!(e, fnq_meet::Error::Core(fnq_core::Error::NotFound)) { nothing_to_undo() } else { failure(e) })?;
                let mut undone = outcome(&Ok(done.clone()), when);
                undone["undone"] = json!(true);
                lock(&self.now).last = Some(undone);
                (self.world.tell)(json!({ "event": "phone", "changed": has_changed(&done) }));
            }
            PhoneRequest::PhoneTurn { on } => {
                let store = opened(&self.world, &mut store)?;
                let mut settings = Settings::load(store);
                settings.off = !on;
                settings.save(store)?;
                if !on {
                    lock(&self.now).end_code();
                }
            }
            PhoneRequest::PhoneState {} | PhoneRequest::PhoneAnswer { .. } => {}
        }
        self.arrange(&mut store);
        self.news.notify_all();
        self.state(&mut store)
    }

    fn invite(self: &Arc<Self>, store: &mut Option<Store>) -> Result<Value, Failure> {
        let (name, hosts) = ((self.world.name)(), (self.world.hosts)());
        if hosts.is_empty() {
            return Err(Failure { code: "phone_no_network", message: "this computer is in no network".into() });
        }
        {
            let store = opened(&self.world, store)?;
            let settings = Settings::load(store);
            if settings.off {
                Settings { off: false, ..settings }.save(store)?;
            }
        }
        let port = self.listen(store, true)?;
        let now_ms = (self.world.now)();
        let made = (|| {
            let (link, text) = Link::invite(opened(&self.world, store)?, &name, hosts.iter().map(|h| format!("{h}:{port}")).collect(), now_ms).map_err(failure)?;
            let picture = QrCode::encode_text(&text, QrCodeEcc::Medium).map_err(|_| Failure { code: "invalid", message: "the code is too long for a picture".into() })?;
            Ok((link, text, picture))
        })();
        let (link, text, picture) = match made {
            Ok(made) => made,
            Err(e) => {
                // No port without a reason.
                self.arrange(store);
                return Err(e);
            }
        };
        let until = now_ms + fnq_meet::CODE_MS;
        let mut now = lock(&self.now);
        now.end_code();
        (now.link, now.code) = (Some(link), Some(until));
        drop(now);
        self.news.notify_all();
        self.tell();
        let size = picture.size();
        let dots: Vec<String> = (0..size).map(|y| (0..size).map(|x| if picture.get_module(x, y) { '1' } else { '0' }).collect()).collect();
        Ok(json!({ "code": text, "until": until, "dots": dots }))
    }

    fn state(&self, store: &mut Option<Store>) -> Result<Value, Failure> {
        let (mut on, mut phones) = (true, Vec::new());
        if !self.is_new() {
            let store = opened(&self.world, store)?;
            on = !Settings::load(store).off;
            phones = fnq_meet::peers(store).map_err(failure)?;
            phones.sort_by_key(|p| std::cmp::Reverse(p.paired));
        }
        let port = lock(&self.now).port.as_ref().map(|p| p.at.port());
        let hosts = if port.is_some() { (self.world.hosts)() } else { Vec::new() };
        let now = lock(&self.now);
        Ok(json!({
            "on": on, "port": port, "hosts": hosts, "trouble": now.trouble, "until": now.code,
            "busy": now.talk.as_ref().is_some_and(|t| t.proven), "last": now.last,
            "question": now.asked.as_ref().filter(|a| a.answer.is_none()).map(|a| { let mut what = a.what.clone(); what["id"] = json!(a.id); what }),
            "phones": phones.iter().map(|p| json!({ "id": p.id, "name": p.name, "seen": p.seen })).collect::<Vec<_>>(),
        }))
    }
}

fn nothing_to_undo() -> Failure {
    Failure { code: "phone_nothing", message: "no exchange can be undone".into() }
}

fn has_changed(r: &Report) -> bool {
    r.added + r.changed + r.removed > 0
}

fn outcome(done: &fnq_meet::Result<Report>, when: i64) -> Value {
    match done {
        Ok(r) => json!({
            "when": when, "name": r.name, "added": r.added, "changed": r.changed, "removed": r.removed, "kept_both": r.kept_both,
            "left_alone": r.left_alone, "missing_files": r.missing_files, "finished": r.finished,
        }),
        Err(e) => json!({ "when": when, "error": e.code() }),
    }
}

fn losses(loss: &Loss, names: &[String]) -> Value {
    json!({
        "count": loss.count, "names": names,
        "folders": loss.folders.iter().take(NAMED).map(|(name, gone, all)| json!({ "name": name, "gone": gone, "all": all })).collect::<Vec<_>>(),
    })
}

/// What some of the things are called that would go from here. Nobody can judge a mere number.
fn names(loss: &Loss, store: &Store) -> Vec<String> {
    let Ok(all) = rows::all(store) else { return Vec::new() };
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_owned);
    let mut out = Vec::new();
    for row in all.rows {
        let gone: HashSet<&str> = loss.things.items.iter().map(String::as_str).collect();
        let is_gone = loss.things.rows.contains(&(row.table, row.id.clone()));
        let plain = Value::Object(row.plain);
        if is_gone {
            out.extend(text(&plain, "name").or_else(|| text(&plain, "title")).or_else(|| text(&plain, "body")));
        }
        for item in plain["items"].as_array().into_iter().flatten().filter(|i| i["id"].as_str().is_some_and(|id| gone.contains(id))) {
            out.extend(text(item, "title"));
        }
        if out.len() >= NAMED {
            break;
        }
    }
    out.truncate(NAMED);
    out.iter().map(|name| name.lines().next().unwrap_or_default().chars().take(60).collect()).collect()
}

/* ---------- one connection ---------- */

/// The first byte of a phone that has read the code, and of one that is known.
const BY_CODE: u8 = 1;
const KNOWN: u8 = 2;

/// The whole first message, or None if it is not one or comes too slowly.
fn greeting(mut stream: &TcpStream, most: Duration) -> Option<Vec<u8>> {
    let end = Instant::now() + most;
    let mut all = Vec::new();
    let mut need = 3;
    while all.len() < need {
        let left = end.checked_duration_since(Instant::now()).filter(|l| !l.is_zero())?;
        stream.set_read_timeout(Some(left)).ok()?;
        let mut some = [0; GREETING];
        match stream.read(&mut some[..(need - all.len()).min(GREETING)]) {
            Ok(0) => return None,
            Ok(n) => all.extend_from_slice(&some[..n]),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => return None,
        }
        if all.len() == 3 {
            let length = usize::from(u16::from_be_bytes([all[1], all[2]]));
            if !matches!(all[0], BY_CODE | KNOWN) || !(1..=GREETING).contains(&length) {
                return None;
            }
            need = 3 + length;
        }
    }
    Some(all)
}

/// The connection for [`Link::serve`], which begins with what was read already.
///
/// What `serve` says shows how far it is, because it flushes after each message. Its first one answers somebody who
/// has the code or a known key, or a recording of that. Its second one comes only after the other side has used the
/// new key, so then it is a phone of the owner, and the time for the proof is over.
struct Line<'a> {
    desk: &'a Desk,
    stream: &'a TcpStream,
    first: Vec<u8>,
    rest: io::Cursor<Vec<u8>>,
    until: Option<Instant>,
    said: u8,
}

impl Read for Line<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.rest.read(buf)?;
        if n > 0 || buf.is_empty() {
            return Ok(n);
        }
        if let Some(until) = self.until {
            let left = until.checked_duration_since(Instant::now()).filter(|l| !l.is_zero()).ok_or(io::ErrorKind::TimedOut)?;
            self.stream.set_read_timeout(Some(left.min(self.desk.world.patience.step)))?;
        }
        (&mut &*self.stream).read(buf)
    }
}

impl Write for Line<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        (&mut &*self.stream).write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        if self.said < 2 {
            self.said += 1;
            if self.said == 1 {
                let mut now = lock(&self.desk.now);
                if now.heard.len() >= HEARD {
                    now.heard.pop_front();
                }
                now.heard.push_back(self.first.clone());
            } else {
                self.until = None;
                self.stream.set_read_timeout(Some(self.desk.world.patience.step))?;
                self.desk.proven(self.first[0] == BY_CODE);
            }
        }
        (&mut &*self.stream).flush()
    }
}

/// Whether the phone has hung up. Nobody reads from it while the person is thinking.
fn has_gone(stream: &TcpStream) -> bool {
    if stream.set_nonblocking(true).is_err() {
        return true;
    }
    let gone = match stream.peek(&mut [0]) {
        Ok(n) => n == 0,
        Err(e) => e.kind() != io::ErrorKind::WouldBlock,
    };
    stream.set_nonblocking(false).is_err() || gone
}

/* ---------- the network ---------- */

/// Only from the network in which this computer is. A router that lets others in must not matter.
fn is_near(from: IpAddr) -> bool {
    matches!(from, IpAddr::V4(ip) if ip.is_private() || ip.is_link_local() || ip.is_loopback())
}

/// The address of this computer on the way to somewhere. Nothing is sent: a UDP socket only asks the system for the way.
fn way(to: Ipv4Addr) -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((to, 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if ip.is_private() => Some(ip),
        _ => None,
    }
}

/// Addresses of this computer in private networks, the likeliest first. A phone tries them one after another.
///
/// The way into the internet alone would be wrong with a VPN. So this asks for the way into the usual networks at
/// home, those most often found there first: where the answer lies in the same one, this computer is in it.
fn near(way: impl Fn(Ipv4Addr) -> Option<Ipv4Addr>) -> Vec<Ipv4Addr> {
    const MOST: usize = 4;
    let usual = (0..=255u8).map(|n| [192, 168, n]).chain((0..=255).map(|n| [10, 0, n])).chain((0..=255).map(|n| [10, n, 0])).chain([[172, 20, 10]]).chain((16..32).map(|n| [172, n, 0]));
    let (mut inside, mut hosts) = (Vec::new(), Vec::new());
    for [a, b, c] in usual {
        let first = Ipv4Addr::new(a, b, c, 1);
        match way(first) {
            // The first one in a network is a router. This computer is that as a rule only for its virtual machines.
            Some(ip) if ip == first => hosts.push(ip),
            Some(ip) if ip.octets()[..3] == [a, b, c] => inside.push(ip),
            _ => {}
        }
    }
    // For unusual networks: the way to where devices look for each other, and the way out. Nobody is at the second address.
    let others = [Ipv4Addr::new(224, 0, 0, 251), Ipv4Addr::new(192, 0, 2, 1)].into_iter().filter_map(way);
    let mut all: Vec<Ipv4Addr> = Vec::new();
    for ip in inside.into_iter().chain(others).chain(hosts) {
        if !all.contains(&ip) {
            all.push(ip);
        }
    }
    all.truncate(MOST);
    all
}

/// The name that the system tells other devices in the network, if they can look it up.
fn local_name(name: &str) -> Option<String> {
    let name = name.trim().trim_end_matches(".local");
    let fits = !name.is_empty() && name.len() <= 63 && name != "localhost" && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    fits.then(|| format!("{name}.local"))
}

/* ---------- the service ---------- */

pub struct Service(Arc<Desk>, Output);

impl Service {
    pub fn start(out: Output, dir: &Path) -> io::Result<Self> {
        let told = Arc::clone(&out);
        let desk = Desk::new(World {
            dir: dir.into(),
            open: Box::new(open_store),
            tell: Box::new(move |event| drop(notice(&told, &event))),
            name,
            hosts,
            ip: if TEST { Ipv4Addr::LOCALHOST } else { Ipv4Addr::UNSPECIFIED },
            port: if TEST { 0 } else { PORT },
            now: Box::new(|| crate::memory::now().unwrap_or_default()),
            patience: PATIENCE,
        });
        let keeper = Arc::clone(&desk);
        thread::Builder::new().spawn(move || keeper.keep())?;
        Ok(Service(desk, out))
    }

    pub fn handle(&self, id: u64, request: Value) {
        let (desk, out) = (Arc::clone(&self.0), Arc::clone(&self.1));
        thread::spawn(move || {
            let result = serde_json::from_value(request).map_err(|_| Failure { code: "invalid", message: "bad phone request".into() }).and_then(|r| desk.run(r));
            let _ = reply(&out, id, result);
        });
    }
}

/// A build for tests is never in anybody's network, whatever it is told.
const TEST: bool = cfg!(feature = "insecure-test-key");

fn name() -> String {
    if TEST { "Test computer".into() } else { crate::system::computer().map_or_else(|| "FnQ".into(), |name| name.trim_end_matches(".local").to_owned()) }
}

fn hosts() -> Vec<String> {
    if TEST {
        return vec![Ipv4Addr::LOCALHOST.to_string()];
    }
    near(way).iter().map(Ipv4Addr::to_string).chain(crate::system::computer().and_then(|name| local_name(&name))).collect()
}

#[cfg(test)]
mod tests;
