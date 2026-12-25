//! Windows Media. Its sound can be decoded. Its pictures cannot, so only the head is read, to say what is inside.

use crate::input::{Bytes, Input};
use crate::{Error, Info, Kind, Result, Track, codec, tidy};

const HEAD: [u8; 16] = [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c];

pub fn is(head: &[u8]) -> bool {
    head.starts_with(&HEAD)
}

fn wide(d: &[u8]) -> String {
    tidy(&encoding_rs::UTF_16LE.decode_without_bom_handling(d).0.replace('\0', ""))
}

pub fn info(mut i: Input) -> Result<Info> {
    i.skip(16);
    let size = i.u64le()?;
    if !(30..16 * 1024 * 1024).contains(&size) {
        return Err(Error::Broken);
    }
    i.skip(6);
    let data = i.take((size as usize - 30).min(i.left() as usize))?;
    let mut info = Info { format: "Windows Media", ..Info::default() };
    let mut b = Bytes::new(&data);
    while let (Some(name), Some(size)) = (b.take(16), b.u64le()) {
        let Some(d) = usize::try_from(size).ok().and_then(|s| s.checked_sub(24)).and_then(|n| b.take(n)) else { break };
        match name[..4] {
            // File properties: length and what of it is only waiting.
            [0xa1, 0xdc, 0xab, 0x8c] => {
                let mut p = Bytes::new(d.get(40..).unwrap_or_default());
                if let (Some(length), Some(_), Some(wait), Some(flags)) = (p.u64le(), p.u64le(), p.u64le(), p.u32le()) {
                    if flags & 1 == 0 {
                        info.length = (length as f64 / 1e7 - wait as f64 / 1e3).max(0.0);
                    }
                }
            }
            [0x91, 0x07, 0xdc, 0xb7] => {
                if let Some(t) = track(d) {
                    info.tracks.push(t);
                }
            }
            [0x33, 0x26, 0xb2, 0x75] => {
                let mut p = Bytes::new(d);
                let sizes: Vec<usize> = (0..5).filter_map(|_| p.u16le()).map(usize::from).collect();
                if let [title, artist, ..] = sizes[..] {
                    info.title = p.take(title).map(wide).unwrap_or_default();
                    info.artist = p.take(artist).map(wide).unwrap_or_default();
                }
            }
            // Content encryption, old and new.
            [0xfb, 0xb3, 0x11, 0x22] | [0x14, 0xe6, 0x8a, 0x29] => return Err(Error::Locked),
            _ => {}
        }
    }
    if info.tracks.is_empty() { Err(Error::Broken) } else { Ok(info) }
}

fn track(d: &[u8]) -> Option<Track> {
    let kind = d.get(..4)?;
    let id = u32::from(u16::from_le_bytes(d.get(48..50)?.try_into().ok()?) & 0x7f);
    let more = d.get(54..)?;
    if kind == [0x40, 0x9e, 0x69, 0xf8] {
        let mut b = Bytes::new(more);
        let mut t = Track::new(id, Kind::Audio, &codec::from_number(b.u16le()?));
        (t.channels, t.rate) = (b.u16le()?, b.u32le()?);
        t.default = true;
        return Some(t);
    }
    if kind == [0xc0, 0xef, 0x19, 0xbc] {
        let mut b = Bytes::new(more);
        let (w, h) = (b.u32le()?, b.u32le()?);
        let mut t = Track::new(id, Kind::Video, &codec::from_letters(more.get(27..31)?));
        (t.shape.width, t.shape.height, t.default) = (w, h, true);
        return Some(t);
    }
    None
}
