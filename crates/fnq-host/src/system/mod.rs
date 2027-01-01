//! What differs between the systems, one file for each. The rest of fnq knows none of them.
//!
//! Every file answers the same questions:
//! `data_home` (where people's data lies), `Keys` (the store of keys), `choose` and `hand_over` (picking and opening),
//! `computer` (its name in the network), `watch` (when the person leaves), `same_disk` and `is_cloud` (what a chosen folder is), `obsidian`.

#[cfg_attr(target_os = "macos", path = "mac.rs")]
#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(windows, path = "windows.rs")]
mod here;
pub use here::*;

#[cfg(not(target_os = "macos"))]
pub mod clipboard;

/// What a person is asked to choose.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choose {
    App,
    File,
    Files,
    Folder,
    /// A file with passwords that another program has written.
    Passwords,
}
