//! Registers this program with a browser on Linux and Windows, for the current user only.
//!
//! All programs of fnq lie in one folder, in the browser or in the data folder, and find each other there.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::{EXTENSION_ID, data_dir};

const HOST_NAME: &str = "browser.fnq.host";
/// What the first previews have. The rest comes later.
const PROGRAMS: [&str; 2] = ["fnq-host", "fnq-book"];

/// A program without a window of its own must not open a black one.
#[cfg(windows)]
pub const NO_WINDOW: u32 = 0x0800_0000;

fn file_name(program: &str) -> String {
    format!("{program}{}", std::env::consts::EXE_SUFFIX)
}

fn not_there(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::NotFound
}

fn gone(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(e) if !not_there(&e) => Err(e),
        _ => Ok(()),
    }
}

pub fn install(profile: Option<PathBuf>) -> io::Result<()> {
    let bin = data_dir()?.join("bin");
    private_dir(&bin)?;
    let here = programs()?;
    if here.canonicalize()? != bin.canonicalize()? {
        for name in PROGRAMS {
            put(&here.join(file_name(name)), &bin.join(file_name(name)))?;
        }
    }
    let manifest = manifest_path(profile)?;
    fs::create_dir_all(manifest.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    fs::write(&manifest, manifest_text(&bin.join(file_name("fnq-host")))?)?;
    register(&manifest)?;
    println!("Installed. Restart the browser if it is open.");
    Ok(())
}

/// Renames into place, so a copy that is running keeps its own file.
fn put(built: &Path, path: &Path) -> io::Result<()> {
    let (fresh, old) = (path.with_extension("new"), path.with_extension("old"));
    fs::copy(built, &fresh).map_err(|e| io::Error::other(format!("{}: {e}", built.display())))?;
    // Windows lets nobody write over a program that is running, but its file may move aside.
    if cfg!(windows) {
        let _ = fs::remove_file(&old);
        gone(fs::rename(path, &old))?;
    }
    fs::rename(fresh, path)?;
    let _ = fs::remove_file(old);
    Ok(())
}

fn manifest_text(program: &Path) -> io::Result<String> {
    let text = json!({
        "name": HOST_NAME,
        "description": "fnq local data",
        "path": program,
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    });
    Ok(serde_json::to_string_pretty(&text)?)
}

/// Puts fnq's programs into the folder of the browser FnQ, before it is packed.
pub fn bundle(browser: &Path) -> io::Result<()> {
    let (here, folder) = (programs()?, browser.join("fnq"));
    fs::create_dir_all(&folder)?;
    for name in PROGRAMS {
        put(&here.join(file_name(name)), &folder.join(file_name(name)))?;
    }
    // The browser finds the program from here, wherever its folder lies.
    fs::write(folder.join(format!("{HOST_NAME}.json")), manifest_text(Path::new(&file_name("fnq-host")))?)
}

/// Where fnq's programs are: always next to this one.
pub fn programs() -> io::Result<PathBuf> {
    let program = std::env::current_exe()?;
    Ok(program.parent().ok_or(io::ErrorKind::NotFound)?.to_owned())
}

/// Leaves the data and its key in place.
pub fn uninstall(profile: Option<PathBuf>) -> io::Result<()> {
    unregister()?;
    gone(fs::remove_file(manifest_path(profile)?))?;
    let bin = data_dir()?.join("bin");
    for name in PROGRAMS {
        let path = bin.join(file_name(name));
        if cfg!(windows) && std::env::current_exe()? == path {
            // A program cannot remove itself there. The next installation clears this away.
            fs::rename(&path, path.with_extension("old"))?;
        } else {
            gone(fs::remove_file(path))?;
        }
    }
    println!("Removed. Your folders, board, books and passwords were kept.");
    Ok(())
}

pub fn book_path() -> io::Result<PathBuf> {
    Ok(programs()?.join(file_name("fnq-book")))
}

/// For nobody but the person. On Windows the folder it lies in has that rule already.
pub fn private_dir(dir: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.recursive(true).create(dir)
}

/* ---------- how the browser learns of it ---------- */

#[cfg(target_os = "linux")]
fn manifest_path(profile: Option<PathBuf>) -> io::Result<PathBuf> {
    let profile = match profile {
        Some(p) => std::path::absolute(p)?,
        None => crate::system::config_home()?.join("net.imput.helium"),
    };
    Ok(profile.join("NativeMessagingHosts").join(format!("{HOST_NAME}.json")))
}

#[cfg(target_os = "linux")]
fn register(_: &Path) -> io::Result<()> {
    Ok(())
}

#[cfg(target_os = "linux")]
fn unregister() -> io::Result<()> {
    Ok(())
}

/// Windows knows no place in a profile for it, only an entry in the registry that says where the file lies.
#[cfg(windows)]
fn manifest_path(_: Option<PathBuf>) -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin").join(format!("{HOST_NAME}.json")))
}

#[cfg(windows)]
fn registry(words: &[&std::ffi::OsStr]) -> io::Result<std::process::ExitStatus> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    // By its full path: a program of the same name elsewhere is not meant.
    let system = std::env::var_os("SystemRoot").ok_or_else(|| io::Error::other("no Windows folder"))?;
    let key = format!(r"HKCU\Software\Chromium\NativeMessagingHosts\{HOST_NAME}");
    let (verb, rest) = words.split_first().ok_or(io::ErrorKind::InvalidInput)?;
    Command::new(Path::new(&system).join(r"System32\reg.exe"))
        .arg(verb)
        .arg(key)
        .args(rest)
        .creation_flags(NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
}

#[cfg(windows)]
fn register(manifest: &Path) -> io::Result<()> {
    let status = registry(&["add".as_ref(), "/ve".as_ref(), "/t".as_ref(), "REG_SZ".as_ref(), "/d".as_ref(), manifest.as_os_str(), "/f".as_ref()])?;
    if status.success() { Ok(()) } else { Err(io::Error::other("the browser could not be told where fnq is")) }
}

#[cfg(windows)]
fn unregister() -> io::Result<()> {
    // It fails if there is no such entry, and then there is nothing to remove.
    registry(&["delete".as_ref(), "/f".as_ref()]).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn films_in_folders_lead_to_our_own_page() {
        assert_eq!(fnq_core::media::PAGE, format!("chrome-extension://{EXTENSION_ID}/media.html?id="));
    }

    #[test]
    fn a_program_gives_way_to_the_next_version() {
        let dir = tempfile::tempdir().unwrap();
        let (built, path) = (dir.path().join("built"), dir.path().join(file_name("fnq-host")));
        for version in ["one", "two"] {
            fs::write(&built, version).unwrap();
            put(&built, &path).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), version);
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2, "nothing else stays behind");
    }

    #[test]
    fn the_browser_gets_a_program_that_lies_beside() {
        let text: serde_json::Value = serde_json::from_str(&manifest_text(Path::new("fnq-host")).unwrap()).unwrap();
        assert_eq!(text["path"], "fnq-host");
        assert_eq!(text["allowed_origins"], json!([format!("chrome-extension://{EXTENSION_ID}/")]));
    }
}
