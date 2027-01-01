//! The computer that this phone exchanges folders and boards with.
//!
//! The phone calls and the computer answers. Everything about joining is in [`fnq_meet`]; here are the connection, its
//! time limits, and the way to break it off.

use std::io;
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::{Mutex, PoisonError, TryLockError};
use std::time::Duration;

use fnq_core::store::Store;
use fnq_meet::{Error, Link, Report};

use crate::{Core, Failure, fail, now_ms};

/// A computer in the same network answers at once, and an address of another network never does.
const KNOCK: Duration = Duration::from_secs(4);
/// The person at the computer may be thinking about a question.
const THINK: Duration = Duration::from_secs(10 * 60);
const WRITE: Duration = Duration::from_secs(30);

/// A computer that is paired with this phone.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "bindings", derive(uniffi::Record))]
pub struct Computer {
    pub id: String,
    pub name: String,
    /// When the last exchange was, in milliseconds. 0 if there was none.
    pub seen: i64,
}

/// What an exchange has done to this phone.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "bindings", derive(uniffi::Record))]
pub struct Exchanged {
    pub computer: String,
    pub name: String,
    pub added: u64,
    pub changed: u64,
    pub removed: u64,
    /// Cards of which there are two now, because both sides had changed the same lines.
    pub kept_both: u64,
    /// Things that one side does not know, so they stayed as they were on each.
    pub left_alone: u64,
    /// Files that the computer should have had and did not.
    pub missing_files: u64,
}

impl From<Report> for Exchanged {
    fn from(r: Report) -> Self {
        let n = |n: usize| n as u64;
        Exchanged {
            computer: r.peer, name: r.name, added: n(r.added), changed: n(r.changed), removed: n(r.removed),
            kept_both: n(r.kept_both), left_alone: n(r.left_alone), missing_files: n(r.missing_files),
        }
    }
}

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        fail(e.code(), e)
    }
}

/// The connection of the exchange that runs, so that it can be broken off.
#[derive(Default)]
pub(crate) struct Calling {
    /// Held as long as an exchange runs.
    turn: Mutex<()>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    stopped: bool,
    stream: Option<TcpStream>,
}

impl Calling {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn stopped(&self) -> bool {
        self.state().stopped
    }

    fn stop(&self) {
        let mut state = self.state();
        state.stopped = true;
        if let Some(stream) = state.stream.take() {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }

    /// Connects to the first address that answers.
    fn call(&self, addresses: &[String]) -> Result<TcpStream, Failure> {
        let mut last = "the computer has no address".to_owned();
        for address in addresses {
            // A name that this phone cannot look up is as good as no answer.
            let places = address.to_socket_addrs().map_err(|e| last = e.to_string()).into_iter().flatten();
            for place in places {
                if self.stopped() {
                    return Err(broken_off());
                }
                match TcpStream::connect_timeout(&place, KNOCK).and_then(ready) {
                    Ok((stream, handle)) => {
                        let mut state = self.state();
                        if state.stopped {
                            return Err(broken_off());
                        }
                        state.stream = Some(handle);
                        return Ok(stream);
                    }
                    Err(e) => last = e.to_string(),
                }
            }
        }
        Err(if self.stopped() { broken_off() } else { fail("meet_unreachable", last) })
    }
}

fn ready(stream: TcpStream) -> io::Result<(TcpStream, TcpStream)> {
    stream.set_read_timeout(Some(THINK))?;
    stream.set_write_timeout(Some(WRITE))?;
    stream.set_nodelay(true)?;
    let handle = stream.try_clone()?;
    Ok((stream, handle))
}

fn broken_off() -> Failure {
    fail("meet_broken_off", "the exchange was broken off on this phone")
}

#[cfg_attr(feature = "bindings", uniffi::export)]
impl Core {
    /// Pairs with the computer whose code was read, and exchanges with it for the first time. `name` is what the
    /// computer will call this phone.
    pub fn pair(&self, code: String, name: String) -> Result<Exchanged, Failure> {
        self.talk(|store| Link::accept(store, code.trim(), &name, now_ms()))
    }

    /// Exchanges with a computer from [`Core::computers`].
    pub fn exchange(&self, computer: String) -> Result<Exchanged, Failure> {
        self.talk(|store| Link::known(store, &computer))
    }

    /// Breaks off the exchange that runs, from another thread. Nothing is half done: the next one goes on.
    pub fn stop_exchange(&self) {
        self.calling.stop();
    }

    /// The computers that are paired with this phone.
    pub fn computers(&self) -> Result<Vec<Computer>, Failure> {
        let peers = fnq_meet::peers(&self.another()?)?;
        Ok(peers.into_iter().map(|p| Computer { id: p.id, name: p.name, seen: p.seen }).collect())
    }

    /// Ends the pair on this side. What was exchanged stays. The computer forgets the phone on its own page.
    pub fn forget_computer(&self, computer: String) -> Result<(), Failure> {
        Ok(fnq_meet::forget(&self.another()?, &computer)?)
    }

    /// Takes back on this phone what the last exchange has changed here. The next exchange brings it again, unless the
    /// computer is forgotten before.
    pub fn undo_exchange(&self) -> Result<Exchanged, Failure> {
        Ok(fnq_meet::undo(&self.another()?, now_ms())?.into())
    }
}

impl Core {
    /// An exchange may take minutes, and `ask` goes on meanwhile. So it gets a connection to the data of its own.
    fn another(&self) -> Result<Store, Failure> {
        Ok(Store::open(&self.data, self.key.clone())?)
    }

    fn talk(&self, link: impl FnOnce(&Store) -> fnq_meet::Result<Link>) -> Result<Exchanged, Failure> {
        let _turn = match self.calling.turn.try_lock() {
            Ok(turn) => turn,
            Err(TryLockError::Poisoned(turn)) => turn.into_inner(),
            Err(TryLockError::WouldBlock) => return Err(fail("meet_busy", "an exchange is running already")),
        };
        *self.calling.state() = State::default();
        let store = self.another()?;
        let mut link = link(&store)?;
        // If the connection breaks while a code is being used, the phone cannot know whether the computer has heard
        // its name. The second try goes without the code, and a third one with it once more.
        for left in (0..3).rev() {
            let stream = self.calling.call(link.addresses())?;
            let done = link.exchange(stream, &store, now_ms());
            self.calling.state().stream = None;
            match done {
                Ok(report) => return Ok(report.into()),
                Err(_) if self.calling.stopped() => return Err(broken_off()),
                Err(Error::Broken(_)) if left > 0 => {}
                Err(e) => return Err(e.into()),
            }
        }
        unreachable!("the last try has answered")
    }
}
