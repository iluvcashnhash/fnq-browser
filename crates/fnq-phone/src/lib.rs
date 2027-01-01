//! fnq's data for the apps on iPhone and Android.
//!
//! The apps see only what is public here, in Swift and Kotlin (feature `bindings`). They ask in the JSON of
//! [`fnq_core::api`], the same that the extension on a computer speaks. Calls block, so the apps make them away
//! from their interface.

#[cfg(feature = "bindings")]
uniffi::setup_scaffolding!();

mod computer;
mod copy;

pub use computer::{Computer, Exchanged};
pub use copy::{Copy, Taken, copies, take_copy};

use std::cell::Cell;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// What went wrong. The interface picks its words by the code.
#[derive(Debug, thiserror::Error)]
#[cfg_attr(feature = "bindings", derive(uniffi::Error))]
pub enum Failure {
    /// `reason` is for the log. It cannot be called `message`, which every error of Kotlin has already.
    #[error("{code}: {reason}")]
    Failed { code: String, reason: String },
}

fn fail(code: &str, reason: impl ToString) -> Failure {
    Failure::Failed { code: code.into(), reason: reason.to_string() }
}

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        fail(e.code(), e)
    }
}

/// A key for new data. The app keeps it where only this phone can read it.
#[cfg_attr(feature = "bindings", uniffi::export)]
pub fn new_key() -> Vec<u8> {
    let mut key = vec![0; 32];
    // Without true chance there is no key, and a weak one must never be handed out.
    getrandom::fill(&mut key).expect("the system has no source of chance");
    key
}

#[cfg_attr(feature = "bindings", uniffi::export)]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").into()
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// A phone in the place of a computer's desktop. It remembers whether it was asked for something that only a computer has.
#[derive(Default)]
struct Phone {
    refused: Cell<bool>,
}

impl Phone {
    fn refuse<T>(&self) -> Result<T> {
        self.refused.set(true);
        Err(Error::NotHere)
    }
}

impl Desktop for Phone {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        self.refuse()
    }
    fn open(&self, _: &Path) -> Result<()> {
        self.refuse()
    }
    fn now_ms(&self) -> i64 {
        now_ms()
    }
    fn open_vault(&self, _: &str) -> Result<()> {
        self.refuse()
    }
}

/// Open data.
#[cfg_attr(feature = "bindings", derive(uniffi::Object))]
pub struct Core {
    store: Mutex<Store>,
    data: PathBuf,
    key: Zeroizing<[u8; 32]>,
    calling: computer::Calling,
}

#[cfg_attr(feature = "bindings", uniffi::export)]
impl Core {
    /// Opens the data in a folder, or makes new data there. It never makes new data in the place of old.
    #[cfg_attr(feature = "bindings", uniffi::constructor)]
    pub fn open(dir: String, key: Vec<u8>) -> std::result::Result<Arc<Core>, Failure> {
        let (dir, key) = (PathBuf::from(dir), Zeroizing::new(key));
        let data = dir.join("data.fnq");
        let there = fs::metadata(&data).is_ok_and(|m| m.len() > 0);
        if key.is_empty() && there {
            return Err(fail("key_missing", "there is data but no key for it"));
        }
        let key: Zeroizing<[u8; 32]> = Zeroizing::new(key.as_slice().try_into().map_err(|_| fail("invalid", "a key has 32 bytes"))?);
        if !there && fs::read_dir(data.with_extension("files")).is_ok_and(|mut files| files.next().is_some()) {
            return Err(fail("data_missing", "there are files but the database that names them is gone"));
        }
        fs::create_dir_all(&dir).map_err(|e| fail("storage", e))?;
        let store = Mutex::new(Store::open(&data, key.clone())?);
        Ok(Arc::new(Core { store, data, key, calling: computer::Calling::default() }))
    }

    /// Answers `{"op":…}` with `{"ok":…}` or `{"error":{"code":…,"message":…}}`, whatever happens.
    pub fn ask(&self, request: String) -> String {
        answer(|| {
            let request: Request = serde_json::from_str(&request).map_err(|e| fail("invalid", e))?;
            let phone = Phone::default();
            // A request that broke off has rolled back what it wrote, so the next one can go on.
            let store = self.store.lock().unwrap_or_else(PoisonError::into_inner);
            handle(&store, request, &phone).map_err(|e| if phone.refused.get() { fail("only_computer", "only a computer can do this") } else { e.into() })
        })
    }
}

fn answer(work: impl FnOnce() -> std::result::Result<Value, Failure>) -> String {
    let done = catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| Err(fail("storage", "fnq made a mistake")));
    match done {
        Ok(value) => json!({ "ok": value }),
        Err(Failure::Failed { code, reason }) => json!({ "error": { "code": code, "message": reason } }),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mistake_inside_is_an_answer_and_the_next_request_works() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::open(dir.path().to_str().unwrap().into(), new_key()).unwrap();
        let text = answer(|| {
            let _store = core.store.lock().unwrap();
            panic!("made up");
        });
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap()["error"]["code"], "storage");
        assert!(core.ask(r#"{"op":"ping"}"#.into()).contains("version"));
    }
}
