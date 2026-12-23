//! PNG: keeps the chunks that draw the picture.

use std::io::{Read, Write};

use flate2::{Compression, Crc, read::ZlibDecoder, write::ZlibEncoder};
use fnq_wire::clean::{Part, Problem};

use crate::{Parts, Picture, Result, be32, exif, icc};

pub const SIGN: &[u8] = b"\x89PNG\r\n\x1a\n";

pub fn clean(data: &[u8]) -> Result<Picture> {
    let broken = || Problem::Damaged;
    let mut removed = Parts::new();
    let mut orientation = exif::UPRIGHT;
    let mut size = None;
    let mut drawn = false;
    let mut file = SIGN.to_vec();
    file.reserve(data.len());
    let mut at = SIGN.len();
    loop {
        let length = be32(data, at).ok_or_else(broken)?;
        let named = data.get(at + 4..at + 8 + length).ok_or_else(broken)?;
        let (name, part) = named.split_at(4);
        if be32(data, at + 8 + length).ok_or_else(broken)? != sum(named) as usize {
            return Err(broken());
        }
        let whole = &data[at..at + 12 + length];
        at += whole.len();
        if size.is_none() != (name == b"IHDR") {
            return Err(broken());
        }
        match name {
            b"IHDR" => {
                let (Some(width), Some(height)) = (be32(part, 0), be32(part, 4)) else { return Err(broken()) };
                size = Some((width as u32, height as u32));
                file.extend(whole);
            }
            b"IEND" => {
                file.extend(whole);
                break;
            }
            b"IDAT" => {
                drawn = true;
                file.extend(whole);
            }
            b"PLTE" | b"tRNS" | b"cHRM" | b"gAMA" | b"sBIT" | b"sRGB" | b"cICP" | b"mDCV" | b"cLLI" | b"bKGD" | b"hIST" | b"pHYs"
            | b"sPLT" | b"acTL" | b"fcTL" | b"fdAT" => file.extend(whole),
            b"iCCP" => {
                let new = colors(part);
                if new.as_ref().is_none_or(|(_, same)| !same) {
                    removed.insert(Part::Other);
                }
                if let Some((new, _)) = new {
                    file.extend(chunk(b"iCCP", &new));
                }
            }
            b"eXIf" => {
                let found = exif::read(part);
                orientation = found.orientation;
                removed.extend(found.parts);
            }
            b"tIME" => {
                removed.insert(Part::Date);
            }
            b"iTXt" if part.starts_with(b"XML:com.adobe.xmp\0") => removed.extend(exif::xmp(part)),
            b"tEXt" | b"zTXt" | b"iTXt" => {
                removed.insert(text(part));
            }
            // A small letter first means that the picture can be drawn without this chunk.
            _ if name[0].is_ascii_lowercase() => {
                removed.insert(Part::Other);
            }
            _ => return Err(Problem::Unsupported),
        }
    }
    if at < data.len() {
        removed.insert(Part::Other);
    }
    let ((width, height), true) = (size.ok_or_else(broken)?, drawn) else { return Err(broken()) };
    if orientation != exif::UPRIGHT {
        // Before the picture data, or some readers miss it: right behind the first chunk.
        let first = SIGN.len() + 25;
        file.splice(first..first, chunk(b"eXIf", &exif::own(orientation)));
    }
    Ok(Picture { width, height, orientation, removed, file })
}

fn chunk(name: &[u8; 4], part: &[u8]) -> Vec<u8> {
    let named = [name, part].concat();
    [&(part.len() as u32).to_be_bytes()[..], &named, &sum(&named).to_be_bytes()].concat()
}

/// The color profile, packed and with a name in front, which can be the name of the screen.
/// Also tells whether nothing had to be taken out.
fn colors(part: &[u8]) -> Option<(Vec<u8>, bool)> {
    const HEAD: &[u8] = b"ICC Profile\0\0";
    const MOST: u64 = 16 * 1024 * 1024;
    let end = part.iter().position(|b| *b == 0)?;
    let packed = part.get(end + 2..)?;
    let mut old = Vec::new();
    let mut read = ZlibDecoder::new(packed);
    (&mut read).take(MOST).read_to_end(&mut old).ok()?;
    let new = icc::clean(&old)?;
    let same = new == old && read.total_in() == packed.len() as u64;
    if same && part.starts_with(HEAD) {
        return Some((part.to_vec(), true));
    }
    let mut out = ZlibEncoder::new(HEAD.to_vec(), Compression::default());
    out.write_all(&new).ok()?;
    Some((out.finish().ok()?, same))
}

fn sum(data: &[u8]) -> u32 {
    let mut crc = Crc::new();
    crc.update(data);
    crc.sum()
}

fn text(part: &[u8]) -> Part {
    let name = part.split(|b| *b == 0).next().unwrap_or_default().to_ascii_lowercase();
    match &name[..] {
        b"author" | b"artist" | b"copyright" => Part::Author,
        b"title" => Part::Title,
        b"software" => Part::Program,
        b"creation time" | b"date:create" | b"date:modify" | b"date:timestamp" => Part::Date,
        b"comment" | b"description" | b"parameters" | b"prompt" | b"workflow" => Part::Comment,
        _ => Part::Other,
    }
}
