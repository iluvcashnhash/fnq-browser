//! Registers this program with a browser, for the current user only.

use std::fs::{self, DirBuilder};
use std::io;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::json;

use crate::{EXTENSION_ID, data_dir, home};

const HOST_NAME: &str = "browser.fnq.host";

pub fn install(profile: Option<PathBuf>) -> io::Result<()> {
    let bin_dir = data_dir()?.join("bin");
    private_dir(&bin_dir)?;
    let bin = bin_dir.join("fnq-host");
    let current = std::env::current_exe()?;
    if current != bin {
        // Rename into place, so a copy that is running keeps its own file.
        let fresh = bin_dir.join("fnq-host.new");
        fs::copy(&current, &fresh)?;
        fs::rename(fresh, &bin)?;
    }
    // Built next to this program.
    for path in [scanner_path()?, cleaner_path()?, book_path()?] {
        let built = current.with_file_name(path.file_name().ok_or(io::ErrorKind::InvalidInput)?);
        if built != path {
            let fresh = path.with_extension("new");
            fs::copy(&built, &fresh).map_err(|e| io::Error::other(format!("{}: {e}", built.display())))?;
            fs::rename(fresh, path)?;
        }
    }
    // Optional: a voice program that was built without its engine cannot speak, so it stays out.
    let voice = current.with_file_name("fnq-voice");
    if voice != voice_path()? && Command::new(&voice).arg("check").status().is_ok_and(|s| s.success()) {
        let fresh = bin_dir.join("fnq-voice.new");
        fs::copy(&voice, &fresh)?;
        fs::rename(fresh, voice_path()?)?;
    }
    let inside: [(PathBuf, &[u8]); 2] = [
        (helper_path()?, include_bytes!(concat!(env!("OUT_DIR"), "/fnq-mac"))),
        (heic_path()?, include_bytes!(concat!(env!("OUT_DIR"), "/fnq-heic"))),
    ];
    for (path, program) in inside {
        let fresh = path.with_extension("new");
        fs::write(&fresh, program)?;
        fs::set_permissions(&fresh, fs::Permissions::from_mode(0o700))?;
        fs::rename(fresh, path)?;
    }
    let manifest = manifest_path(profile)?;
    fs::create_dir_all(manifest.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    let text = json!({
        "name": HOST_NAME,
        "description": "fnq local data",
        "path": bin,
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    });
    fs::write(&manifest, serde_json::to_string_pretty(&text)?)?;
    println!("Installed. Restart the browser if it is open.");
    Ok(())
}

/// Leaves the data and its key in place.
pub fn uninstall(profile: Option<PathBuf>) -> io::Result<()> {
    for path in [manifest_path(profile)?, data_dir()?.join("bin/fnq-host"), helper_path()?, scanner_path()?, cleaner_path()?, heic_path()?, book_path()?, voice_path()?] {
        match fs::remove_file(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    println!("Removed. Your folders, board, books, passwords, quarantine and voices were kept.");
    Ok(())
}

pub fn helper_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-mac"))
}

pub fn scanner_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-scan"))
}

/// Cleans files on their way to a site.
pub fn cleaner_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-clean"))
}

/// Turns HEIC photos into JPEG.
pub fn heic_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-heic"))
}

pub fn book_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-book"))
}

pub fn voice_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-voice"))
}

pub fn private_dir(dir: &Path) -> io::Result<()> {
    DirBuilder::new().recursive(true).mode(0o700).create(dir)
}

fn manifest_path(profile: Option<PathBuf>) -> io::Result<PathBuf> {
    let profile = match profile {
        Some(p) => std::path::absolute(p)?,
        None => home()?.join("Library/Application Support/net.imput.helium"),
    };
    Ok(profile.join("NativeMessagingHosts").join(format!("{HOST_NAME}.json")))
}
