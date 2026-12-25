use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use fnq_core::api::{Desktop, Pick};
use fnq_core::shelf::Vault;
use fnq_core::{Error, Result};

pub struct Mac;

/// Shows the system picker for books. Empty means that the person cancelled.
pub fn pick_books() -> Result<Vec<PathBuf>> {
    // No one can click a system window in an automated test.
    #[cfg(feature = "insecure-test-key")]
    if let Ok(dir) = crate::data_dir().map(|d| d.join("pick-books")) {
        let mut all: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        all.sort();
        return Ok(all);
    }
    let script = "set out to \"\"\nrepeat with one in (choose file with multiple selections allowed)\nset out to out & POSIX path of one & linefeed\nend repeat\nreturn out";
    let Some(text) = ask(&["activate", script])? else { return Ok(Vec::new()) };
    Ok(text.lines().filter(|l| !l.is_empty()).map(PathBuf::from).collect())
}

/// Films, sounds and photos, a folder of them, or a file that belongs to a film.
pub fn pick_media(what: crate::media::What) -> Result<Vec<PathBuf>> {
    use crate::media::What;
    // No one can click a system window in an automated test.
    #[cfg(feature = "insecure-test-key")]
    if let Ok(dir) = crate::data_dir() {
        let dir = dir.join(match what {
            What::Files => "pick-media",
            What::Folder => return Ok(vec![dir.join("pick-folder")]),
            What::Sheet => "pick-sheet",
            What::Again => "pick-again",
        });
        let mut all: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        all.sort();
        return Ok(all);
    }
    let choose = match what {
        What::Files => "choose file with multiple selections allowed",
        What::Folder => "{choose folder}",
        What::Sheet | What::Again => "{choose file}",
    };
    let script = format!("set out to \"\"\nrepeat with one in ({choose})\nset out to out & POSIX path of one & linefeed\nend repeat\nreturn out");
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
pub fn run_open(what: &OsStr) -> Result<()> {
    let out = Command::new("/usr/bin/open").arg(what).output().map_err(|e| Error::Desktop(e.to_string()))?;
    if out.status.success() { Ok(()) } else { Err(Error::Desktop(String::from_utf8_lossy(&out.stderr).trim().into())) }
}

impl Desktop for Mac {
    fn pick(&self, what: Pick) -> Result<Option<PathBuf>> {
        // No one can click a system window in an automated test.
        #[cfg(feature = "insecure-test-key")]
        if what == Pick::PasswordCsv {
            return Ok(crate::data_dir().ok().map(|d| d.join("pick.csv")));
        }
        #[cfg(feature = "insecure-test-key")]
        if matches!(what, Pick::File | Pick::AnyFolder) {
            return Ok(crate::data_dir().ok().map(|d| d.join("pick")));
        }
        let choose = match what {
            Pick::App => {
                "choose file of type {\"com.apple.application-bundle\"} default location (path to applications folder)"
            }
            Pick::File => "choose file",
            Pick::ExportDir | Pick::AnyFolder => "choose folder",
            Pick::PasswordCsv => "choose file of type {\"public.comma-separated-values-text\", \"public.json\"}",
        };
        let Some(text) = ask(&["activate", &format!("POSIX path of ({choose})")])? else { return Ok(None) };
        // Only the newline that osascript adds; a name may contain its own spaces.
        let path = text.strip_suffix('\n').unwrap_or(&text);
        Ok(Some(PathBuf::from(path.strip_suffix('/').unwrap_or(path))))
    }

    fn open(&self, path: &Path) -> Result<()> {
        if !path.is_absolute() || !path.exists() {
            return Err(Error::NotFound);
        }
        run_open(path.as_os_str())
    }

    fn vaults(&self) -> Result<Vec<Vault>> {
        crate::obsidian::vaults()
    }

    fn open_vault(&self, id: &str) -> Result<()> {
        crate::obsidian::open(id)
    }

    fn now_ms(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    }
}
