//! Keeps harmful files where nothing can open them, and can bring them back.

use std::fs::{self, DirBuilder, Permissions};
use std::io;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::store::{Record, Store};
use crate::{Error, Result, new_id};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Quarantined {
    pub id: String,
    pub name: String,
    /// Where it came from, and where it goes back to.
    pub from: PathBuf,
    pub rule: String,
    /// The harmful file inside an archive or folder.
    pub inside: String,
    pub when: i64,
    mode: u32,
}

fn desktop(e: io::Error) -> Error {
    match e.kind() {
        io::ErrorKind::NotFound => Error::NotFound,
        _ => Error::Desktop(e.to_string()),
    }
}

/// Moves a file or an app bundle into `dir`.
pub fn isolate(store: &Store, dir: &Path, from: &Path, rule: &str, inside: &str, now: i64) -> Result<Quarantined> {
    let meta = fs::symlink_metadata(from).map_err(desktop)?;
    if !meta.is_file() && !meta.is_dir() {
        return Err(Error::Invalid("not a file or folder"));
    }
    DirBuilder::new().recursive(true).mode(0o700).create(dir).map_err(desktop)?;
    let item = Quarantined {
        id: new_id()?,
        name: from.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        from: from.into(),
        rule: rule.into(),
        inside: inside.into(),
        when: now,
        mode: meta.permissions().mode(),
    };
    // Recorded first: a crash in between must not leave a file that nobody can trace.
    store.put(&item.id, &Record::Quarantined(item.clone()))?;
    let to = dir.join(&item.id);
    let unlocked = if meta.is_dir() { unlock(from, item.mode) } else { None };
    if let Err(e) = move_to(from, &to, meta.is_dir()) {
        if let Some(folder) = unlocked {
            let _ = folder.set_permissions(Permissions::from_mode(item.mode));
        }
        store.delete(&item.id)?;
        return Err(e);
    }
    // Swapped for a link just before the move: changing it would change what it leads to.
    if fs::symlink_metadata(&to).map_err(desktop)?.is_symlink() {
        rename(&to, from)?;
        store.delete(&item.id)?;
        return Err(Error::Invalid("not a file or folder"));
    }
    // Without any permission, not even its owner can open or run it.
    fs::set_permissions(&to, Permissions::from_mode(0)).map_err(desktop)?;
    Ok(item)
}

/// macOS moves a folder only while it can be written to. Returns the folder if that had to change.
/// Without the right to do so nothing changes, and the move then says what is wrong.
fn unlock(path: &Path, mode: u32) -> Option<fs::File> {
    use rustix::fs::{Mode, OFlags, open};
    if mode & 0o200 != 0 {
        return None;
    }
    // Opened without following a link, so that nothing outside can be changed instead.
    let folder = open(path, OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC, Mode::empty()).ok()?;
    let folder = fs::File::from(folder);
    folder.set_permissions(Permissions::from_mode(mode | 0o200)).ok()?;
    Some(folder)
}

/// What is in quarantine now, newest first.
pub fn list(store: &Store, dir: &Path) -> Result<Vec<Quarantined>> {
    let mut items = store.quarantined()?;
    items.retain(|q| fs::symlink_metadata(dir.join(&q.id)).is_ok());
    items.sort_by_key(|q| std::cmp::Reverse(q.when));
    Ok(items)
}

