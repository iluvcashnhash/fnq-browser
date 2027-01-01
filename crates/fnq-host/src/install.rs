//! Registers this program with a browser, for the current user only.

use std::fs::{self, DirBuilder};
use std::io;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::json;
use sha2::{Digest, Sha256};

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
    for name in ["fnq-scan", "fnq-clean", "fnq-book", "fnq-media", "fnq-russian"] {
        let (built, path) = (current.with_file_name(name), bin_dir.join(name));
        if built != path {
            let fresh = path.with_extension("new");
            fs::copy(&built, &fresh).map_err(|e| io::Error::other(format!("{}: {e}", built.display())))?;
            fs::rename(fresh, path)?;
        }
    }
    // Optional: a voice program that was built without its engine cannot speak, so it stays out.
    let voice = current.with_file_name("fnq-voice");
    let path = bin_dir.join("fnq-voice");
    if voice != path && Command::new(&voice).arg("check").status().is_ok_and(|s| s.success()) {
        let fresh = bin_dir.join("fnq-voice.new");
        fs::copy(&voice, &fresh)?;
        fs::rename(fresh, path)?;
    }
    put_inside(&bin_dir, 0o700)?;
    put_calendar(&calendar_path()?)?;
    put_icloud(&icloud_path()?)?;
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

/// Writes the small programs that this one carries.
fn put_inside(dir: &Path, mode: u32) -> io::Result<()> {
    let inside: [(&str, &[u8]); 4] = [
        ("fnq-mac", include_bytes!(concat!(env!("OUT_DIR"), "/fnq-mac"))),
        ("fnq-heic", include_bytes!(concat!(env!("OUT_DIR"), "/fnq-heic"))),
        ("fnq-translate", include_bytes!(concat!(env!("OUT_DIR"), "/fnq-translate"))),
        ("fnq-apple", include_bytes!(concat!(env!("OUT_DIR"), "/fnq-apple"))),
    ];
    for (name, program) in inside {
        let fresh = dir.join(name).with_extension("new");
        fs::write(&fresh, program)?;
        fs::set_permissions(&fresh, fs::Permissions::from_mode(mode))?;
        fs::rename(fresh, dir.join(name))?;
    }
    Ok(())
}

/// Puts fnq's programs into the browser FnQ, before the app is signed.
pub fn bundle(app: &Path) -> io::Result<()> {
    let programs = app.join("Contents/Helpers");
    let resources = app.join("Contents/Resources/fnq");
    fs::create_dir_all(&programs)?;
    fs::create_dir_all(&resources)?;
    let current = std::env::current_exe()?;
    for name in ["fnq-host", "fnq-scan", "fnq-clean", "fnq-book", "fnq-media", "fnq-russian", "fnq-voice"] {
        let built = current.with_file_name(name);
        fs::copy(&built, programs.join(name)).map_err(|e| io::Error::other(format!("{}: {e}", built.display())))?;
    }
    // The one for VPN is built apart. The programs for tests come without it.
    let tunnel = current.with_file_name("fnq-tunnel");
    if tunnel.exists() {
        fs::copy(&tunnel, programs.join("fnq-tunnel"))?;
    }
    put_inside(&programs, 0o755)?;
    // The browser finds the program from here, wherever the app lies.
    let text = json!({
        "name": HOST_NAME,
        "description": "fnq local data",
        "path": "../../Helpers/fnq-host",
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    });
    fs::write(resources.join(format!("{HOST_NAME}.json")), serde_json::to_string_pretty(&text)?)
}

/// This program's own folder, if it lies inside the browser FnQ.
fn inside_app(program: &Path) -> Option<&Path> {
    let folder = program.parent()?;
    let app = folder.ancestors().nth(2)?;
    (folder.ends_with("Contents/Helpers") && app.extension().is_some_and(|e| e == "app")).then_some(folder)
}

/// Where fnq's programs are: next to this one inside FnQ, or in the data folder with any other browser.
pub fn programs() -> io::Result<PathBuf> {
    match inside_app(&std::env::current_exe()?) {
        Some(folder) => Ok(folder.to_owned()),
        None => Ok(data_dir()?.join("bin")),
    }
}

