//! EXIF, XMP and IPTC: what is in there, so that the owner can be told, and the one field that stays.

use fnq_wire::clean::Part;

use crate::{Parts, contains};

/// Not turned. Also what a picture without the field means.
pub const UPRIGHT: u8 = 1;

pub struct Found {
    pub orientation: u8,
    pub parts: Parts,
}

/// The only note that fnq writes: a block with the orientation and nothing else.
pub fn own(orientation: u8) -> Vec<u8> {
    let mut out = b"MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0".to_vec();
    out.extend([orientation, 0, 0, 0, 0, 0, 0]);
    out
}

/// Whether the data starts with a block that [`own`] made.
pub fn is_own(data: &[u8]) -> bool {
    (2..=8).any(|n| data.starts_with(&own(n)))
}

struct Tiff<'a> {
    data: &'a [u8],
    big: bool,
}

struct Entry {
    tag: usize,
    kind: usize,
    /// Where the four bytes for the value are.
    at: usize,
}

impl<'a> Tiff<'a> {
    fn new(data: &'a [u8]) -> Option<Self> {
        let big = match data.get(..4)? {
            b"MM\0*" => true,
            b"II*\0" => false,
            _ => return None,
        };
        Some(Tiff { data, big })
    }

    fn number(&self, at: usize, size: usize) -> Option<usize> {
        let bytes = self.data.get(at..at.checked_add(size)?)?;
        let add = |sum: usize, b: &u8| sum << 8 | usize::from(*b);
        Some(if self.big { bytes.iter().fold(0, add) } else { bytes.iter().rev().fold(0, add) })
    }

    /// The fields of a list, and where the next list is.
    fn list(&self, at: usize) -> Option<(Vec<Entry>, usize)> {
        let count = self.number(at, 2)?;
        let entries = (0..count)
            .map(|n| {
                let at = at + 2 + n * 12;
                self.data.get(at..at + 12)?;
                Some(Entry { tag: self.number(at, 2)?, kind: self.number(at + 2, 2)?, at: at + 8 })
            })
            .collect::<Option<_>>()?;
        Some((entries, self.number(at + 2 + count * 12, 4).unwrap_or(0)))
    }
}

/// Browsers ignore a block that they cannot read, so such a picture counts as upright.
pub fn read(data: &[u8]) -> Found {
    let mut found = Found { orientation: UPRIGHT, parts: Parts::new() };
    let lists = Tiff::new(data).and_then(|tiff| {
        let (main, next) = tiff.list(tiff.number(4, 4)?)?;
        Some((tiff, main, next))
    });
    let Some((tiff, main, next)) = lists else {
        found.parts.insert(Part::Other);
        return found;
    };
    if next != 0 {
        found.parts.insert(Part::Preview);
    }
    let mut more = Vec::new();
    for entry in &main {
        match entry.tag {
            0x0112 => {
                let value = if entry.kind == 3 { tiff.number(entry.at, 2) } else { None };
                found.orientation = value.and_then(|v| u8::try_from(v).ok()).filter(|v| (1..=8).contains(v)).unwrap_or(UPRIGHT);
            }
            0x8769 => match tiff.number(entry.at, 4).and_then(|at| tiff.list(at)) {
                Some((list, _)) => more.extend(list),
                None => found.parts.extend([Part::Other]),
            },
            tag => found.parts.extend(meaning(tag)),
        }
    }
    found.parts.extend(more.iter().filter_map(|e| meaning(e.tag)));
    found
}

fn meaning(tag: usize) -> Option<Part> {
    Some(match tag {
        0x8825 => Part::Location,
        0x0132 | 0x9003 | 0x9004 | 0x9010..=0x9012 | 0x9290..=0x9292 => Part::Date,
        // Exposure, lens and serial numbers all tell about the camera.
        0x010f | 0x0110 | 0x829a | 0x829d | 0x8822 | 0x8827 | 0x8830..=0x8835 | 0x9201..=0x920a | 0x9214 | 0x927c => Part::Camera,
        0xa217 | 0xa300..=0xa302 | 0xa401..=0xa40c | 0xa431..=0xa435 | 0xa460..=0xa462 => Part::Camera,
        0x013b | 0x8298 | 0x9c9d | 0xa430 => Part::Author,
        0x010e | 0x9286 | 0x9c9b | 0x9c9c | 0x9c9e | 0x9c9f => Part::Comment,
        0x000b | 0x0131 | 0x013c => Part::Program,
        // Only says how to show the picture: size, resolution, colors, versions.
        0x0100..=0x0103 | 0x0106 | 0x0115 | 0x011a..=0x011c | 0x0128 | 0x0211..=0x0214 => return None,
        0x9000 | 0x9101 | 0x9102 | 0xa000..=0xa003 | 0xa005 | 0xa500 => return None,
        _ => Part::Other,
    })
}

fn named(data: &[u8], names: &[(&[u8], Part)]) -> Parts {
    let mut parts: Parts = names.iter().filter(|(name, _)| contains(data, name)).map(|(_, part)| *part).collect();
    if parts.is_empty() {
        parts.insert(Part::Other);
    }
    parts
}

pub fn xmp(data: &[u8]) -> Parts {
    named(data, &[
        (b"GPSLatitude", Part::Location),
        (b"photoshop:City", Part::Location),
        (b"Iptc4xmpCore:Location", Part::Location),
        (b"CreateDate", Part::Date),
        (b"ModifyDate", Part::Date),
        (b"DateCreated", Part::Date),
        (b"DateTimeOriginal", Part::Date),
        (b"tiff:Model", Part::Camera),
        (b"tiff:Make", Part::Camera),
        (b"SerialNumber", Part::Camera),
        (b"dc:creator", Part::Author),
        (b"dc:rights", Part::Author),
        (b"photoshop:Credit", Part::Author),
        (b"dc:title", Part::Title),
        (b"dc:description", Part::Comment),
        (b"UserComment", Part::Comment),
        (b"CreatorTool", Part::Program),
        (b"pdf:Producer", Part::Program),
        (b"xmpMM:History", Part::History),
    ])
}

pub fn iptc(data: &[u8]) -> Parts {
    named(data, &[
        (b"\x1c\x02\x5a", Part::Location),
        (b"\x1c\x02\x5c", Part::Location),
        (b"\x1c\x02\x5f", Part::Location),
        (b"\x1c\x02\x65", Part::Location),
        (b"\x1c\x02\x37", Part::Date),
        (b"\x1c\x02\x50", Part::Author),
        (b"\x1c\x02\x6e", Part::Author),
        (b"\x1c\x02\x74", Part::Author),
        (b"\x1c\x02\x05", Part::Title),
        (b"\x1c\x02\x69", Part::Title),
        (b"\x1c\x02\x78", Part::Comment),
    ])
}
