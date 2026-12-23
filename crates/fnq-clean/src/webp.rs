//! WebP: keeps the chunks that draw the picture, also inside the frames of an animation.

use fnq_wire::clean::{Part, Problem};

use crate::{Parts, Picture, Result, exif, icc, le32};

const HAS_XMP: u8 = 0x04;
const HAS_EXIF: u8 = 0x08;
const HAS_COLORS: u8 = 0x20;
/// Position, size and duration of a frame.
const FRAME_HEAD: usize = 16;

pub fn clean(data: &[u8]) -> Result<Picture> {
    let broken = || Problem::Damaged;
    let length = le32(data, 4).ok_or_else(broken)?;
    let end = length.checked_add(8).filter(|end| *end >= 12).ok_or_else(broken)?;
    let mut removed = Parts::new();
    if data.len() > end {
        removed.insert(Part::Other);
    }
    let mut orientation = exif::UPRIGHT;
    let mut size = None;
    let mut drawn = false;
    let mut extended = None;
    let mut colors = false;
    let mut body = Vec::with_capacity(data.len());
    for chunk in chunks(data.get(12..end).ok_or_else(broken)?) {
        let (name, part) = chunk?;
        match name {
            b"VP8X" => {
                if part.len() < 10 || size.is_some() {
                    return Err(broken());
                }
                size = Some((1 + number(&part[4..7]), 1 + number(&part[7..10])));
                extended = Some(body.len() + 8);
                put(&mut body, name, &part[..10]);
            }
            b"VP8 " | b"VP8L" => {
                drawn = true;
                if size.is_none() {
                    size = Some(plain_size(name, part).ok_or_else(broken)?);
                }
                put(&mut body, name, part);
            }
            b"ALPH" | b"ANIM" => put(&mut body, name, part),
            b"ICCP" => {
                let new = icc::clean(part);
                if new.as_deref() != Some(part) {
                    removed.insert(Part::Other);
                }
                if let Some(new) = new {
                    colors = true;
                    put(&mut body, name, &new);
                }
            }
            b"ANMF" => {
                drawn = true;
                let mut frame = part.get(..FRAME_HEAD).ok_or_else(broken)?.to_vec();
                for inner in chunks(&part[FRAME_HEAD..]) {
                    match inner? {
                        (name @ (b"VP8 " | b"VP8L" | b"ALPH"), part) => put(&mut frame, name, part),
                        _ => {
                            removed.insert(Part::Other);
                        }
                    }
                }
                put(&mut body, name, &frame);
            }
            b"EXIF" => {
                // Some programs put the sign of a JPEG in front.
                let found = exif::read(part.strip_prefix(crate::EXIF).unwrap_or(part));
                orientation = found.orientation;
                removed.extend(found.parts);
            }
            b"XMP " => removed.extend(exif::xmp(part)),
            _ => {
                removed.insert(Part::Other);
            }
        }
    }
    let ((width, height), true) = (size.ok_or_else(broken)?, drawn) else { return Err(broken()) };
    match extended {
        Some(at) => {
            body[at] &= !(HAS_XMP | HAS_EXIF);
            if !colors {
                body[at] &= !HAS_COLORS;
            }
            if orientation != exif::UPRIGHT {
                body[at] |= HAS_EXIF;
                put(&mut body, b"EXIF", &exif::own(orientation));
            }
        }
        // Without the extended head there is no place for the field, and readers do not look for one.
        None => orientation = exif::UPRIGHT,
    }
    let mut file = b"RIFF".to_vec();
    file.extend(u32::try_from(body.len() + 4).map_err(|_| Problem::TooBig)?.to_le_bytes());
    file.extend(b"WEBP");
    file.extend(body);
    Ok(Picture { width, height, orientation, removed, file })
}

type Chunk<'a> = (&'a [u8; 4], &'a [u8]);

fn chunks(data: &[u8]) -> impl Iterator<Item = Result<Chunk<'_>>> {
    let mut rest = data;
    std::iter::from_fn(move || {
        if rest.is_empty() {
            return None;
        }
        let one = || {
            let (name, _) = rest.split_first_chunk::<4>()?;
            let length = le32(rest, 4)?;
            let part = rest.get(8..8usize.checked_add(length)?)?;
            Some((name, part))
        };
        let Some((name, part)) = one() else {
            rest = &[];
            return Some(Err(Problem::Damaged));
        };
        // Parts have an even length. The last filler is sometimes missing.
        rest = rest.get(8 + part.len() + part.len() % 2..).unwrap_or_default();
        Some(Ok((name, part)))
    })
}

fn put(out: &mut Vec<u8>, name: &[u8; 4], part: &[u8]) {
    out.extend(name);
    out.extend((part.len() as u32).to_le_bytes());
    out.extend(part);
    if part.len() % 2 == 1 {
        out.push(0);
    }
}

fn number(bytes: &[u8]) -> u32 {
    bytes.iter().rev().fold(0, |sum, b| sum << 8 | u32::from(*b))
}

fn plain_size(name: &[u8; 4], part: &[u8]) -> Option<(u32, u32)> {
    if name == b"VP8L" {
        let bits = number(part.get(1..5)?);
        return (part[0] == 0x2f).then_some((1 + (bits & 0x3fff), 1 + (bits >> 14 & 0x3fff)));
    }
    let head = part.get(3..10)?;
    head.starts_with(&[0x9d, 0x01, 0x2a]).then(|| (number(&head[3..5]) & 0x3fff, number(&head[5..7]) & 0x3fff))
}
