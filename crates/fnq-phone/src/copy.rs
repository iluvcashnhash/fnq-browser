//! Taking data from a backup.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;

use fnq_core::backup::{complete, open, put_part, when};
use fnq_core::Error;
use fnq_core::store::Store;

use crate::{Failure, fail};

/// A backup that lies in a folder.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "bindings", derive(uniffi::Record))]
pub struct Copy {
    pub name: String,
    /// In milliseconds.
    pub made: i64,
    /// Which fnq has made it.
    pub source: String,
}

/// What came out of a backup.
#[cfg_attr(feature = "bindings", derive(uniffi::Record))]
pub struct Taken {
    /// The key that opens the data. The app keeps it like the one of [`crate::new_key`].
    pub key: Vec<u8>,
    /// How much of what is inside, as JSON.
    pub summary: String,
}

/// The same codes as on a computer.
fn trouble(e: io::Error) -> Failure {
    let code = match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => "backup_full",
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => "backup_denied",
        ErrorKind::NotFound => "backup_missing",
        _ => "backup_failed",
    };
    fail(code, e)
}

fn broken(e: Error) -> Failure {
    match e {
        Error::Decrypt | Error::NotFound => fail("backup_broken", e),
        Error::Desktop(_) => fail("backup_failed", e),
        e => e.into(),
    }
}

/// The backups that lie in a folder, the latest first.
#[cfg_attr(feature = "bindings", uniffi::export)]
pub fn copies(dir: String) -> Result<Vec<Copy>, Failure> {
    let mut all = Vec::new();
    for thing in fs::read_dir(dir).map_err(trouble)? {
        let thing = thing.map_err(trouble)?;
        // A name that is no text is none of ours.
        let Ok(name) = thing.file_name().into_string() else { continue };
        let Some((made, source)) = when(&name) else { continue };
        if thing.path().is_file() {
            all.push(Copy { made, source: source.into(), name });
        }
    }
    all.sort_by(|a, b| b.made.cmp(&a.made).then_with(|| a.name.cmp(&b.name)));
    Ok(all)
}

/// Opens the backup `snapshot`, whose parts lie in the folder `parts`, into the empty folder `into`. Every part is
/// checked. The app moves the folder into the place of its data afterwards. If anything is wrong, `into` is left empty.
#[cfg_attr(feature = "bindings", uniffi::export)]
pub fn take_copy(snapshot: String, parts: String, code: String, into: String) -> Result<Taken, Failure> {
    let into = Path::new(&into);
    fs::create_dir_all(into).map_err(trouble)?;
    if fs::read_dir(into).map_err(trouble)?.next().is_some() {
        return Err(fail("not_empty", "the folder for the data has something in it"));
    }
    let taken = take(Path::new(&snapshot), Path::new(&parts), &code, into);
    if taken.is_err() {
        empty(into);
    }
    taken
}

fn take(snapshot: &Path, parts: &Path, code: &str, into: &Path) -> Result<Taken, Failure> {
    fs::metadata(snapshot).map_err(trouble)?;
    let opened = open(snapshot, code, into).map_err(broken)?;
    let arriving = into.join("arriving");
    for part in &opened.head.parts {
        let from = parts.join(&part.name);
        match fs::metadata(&from) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Err(fail("backup_incomplete", format!("{} is missing", part.name))),
            // Before a gigabyte is copied for nothing.
            Ok(meta) if meta.len() != part.size => return Err(fail("backup_broken", format!("{} has another size", part.name))),
            _ => {}
        }
        fs::copy(&from, &arriving).map_err(trouble)?;
        put_part(&opened, part, &arriving).map_err(broken)?;
    }
    complete(&opened).map_err(|_| fail("backup_incomplete", "parts of the backup are missing"))?;
    // If this phone gets paired with the computer that made it, their first exchange also knows what was removed since.
    fnq_meet::took_copy(&Store::open(&into.join("data.fnq"), opened.key.clone())?)?;
    Ok(Taken { key: opened.key.to_vec(), summary: opened.summary.to_string() })
}

/// The folder was empty before, so all of this came from the backup.
fn empty(dir: &Path) {
    for thing in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = thing.path();
        let _ = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
    }
}
