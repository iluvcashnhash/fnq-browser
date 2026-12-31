#![cfg(target_os = "macos")]
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use fnq_core::Error;
use fnq_core::quarantine::{erase, isolate, list, restore};
use fnq_core::store::Store;
use zeroize::Zeroizing;

fn store(dir: &Path) -> Store {
    Store::open(&dir.join("d.fnq"), Zeroizing::new([7; 32])).unwrap()
}

#[test]
fn a_file_cannot_be_opened_and_comes_back_the_same() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q, file) = (store(tmp.path()), tmp.path().join("q"), tmp.path().join("run me.sh"));
    fs::write(&file, "bytes").unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    let item = isolate(&s, &q, &file, "RULE", "run me.sh", 5).unwrap();
    assert!(!file.exists());
    assert_eq!(fs::read(q.join(&item.id)).unwrap_err().kind(), std::io::ErrorKind::PermissionDenied);
    assert_eq!(list(&s, &q).unwrap(), [item.clone()]);

    fs::write(&file, "another file took the name").unwrap();
    let back = restore(&s, &q, &item.id).unwrap();
    assert_eq!(back, tmp.path().join("run me 2.sh"));
    assert_eq!(fs::read(&back).unwrap(), b"bytes");
    assert_eq!(fs::metadata(&back).unwrap().permissions().mode() & 0o777, 0o755);
    assert_eq!(fs::read(&file).unwrap(), b"another file took the name");
    assert!(list(&s, &q).unwrap().is_empty());
}

#[test]
fn app_bundles_move_as_a_whole() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q, app) = (store(tmp.path()), tmp.path().join("q"), tmp.path().join("Bad.app"));
    fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
    fs::write(app.join("Contents/MacOS/Bad"), "x").unwrap();
    let item = isolate(&s, &q, &app, "RULE", "", 5).unwrap();
    assert!(fs::read_dir(q.join(&item.id)).is_err() && !app.exists());
    assert_eq!(restore(&s, &q, &item.id).unwrap(), app);
    assert_eq!(fs::read(app.join("Contents/MacOS/Bad")).unwrap(), b"x");

    let item = isolate(&s, &q, &app, "RULE", "", 6).unwrap();
    erase(&s, &q, &item.id).unwrap();
    assert!(!q.join(&item.id).exists() && !app.exists());
    assert!(matches!(restore(&s, &q, &item.id), Err(Error::NotFound)));
}

#[test]
fn a_read_only_app_moves_and_comes_back_read_only() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q, app) = (store(tmp.path()), tmp.path().join("q"), tmp.path().join("Bad.app"));
    fs::create_dir(&app).unwrap();
    fs::write(app.join("Bad"), "x").unwrap();
    let read_only = || fs::set_permissions(&app, fs::Permissions::from_mode(0o555)).unwrap();
    let mode = || fs::metadata(&app).unwrap().permissions().mode() & 0o777;
    read_only();
    let item = isolate(&s, &q, &app, "R", "", 1).unwrap();
    assert!(!app.exists());
    restore(&s, &q, &item.id).unwrap();
    assert_eq!(mode(), 0o555);

    // A move that fails leaves the app as it was.
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o555)).unwrap();
    let failed = isolate(&s, &q, &app, "R", "", 2);
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o755)).unwrap();
    assert!(failed.is_err());
    assert_eq!(mode(), 0o555);
    fs::set_permissions(&app, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn links_and_missing_files_are_refused_and_leave_no_trace() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q) = (store(tmp.path()), tmp.path().join("q"));
    fs::write(tmp.path().join("real"), "x").unwrap();
    std::os::unix::fs::symlink(tmp.path().join("real"), tmp.path().join("link")).unwrap();
    assert!(isolate(&s, &q, &tmp.path().join("link"), "R", "", 1).is_err());
    assert!(matches!(isolate(&s, &q, &tmp.path().join("none"), "R", "", 1), Err(Error::NotFound)));
    assert!(tmp.path().join("real").exists() && s.quarantined().unwrap().is_empty());
}

#[test]
fn stubborn_folders_can_be_erased() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q, app) = (store(tmp.path()), tmp.path().join("q"), tmp.path().join("Bad.app"));
    let outside = tmp.path().join("outside");
    fs::write(&outside, "mine").unwrap();
    fs::set_permissions(&outside, fs::Permissions::from_mode(0o444)).unwrap();
    fs::create_dir_all(app.join("a/b")).unwrap();
    fs::write(app.join("a/b/locked"), "x").unwrap();
    std::os::unix::fs::symlink(&outside, app.join("a/link")).unwrap();
    assert!(std::process::Command::new("chflags").arg("uchg").arg(app.join("a/b/locked")).status().unwrap().success());
    fs::set_permissions(app.join("a/b"), fs::Permissions::from_mode(0)).unwrap();
    fs::set_permissions(app.join("a"), fs::Permissions::from_mode(0o555)).unwrap();
    let item = isolate(&s, &q, &app, "R", "", 1).unwrap();
    erase(&s, &q, &item.id).unwrap();
    assert!(!q.join(&item.id).exists() && list(&s, &q).unwrap().is_empty());
    assert_eq!(fs::read(&outside).unwrap(), b"mine");
    assert_eq!(fs::metadata(&outside).unwrap().permissions().mode() & 0o777, 0o444);
}

#[test]
fn the_longest_name_can_come_back_beside_another_file() {
    let tmp = tempfile::tempdir().unwrap();
    let (s, q) = (store(tmp.path()), tmp.path().join("q"));
    let file = tmp.path().join(format!("{}.pkg", "ж".repeat(125)));
    fs::write(&file, "bad").unwrap();
    let item = isolate(&s, &q, &file, "R", "", 1).unwrap();
    fs::write(&file, "other").unwrap();
    let back = restore(&s, &q, &item.id).unwrap();
    assert!(back != file && back.to_string_lossy().ends_with(" 2.pkg"));
    assert_eq!((fs::read(&back).unwrap(), fs::read(&file).unwrap()), (b"bad".to_vec(), b"other".to_vec()));
}
