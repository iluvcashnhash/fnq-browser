//! Pictures, sound and other files of the boards and folders. Each lies in a file of its
//! own, cut into parts that are sealed separately, so that a long video never
//! has to be in memory as a whole.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use zeroize::Zeroizing;

use crate::store::{SEAL_LEN, Store};
use crate::{Error, Result, new_id};

/// Plain bytes in every part but the last. As base64 it fits into one native message.
pub const PART: usize = 512 * 1024;
const SEALED: u64 = (PART + SEAL_LEN) as u64;
pub const MAX_PARTS: u64 = 1024;
/// Leftovers of a broken upload are removed after this time.
const STALE: Duration = Duration::from_secs(24 * 60 * 60);

fn io(e: std::io::Error) -> Error {
    if e.kind() == ErrorKind::NotFound { Error::NotFound } else { Error::Desktop(e.to_string()) }
}

/// The path of a file, or of one that is still arriving. Ids come from the page, so they are checked.
fn path(store: &Store, id: &str, arriving: bool) -> Result<PathBuf> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(Error::NotFound);
    }
    Ok(store.files().join(if arriving { format!("{id}.part") } else { id.to_owned() }))
}

/// Where a kept file lies.
pub(crate) fn place(store: &Store, id: &str) -> Result<PathBuf> {
    path(store, id, false)
}

fn aad(id: &str, part: u64) -> Vec<u8> {
    [b"file:", id.as_bytes(), &part.to_le_bytes()].concat()
}

pub fn begin(store: &Store) -> Result<String> {
    fs::create_dir_all(store.files()).map_err(io)?;
    sweep(store)?;
    let id = new_id()?;
    File::create_new(path(store, &id, true)?).map_err(io)?;
    Ok(id)
}

/// Adds the next part. All parts are full except the last one.
pub fn put(store: &Store, id: &str, part: u64, plain: &[u8]) -> Result<()> {
    let mut file = OpenOptions::new().append(true).open(path(store, id, true)?).map_err(io)?;
    let size = file.metadata().map_err(io)?.len();
    if size != part * SEALED || plain.is_empty() || plain.len() > PART {
        return Err(Error::Invalid("this part does not follow the last one"));
    }
    if part >= MAX_PARTS {
        return Err(Error::Invalid("the file is too large"));
    }
    file.write_all(&store.seal(&aad(id, part), plain)?).map_err(io)
}

/// Makes an uploaded file permanent and returns its plain size. Doing it again changes nothing.
pub fn keep(store: &Store, id: &str) -> Result<u64> {
    let (from, to) = (path(store, id, true)?, path(store, id, false)?);
    if !to.exists() {
        // Windows writes a file down only for those who may write to it.
        File::options().write(true).open(&from).and_then(|f| f.sync_all()).map_err(io)?;
        fs::rename(&from, &to).map_err(io)?;
    }
    size(store, id)
}

/// How many bytes a kept file has.
pub fn size(store: &Store, id: &str) -> Result<u64> {
    let sealed = fs::metadata(path(store, id, false)?).map_err(io)?.len();
    Ok(sealed - sealed.div_ceil(SEALED) * SEAL_LEN as u64)
}

pub fn get(store: &Store, id: &str, part: u64) -> Result<Zeroizing<Vec<u8>>> {
    if part >= MAX_PARTS {
        return Err(Error::NotFound);
    }
    let mut file = File::open(path(store, id, false)?).map_err(io)?;
    file.seek(SeekFrom::Start(part * SEALED)).map_err(io)?;
    let mut sealed = Vec::new();
    file.take(SEALED).read_to_end(&mut sealed).map_err(io)?;
    if sealed.is_empty() {
        return Err(Error::NotFound);
    }
    store.unseal_part(&aad(id, part), &sealed)
}

/// Opens every part of a file once.
pub(crate) fn check(store: &Store, id: &str) -> Result<()> {
    let parts = fs::metadata(path(store, id, false)?).map_err(io)?.len().div_ceil(SEALED);
    (0..parts).try_for_each(|part| get(store, id, part).map(drop))
}

pub fn remove(store: &Store, id: &str) -> Result<()> {
    match fs::remove_file(path(store, id, false)?).map_err(io) {
        Err(Error::NotFound) => Ok(()),
        other => other,
    }
}

/// Gives a file that was taken out of a text another day, so that undoing it brings the file back.
pub fn linger(store: &Store, id: &str) {
    if let Ok(file) = path(store, id, false).and_then(|p| File::options().append(true).open(p).map_err(io)) {
        let _ = file.set_modified(SystemTime::now());
    }
}

/// Writes a file that is made here, piece by piece. Dropped before [`Writer::finish`], it leaves nothing behind.
pub struct Writer<'a> {
    store: &'a Store,
    id: String,
    file: Option<File>,
    rest: Vec<u8>,
    size: u64,
}

impl<'a> Writer<'a> {
    pub fn new(store: &'a Store) -> Result<Self> {
        fs::create_dir_all(store.files()).map_err(io)?;
        sweep(store)?;
        let id = new_id()?;
        let file = File::create_new(path(store, &id, true)?).map_err(io)?;
        Ok(Writer { store, id, file: Some(file), rest: Vec::with_capacity(PART), size: 0 })
    }

    /// Plain bytes so far.
    pub fn size(&self) -> u64 {
        self.size
    }

    pub fn push(&mut self, mut plain: &[u8]) -> Result<()> {
        while !plain.is_empty() {
            let (now, later) = plain.split_at(plain.len().min(PART - self.rest.len()));
            self.rest.extend_from_slice(now);
            self.size += now.len() as u64;
            plain = later;
            if self.rest.len() == PART {
                self.seal()?;
            }
        }
        Ok(())
    }

    fn seal(&mut self) -> Result<()> {
        let part = (self.size - 1) / PART as u64;
        if part >= MAX_PARTS {
            return Err(Error::Invalid("the file is too large"));
        }
        let sealed = self.store.seal(&aad(&self.id, part), &self.rest)?;
        self.rest.clear();
        self.file.as_mut().ok_or(Error::NotFound)?.write_all(&sealed).map_err(io)
    }

    /// Answers the id of the file.
    pub fn finish(mut self) -> Result<String> {
        if !self.rest.is_empty() {
            self.seal()?;
        }
        keep(self.store, &self.id)?;
        self.file = None;
        Ok(self.id.clone())
    }
}

impl Drop for Writer<'_> {
    fn drop(&mut self) {
        if self.file.take().is_some()
            && let Ok(path) = path(self.store, &self.id, true)
        {
            let _ = fs::remove_file(path);
        }
    }
}

/// Some bytes out of the middle of a file.
pub fn slice(store: &Store, id: &str, from: u64, length: usize) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(length.min(4 * PART));
    while out.len() < length {
        let at = from + out.len() as u64;
        let part = get(store, id, at / PART as u64)?;
        let rest = part.get((at % PART as u64) as usize..).filter(|r| !r.is_empty()).ok_or(Error::NotFound)?;
        out.extend_from_slice(&rest[..rest.len().min(length - out.len())]);
    }
    Ok(out)
}

/// Removes old files that nothing uses, which a crash can leave behind.
pub(crate) fn sweep(store: &Store) -> Result<()> {
    let used = store.media()?;
    for entry in fs::read_dir(store.files()).map_err(io)? {
        let entry = entry.map_err(io)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|when| SystemTime::now().duration_since(when).is_ok_and(|age| age > STALE));
        if old && !used.contains(&name) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}
