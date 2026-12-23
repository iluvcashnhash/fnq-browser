//! The door for the owner's own agents. It is a unix socket that exists only
//! while the owner has turned access on.
//!
//! This side only carries messages and finds out which app is calling. The
//! extension decides what is allowed, and asks the owner.

use std::collections::HashMap;
use std::fs::{self, File, Permissions, TryLockError};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::Shutdown;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::install::{helper_path, private_dir};
use crate::{Failure, Output, agent_setup, data_dir, notice, reply, storage};

/// The longest line that either side may send.
const MAX_LINE: u64 = 900 * 1024;
const MAX_GUESTS: usize = 32;
/// Calls of one agent that wait for an answer at the same time.
const MAX_WAITING: usize = 32;

pub fn socket_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("agent.sock"))
}

/// One line without its end. `None` when the other side is done.
pub fn read_line(input: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    input.take(MAX_LINE).read_until(b'\n', &mut line)?;
    match line.pop() {
        None => Ok(None),
        Some(b'\n') => Ok(Some(line)),
        Some(_) => Err(io::ErrorKind::InvalidData.into()),
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum AgentRequest {
    AgentOn {},
    AgentOff {},
    /// What the browser answers to one call.
    AgentReply { call: u64, ok: Option<String>, error: Option<String> },
    /// Which agents are on this Mac, and whether they know fnq.
    AgentApps {},
    AgentConnect { app: agent_setup::App },
    AgentDisconnect { app: agent_setup::App },
}

struct Guest {
    stream: UnixStream,
    /// Answers on their way out. A guest that stops reading must not hold up the browser.
    answers: SyncSender<String>,
    /// The agent's number of a call, by ours.
    calls: HashMap<u64, u64>,
}

struct Door {
    stop: Arc<AtomicBool>,
    path: PathBuf,
    guests: HashMap<u64, Guest>,
    /// Held as long as this browser has the door.
    _lock: File,
}

#[derive(Default)]
struct State {
    door: Option<Door>,
    next: u64,
}

pub struct Service {
    out: Output,
    state: Arc<Mutex<State>>,
}

fn held(state: &Mutex<State>) -> MutexGuard<'_, State> {
    state.lock().unwrap_or_else(|e| e.into_inner())
}

impl Service {
    pub fn new(out: Output) -> Self {
        Service { out, state: Arc::default() }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let request = serde_json::from_value(request).map_err(|e| Failure { code: "invalid", message: e.to_string() });
        let (out, state) = (Arc::clone(&self.out), Arc::clone(&self.state));
        match request {
            // In order, so that turning on and off cannot overtake each other.
            Ok(AgentRequest::AgentOn {}) => drop(reply(&out, id, self.open())),
            Ok(AgentRequest::AgentOff {}) => {
                close(&state);
                let _ = reply(&out, id, Ok(Value::Null));
            }
            Ok(AgentRequest::AgentReply { call, ok, error }) => {
                answer(&state, call, ok, error);
                let _ = reply(&out, id, Ok(Value::Null));
            }
            Ok(other) => {
                std::thread::spawn(move || {
                    let result = match other {
                        AgentRequest::AgentConnect { app } => agent_setup::connect(app),
                        AgentRequest::AgentDisconnect { app } => agent_setup::disconnect(app),
                        _ => agent_setup::apps(),
                    };
                    let _ = reply(&out, id, result);
                });
            }
            Err(e) => drop(reply(&out, id, Err(e))),
        }
    }

    fn open(&self) -> Result<Value, Failure> {
        let mut state = held(&self.state);
        if state.door.is_some() {
            return Ok(Value::Null);
        }
        let dir = data_dir().map_err(storage)?;
        private_dir(&dir).map_err(storage)?;
        // Whoever holds the lock owns the socket, so one left by a crash can go.
        let lock = File::create(dir.join("agent.lock")).map_err(storage)?;
        lock.try_lock().map_err(|e| match e {
            TryLockError::WouldBlock => Failure { code: "agents_elsewhere", message: "another browser has agent access".into() },
            TryLockError::Error(e) => storage(e),
        })?;
        let path = socket_path().map_err(storage)?;
        let _ = fs::remove_file(&path);
        let listener = UnixListener::bind(&path).map_err(storage)?;
        fs::set_permissions(&path, Permissions::from_mode(0o600)).map_err(storage)?;
        let stop = Arc::new(AtomicBool::new(false));
        state.door = Some(Door { stop: Arc::clone(&stop), path, guests: HashMap::new(), _lock: lock });
        let (state, out) = (Arc::clone(&self.state), Arc::clone(&self.out));
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if stop.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(stream) = stream else { continue };
                let (state, out, stop) = (Arc::clone(&state), Arc::clone(&out), Arc::clone(&stop));
                std::thread::spawn(move || welcome(stream, &state, &out, &stop));
            }
        });
        Ok(Value::Null)
    }
}

/// The browser has closed.
impl Drop for Service {
    fn drop(&mut self) {
        close(&self.state);
    }
}

fn close(state: &Mutex<State>) {
    let Some(door) = held(state).door.take() else { return };
    door.stop.store(true, Ordering::Relaxed);
    let _ = UnixStream::connect(&door.path); // wakes the thread that waits for guests
    let _ = fs::remove_file(&door.path);
    for guest in door.guests.values() {
        let _ = guest.stream.shutdown(Shutdown::Both);
    }
}

