//! What the host and the scanner say to each other. All numbers are little-endian.
//!
//! Host: rules, then files. Scanner: one [`Finding`] in JSON per line.

pub mod clean;

use std::io::{self, Read, Write};

use serde::{Deserialize, Serialize};

/// The largest file, or file inside an archive, that is checked.
pub const MAX_FILE: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Finding {
    /// Known malware.
    Match {
        rule: String,
        path: String,
        /// Which of the files that the host sent, counted from zero.
        file: u64,
    },
    /// Worth a warning, but may well be harmless.
    Suspicious { rule: String, path: String },
    /// This part was not checked, so the whole must not be called clean.
    Skipped { reason: Reason, path: String },
    /// Everything that was sent has been looked at.
    Done { files: u64, rules: usize },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    TooBig,
    TooDeep,
    TooMany,
    Encrypted,
    Broken,
    Unsupported,
    ImageInside,
    Timeout,
    Crashed,
    Changed,
    Unreadable,
    NoRules,
}

const MAX_RULES: u64 = 64 * 1024 * 1024;
const MAX_NAME: u32 = 64 * 1024;

#[derive(Debug, Default, Clone)]
pub struct Rules {
    /// For every file.
    pub files: Vec<u8>,
    /// For scripts only.
    pub scripts: Vec<u8>,
}

pub fn write_rules(out: &mut impl Write, rules: &Rules) -> io::Result<()> {
    for part in [&rules.files, &rules.scripts] {
        out.write_all(&(part.len() as u64).to_le_bytes())?;
        out.write_all(part)?;
    }
    Ok(())
}

pub fn read_rules(input: &mut impl Read) -> io::Result<Rules> {
    let mut part = || -> io::Result<Vec<u8>> {
        let mut size = [0; 8];
        input.read_exact(&mut size)?;
        let size = u64::from_le_bytes(size);
        if size > MAX_RULES {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut data = vec![0; size as usize];
        input.read_exact(&mut data)?;
        Ok(data)
    };
    Ok(Rules { files: part()?, scripts: part()? })
}

/// Tells a disk image by its content. `at` reads some bytes at a position.
pub fn is_image(len: u64, mut at: impl FnMut(u64, usize) -> Option<Vec<u8>>) -> bool {
    const SIGNS: [(u64, &[u8]); 11] = [
        (0, b"koly"),
        (0, b"encrcdsa"),
        (0, b"cdsaencr"),
        (0, b"sprs"),
        (32, b"NXSB"),
        (512, b"EFI PART"),
        (512, b"PM\0\0"),
        (1024, b"H+\0\x04"),
        (1024, b"HX\0\x05"),
        (32_769, b"CD001"),
        (32_769, b"BEA01"),
    ];
    let mut is = |from: u64, sign: &[u8]| at(from, sign.len()).is_some_and(|found| found == sign);
    if SIGNS.iter().any(|(from, sign)| is(*from, sign)) || len.checked_sub(512).is_some_and(|end| is(end, b"koly")) {
        return true;
    }
    // A plain copy of a disk or of a memory stick.
    let Some(boot) = at(0, 512).filter(|b| b.len() == 512 && b.ends_with(b"\x55\xaa")) else { return false };
    let parts = boot[446..510].chunks(16);
    matches!(boot[0], 0xeb | 0xe9) || (parts.clone().all(|p| p[0] & 0x7f == 0) && parts.clone().any(|p| p[4] != 0))
}

/// Must be followed by exactly `size` bytes. `mounted` marks a disk image whose
/// files the host sends separately.
pub fn write_header(out: &mut impl Write, name: &str, size: u64, mounted: bool) -> io::Result<()> {
    out.write_all(&(name.len() as u32).to_le_bytes())?;
    out.write_all(name.as_bytes())?;
    out.write_all(&size.to_le_bytes())?;
    out.write_all(&[u8::from(mounted)])
}

#[derive(Debug, Clone, PartialEq)]
pub struct Header {
    pub name: String,
    pub size: u64,
    pub mounted: bool,
}

/// `None` at a clean end of input.
pub fn read_header(input: &mut impl Read) -> io::Result<Option<Header>> {
    let mut len = [0; 4];
    if input.read(&mut len[..1])? == 0 {
        return Ok(None);
    }
    input.read_exact(&mut len[1..])?;
    let len = u32::from_le_bytes(len);
    if len > MAX_NAME {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut name = vec![0; len as usize];
    input.read_exact(&mut name)?;
    let mut size = [0; 8];
    input.read_exact(&mut size)?;
    let mut mounted = [0];
    input.read_exact(&mut mounted)?;
    Ok(Some(Header { name: String::from_utf8_lossy(&name).into_owned(), size: u64::from_le_bytes(size), mounted: mounted[0] != 0 }))
}
