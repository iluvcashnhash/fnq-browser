//! Archives inside of limits. Names are only looked up and never lead anywhere on the disk.

use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::sync::Mutex;

use zip::ZipArchive;
use zip::result::ZipError;

use crate::{Error, Result};

const ENTRIES: usize = 20_000;
/// Unpacked bytes of the whole archive.
const TOTAL: u64 = 1024 * 1024 * 1024;
pub const TEXT: u64 = 64 * 1024 * 1024;
pub const PICTURE: u64 = 64 * 1024 * 1024;

pub struct Zipped {
    state: Mutex<(ZipArchive<Cursor<Vec<u8>>>, u64)>,
    names: Vec<String>,
    /// The same names in small letters, because many books are not strict about it.
    places: HashMap<String, usize>,
}

impl Zipped {
    pub fn open(bytes: Vec<u8>) -> Result<Self> {
        let archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| Error::Broken)?;
        if archive.len() > ENTRIES {
            return Err(Error::Large);
        }
        let names: Vec<String> = (0..archive.len()).map(|i| archive.name_for_index(i).and_then(|n| n.ok()).unwrap_or_default().replace('\\', "/")).collect();
        let places = names.iter().enumerate().map(|(i, n)| (n.to_lowercase(), i)).collect();
        Ok(Zipped { state: Mutex::new((archive, 0)), names, places })
    }

    pub fn names(&self) -> &[String] {
        &self.names
    }

    pub fn has(&self, name: &str) -> bool {
        self.places.contains_key(&name.to_lowercase())
    }

    pub fn get(&self, name: &str, most: u64) -> Result<Vec<u8>> {
        self.unpack(name, most, true)
    }

    /// Like `get`, for pages that somebody turns back and forth. It does not use up the limit of the archive.
    pub fn again(&self, name: &str, most: u64) -> Result<Vec<u8>> {
        self.unpack(name, most, false)
    }

    fn unpack(&self, name: &str, most: u64, counts: bool) -> Result<Vec<u8>> {
        let place = *self.places.get(&name.to_lowercase()).ok_or(Error::Broken)?;
        let mut state = self.state.lock().map_err(|_| Error::Broken)?;
        let (archive, total) = &mut *state;
        let mut file = archive.by_index(place).map_err(|e| match e {
            ZipError::UnsupportedArchive(m) if m == ZipError::PASSWORD_REQUIRED => Error::Password,
            _ => Error::Broken,
        })?;
        let mut out = Vec::new();
        // The size in the header may be a lie, so the bytes are counted.
        let read = file.by_ref().take(most + 1).read_to_end(&mut out);
        if counts {
            *total += out.len() as u64;
        }
        if out.len() as u64 > most || *total > TOTAL {
            return Err(Error::Large);
        }
        // A wrong checksum at the end does not make the text worse.
        if read.is_err() && out.is_empty() { Err(Error::Broken) } else { Ok(out) }
    }

    pub fn text(&self, name: &str) -> Result<String> {
        Ok(crate::text::decode_marked(&self.get(name, TEXT)?))
    }
}

/// Joins an address in a book with the folder of the file that it stands in.
pub fn join(file: &str, href: &str) -> String {
    let href = percent_encoding::percent_decode_str(href).decode_utf8_lossy().replace('\\', "/");
    let mut parts: Vec<&str> = if href.starts_with('/') { Vec::new() } else { file.split('/').collect() };
    parts.pop();
    for step in href.split('/') {
        match step {
            "" | "." => {}
            ".." => drop(parts.pop()),
            step => parts.push(step),
        }
    }
    parts.join("/")
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    #[test]
    fn pages_can_be_turned_for_ever() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("1.png", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"page").unwrap();
        let zip = Zipped::open(zip.finish().unwrap().into_inner()).unwrap();
        zip.state.lock().unwrap().1 = TOTAL;
        assert_eq!(zip.again("1.png", 10).unwrap(), b"page");
        assert!(matches!(zip.again("1.png", 3), Err(Error::Large)));
        assert!(matches!(zip.get("1.png", 10), Err(Error::Large)));
    }

    #[test]
    fn a_bomb_is_stopped_and_paths_stay_inside() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("../../Big.txt", zip::write::SimpleFileOptions::default()).unwrap();
        for _ in 0..40 {
            zip.write_all(&vec![0; 1024 * 1024]).unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        assert!(bytes.len() < 100_000);
        let zip = Zipped::open(bytes).unwrap();
        assert!(matches!(zip.get("../../big.TXT", 1024 * 1024), Err(Error::Large)));
        assert_eq!(join("OEBPS/text/a.xhtml", "../../../../etc/pass%77d"), "etc/passwd");
        assert_eq!(join("OEBPS/text/a.xhtml", "../img/b.png"), "OEBPS/img/b.png");
    }
}
