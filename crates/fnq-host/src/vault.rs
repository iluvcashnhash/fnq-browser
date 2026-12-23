//! Runs vault requests off the main loop and locks the vault on its own.

use std::io::{self, BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

use fnq_core::api::Desktop;
use fnq_core::vault::{Key, Method};
#[cfg(not(feature = "insecure-test-key"))]
use fnq_core::vault::SlotKind;
use fnq_core::vault_api::{Session, VaultDesktop, VaultRequest, handle};
use fnq_core::{Error, Result};
use serde_json::Value;

use crate::desktop::Mac;
use crate::install::{helper_path, private_dir};
use crate::{Failure, Output, announce, data_dir, reply};

pub struct Service {
    session: Arc<Mutex<Session>>,
    out: Output,
    watching: Once,
}

impl Service {
    pub fn start(out: Output) -> io::Result<Self> {
        let session = Arc::new(Mutex::new(Session::new(data_dir()?.join("vault.fnq"))));
        Ok(Service { session, out, watching: Once::new() })
    }

    /// Touch ID and pickers wait for a person, so each request gets a thread.
    pub fn handle(&self, id: u64, request: Value) {
        self.watching.call_once(|| self.watch());
        let (session, out) = (Arc::clone(&self.session), Arc::clone(&self.out));
        std::thread::spawn(move || {
            let result = run(&session, request);
            let _ = reply(&out, id, result);
            tell(&session, &out);
        });
    }

    fn watch(&self) {
        let with = |session: &Mutex<Session>, out: &Output, act: &dyn Fn(&mut Session)| {
            if let Ok(mut s) = session.lock() {
                act(&mut s);
            }
            tell(session, out);
        };
        let (session, out) = (Arc::clone(&self.session), Arc::clone(&self.out));
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(5));
                with(&session, &out, &|s| s.tick(Mac.now_ms()));
            }
        });
        let (session, out) = (Arc::clone(&self.session), Arc::clone(&self.out));
        std::thread::spawn(move || {
            // Without the helper the idle timer still locks the vault.
            let Ok(mut child) = helper_path().and_then(|p| {
                Command::new(p).arg("watch").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()
            }) else {
                return;
            };
            if let Some(lines) = child.stdout.take() {
                for _ in BufReader::new(lines).lines().map_while(|l| l.ok()) {
                    with(&session, &out, &Session::lock);
                }
            }
        });
    }
}

/// Every window must hide its secrets, whichever window or timer locked the vault.
fn tell(session: &Mutex<Session>, out: &Output) {
    if session.lock().is_ok_and(|mut s| s.take_closed()) {
        let _ = announce(out, "vault");
    }
}

fn run(session: &Mutex<Session>, request: Value) -> std::result::Result<Value, Failure> {
    // The parser's own message may quote what was typed, so it is not passed on.
    let request: VaultRequest = serde_json::from_value(request)
        .map_err(|_| Failure { code: "invalid", message: "bad vault request".into() })?;
    private_dir(&data_dir().map_err(crate::storage)?).map_err(crate::storage)?;
    Ok(handle(session, request, &Mac)?)
}

fn desktop(e: impl ToString) -> Error {
    Error::Desktop(e.to_string())
}

/// Runs the helper. `None` means the person cancelled.
#[cfg(not(feature = "insecure-test-key"))]
fn helper(command: &str, input: &str) -> Result<Option<Vec<Vec<u8>>>> {
    const CANCELLED: i32 = 2;
    let mut child = Command::new(helper_path().map_err(desktop)?)
        .arg(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(desktop)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes()).map_err(desktop)?;
    }
    let out = child.wait_with_output().map_err(desktop)?;
    if out.status.code() == Some(CANCELLED) {
        return Ok(None);
    }
    if !out.status.success() {
        return Err(desktop(String::from_utf8_lossy(&out.stderr).trim()));
    }
    let text = zeroize::Zeroizing::new(String::from_utf8(out.stdout).map_err(desktop)?);
    text.lines().map(from_hex).collect::<Option<_>>().map(Some).ok_or_else(|| desktop("bad helper output"))
}

#[cfg(not(feature = "insecure-test-key"))]
fn from_hex(line: &str) -> Option<Vec<u8>> {
    (0..line.len()).step_by(2).map(|i| u8::from_str_radix(line.get(i..i + 2)?, 16).ok()).collect()
}

#[cfg(not(feature = "insecure-test-key"))]
fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(not(feature = "insecure-test-key"))]
impl VaultDesktop for Mac {
    fn enclave_create(&self) -> Result<Method> {
        match helper("create", "")?.as_deref() {
            Some([blob, public]) => {
                Ok(Method { kind: SlotKind::Enclave { blob: blob.clone() }, public: public.clone() })
            }
            _ => Err(desktop("bad helper output")),
        }
    }

    fn enclave_agree(&self, blob: &[u8], ephemeral: &[u8]) -> Result<Option<Key>> {
        let Some(lines) = helper("agree", &format!("{}\n{}\n", to_hex(blob), to_hex(ephemeral)))? else {
            return Ok(None);
        };
        let shared = lines.first().and_then(|l| l.as_slice().try_into().ok());
        shared.map(|s| Some(Key::new(s))).ok_or_else(|| desktop("bad helper output"))
    }

    fn copy_secret(&self, text: &str) -> Result<()> {
        let mut child = Command::new(helper_path().map_err(desktop)?)
            .arg("copy")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(desktop)?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(text.as_bytes()).map_err(desktop)?;
        }
        let mut line = String::new();
        if let Some(out) = child.stdout.take() {
            BufReader::new(out).read_line(&mut line).map_err(desktop)?;
        }
        // The helper stays for a while to clear the clipboard.
        std::thread::spawn(move || child.wait());
        if line.trim() == "ok" { Ok(()) } else { Err(desktop("could not copy")) }
    }
}

/// Software stand-ins, so tests need neither a finger nor the real clipboard.
#[cfg(feature = "insecure-test-key")]
impl VaultDesktop for Mac {
    fn enclave_create(&self) -> Result<Method> {
        Ok(fnq_core::vault::testing::software_method())
    }
    fn enclave_agree(&self, blob: &[u8], ephemeral: &[u8]) -> Result<Option<Key>> {
        Ok(Some(fnq_core::vault::testing::software_agree(blob, ephemeral)))
    }
    fn copy_secret(&self, text: &str) -> Result<()> {
        let mut file = std::fs::File::create(data_dir().map_err(desktop)?.join("clipboard")).map_err(desktop)?;
        file.write_all(text.as_bytes()).map_err(desktop)
    }
}

#[cfg(all(test, not(feature = "insecure-test-key")))]
mod tests {
    use super::*;

    #[test]
    fn hex_round_trip_and_garbage() {
        assert_eq!(from_hex(&to_hex(&[0, 1, 254, 255])).unwrap(), [0, 1, 254, 255]);
        for bad in ["0", "zz", "0é"] {
            assert!(from_hex(bad).is_none(), "{bad}");
        }
    }
}
