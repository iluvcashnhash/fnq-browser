//! Runs `fnq-tunnel`, one for each server that tabs go through. It holds much code of others, so it may use the network
//! and nothing else: no files of the person, no other programs. It ends with this one, because its input closes then.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fnq_core::servers;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Failure, Output, announce, open_store, reply, storage};

const PATIENCE: Duration = Duration::from_secs(20);

const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "PROGRAM")))
(allow file-read* (literal (param "PROGRAM")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")
  (literal "/private/etc/hosts") (literal "/private/etc/resolv.conf") (literal "/private/var/run/resolv.conf") (literal "/private/etc/services"))
(allow sysctl-read)
(allow system-socket)
(allow network-outbound (remote ip) (literal "/private/var/run/mDNSResponder"))
(allow network-bind (local ip))
(allow network-inbound (local ip))
"#;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    /// Gives the port on this computer that leads through a server. Asked again, it gives the same one.
    TunnelOpen { server: String },
    TunnelClose { server: String },
}

struct Running {
    child: Child,
    port: u16,
    /// While this is open the program runs.
    _input: ChildStdin,
}

#[derive(Default)]
struct Tunnels {
    /// By the id of the server. Each has a lock of its own, so that a slow one does not hold up the others.
    all: Mutex<HashMap<String, Arc<Mutex<Option<Running>>>>>,
}

pub struct Service {
    out: Output,
    tunnels: Arc<Tunnels>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Service {
    pub fn new(out: Output) -> Self {
        Service { out, tunnels: Arc::default() }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let (out, tunnels) = (Arc::clone(&self.out), Arc::clone(&self.tunnels));
        std::thread::spawn(move || {
            let result = serde_json::from_value(request).map_err(|e| Failure { code: "invalid", message: e.to_string() }).and_then(|r| answer(&out, &tunnels, r));
            let _ = reply(&out, id, result);
        });
    }
}

fn answer(out: &Output, tunnels: &Tunnels, request: Request) -> Result<Value, Failure> {
    match request {
        Request::TunnelOpen { server } => {
            let place = Arc::clone(lock(&tunnels.all).entry(server.clone()).or_default());
            let mut now = lock(&place);
            if let Some(running) = now.as_mut() {
                if matches!(running.child.try_wait(), Ok(None)) {
                    return Ok(json!({ "port": running.port }));
                }
            }
            *now = None;
            let running = start(out, &server)?;
            let port = running.port;
            *now = Some(running);
            Ok(json!({ "port": port }))
        }
        Request::TunnelClose { server } => {
            let place = lock(&tunnels.all).remove(&server);
            if let Some(mut running) = place.and_then(|p| lock(&p).take()) {
                let _ = running.child.kill();
            }
            Ok(json!({}))
        }
    }
}

fn program() -> io::Result<PathBuf> {
    // A test brings a program of its own, which has no servers to talk to.
    #[cfg(feature = "insecure-test-key")]
    if let Some(own) = crate::data_dir().ok().map(|d| d.join("fnq-tunnel")).filter(|p| p.exists()) {
        return Ok(own);
    }
    Ok(crate::install::programs()?.join("fnq-tunnel"))
}

fn command() -> io::Result<Command> {
    let program = program()?;
    // The one of a test is a script, and that needs its interpreter.
    if cfg!(feature = "insecure-test-key") {
        return Ok(Command::new(program));
    }
    let mut c = Command::new("/usr/bin/sandbox-exec");
    c.arg("-D").arg(format!("PROGRAM={}", program.canonicalize()?.display())).args(["-p", SANDBOX]).arg(program.canonicalize()?);
    Ok(c)
}

/// Whether the program starts while it is shut in. It talks to nobody for that: the server is made up.
pub fn check() -> io::Result<()> {
    let made_up = br#"{"kind":"vless","host":"127.0.0.1","port":9,"user":"b831381d-6324-4d53-ad4f-8cda48b30811"}"#;
    let running = launch(made_up, || {}).map_err(|e| io::Error::other(e.message))?;
    std::net::TcpStream::connect(("127.0.0.1", running.port)).map(drop)
}

fn start(out: &Output, server: &str) -> Result<Running, Failure> {
    let out = Arc::clone(out);
    launch(&servers::for_tunnel(&open_store()?, server)?, move || {
        let _ = announce(&out, "tunnel");
    })
}

fn launch(line: &[u8], ended: impl FnOnce() + Send + 'static) -> Result<Running, Failure> {
    let missing = |e: io::Error| if e.kind() == io::ErrorKind::NotFound { Failure { code: "vpn_missing", message: e.to_string() } } else { storage(e) };
    let mut child = command().map_err(missing)?.env_clear().stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(missing)?;
    let (Some(mut input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(Failure { code: "vpn_failed", message: "no way to talk to the tunnel".into() });
    };
    let written = input.write_all(line).and_then(|()| input.write_all(b"\n")).and_then(|()| input.flush());
    let (said, hears) = channel();
    std::thread::spawn(move || {
        let mut lines = BufReader::new(output).lines();
        let first = lines.next().and_then(Result::ok);
        let worked = first.as_deref().is_some_and(|l| l.contains("\"port\""));
        let _ = said.send(first);
        // It says nothing more. The end of this is the end of the program, and the tabs then need another one.
        for _ in lines {}
        if worked {
            ended();
        }
    });
    let answer = written.ok().and_then(|()| hears.recv_timeout(PATIENCE).ok().flatten()).and_then(|l| serde_json::from_str::<Value>(&l).ok());
    match answer.as_ref().and_then(|a| a["port"].as_u64()).and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0) {
        Some(port) => Ok(Running { child, port, _input: input }),
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let message = answer.and_then(|a| a["error"].as_str().map(Into::into)).unwrap_or_else(|| "the tunnel did not start".into());
            Err(Failure { code: "vpn_failed", message })
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
