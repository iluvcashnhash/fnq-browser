use std::ffi::OsStr;
use std::fs;
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use fnq_core::{Error, Result};

use super::Choose;

pub fn data_home() -> io::Result<PathBuf> {
    Ok(crate::home()?.join("Library/Application Support"))
}

/// The name under which other devices in the network can look this computer up, without `.local`.
pub fn computer() -> Option<String> {
    let said = Command::new("/usr/sbin/scutil").args(["--get", "LocalHostName"]).output().ok()?;
    Some(String::from_utf8(said.stdout).ok()?.trim().to_owned()).filter(|name| !name.is_empty())
}

/* ---------- keys ---------- */

/// The Keychain of the person, under the name of a service.
#[cfg(not(feature = "insecure-test-key"))]
pub struct Keys(&'static str);

#[cfg(not(feature = "insecure-test-key"))]
pub const NOT_FOUND: i32 = -25300;

#[cfg(not(feature = "insecure-test-key"))]
fn keychain(e: security_framework::base::Error) -> crate::Failure {
    crate::Failure { code: "keychain", message: e.to_string() }
}

#[cfg(not(feature = "insecure-test-key"))]
impl Keys {
    pub fn new(service: &'static str, _: &Path) -> Self {
        Keys(service)
    }
}

#[cfg(not(feature = "insecure-test-key"))]
impl crate::key::KeyStore for Keys {
    fn get(&self, name: &str) -> std::result::Result<Option<Vec<u8>>, crate::Failure> {
        match security_framework::passwords::get_generic_password(self.0, name) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(keychain(e)),
        }
    }
    fn set(&self, name: &str, key: &[u8]) -> std::result::Result<(), crate::Failure> {
        security_framework::passwords::set_generic_password(self.0, name, key).map_err(keychain)
    }
    fn delete(&self, name: &str) -> std::result::Result<(), crate::Failure> {
        match security_framework::passwords::delete_generic_password(self.0, name) {
            Err(e) if e.code() != NOT_FOUND => Err(keychain(e)),
            _ => Ok(()),
        }
    }
}

/* ---------- picking and opening ---------- */

/// Shows the system picker. Empty means that the person cancelled.
pub fn choose(what: Choose) -> Result<Vec<PathBuf>> {
    let one = match what {
        Choose::Files => return choose_many("choose file with multiple selections allowed"),
        Choose::App => "choose file of type {\"com.apple.application-bundle\"} default location (path to applications folder)",
        Choose::File => "choose file",
        Choose::Folder => "choose folder",
        Choose::Passwords => "choose file of type {\"public.comma-separated-values-text\", \"public.json\"}",
    };
    let Some(text) = ask(&["activate", &format!("POSIX path of ({one})")])? else { return Ok(Vec::new()) };
    // Only the newline that osascript adds; a name may contain its own spaces.
    let path = text.strip_suffix('\n').unwrap_or(&text);
    Ok(vec![PathBuf::from(path.strip_suffix('/').unwrap_or(path))])
}

/// The same for a question in AppleScript that answers a list.
pub fn choose_many(question: &str) -> Result<Vec<PathBuf>> {
    let script = format!("set out to \"\"\nrepeat with one in ({question})\nset out to out & POSIX path of one & linefeed\nend repeat\nreturn out");
    let Some(text) = ask(&["activate", &script])? else { return Ok(Vec::new()) };
    Ok(text.lines().filter(|l| !l.is_empty()).map(PathBuf::from).collect())
}

/// Runs AppleScript. `None` means that the person cancelled.
fn ask(lines: &[&str]) -> Result<Option<String>> {
    let out = Command::new("/usr/bin/osascript")
        .args(lines.iter().flat_map(|l| ["-e", l]))
        .output()
        .map_err(|e| Error::Desktop(e.to_string()))?;
    if !out.status.success() {
        let message = String::from_utf8_lossy(&out.stderr);
        // -128 is how AppleScript reports the Cancel button.
        return if message.contains("(-128)") { Ok(None) } else { Err(Error::Desktop(message.trim().into())) };
    }
    String::from_utf8(out.stdout).map(Some).map_err(|_| Error::Invalid("unsupported file name"))
}

/// Hands a file or an address to the program that it belongs to.
pub fn hand_over(what: &OsStr) -> Result<()> {
    let out = Command::new("/usr/bin/open").arg(what).output().map_err(|e| Error::Desktop(e.to_string()))?;
    if out.status.success() { Ok(()) } else { Err(Error::Desktop(String::from_utf8_lossy(&out.stderr).trim().into())) }
}

/// The list of vaults that Obsidian keeps for itself.
#[cfg(not(feature = "insecure-test-key"))]
pub fn obsidian() -> io::Result<PathBuf> {
    Ok(data_home()?.join("obsidian/obsidian.json"))
}

/* ---------- leaving ---------- */

/// Calls `left` whenever the screen is locked or the computer goes to sleep. Returns only if it cannot watch.
pub fn watch(left: impl Fn() + Send + Sync + 'static) {
    // Without the helper the idle timer still locks the vault.
    let Ok(mut child) = crate::install::helper_path().and_then(|p| Command::new(p).arg("watch").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()) else {
        return;
    };
    if let Some(lines) = child.stdout.take() {
        for _ in BufReader::new(lines).lines().map_while(|l| l.ok()) {
            left();
        }
    }
}

/* ---------- what a chosen folder is ---------- */

/// Whether the folder lies in this part of the home folder, whatever links lead there.
fn inside(path: &Path, home: &Path, part: &str) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    real(path).starts_with(real(home).join(part))
}

/// Whether what lies there goes to somebody's cloud.
pub fn is_cloud(path: &Path, home: &Path) -> bool {
    inside(path, home, "Library/CloudStorage") || in_icloud(path, home)
}

pub fn in_icloud(path: &Path, home: &Path) -> bool {
    inside(path, home, "Library/Mobile Documents")
}

/// Whether both lie on one disk. A backup there does not outlive the disk.
pub fn same_disk(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev(),
        _ => false,
    }
}
