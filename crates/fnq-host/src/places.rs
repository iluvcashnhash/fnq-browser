//! Where backups can lie: a folder, and iCloud Drive. Google Drive has a file of its own.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::UNIX_EPOCH;

use fnq_core::backup::{is_part, when};

use crate::Failure;
use crate::install::icloud_path;

/// The folder that fnq makes inside the chosen one.
pub const FOLDER: &str = "fnq Backups";

#[derive(Debug, Clone, PartialEq)]
pub struct Thing {
    pub name: String,
    /// Unknown for a file that iCloud has taken off this Mac.
    pub size: Option<u64>,
    /// When it was written, in milliseconds.
    pub written: i64,
}

/// A place holds files under flat names. A file is there under its name only when it is whole.
pub trait Place {
    fn list(&self) -> Result<Vec<Thing>, Failure>;
    /// Writes a file and makes sure that the same bytes have arrived.
    fn put(&self, name: &str, from: &Path) -> Result<(), Failure>;
    fn read(&self, name: &str, from: u64, length: usize) -> Result<Vec<u8>, Failure>;
    fn get(&self, name: &str, to: &Path) -> Result<(), Failure>;
    fn remove(&self, name: &str) -> Result<(), Failure>;
}

pub fn fail(code: &'static str, message: impl ToString) -> Failure {
    Failure { code, message: message.to_string() }
}

pub fn trouble(e: io::Error) -> Failure {
    let code = match e.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded | io::ErrorKind::FileTooLarge => "backup_full",
        io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => "backup_denied",
        io::ErrorKind::NotFound => "backup_missing",
        _ => "backup_failed",
    };
    fail(code, e)
}

/// Only what fnq has written there itself counts.
pub fn ours(name: &str) -> bool {
    is_part(name) || when(name).is_some()
}

fn altered() -> Failure {
    fail("backup_altered", "what was written does not read the same")
}

/// Compares two streams to their end.
fn same(mut a: impl Read, mut b: impl Read) -> io::Result<bool> {
    let (mut left, mut right) = (vec![0; 1 << 18], Vec::new());
    loop {
        let n = a.read(&mut left)?;
        right.clear();
        if n == 0 {
            return Ok(b.read(&mut [0])? == 0);
        }
        (&mut b).take(n as u64).read_to_end(&mut right)?;
        if left[..n] != right {
            return Ok(false);
        }
    }
}

/* ---------- a folder ---------- */

pub struct Folder {
    /// The one that was chosen. It must be there: a disk that is not connected is not made up.
    chosen: PathBuf,
    dir: PathBuf,
}

impl Folder {
    pub fn new(chosen: &Path) -> Self {
        // Somebody may choose the folder that fnq has made.
        let dir = if chosen.file_name().is_some_and(|n| n == FOLDER) { chosen.into() } else { chosen.join(FOLDER) };
        Folder { chosen: chosen.into(), dir }
    }
}

impl Place for Folder {
    fn list(&self) -> Result<Vec<Thing>, Failure> {
        fs::read_dir(&self.chosen).map_err(trouble)?;
        let all = match fs::read_dir(&self.dir) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            other => other.map_err(trouble)?,
        };
        let mut out = Vec::new();
        for entry in all {
            let entry = entry.map_err(trouble)?;
            let Some(name) = entry.file_name().to_str().filter(|n| ours(n)).map(str::to_owned) else { continue };
            let meta = entry.metadata().map_err(trouble)?;
            let written = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
            out.push(Thing { name, size: Some(meta.len()), written });
        }
        Ok(out)
    }

    fn put(&self, name: &str, from: &Path) -> Result<(), Failure> {
        fs::read_dir(&self.chosen).map_err(trouble)?;
        fs::create_dir_all(&self.dir).map_err(trouble)?;
        let fresh = self.dir.join(format!("{name}.tmp"));
        let work = || -> Result<(), Failure> {
            // Not `fs::copy`: it would also bring the old time along, and the age of a part counts.
            let mut out = File::create(&fresh).map_err(trouble)?;
            io::copy(&mut File::open(from).map_err(trouble)?, &mut out).map_err(trouble)?;
            out.sync_all().map_err(trouble)?;
            let same = same(File::open(from).map_err(trouble)?, File::open(&fresh).map_err(trouble)?).map_err(trouble)?;
            if same { fs::rename(&fresh, self.dir.join(name)).map_err(trouble) } else { Err(altered()) }
        };
        work().inspect_err(|_| drop(fs::remove_file(&fresh)))
    }

    fn read(&self, name: &str, from: u64, length: usize) -> Result<Vec<u8>, Failure> {
        let mut file = File::open(self.dir.join(name)).map_err(trouble)?;
        file.seek(SeekFrom::Start(from)).map_err(trouble)?;
        let mut out = Vec::new();
        file.take(length as u64).read_to_end(&mut out).map_err(trouble)?;
        Ok(out)
    }

    fn get(&self, name: &str, to: &Path) -> Result<(), Failure> {
        let mut out = File::create(to).map_err(trouble)?;
        io::copy(&mut File::open(self.dir.join(name)).map_err(trouble)?, &mut out).map(drop).map_err(trouble)
    }

    fn remove(&self, name: &str) -> Result<(), Failure> {
        fs::remove_file(self.dir.join(name)).map_err(trouble)
    }
}

