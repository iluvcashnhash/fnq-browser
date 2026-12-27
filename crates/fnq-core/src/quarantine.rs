//! Keeps harmful files where nothing can open them, and can bring them back.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
pub use mac::{erase, isolate, list, restore};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Quarantined {
    pub id: String,
    pub name: String,
    /// Where it came from, and where it goes back to.
    pub from: PathBuf,
    pub rule: String,
    /// The harmful file inside an archive or folder.
    pub inside: String,
    pub when: i64,
    mode: u32,
}

/// The name itself, then `name 2.ext`, `name 3.ext` and so on.
pub(crate) fn free_names(name: &str) -> impl Iterator<Item = String> {
    const LONGEST: usize = 255; // bytes, on Apple's file systems
    let (stem, ending) = match name.rsplit_once('.') {
        Some((stem, ending)) if !stem.is_empty() && ending.len() < 20 => (stem, format!(".{ending}")),
        _ => (name, String::new()),
    };
    std::iter::once(name.to_owned()).chain((2..1000).map(move |n| {
        let end = format!(" {n}{ending}");
        let mut stem = stem.to_owned();
        while stem.len() + end.len() > LONGEST {
            stem.pop();
        }
        stem + &end
    }))
}