/// macOS ties the owner's permissions to these two, so they stay in the data folder and outlive a new version of FnQ.
pub fn put_permitted() -> io::Result<()> {
    if inside_app(&std::env::current_exe()?).is_none() {
        return Ok(());
    }
    private_dir(&data_dir()?.join("bin"))?;
    put_calendar(&calendar_path()?)?;
    put_icloud(&icloud_path()?)
}

/// Leaves the data and its key in place.
pub fn uninstall(profile: Option<PathBuf>) -> io::Result<()> {
    for path in [manifest_path(profile)?, data_dir()?.join("bin/fnq-host"), helper_path()?, scanner_path()?, cleaner_path()?, heic_path()?, translate_path()?, book_path()?, media_path()?, apple_path()?, voice_path()?, russian_path()?, icloud_path()?, icloud_path()?.with_extension("build")] {
        match fs::remove_file(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    match fs::remove_dir_all(calendar_path()?) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    println!("Removed. Your folders, board, books, passwords, quarantine and voices were kept.");
    Ok(())
}

fn sum_of(sources: &[&[u8]]) -> String {
    let mut sum = Sha256::new();
    sources.iter().for_each(|bytes| sum.update(bytes));
    sum.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// As with the calendar below, the same program is never written anew, or macOS would ask about iCloud Drive again.
pub fn put_icloud(program: &Path) -> io::Result<()> {
    let sum = sum_of(&[include_bytes!("../mac/icloud.swift"), std::env::consts::ARCH.as_bytes()]);
    let build = program.with_extension("build");
    if program.exists() && fs::read_to_string(&build).is_ok_and(|old| old == sum) {
        return Ok(());
    }
    let fresh = program.with_extension("new");
    fs::write(&fresh, include_bytes!(concat!(env!("OUT_DIR"), "/fnq-icloud")))?;
    fs::set_permissions(&fresh, fs::Permissions::from_mode(0o700))?;
    fs::rename(fresh, program)?;
    fs::write(build, sum)
}

/// macOS ties the owner's permission to this very program. So the same one is never written anew, or it would ask again.
/// What counts is the source, because another compiler makes another program of it.
fn put_calendar(app: &Path) -> io::Result<()> {
    let parts: [(&str, &[u8]); 3] = [
        ("MacOS/fnq-calendar", include_bytes!(concat!(env!("OUT_DIR"), "/fnq-calendar"))),
        ("Info.plist", include_bytes!("../mac/calendar/Info.plist")),
        ("Resources/ru.lproj/InfoPlist.strings", include_bytes!("../mac/calendar/ru.strings")),
    ];
    let sources: [&[u8]; 6] = [
        include_bytes!("../mac/calendar/events.swift"),
        include_bytes!("../mac/calendar/guest.swift"),
        include_bytes!("../mac/calendar/main.swift"),
        parts[1].1,
        parts[2].1,
        std::env::consts::ARCH.as_bytes(),
    ];
    let sum = sum_of(&sources);
    if fs::read_to_string(app.join("Contents/Resources/build")).is_ok_and(|old| old == sum) {
        return Ok(());
    }
    let fresh = app.with_extension("new");
    let _ = fs::remove_dir_all(&fresh);
    for (name, bytes) in parts.into_iter().chain([("Resources/build", sum.as_bytes())]) {
        let path = fresh.join("Contents").join(name);
        fs::create_dir_all(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
        fs::write(&path, bytes)?;
    }
    fs::set_permissions(fresh.join("Contents/MacOS/fnq-calendar"), fs::Permissions::from_mode(0o700))?;
    let signed = Command::new("/usr/bin/codesign").args(["--force", "--sign", "-"]).arg(&fresh).output()?;
    if !signed.status.success() {
        return Err(io::Error::other(String::from_utf8_lossy(&signed.stderr).trim().to_owned()));
    }
    let old = app.with_extension("old");
    let _ = fs::remove_dir_all(&old);
    match fs::rename(app, &old) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    fs::rename(fresh, app)?;
    let _ = fs::remove_dir_all(old);
    Ok(())
}

/// Reads and changes the calendars of the Mac.
pub fn calendar_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq Calendar.app"))
}

/// Carries backups to iCloud Drive.
pub fn icloud_path() -> io::Result<PathBuf> {
    Ok(data_dir()?.join("bin/fnq-icloud"))
}

pub fn helper_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-mac"))
}

pub fn scanner_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-scan"))
}

/// Cleans files on their way to a site.
pub fn cleaner_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-clean"))
}

