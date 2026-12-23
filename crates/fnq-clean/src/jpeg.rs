//! JPEG: takes the file apart by its segments and keeps only those that draw the picture.

use fnq_wire::clean::{Part, Problem};

use crate::{EXIF, Parts, Picture, Result, be16, contains, exif, icc};

#[derive(Clone, Copy, PartialEq)]
pub enum Use {
    /// A file of its own. Its orientation counts, and it must be complete.
    Photo,
    /// Inside a PDF, where viewers ignore the orientation and forgive a missing end.
    Pdf,
}

const START: u8 = 0xd8;
const END: u8 = 0xd9;
const SCAN: u8 = 0xda;
const TEMPORARY: u8 = 0x01;
const COLORS: &[u8] = b"ICC_PROFILE\0";
/// How much of a color profile fits into one segment.
const PIECE: usize = 65_519;

pub fn clean(data: &[u8], used: Use) -> Result<Picture> {
    let broken = || Problem::Damaged;
    if !data.starts_with(&[0xff, START]) {
        return Err(broken());
    }
    let mut removed = Parts::new();
    let mut orientation = None;
    let mut size = None;
    let mut scans = 0;
    // The JFIF part has to come first, and the note about the orientation right after it.
    let mut head: Vec<u8> = Vec::new();
    let mut body: Vec<u8> = Vec::with_capacity(data.len());
    // Pieces of the color profile with their numbers, and where it belongs.
    let mut colors: Vec<(u8, &[u8])> = Vec::new();
    let mut colors_at = 0;
    let mut at = 2;
    loop {
        if at >= data.len() && used == Use::Pdf && scans > 0 {
            break;
        }
        if data.get(at) != Some(&0xff) {
            return Err(broken());
        }
        // Any number of fill bytes may come before a marker.
        while data.get(at + 1) == Some(&0xff) {
            at += 1;
        }
        let marker = *data.get(at + 1).ok_or_else(broken)?;
        at += 2;
        match marker {
            END => {
                if data[at..].iter().any(|b| !matches!(b, 0 | b'\r' | b'\n')) {
                    removed.insert(Part::Other);
                }
                break;
            }
            TEMPORARY | 0xd0..=0xd7 => continue,
            0x00 | START => return Err(broken()),
            _ => {}
        }
        let length = be16(data, at).filter(|n| *n >= 2).ok_or_else(broken)?;
        let part = data.get(at + 2..at + length).ok_or_else(broken)?;
        at += length;
        let keep = |out: &mut Vec<u8>, part: &[u8]| {
            out.extend([0xff, marker]);
            out.extend(((part.len() + 2) as u16).to_be_bytes());
            out.extend(part);
        };
        match marker {
            // The frame: C4, C8 and CC are something else.
            0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                let (Some(height), Some(width)) = (be16(part, 1), be16(part, 3)) else { return Err(broken()) };
                if size.replace((width as u32, height as u32)).is_some() || width == 0 || height == 0 {
                    return Err(broken());
                }
                keep(&mut body, part);
            }
            0xc4 | 0xcc | 0xdb | 0xdc | 0xdd => keep(&mut body, part),
            SCAN => {
                size.ok_or_else(broken)?;
                keep(&mut body, part);
                let end = scan_end(data, at);
                body.extend(&data[at..end]);
                at = end;
                scans += 1;
            }
            0xe0 if part.starts_with(b"JFIF\0") => {
                // Version, unit and density. What follows is a small preview.
                let fixed = part.get(..12).ok_or_else(broken)?;
                if head.is_empty() {
                    keep(&mut head, &[fixed, &[0, 0]].concat());
                }
                if part.len() > 14 {
                    removed.insert(Part::Preview);
                }
            }
            0xe0 if part.starts_with(b"JFXX\0") => {
                removed.insert(Part::Preview);
            }
            0xe1 if part.starts_with(b"Exif\0") => {
                let found = exif::read(part.get(EXIF.len()..).unwrap_or_default());
                orientation.get_or_insert(found.orientation);
                removed.extend(found.parts);
            }
            0xe1 => removed.extend(exif::xmp(part)),
            0xe2 if part.starts_with(COLORS) => {
                if colors.is_empty() {
                    colors_at = body.len();
                }
                if let Some([number, _, piece @ ..]) = part.get(COLORS.len()..) {
                    colors.push((*number, piece));
                }
            }
            0xe2 if part.starts_with(b"MPF\0") => {
                removed.insert(Part::Preview);
            }
            0xed if contains(part, b"8BIM") => removed.extend(exif::iptc(part)),
            // Says how the colors are stored. Without it they come out wrong.
            0xee if part.starts_with(b"Adobe") && part.len() >= 12 => {
                keep(&mut body, &part[..12]);
                if part.len() > 12 {
                    removed.insert(Part::Other);
                }
            }
            0xe0..=0xef => {
                removed.insert(Part::Other);
            }
            0xfe => {
                removed.insert(Part::Comment);
            }
            _ => return Err(Problem::Unsupported),
        }
    }
    let ((width, height), true) = (size.ok_or_else(broken)?, scans > 0) else { return Err(broken()) };
    let orientation = orientation.filter(|_| used == Use::Photo).unwrap_or(exif::UPRIGHT);
    if !colors.is_empty() {
        colors.sort_by_key(|(number, _)| *number);
        let old: Vec<u8> = colors.iter().flat_map(|(_, piece)| *piece).copied().collect();
        let new = icc::clean(&old).filter(|new| new.len() <= 255 * PIECE).unwrap_or_default();
        if new != old {
            removed.insert(Part::Other);
        }
        let count = new.len().div_ceil(PIECE) as u8;
        let mut written = Vec::with_capacity(new.len() + 100);
        for (number, piece) in (1..=count).zip(new.chunks(PIECE)) {
            written.extend([0xff, 0xe2]);
            written.extend(((COLORS.len() + 4 + piece.len()) as u16).to_be_bytes());
            written.extend(COLORS);
            written.extend([number, count]);
            written.extend(piece);
        }
        body.splice(colors_at..colors_at, written);
    }
    let mut file = vec![0xff, START];
    file.extend(head);
    if orientation != exif::UPRIGHT {
        let note = [EXIF, &exif::own(orientation)].concat();
        file.extend([0xff, 0xe1]);
        file.extend(((note.len() + 2) as u16).to_be_bytes());
        file.extend(note);
    }
    file.extend(body);
    file.extend([0xff, END]);
    Ok(Picture { width, height, orientation, removed, file })
}

/// The picture data ends at the first marker that is neither an escaped byte nor a restart.
fn scan_end(data: &[u8], from: usize) -> usize {
    let mut at = from;
    while let Some(found) = data.get(at..).and_then(|rest| rest.iter().position(|b| *b == 0xff)) {
        at += found;
        match data.get(at + 1) {
            Some(0x00 | 0xd0..=0xd7) => at += 2,
            Some(0xff) => at += 1,
            _ => return at,
        }
    }
    data.len()
}
