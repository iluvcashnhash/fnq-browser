//! What the host and the cleaner say to each other.
//!
//! Host: one file, then the end of input. Cleaner: one [`Answer`] in JSON on a line,
//! and after a finished cleaning the new file.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

/// The largest file that is cleaned.
pub const MAX_CLEAN: u64 = 100 * 1024 * 1024;
/// A cleaned file is hardly ever larger than the old one, but a PDF that is written anew can grow a little.
pub const MAX_CLEANED: u64 = 2 * MAX_CLEAN;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Jpeg,
    Png,
    Webp,
    Pdf,
}

/// What must be the same before and after.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    Picture { width: u32, height: u32, orientation: u8 },
    Pages(u64),
}

/// What was found and taken out, in words that a person understands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Part {
    Location,
    Date,
    Camera,
    Author,
    Title,
    Program,
    Comment,
    Preview,
    History,
    Other,
}

/// What can tell something about a person and is still in the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stay {
    Comments,
    Attachments,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Report {
    pub kind: Kind,
    pub shape: Shape,
    pub removed: BTreeSet<Part>,
    pub stays: BTreeSet<Stay>,
}

/// Why there is no clean file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    Signed,
    Locked,
    Damaged,
    Unsupported,
    /// macOS could not turn the HEIC photo into a JPEG.
    NotConverted,
    TooBig,
    Timeout,
    Crashed,
    /// The second look found something that should be gone.
    NotClean,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    Done(Report),
    Failed(Problem),
}