fn answer(state: &Mutex<State>, call: u64, ok: Option<String>, error: Option<String>) {
    let found = held(state).door.as_mut().and_then(|door| {
        door.guests.values_mut().find_map(|g| Some((g.calls.remove(&call)?, g.answers.clone(), g.stream.try_clone().ok()?)))
    });
    // An answer to a call that was given up on has nowhere to go.
    let Some((id, answers, stream)) = found else { return };
    let line = match ok {
        Some(text) => json!({ "id": id, "ok": text }),
        None => json!({ "id": id, "error": error.unwrap_or_else(|| "failed".into()) }),
    };
    let mut line = format!("{line}\n");
    if line.len() as u64 > MAX_LINE {
        line = format!("{}\n", json!({ "id": id, "error": "the answer is too long" }));
    }
    if answers.try_send(line).is_err() {
        let _ = stream.shutdown(Shutdown::Both);
    }
}

fn write_out(mut stream: UnixStream, answers: Receiver<String>) {
    for line in answers {
        if stream.write_all(line.as_bytes()).is_err() {
            break;
        }
    }
    let _ = stream.shutdown(Shutdown::Both);
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Message {
    Call { id: u64, tool: String, args: Value },
    Cancel { cancel: u64 },
}

#[derive(Deserialize)]
struct Hello {
    client: String,
}

fn welcome(stream: UnixStream, state: &Mutex<State>, out: &Output, stop: &AtomicBool) {
    let Some(app) = caller(&stream) else { return };
    let (Ok(copy), Ok(out_stream)) = (stream.try_clone(), stream.try_clone()) else { return };
    let (answers, waiting) = sync_channel(MAX_WAITING);
    let mut input = BufReader::new(&stream);
    let Some(hello) = read_line(&mut input).ok().flatten().and_then(|l| serde_json::from_slice::<Hello>(&l).ok()) else { return };
    let name: String = hello.client.chars().filter(|c| !c.is_control()).take(60).collect();
    let guest = {
        let mut state = held(state);
        state.next += 1;
        let number = state.next;
        let Some(door) = state.door.as_mut().filter(|d| !stop.load(Ordering::Relaxed) && d.guests.len() < MAX_GUESTS) else { return };
        door.guests.insert(number, Guest { stream: copy, answers, calls: HashMap::new() });
        number
    };
    std::thread::spawn(move || write_out(out_stream, waiting));
    while let Ok(Some(line)) = read_line(&mut input) {
        let Ok(message) = serde_json::from_slice::<Message>(&line) else { break };
        let mut state = held(state);
        state.next += 1;
        let number = state.next;
        let Some(guest) = state.door.as_mut().and_then(|d| d.guests.get_mut(&guest)) else { break };
        let event = match message {
            Message::Call { .. } if guest.calls.len() >= MAX_WAITING => break,
            Message::Call { id, tool, args } => {
                guest.calls.insert(number, id);
                json!({ "event": "agent", "call": number, "name": name, "app": app, "tool": tool, "args": args })
            }
            Message::Cancel { cancel } => {
                let Some(call) = guest.calls.iter().find(|(_, id)| **id == cancel).map(|(call, _)| *call) else { continue };
                guest.calls.remove(&call);
                json!({ "event": "agent_gone", "calls": [call] })
            }
        };
        drop(state);
        let _ = notice(out, &event);
    }
    let _ = stream.shutdown(Shutdown::Both);
    let left = held(state).door.as_mut().and_then(|d| d.guests.remove(&guest));
    if let Some(calls) = left.map(|g| g.calls.into_keys().collect::<Vec<_>>()).filter(|c| !c.is_empty()) {
        let _ = notice(out, &json!({ "event": "agent_gone", "calls": calls }));
    }
}

/// The app that the calling program belongs to. What the agent says about itself proves nothing.
fn caller(stream: &UnixStream) -> Option<String> {
    let pid = nix::sys::socket::getsockopt(stream, nix::sys::socket::sockopt::LocalPeerPid).ok()?;
    let out = Command::new(helper_path().ok()?).args(["who", &pid.to_string()]).output().ok()?;
    app_of(&String::from_utf8_lossy(&out.stdout))
}

/// From the paths of a program and everything above it, the outermost app.
fn app_of(paths: &str) -> Option<String> {
    let paths: Vec<&Path> = paths.lines().filter(|l| !l.is_empty()).map(Path::new).collect();
    let app = paths.iter().rev().find_map(|p| {
        let bundle = p.ancestors().filter(|a| a.extension().is_some_and(|e| e == "app")).last()?;
        Some(bundle.file_stem()?.to_string_lossy().into_owned())
    });
    // Started without an app, for example over SSH: the program next to our own.
    app.or_else(|| Some(paths.get(1).or(paths.first())?.file_name()?.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_outermost_app() {
        let codex = "/x/bin/fnq-host\n/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex\n/Applications/ChatGPT.app/Contents/MacOS/ChatGPT\n/sbin/launchd\n";
        assert_eq!(app_of(codex).unwrap(), "ChatGPT");
        assert_eq!(app_of("/x/fnq-host\n/y/claude\n/bin/zsh\n/usr/bin/login\n/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal\n").unwrap(), "Terminal");
        assert_eq!(app_of("/x/fnq-host\n/y/claude\n/usr/sbin/sshd\n").unwrap(), "claude");
        assert!(app_of("").is_none());
    }

    #[test]
    fn long_or_broken_lines_end_the_talk() {
        let mut input = BufReader::new(&b"one\n\ntail"[..]);
        assert_eq!(read_line(&mut input).unwrap().unwrap(), b"one");
        assert_eq!(read_line(&mut input).unwrap().unwrap(), b"");
        assert!(read_line(&mut input).is_err());
        assert!(read_line(&mut &b""[..]).unwrap().is_none());
        assert!(read_line(&mut BufReader::new(io::repeat(b'x').take(MAX_LINE * 2))).is_err());
    }
}
