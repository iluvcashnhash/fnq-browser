//! Joins the folders and boards of a phone and a computer, and carries them between both.

mod join;
mod lines;
mod state;

pub use join::{How, Joined, Loss, Spare, complete, join, loss};
pub use state::{Fields, Key, State};