/* ---------- iCloud Drive ---------- */

/// Works through a small program of its own, see `mac/icloud.swift`.
pub struct Icloud {
    program: PathBuf,
    home: PathBuf,
}

impl Icloud {
    pub fn new() -> Result<Self, Failure> {
        Ok(Icloud { program: icloud_path().map_err(trouble)?, home: home()? })
    }

    #[cfg(test)]
    pub fn at(program: &Path, home: &Path) -> Self {
        Icloud { program: program.into(), home: home.into() }
    }

    fn start(&self, words: &[&str], input: Stdio) -> Result<Child, Failure> {
        Command::new(&self.program)
            .args(words)
            .env_clear()
            .env("HOME", &self.home)
            .stdin(input)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(trouble)
    }

    fn end(child: Child) -> Result<Vec<u8>, Failure> {
        let out = child.wait_with_output().map_err(trouble)?;
        let code = match out.status.code() {
            Some(0) => return Ok(out.stdout),
            Some(3) => "backup_icloud_denied",
            Some(4) => "backup_icloud_off",
            Some(5) => "backup_missing",
            Some(6) => "backup_full",
            _ => "backup_failed",
        };
        Err(fail(code, String::from_utf8_lossy(&out.stderr).trim()))
    }
}

impl Place for Icloud {
    fn list(&self) -> Result<Vec<Thing>, Failure> {
        let text = Self::end(self.start(&["list"], Stdio::null())?)?;
        let row = |line: &str| {
            let mut words = line.splitn(3, '\t');
            let (size, written, name) = (words.next()?.parse::<i64>().ok()?, words.next()?.parse().ok()?, words.next()?);
            ours(name).then(|| Thing { name: name.into(), size: u64::try_from(size).ok(), written })
        };
        Ok(String::from_utf8_lossy(&text).lines().filter_map(row).collect())
    }

    fn put(&self, name: &str, from: &Path) -> Result<(), Failure> {
        Self::end(self.start(&["put", name], File::open(from).map_err(trouble)?.into())?)?;
        let mut child = self.start(&["get", name], Stdio::null())?;
        let there = child.stdout.take().ok_or_else(altered)?;
        let same = same(File::open(from).map_err(trouble)?, there).map_err(trouble)?;
        // A program that is not listened to any more ends with an error of its own.
        let ended = Self::end(child);
        if same { ended.map(drop) } else { Err(altered()) }
    }

    fn read(&self, name: &str, from: u64, length: usize) -> Result<Vec<u8>, Failure> {
        Self::end(self.start(&["get", name, &from.to_string(), &length.to_string()], Stdio::null())?)
    }

    fn get(&self, name: &str, to: &Path) -> Result<(), Failure> {
        let mut child = self.start(&["get", name], Stdio::null())?;
        let copied = child.stdout.take().ok_or_else(altered).and_then(|mut there| io::copy(&mut there, &mut File::create(to).map_err(trouble)?).map_err(trouble));
        Self::end(child)?;
        copied.map(drop)
    }

    fn remove(&self, name: &str) -> Result<(), Failure> {
        Self::end(self.start(&["remove", name], Stdio::null())?).map(drop)
    }
}

/* ---------- what a chosen folder is ---------- */

