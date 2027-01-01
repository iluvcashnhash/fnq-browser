use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use fnq_core::api::{Desktop, Pick};
use fnq_core::shelf::Vault;
use fnq_core::{Error, Result};

use crate::system::{self, Choose};

/// The computer that fnq runs on.
pub struct System;

/// What lies in a folder of a test, in order.
#[cfg(feature = "insecure-test-key")]
fn all_in(dir: PathBuf) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    all.sort();
    all
}

/// Shows the system picker for books. Empty means that the person cancelled.
pub fn pick_books() -> Result<Vec<PathBuf>> {
    // No one can click a system window in an automated test.
    #[cfg(feature = "insecure-test-key")]
    if let Ok(dir) = crate::data_dir() {
        return Ok(all_in(dir.join("pick-books")));
    }
    system::choose(Choose::Files)
}

/// Films, sounds and photos, a folder of them, or a file that belongs to a film.
#[cfg(target_os = "macos")]
pub fn pick_media(what: crate::media::What) -> Result<Vec<PathBuf>> {
    use crate::media::What;
    // No one can click a system window in an automated test.
    #[cfg(feature = "insecure-test-key")]
    if let Ok(dir) = crate::data_dir() {
        return Ok(all_in(dir.join(match what {
            What::Files => "pick-media",
            What::Folder => return Ok(vec![dir.join("pick-folder")]),
            What::Sheet => "pick-sheet",
            What::Again => "pick-again",
        })));
    }
    system::choose_many(match what {
        What::Files => "choose file with multiple selections allowed",
        What::Folder => "{choose folder}",
        What::Sheet | What::Again => "{choose file}",
    })
}

impl Desktop for System {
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
        let chosen = system::choose(match what {
            Pick::App => Choose::App,
            Pick::File => Choose::File,
            Pick::ExportDir | Pick::AnyFolder => Choose::Folder,
            Pick::PasswordCsv => Choose::Passwords,
        })?;
        Ok(chosen.into_iter().next())
    }

    fn open(&self, path: &Path) -> Result<()> {
        if !path.is_absolute() || !path.exists() {
            return Err(Error::NotFound);
        }
        system::hand_over(path.as_os_str())
    }

    fn vaults(&self) -> Result<Vec<Vault>> {
        crate::obsidian::vaults()
    }

    fn open_vault(&self, id: &str) -> Result<()> {
        crate::obsidian::open(id)
    }

    fn can_confirm(&self) -> bool {
        cfg!(target_os = "macos")
    }

    #[cfg(target_os = "macos")]
    fn ready_to_confirm(&self) -> Result<bool> {
        crate::lock::can_ask()
    }

    #[cfg(target_os = "macos")]
    fn confirm(&self) -> Result<bool> {
        crate::lock::ask_person()
    }

    fn now_ms(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    }
}
