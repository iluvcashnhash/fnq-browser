//! One door for every program that reads somebody else's files.
//!
//! Such a program gets bytes on its standard input and answers on its standard output. It cannot open files, use the
//! network, start programs or look at others, so a file that takes it over gains nothing. How that is done differs:
//! macOS has `sandbox-exec`, on Linux the program gives up its rights itself before it reads anything ([`enter`]), and
//! Windows puts it into an AppContainer. If it cannot be done, the program does not get the file.

use std::io;
use std::path::Path;

/// The exit code of a program that could not shut itself in and has read nothing.
pub const NOT_SHUT: u8 = 97;

#[cfg(unix)]
#[path = "unix.rs"]
mod system;
#[cfg(windows)]
#[path = "windows.rs"]
mod system;

#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "macos")]
pub use system::memory_kb;
pub use system::{Ender, Input, Output, Shut};

/// Starts a program shut in. It ends together with the value.
///
/// `most_kb` is a hard limit only on Windows. Elsewhere whoever holds the program looks at [`Ender::memory_kb`].
pub fn start(program: &Path, words: &[&str], most_kb: u64) -> io::Result<(Shut, Input, Output)> {
    system::start(program, words, most_kb)
}

/// The first thing that such a program does, before it reads and before it starts a thread.
/// On macOS and Windows it is shut in from outside already. On a system that nobody has thought of it refuses.
pub fn enter() -> io::Result<()> {
    #[cfg(target_os = "linux")]
    return linux::enter();
    #[cfg(any(target_os = "macos", windows))]
    return Ok(());
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    Err(io::ErrorKind::Unsupported.into())
}