/// The home folder. Tests have one of their own.
pub fn home() -> Result<PathBuf, Failure> {
    #[cfg(feature = "insecure-test-key")]
    return Ok(crate::data_dir().map_err(trouble)?.join("home"));
    #[cfg(not(feature = "insecure-test-key"))]
    crate::home().map_err(trouble)
}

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

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "f-0a.fnqpart";

    /// Every place has to behave in the same way.
    fn behaves(place: &dyn Place, dir: &Path, work: &Path) {
        assert_eq!(place.list().ok().unwrap(), []);
        let from = work.join("from");
        let bytes: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(&from, &bytes).unwrap();
        place.put(NAME, &from).ok().unwrap();
        let all = place.list().ok().unwrap();
        assert_eq!((all.len(), all[0].name.as_str(), all[0].size), (1, NAME, Some(3_000_000)));
        assert!(all[0].written > 1_700_000_000_000);
        assert_eq!(place.read(NAME, 250, 3).ok().unwrap(), [250, 0, 1]);
        assert_eq!(place.read(NAME, 2_999_999, 50).ok().unwrap().len(), 1);
        place.get(NAME, &work.join("to")).ok().unwrap();
        assert_eq!(fs::read(work.join("to")).unwrap(), bytes);
        // Neither half a file nor anybody else's is ours.
        fs::write(dir.join("f-0b.fnqpart.tmp"), "half").unwrap();
        fs::write(dir.join("holiday.jpg"), "photo").unwrap();
        assert_eq!(place.list().ok().unwrap().len(), 1);
        place.remove(NAME).ok().unwrap();
        assert_eq!(place.list().ok().unwrap(), []);
        assert_eq!(place.remove(NAME).err().unwrap().code, "backup_missing");
        assert_eq!(place.get(NAME, &work.join("to")).err().unwrap().code, "backup_missing");
    }

    #[test]
    fn a_folder() {
        let (dir, work) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        behaves(&Folder::new(dir.path()), &dir.path().join(FOLDER), work.path());
        assert_eq!(Folder::new(&dir.path().join(FOLDER)).dir, dir.path().join(FOLDER), "not one inside the other");
    }

    #[test]
    fn a_disk_that_is_not_there_is_not_made_up() {
        let dir = tempfile::tempdir().unwrap();
        let disk = dir.path().join("Disk/Mine");
        let place = Folder::new(&disk);
        fs::write(dir.path().join("x"), "x").unwrap();
        assert_eq!(place.list().err().unwrap().code, "backup_missing");
        assert_eq!(place.put(NAME, &dir.path().join("x")).err().unwrap().code, "backup_missing");
        assert!(!dir.path().join("Disk").exists());
    }

    #[test]
    fn icloud_drive() {
        let (home, work) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let program = work.path().join("fnq-icloud");
        crate::install::put_icloud(&program).unwrap();
        let place = Icloud::at(&program, home.path());
        assert_eq!(place.list().err().unwrap().code, "backup_icloud_off");
        let cloud = home.path().join("Library/Mobile Documents/com~apple~CloudDocs");
        fs::create_dir_all(&cloud).unwrap();
        behaves(&place, &cloud.join(FOLDER), work.path());
        // It keeps to its folder.
        fs::write(cloud.join("mine.txt"), "x").unwrap();
        for name in ["../mine.txt", ".x", ""] {
            assert!(place.get(name, &work.path().join("no")).is_err() && place.remove(name).is_err(), "{name}");
        }
        assert!(cloud.join("mine.txt").exists());
        // A file that iCloud has taken off this Mac.
        fs::write(cloud.join(FOLDER).join(".f-0c.fnqpart.icloud"), "stub").unwrap();
        assert_eq!(place.list().ok().unwrap().iter().map(|t| (t.name.as_str(), t.size)).collect::<Vec<_>>(), [("f-0c.fnqpart", None)]);
    }

    #[test]
    fn clouds_are_recognized() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path().canonicalize().unwrap();
        for dir in ["Library/CloudStorage/Dropbox/x", "Library/Mobile Documents/com~apple~CloudDocs/y", "Documents"] {
            fs::create_dir_all(home.join(dir)).unwrap();
        }
        std::os::unix::fs::symlink(home.join("Library/CloudStorage/Dropbox"), home.join("Dropbox")).unwrap();
        let cloud = |p: &str| (is_cloud(&home.join(p), &home), in_icloud(&home.join(p), &home));
        assert_eq!(cloud("Library/CloudStorage/Dropbox/x"), (true, false));
        assert_eq!(cloud("Dropbox/x"), (true, false), "also through a link");
        assert_eq!(cloud("Library/Mobile Documents/com~apple~CloudDocs/y"), (true, true));
        assert_eq!(cloud("Documents"), (false, false));
        assert!(same_disk(&home, &home.join("Documents")));
    }
}
