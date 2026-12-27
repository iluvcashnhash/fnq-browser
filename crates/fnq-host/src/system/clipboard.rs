//! Copies a secret and takes it away again.
//!
//! A program of its own does this, because the browser may be closed before the time is up. On Linux it also has to
//! stay for the text to be there at all: whoever pastes gets it from the program that copied it.

// Tests write to a file instead.
#![cfg_attr(feature = "insecure-test-key", allow(dead_code))]

use std::io::{self, BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

use arboard::Clipboard;
use fnq_core::{Error, Result};
use zeroize::Zeroizing;

const STAYS: Duration = Duration::from_secs(45);

fn failed(e: impl ToString) -> Error {
    Error::Desktop(e.to_string())
}

/// Hands the secret to [`run`] in a process of its own.
pub fn copy(text: &str) -> Result<()> {
    let mut command = Command::new(std::env::current_exe().map_err(failed)?);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, crate::install::NO_WINDOW);
    let mut child = command.arg("copy").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(failed)?;
    if let Some(mut input) = child.stdin.take() {
        input.write_all(text.as_bytes()).map_err(failed)?;
    }
    let mut line = String::new();
    if let Some(output) = child.stdout.take() {
        BufReader::new(output).read_line(&mut line).map_err(failed)?;
    }
    std::thread::spawn(move || child.wait());
    if line.trim() == "ok" { Ok(()) } else { Err(failed("could not copy")) }
}

/// `fnq-host copy`: takes the secret from standard input and says `ok` when it can be pasted.
pub fn run() -> io::Result<()> {
    let mut text = Zeroizing::new(String::new());
    io::stdin().read_to_string(&mut text)?;
    let mut clipboard = Clipboard::new().map_err(io::Error::other)?;
    put(&mut clipboard, &text).map_err(io::Error::other)?;
    println!("ok");
    std::thread::sleep(STAYS);
    // Something that was copied meanwhile is not ours to take away.
    if clipboard.get_text().is_ok_and(|now| Zeroizing::new(now) == text) {
        clipboard.clear().map_err(io::Error::other)?;
    }
    // Not by returning: on the way out the text could be handed to the desktop, to be kept after all.
    std::process::exit(0)
}

/// Marked as secret, so that programs which remember what was copied leave it out.
fn put(clipboard: &mut Clipboard, text: &str) -> std::result::Result<(), arboard::Error> {
    #[cfg(target_os = "linux")]
    use arboard::SetExtLinux as _;
    #[cfg(windows)]
    use arboard::SetExtWindows as _;
    let set = clipboard.set().exclude_from_history();
    #[cfg(windows)]
    let set = set.exclude_from_cloud().exclude_from_monitoring();
    set.text(text)
}