/// Turns HEIC photos into JPEG.
pub fn heic_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-heic"))
}

/// Translates with the languages of macOS.
pub fn translate_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-translate"))
}

pub fn book_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-book"))
}

/// Takes films and sounds apart.
pub fn media_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-media"))
}

/// Reads photos and films with the decoders of macOS.
pub fn apple_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-apple"))
}

pub fn russian_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-russian"))
}

pub fn voice_path() -> io::Result<PathBuf> {
    Ok(programs()?.join("fnq-voice"))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_its_programs_inside_the_browser_only() {
        let inside = |path: &str| inside_app(Path::new(path)).map(|p| p.display().to_string());
        assert_eq!(inside("/Applications/FnQ.app/Contents/Helpers/fnq-host").unwrap(), "/Applications/FnQ.app/Contents/Helpers");
        assert!(inside("/x/fnq/bin/fnq-host").is_none());
        assert!(inside("/x/Contents/Helpers/fnq-host").is_none());
        assert!(inside("/Applications/FnQ.app/Contents/MacOS/fnq-host").is_none());
    }

    #[test]
    fn films_in_folders_lead_to_our_own_page() {
        assert_eq!(fnq_core::media::PAGE, format!("chrome-extension://{EXTENSION_ID}/media.html?id="));
    }

    #[test]
    fn the_calendar_app_is_written_once_and_signed() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("fnq Calendar.app");
        put_calendar(&app).unwrap();
        let program = app.join("Contents/MacOS/fnq-calendar");
        let made = fs::metadata(&program).unwrap().modified().unwrap();
        assert!(Command::new("/usr/bin/codesign").args(["--verify", "--strict"]).arg(&app).status().unwrap().success());
        put_calendar(&app).unwrap();
        assert_eq!(fs::metadata(&program).unwrap().modified().unwrap(), made);
        fs::write(app.join("Contents/Resources/build"), "older").unwrap();
        put_calendar(&app).unwrap();
        assert_ne!(fs::metadata(&program).unwrap().modified().unwrap(), made);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        // This test is not the fnq-host beside it. So it gets a call, and no word after that.
        let socket = dir.path().join("s");
        let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        let mut child = Command::new(program).arg(&socket).spawn().unwrap();
        let (mut line, _) = listener.accept().unwrap();
        line.set_read_timeout(Some(std::time::Duration::from_secs(20))).unwrap();
        let _ = io::Write::write_all(&mut line, b"{\"id\":1,\"request\":{\"op\":\"mac_calendars\"}}\n");
        let mut said = Vec::new();
        let end = io::Read::read_to_end(&mut line, &mut said);
        let _ = child.kill();
        assert_eq!(child.wait().unwrap().code(), Some(1), "{end:?}");
        assert!(said.is_empty());
    }

    #[test]
    fn the_calendar_app_finds_the_right_words() {
        let dir = tempfile::tempdir().unwrap();
        let check = dir.path().join("check");
        let built = Command::new("swiftc")
            .args(["-parse-as-library", "mac/calendar/events.swift", "mac/calendar/guest.swift", "mac/calendar/check.swift", "-o"])
            .arg(&check)
            .status()
            .unwrap();
        assert!(built.success());
        for zone in ["Europe/Berlin", "America/New_York", "Pacific/Kiritimati"] {
            let out = Command::new(&check).env("TZ", zone).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "ok", "{zone}");
        }
    }
}
