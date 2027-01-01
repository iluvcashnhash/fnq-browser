//! Answers requests about remembered pages and watched pieces, in a thread of its own, so that a long
//! comparison never holds up folders.

use std::sync::mpsc::{Sender, channel};
use std::time::{SystemTime, UNIX_EPOCH};

use fnq_core::memory::store::Memory;
use fnq_core::memory::{Request, Session, handle};
use serde_json::Value;

use crate::install::private_dir;
use crate::{Failure, Output, data_dir, key, reply, storage};

pub struct Service {
    work: Sender<(u64, Value)>,
}

impl Service {
    pub fn new(out: Output) -> Self {
        let (work, orders) = channel::<(u64, Value)>();
        std::thread::spawn(move || {
            // Opened on first use and again after a failure, like the folders.
            let mut memory: Option<Memory> = None;
            let mut session = Session::default();
            for (id, request) in orders {
                let _ = reply(&out, id, run(&mut memory, &mut session, request));
            }
        });
        Service { work }
    }

    pub fn handle(&self, id: u64, request: Value) {
        let _ = self.work.send((id, request));
    }
}

fn run(memory: &mut Option<Memory>, session: &mut Session, request: Value) -> Result<Value, Failure> {
    // The parser's own message may quote a page, so it is not passed on.
    let request: Request = serde_json::from_value(request).map_err(|_| Failure { code: "invalid", message: "bad memory request".into() })?;
    let open = match memory {
        Some(open) => open,
        None => memory.insert(open()?),
    };
    Ok(handle(open, session, request, now()?)?)
}

fn open() -> Result<Memory, Failure> {
    let dir = data_dir().map_err(storage)?;
    private_dir(&dir).map_err(storage)?;
    let key = key::load(&dir, &dir.join("data.fnq"))?;
    Ok(Memory::open(&dir.join("memory.fnq"), &key)?)
}

pub(crate) fn now() -> Result<i64, Failure> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| Failure { code: "storage", message: e.to_string() })?;
    let now = i64::try_from(now.as_millis()).unwrap_or(i64::MAX);
    #[cfg(feature = "insecure-test-key")]
    let now = now + ahead().unwrap_or(0);
    Ok(now)
}

/// Tests cannot wait for hours, so they write how far the clock is ahead.
#[cfg(feature = "insecure-test-key")]
fn ahead() -> Option<i64> {
    std::fs::read_to_string(data_dir().ok()?.join("clock-ahead")).ok()?.trim().parse().ok()
}
