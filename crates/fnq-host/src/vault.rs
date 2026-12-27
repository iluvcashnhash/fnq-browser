//! Runs vault requests off the main loop and locks the vault on its own.

#[cfg(all(target_os = "macos", not(feature = "insecure-test-key")))]
mod mac;

use std::io;
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

use fnq_core::api::Desktop;
#[cfg(all(target_os = "macos", feature = "insecure-test-key"))]
use fnq_core::vault::{Key, Method};
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
use fnq_core::vault_api::Way;
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
use fnq_core::vault_api::VaultDesktop;
use fnq_core::vault_api::{Session, VaultRequest, handle};
use fnq_core::Error;
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
use fnq_core::Result;
use serde_json::Value;
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
use zeroize::Zeroizing;

use crate::desktop::System;
use crate::install::private_dir;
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
        let (session, out) = (Arc::clone(&self.session), Arc::clone(&self.out));
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(5));
                if let Ok(mut s) = session.lock() {
                    s.tick(System.now_ms());
                }
                tell(&session, &out);
            }
        });
        let (session, out) = (Arc::clone(&self.session), Arc::clone(&self.out));
        std::thread::spawn(move || {
            crate::system::watch(move || {
                if let Ok(mut s) = session.lock() {
                    s.shut();
                }
                tell(&session, &out);
            });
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
    Ok(handle(session, request, &System)?)
}

fn desktop(e: impl ToString) -> Error {
    Error::Desktop(e.to_string())
}

/// Everywhere else a password of the person's own stands in for Touch ID.
#[cfg(not(target_os = "macos"))]
impl VaultDesktop for System {
    fn way(&self) -> Way {
        Way::Password
    }
    fn computer_secret(&self, make: bool) -> Result<Option<Zeroizing<Vec<u8>>>> {
        crate::key::computer(&data_dir().map_err(desktop)?, make).map_err(|e| if e.code == "keychain_missing" { Error::NoKeyStore } else { desktop(e.message) })
    }
    fn copy_secret(&self, text: &str) -> Result<()> {
        // No test may touch the clipboard of the person who runs it.
        #[cfg(feature = "insecure-test-key")]
        return std::fs::write(data_dir().map_err(desktop)?.join("clipboard"), text).map_err(desktop);
        #[cfg(not(feature = "insecure-test-key"))]
        crate::system::clipboard::copy(text)
    }
}

/// Software stand-ins, so tests need neither a finger nor the real clipboard.
#[cfg(all(target_os = "macos", feature = "insecure-test-key"))]
impl VaultDesktop for System {
    /// So that the way of Linux and Windows can be tried on a Mac too.
    fn way(&self) -> Way {
        if std::env::var_os("FNQ_TEST_WAY").is_some_and(|w| w == "password") { Way::Password } else { Way::Touch }
    }
    fn computer_secret(&self, make: bool) -> Result<Option<Zeroizing<Vec<u8>>>> {
        crate::key::computer(&data_dir().map_err(desktop)?, make).map_err(|e| desktop(e.message))
    }
    fn enclave_create(&self) -> Result<Method> {
        Ok(fnq_core::vault::testing::software_method())
    }
    fn enclave_agree(&self, blob: &[u8], ephemeral: &[u8]) -> Result<Option<Key>> {
        Ok(Some(fnq_core::vault::testing::software_agree(blob, ephemeral)))
    }
    fn copy_secret(&self, text: &str) -> Result<()> {
        std::fs::write(data_dir().map_err(desktop)?.join("clipboard"), text).map_err(desktop)
    }
    fn home(&self) -> Result<std::path::PathBuf> {
        Ok(data_dir().map_err(desktop)?.join("home"))
    }
    /// A file with the name of the service. An empty one stands for a person who refuses.
    fn browser_password(&self, service: &str, _: &str) -> Result<Zeroizing<Vec<u8>>> {
        let file = data_dir().map_err(desktop)?.join("browser-passwords").join(service);
        let password = std::fs::read(file).map_err(|_| Error::BrowserKeyMissing)?;
        if password.is_empty() { Err(Error::BrowserKeyDenied) } else { Ok(Zeroizing::new(password)) }
    }
}