/// Puts the file back with its permissions. Never replaces another file.
pub fn restore(store: &Store, dir: &Path, id: &str) -> Result<PathBuf> {
    let item = get(store, id)?;
    let kept = dir.join(&item.id);
    let is_dir = fs::symlink_metadata(&kept).map_err(desktop)?.is_dir();
    let parent = item.from.parent().ok_or(Error::NotFound)?;
    fs::create_dir_all(parent).map_err(desktop)?;
    // macOS moves a folder only while it can be written to.
    fs::set_permissions(&kept, Permissions::from_mode(0o700)).map_err(desktop)?;
    let moved = free_names(&item.name).map(|name| parent.join(name)).find_map(|to| match move_to(&kept, &to, is_dir) {
        Err(Error::NameTaken) => None,
        other => Some(other.map(|()| to)),
    });
    let to = match moved.unwrap_or(Err(Error::NameTaken)) {
        Ok(to) => to,
        Err(e) => {
            fs::set_permissions(&kept, Permissions::from_mode(0)).map_err(desktop)?;
            return Err(e);
        }
    };
    fs::set_permissions(&to, Permissions::from_mode(item.mode)).map_err(desktop)?;
    store.delete(id)?;
    Ok(to)
}

/// Deletes the file for good.
pub fn erase(store: &Store, dir: &Path, id: &str) -> Result<()> {
    let item = get(store, id)?;
    let kept = dir.join(&item.id);
    if fs::symlink_metadata(&kept).map_err(desktop)?.is_dir() {
        fs::set_permissions(&kept, Permissions::from_mode(0o700)).map_err(desktop)?;
        if let Err(e) = fs::remove_dir_all(&kept) {
            // Locked files and folders without write access. `-P` keeps to this folder.
            // Folders open first, because flags inside closed ones cannot be reached.
            for change in ["u+rwX", "-N"] {
                tool("/bin/chmod", &["-R", "-P", change], &kept);
            }
            tool("/usr/bin/chflags", &["-R", "-P", "nouchg,nouappnd"], &kept);
            tool("/bin/chmod", &["-R", "-P", "u+rwX"], &kept);
            if fs::remove_dir_all(&kept).is_err() {
                fs::set_permissions(&kept, Permissions::from_mode(0)).map_err(desktop)?;
                return Err(desktop(e));
            }
        }
    } else {
        fs::remove_file(&kept).map_err(desktop)?;
    }
    store.delete(id)
}

fn get(store: &Store, id: &str) -> Result<Quarantined> {
    match store.get(id)? {
        Record::Quarantined(item) => Ok(item),
        _ => Err(Error::NotFound),
    }
}

fn tool(program: &str, args: &[&str], path: &Path) {
    let _ = Command::new(program).args(args).arg(path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// Moves without ever replacing what is at `to`.
fn move_to(from: &Path, to: &Path, is_dir: bool) -> Result<()> {
    match rename(from, to) {
        Err(Error::OtherDisk) if !is_dir => {
            // Copied under a temporary name, so that a half-written file never looks finished.
            let part = to.with_file_name(format!(".fnq-{}", new_id()?));
            let copied = fs::copy(from, &part).and_then(|_| fs::File::open(&part)?.sync_all()).map_err(desktop);
            let done = copied.and_then(|()| rename(&part, to));
            if done.is_err() {
                let _ = fs::remove_file(&part); // the original is still in place
                return done;
            }
            fs::remove_file(from).map_err(desktop)
        }
        other => other,
    }
}

fn rename(from: &Path, to: &Path) -> Result<()> {
    use rustix::fs::{CWD, RenameFlags, renameat_with};
    use rustix::io::Errno;
    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE).map_err(|e| match e {
        Errno::EXIST => Error::NameTaken,
        Errno::XDEV => Error::OtherDisk,
        e => desktop(e.into()),
    })
}

/// The name itself, then `name 2.ext`, `name 3.ext` and so on.
pub(crate) fn free_names(name: &str) -> impl Iterator<Item = String> {
    const LONGEST: usize = 255; // bytes, on Apple's file systems
    let (stem, ending) = match name.rsplit_once('.') {
        Some((stem, ending)) if !stem.is_empty() && ending.len() < 20 => (stem, format!(".{ending}")),
        _ => (name, String::new()),
    };
    std::iter::once(name.to_owned()).chain((2..1000).map(move |n| {
        let end = format!(" {n}{ending}");
        let mut stem = stem.to_owned();
        while stem.len() + end.len() > LONGEST {
            stem.pop();
        }
        stem + &end
    }))
}
