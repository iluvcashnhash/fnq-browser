//! The way to the calendars of the Mac.
//!
//! macOS asks the owner about the app that wants a calendar. For a program that the browser has started
//! this is the browser, which never says why it would need one, and so gets nothing. That is why a small app
//! of fnq's own does the work. The system starts it, it calls back over a unix socket, and this side carries messages.

use std::collections::HashSet;
use std::fs::{self, Permissions};
use std::io::{self, BufReader, Write};
use std::net::Shutdown;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::agent::read_line;
use crate::install::private_dir;
use crate::{Failure, Output, announce, data_dir, notice, reply, storage};

/// A busy Mac may need a while to start an app.
const PATIENCE: Duration = Duration::from_secs(20);

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum MacRequest {
    /// The first time macOS asks the owner, so the answer can take long.
    MacOpen {},
    MacCalendars {},
    MacEvents { from: String, to: String, hidden: Vec<String> },
    MacEvent { id: String, at: f64 },
    /// Events by their ids alone, for links to them. Each is found, hidden or missing.
    MacLinked { ids: Vec<String>, hidden: Vec<String> },
    MacSave {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        at: Option<f64>,
        stamp: Option<String>,
        calendar: Option<String>,
        following: bool,
        fields: Map<String, Value>,
    },
    MacRemove { id: String, at: f64, stamp: String, following: bool },
    /// Shows a page of the system settings.
    MacSettings { page: Page },
    MacClose {},
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Page {
    Accounts,
    Privacy,
}

struct Link {
    number: u64,
    stream: UnixStream,
    waiting: HashSet<u64>,
}

#[derive(Default)]
struct State {
    link: Option<Link>,
    count: u64,
}

pub struct Service {
    out: Output,
    state: Arc<Mutex<State>>,
}

fn held(state: &Mutex<State>) -> MutexGuard<'_, State> {
    state.lock().unwrap_or_else(|e| e.into_inner())
}

fn stopped() -> Failure {
    Failure { code: "calendar_stopped", message: "the calendar app has stopped".into() }
}

impl Service {
    pub fn new(out: Output) -> Self {
        Service { out, state: Arc::default() }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let (out, state) = (Arc::clone(&self.out), Arc::clone(&self.state));
        // The parser's own message may quote an event, so it is not passed on.
        let Ok(request) = serde_json::from_value(request) else {
            let _ = reply(&out, id, Err(Failure { code: "invalid", message: "bad calendar request".into() }));
            return;
        };
        std::thread::spawn(move || {
            let done = match request {
                MacRequest::MacClose {} => {
                    close(&state);
                    Ok(true)
                }
                MacRequest::MacSettings { page } => settings(page).map(|()| true),
                other => pass(&state, &out, id, &other).map(|()| false),
            };
            match done {
                Ok(true) => drop(reply(&out, id, Ok(Value::Null))),
                Ok(false) => {} // the app answers
                Err(e) => drop(reply(&out, id, Err(e))),
            }
        });
    }
}

/// The browser has closed.
impl Drop for Service {
    fn drop(&mut self) {
        close(&self.state);
    }
}

fn close(state: &Mutex<State>) {
    // The thread that listens to the app finds out, and answers whoever still waits.
    if let Some(link) = &held(state).link {
        let _ = link.stream.shutdown(Shutdown::Both);
    }
}

fn settings(page: Page) -> Result<(), Failure> {
    let address = match page {
        Page::Accounts => "x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension",
        Page::Privacy => "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
    };
    if cfg!(feature = "insecure-test-key") {
        return Ok(());
    }
    Command::new("/usr/bin/open").arg(address).status().map_err(storage).map(drop)
}

fn pass(state: &Arc<Mutex<State>>, out: &Output, id: u64, request: &MacRequest) -> Result<(), Failure> {
    let line = format!("{}\n", json!({ "id": id, "request": request }));
    let mut held = held(state); // also keeps two requests from starting two apps
    if held.link.is_none() {
        let stream = start()?;
        held.count += 1;
        let number = held.count;
        let input = stream.try_clone().map_err(storage)?;
        held.link = Some(Link { number, stream, waiting: HashSet::new() });
        let (state, out) = (Arc::clone(state), Arc::clone(out));
        std::thread::spawn(move || listen(input, number, &state, &out));
    }
    let Some(link) = held.link.as_mut() else { return Err(stopped()) };
    link.waiting.insert(id);
    if link.stream.write_all(line.as_bytes()).is_err() {
        // The listener tells the others.
        link.waiting.remove(&id);
        let _ = link.stream.shutdown(Shutdown::Both);
        return Err(stopped());
    }
    Ok(())
}

fn listen(stream: UnixStream, number: u64, state: &Mutex<State>, out: &Output) {
    let mut input = BufReader::new(&stream);
    while let Ok(Some(line)) = read_line(&mut input) {
        let Ok(message) = serde_json::from_slice::<Value>(&line) else { break };
        let Some(id) = message["id"].as_u64() else {
            if message["event"] == "calendar" {
                let _ = announce(out, "calendar");
            }
            continue;
        };
        if !held(state).link.as_mut().is_some_and(|l| l.number == number && l.waiting.remove(&id)) {
            continue;
        }
        let part = if message["error"].is_object() { "error" } else { "ok" };
        let _ = notice(out, &json!({ "id": id, part: message[part] }));
    }
    let _ = stream.shutdown(Shutdown::Both);
    let mut state = held(state);
    if let Some(link) = state.link.take_if(|l| l.number == number) {
        for id in link.waiting {
            let _ = reply(out, id, Err(stopped()));
        }
    }
}

/// Starts the app and waits until it calls.
fn start() -> Result<UnixStream, Failure> {
    let dir = data_dir().map_err(storage)?;
    private_dir(&dir).map_err(storage)?;
    // Two browsers may be open, and each has an app of its own.
    let path = dir.join(format!("calendar-{}.sock", std::process::id()));
    let _ = fs::remove_file(&path);
    let listener = UnixListener::bind(&path).map_err(storage)?;
    let result = fs::set_permissions(&path, Permissions::from_mode(0o600)).map_err(storage).and_then(|()| {
        launch(&path)?;
        accept(&listener).map_err(|_| stopped())
    });
    let _ = fs::remove_file(&path);
    result
}

fn accept(listener: &UnixListener) -> io::Result<UnixStream> {
    listener.set_nonblocking(true)?;
    let until = Instant::now() + PATIENCE;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false)?;
                return Ok(stream);
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock && Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(e),
        }
    }
}

#[cfg(not(feature = "insecure-test-key"))]
fn launch(socket: &Path) -> Result<(), Failure> {
    let missing = || Failure { code: "calendar_missing", message: "the calendar app is not installed".into() };
    let app = crate::install::calendar_path().map_err(storage)?;
    if !app.exists() {
        return Err(missing());
    }
    // `open` makes the system start it, so that it stands on its own. In the background, and one for each browser.
    let done = Command::new("/usr/bin/open").args(["-g", "-n", "-a"]).arg(app).arg("--args").arg(socket).output().map_err(storage)?;
    if done.status.success() { Ok(()) } else { Err(missing()) }
}

/// Tests bring their own calendars. The real ones are never touched.
#[cfg(feature = "insecure-test-key")]
fn launch(socket: &Path) -> Result<(), Failure> {
    let program = data_dir().map_err(storage)?.join("calendar-helper");
    let mut child = Command::new(program)
        .arg(socket)
        .spawn()
        .map_err(|_| Failure { code: "calendar_missing", message: "the calendar app is not installed".into() })?;
    std::thread::spawn(move || child.wait());
    Ok(())
}
