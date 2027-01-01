use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use fnq_core::{Error, Result};
use fnq_windows::Ask;

use super::Choose;

fn folder(name: &str, otherwise: &str) -> io::Result<PathBuf> {
    let set = std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
    set.map_or_else(|| Ok(crate::home()?.join(otherwise)), Ok)
}

pub fn data_home() -> io::Result<PathBuf> {
    // Not the roaming one: the key would not open on another computer.
    folder("LOCALAPPDATA", r"AppData\Local")
}

/// The name of this computer, under which Windows answers other devices with `.local`.
pub fn computer() -> Option<String> {
    std::env::var("COMPUTERNAME").ok().map(|name| name.to_lowercase()).filter(|name| !name.is_empty())
}

/* ---------- keys ---------- */

/// Files next to the data, sealed by Windows for this person on this computer.
#[cfg(not(feature = "insecure-test-key"))]
pub struct Keys {
    service: &'static str,
    dir: PathBuf,
}

#[cfg(not(feature = "insecure-test-key"))]
mod keys {
    use std::fs::{self, File};
    use std::io::{self, Write};
    use std::path::{Path, PathBuf};

    use super::Keys;
    use crate::Failure;
    use crate::key::KeyStore;

    fn failure(e: io::Error) -> Failure {
        Failure { code: "keychain", message: e.to_string() }
    }

    impl Keys {
        pub fn new(service: &'static str, dir: &Path) -> Self {
            Keys { service, dir: dir.into() }
        }

        fn file(&self, name: &str) -> PathBuf {
            self.dir.join(format!("{name}.sealed"))
        }

        fn about(&self, name: &str) -> Vec<u8> {
            format!("{} {name}", self.service).into_bytes()
        }
    }

    impl KeyStore for Keys {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Failure> {
            let sealed = match fs::read(self.file(name)) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
                other => other.map_err(failure)?,
            };
            // Another person, another computer, or a password that somebody else has reset. It is as if the key were
            // gone, but the file stays: nothing may put a new key in its place.
            fnq_windows::unseal(&sealed, &self.about(name)).map(Some).map_err(|e| Failure { code: "key_missing", message: e.to_string() })
        }
        fn set(&self, name: &str, key: &[u8]) -> Result<(), Failure> {
            let sealed = fnq_windows::seal(key, &self.about(name)).map_err(failure)?;
            let (file, fresh) = (self.file(name), self.dir.join(format!("{name}.new")));
            let write = || {
                let mut out = File::create(&fresh)?;
                out.write_all(&sealed)?;
                out.sync_all()?;
                fs::rename(&fresh, &file)
            };
            write().map_err(failure)
        }
        fn delete(&self, name: &str) -> Result<(), Failure> {
            match fs::remove_file(self.file(name)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(failure(e)),
                _ => Ok(()),
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_key_that_does_not_open_stays_where_it_is() {
            let dir = tempfile::tempdir().unwrap();
            let keys = Keys::new("fnq-browser-test", dir.path());
            fs::write(keys.file("a"), "sealed by somebody else").unwrap();
            assert_eq!(keys.get("a").err().unwrap().code, "key_missing");
            assert_eq!(fs::read(keys.file("a")).unwrap(), b"sealed by somebody else");
        }
    }
}

/* ---------- picking and opening ---------- */

/// Shows the picker of Windows. Empty means that the person cancelled.
pub fn choose(what: Choose) -> Result<Vec<PathBuf>> {
    let menu = || folder("ProgramData", r"..\..\ProgramData").ok().map(|d| d.join(r"Microsoft\Windows\Start Menu\Programs"));
    Ok(fnq_windows::ask(&Ask {
        folder: what == Choose::Folder,
        many: what == Choose::Files,
        kinds: match what {
            Choose::App => Some(("*.lnk, *.exe", &["lnk", "exe"])),
            Choose::Passwords => Some(("CSV, JSON", &["csv", "json"])),
            _ => None,
        },
        from: if what == Choose::App { menu() } else { None },
    }))
}

/// Hands a file or an address to the program that it belongs to.
pub fn hand_over(what: &OsStr) -> Result<()> {
    fnq_windows::open(what).map_err(|e| Error::Desktop(e.to_string()))
}

/// The list of vaults that Obsidian keeps for itself.
#[cfg(not(feature = "insecure-test-key"))]
pub fn obsidian() -> io::Result<PathBuf> {
    Ok(folder("APPDATA", r"AppData\Roaming")?.join(r"obsidian\obsidian.json"))
}

/* ---------- leaving ---------- */

/// Calls `left` whenever the screen is locked or the computer goes to sleep. Returns only if it cannot watch.
pub fn watch(left: impl Fn() + Send + Sync + 'static) {
    const STEP: Duration = Duration::from_secs(1);
    let (mut was, mut last) = (false, SystemTime::now());
    loop {
        std::thread::sleep(STEP);
        let locked = fnq_windows::is_locked().unwrap_or(false);
        // A step that took so long means that the computer has slept meanwhile.
        let slept = last.elapsed().is_ok_and(|e| e > STEP * 20);
        if slept || (locked && !was) {
            left();
        }
        (was, last) = (locked, SystemTime::now());
    }
}

/* ---------- what a chosen folder is ---------- */

/// Folders that programs of clouds make in the home folder.
const CLOUDS: [&str; 7] = ["Dropbox", "OneDrive", "Google Drive", "iCloudDrive", "Nextcloud", "Box", "YandexDisk"];

/// Whether what lies there goes to somebody's cloud, as far as the names of folders tell.
pub fn is_cloud(path: &Path, home: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    let own = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].iter().filter_map(std::env::var_os).map(PathBuf::from).filter(|p| p.is_absolute());
    let path = real(path);
    CLOUDS.iter().map(|c| home.join(c)).chain(own).any(|c| path.starts_with(real(&c)))
}

/// Whether both lie on one disk. A backup there does not outlive the disk.
pub fn same_disk(a: &Path, b: &Path) -> bool {
    matches!((fnq_windows::volume(a), fnq_windows::volume(b)), (Ok(a), Ok(b)) if a == b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_of_clouds_are_recognized() {
        let home = tempfile::tempdir().unwrap();
        for dir in [r"Dropbox\x", "Documents"] {
            std::fs::create_dir_all(home.path().join(dir)).unwrap();
        }
        assert!(is_cloud(&home.path().join(r"Dropbox\x"), home.path()));
        assert!(!is_cloud(&home.path().join("Documents"), home.path()));
        assert!(same_disk(home.path(), &home.path().join("Documents")));
        assert!(!same_disk(home.path(), Path::new(r"Q:\not there")));
    }
}
