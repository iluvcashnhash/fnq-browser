//! Joins the folders and boards of a phone and a computer, and carries them between both.

mod channel;
mod code;
mod error;
mod join;
mod lines;
#[cfg(test)]
#[path = "../tests/common/pipe.rs"]
mod pipe;
mod state;

pub use code::Code;
pub use error::{Error, Result};
pub use join::{How, Joined, Loss, Spare, complete, join, loss};
pub use state::{Fields, Key, State};
