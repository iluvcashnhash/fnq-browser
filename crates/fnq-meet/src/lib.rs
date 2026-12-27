//! Joins the folders and boards of a phone and a computer, and carries them between both.

mod channel;
mod code;
mod error;
mod exchange;
mod join;
mod ledger;
mod lines;
#[cfg(test)]
#[path = "../tests/common/pipe.rs"]
mod pipe;
mod state;

pub use code::Code;
pub use error::{Error, Result};
pub use exchange::{Answer, CODE_MS, Link, Question, Report, before_backup, bring_back, forget, kept, peers, took_copy, undo};
pub use join::{How, Joined, Loss, Spare, complete, join, loss};
pub use ledger::{KEEP_MS, Kept, Peer};
pub use state::{Fields, Key, State};
