//! Takes private data out of photos and PDFs. It knows bytes only: the host sends a file over
//! standard input and reads the new one back, so this program can run without any access to
//! files or the network.
//!
//! Everything that is not known to be needed is left out, instead of looking for what is private.

mod exif;
mod icc;
mod jpeg;
mod pdf;
mod png;
mod webp;

use std::collections::BTreeSet;

use fnq_wire::clean::{Kind, Part, Problem, Report, Shape};

pub(crate) type Parts = BTreeSet<Part>;
pub(crate) type Result<T> = std::result::Result<T, Problem>;

/// What a cleaner of pictures hands back.
pub(crate) struct Picture {
    pub width: u32,
    pub height: u32,
    pub orientation: u8,
    pub removed: Parts,
    pub file: Vec<u8>,
}

/// Tells the format by the content. Names lie.
fn kind(data: &[u8]) -> Result<Kind> {
    if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Ok(Kind::Jpeg)
    } else if data.starts_with(png::SIGN) {
        Ok(Kind::Png)
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Ok(Kind::Webp)
    } else if pdf::start(data).is_some() {
        Ok(Kind::Pdf)
    } else {
        Err(Problem::Unsupported)
    }
}

pub fn clean(data: &[u8]) -> Result<(Report, Vec<u8>)> {
    let kind = kind(data)?;
    let picture = match kind {
        Kind::Jpeg => jpeg::clean(data, jpeg::Use::Photo)?,
        Kind::Png => png::clean(data)?,
        Kind::Webp => webp::clean(data)?,
        Kind::Pdf => return pdf::clean(data),
    };
    let shape = Shape::Picture { width: picture.width, height: picture.height, orientation: picture.orientation };
    Ok((Report { kind, shape, removed: picture.removed, stays: BTreeSet::new() }, picture.file))
}

/// Looks at a finished file with fresh eyes. It is clean if cleaning it once more changes not
/// a single byte, and if none of the usual marks of private data is anywhere in it.
pub fn check(data: &[u8]) -> Result<Report> {
    let (report, again) = clean(data)?;
    let left = match report.kind {
        Kind::Pdf => pdf::marks(data)?,
        _ => marks(data),
    };
    if again != data || !report.removed.is_empty() || left {
        return Err(Problem::NotClean);
    }
    Ok(report)
}

const EXIF: &[u8] = b"Exif\0\0";

/// Searches for signs of metadata, wherever they are. The note about the orientation is allowed.
pub(crate) fn marks(data: &[u8]) -> bool {
    const SIGNS: [&[u8]; 5] = [b"http://ns.adobe.com/", b"<x:xmpmeta", b"<?xpacket", b"Photoshop 3.0\0", b"<rdf:RDF"];
    SIGNS.iter().any(|sign| contains(data, sign)) || positions(data, EXIF).any(|at| !exif::is_own(&data[at + EXIF.len()..]))
}

pub(crate) fn positions<'a>(data: &'a [u8], sign: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    let first = sign[0];
    let mut from = 0;
    std::iter::from_fn(move || {
        loop {
            let at = from + data.get(from..)?.iter().position(|b| *b == first)?;
            from = at + 1;
            if data[at..].starts_with(sign) {
                return Some(at);
            }
        }
    })
}

pub(crate) fn contains(data: &[u8], sign: &[u8]) -> bool {
    positions(data, sign).next().is_some()
}

pub(crate) fn be16(data: &[u8], at: usize) -> Option<usize> {
    Some(usize::from(u16::from_be_bytes(data.get(at..at.checked_add(2)?)?.try_into().ok()?)))
}

pub(crate) fn be32(data: &[u8], at: usize) -> Option<usize> {
    usize::try_from(u32::from_be_bytes(data.get(at..at.checked_add(4)?)?.try_into().ok()?)).ok()
}

pub(crate) fn le32(data: &[u8], at: usize) -> Option<usize> {
    usize::try_from(u32::from_le_bytes(data.get(at..at.checked_add(4)?)?.try_into().ok()?)).ok()
}
