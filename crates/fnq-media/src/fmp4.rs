//! Writes MP4 in pieces, as the browser wants it for films that it gets bit by bit.

use crate::mp4::aac;
use crate::{Kind, Time, Track};

/// Steps of the clock in a second. Times of all boxes fit without rounding.
pub const CLOCK: u32 = 1_000_000;

fn boxed(name: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let size: usize = 8 + parts.iter().map(|p| p.len()).sum::<usize>();
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(&(size as u32).to_be_bytes());
    out.extend_from_slice(name);
    parts.iter().for_each(|p| out.extend_from_slice(p));
    out
}

fn numbers(list: &[u32]) -> Vec<u8> {
    list.iter().flat_map(|n| n.to_be_bytes()).collect()
}

/// A description of MPEG-4: number, length, content.
fn note(tag: u8, parts: &[&[u8]]) -> Vec<u8> {
    let body = parts.concat();
    let n = body.len() as u32;
    [&[tag, 0x80 | (n >> 21) as u8, 0x80 | (n >> 14 & 127) as u8, 0x80 | (n >> 7 & 127) as u8, (n & 127) as u8][..], &body].concat()
}

/// The entry that tells the decoder what comes, or `None` for a codec that has none here.
fn entry(t: &Track) -> Option<Vec<u8>> {
    let c = &t.config[..];
    if t.kind == Kind::Video {
        let (name, inner) = match t.codec.as_str() {
            "h264" => (b"avc1", boxed(b"avcC", &[c])),
            "hevc" => (b"hvc1", boxed(b"hvcC", &[c])),
            "av1" => (b"av01", boxed(b"av1C", &[c])),
            "vp9" => (b"vp09", boxed(b"vpcC", &[c])),
            _ => return None,
        };
        let (w, h) = (t.shape.width as u16, t.shape.height as u16);
        let mut head = vec![0; 78];
        head[7] = 1;
        head[24..26].copy_from_slice(&w.to_be_bytes());
        head[26..28].copy_from_slice(&h.to_be_bytes());
        head[28..36].copy_from_slice(&numbers(&[0x48_0000, 0x48_0000]));
        head[41] = 1;
        head[75] = 0x18;
        head[76..78].copy_from_slice(&[0xff, 0xff]);
        let shape = match t.shape.shown {
            Some((sw, sh)) => {
                // How wide one point is against its height.
                let (a, b) = (u64::from(sw) * u64::from(t.shape.height), u64::from(sh) * u64::from(t.shape.width));
                let cut = a.max(b) / 60_000 + 1;
                boxed(b"pasp", &[&numbers(&[(a / cut) as u32, (b / cut) as u32])])
            }
            None => Vec::new(),
        };
        return Some(boxed(name, &[&head, &inner, &shape]));
    }
    let (name, inner) = match t.codec.as_str() {
        "aac" => {
            let decoder = note(4, &[&[0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], &note(5, &[c])]);
            (b"mp4a", boxed(b"esds", &[&[0; 4], &note(3, &[&[0, 1, 0], &decoder, &note(6, &[&[2]])])]))
        }
        "flac" => (b"fLaC", boxed(b"dfLa", &[&[0; 4], c.strip_prefix(b"fLaC").unwrap_or(c)])),
        "opus" => {
            // The same numbers as in Ogg, the other way round.
            let head = c.strip_prefix(b"OpusHead").filter(|h| h.len() >= 11)?;
            let turned = [&[0, head[1], head[3], head[2], head[7], head[6], head[5], head[4], head[9], head[8]][..], &head[10..]].concat();
            (b"Opus", boxed(b"dOps", &[&turned]))
        }
        _ => return None,
    };
    let mut head = vec![0; 28];
    head[7] = 1;
    head[16..18].copy_from_slice(&t.channels.to_be_bytes());
    head[18..20].copy_from_slice(&t.bits.max(16).to_be_bytes());
    head[24..28].copy_from_slice(&(t.rate.min(65535) << 16).to_be_bytes());
    Some(boxed(name, &[&head, &inner]))
}

/// The beginning of a stream with this one track.
pub fn init(t: &Track) -> Option<Vec<u8>> {
    let video = t.kind == Kind::Video;
    let stsd = boxed(b"stsd", &[&numbers(&[0, 1]), &entry(t)?]);
    let empty = numbers(&[0, 0]);
    let stbl = boxed(b"stbl", &[&stsd, &boxed(b"stts", &[&empty]), &boxed(b"stsc", &[&empty]), &boxed(b"stsz", &[&numbers(&[0, 0, 0])]), &boxed(b"stco", &[&empty])]);
    let dref = boxed(b"dref", &[&numbers(&[0, 1]), &boxed(b"url ", &[&numbers(&[1])])]);
    let head = if video { boxed(b"vmhd", &[&numbers(&[1, 0, 0])]) } else { boxed(b"smhd", &[&empty]) };
    let minf = boxed(b"minf", &[&head, &boxed(b"dinf", &[&dref]), &stbl]);
    let hdlr = boxed(b"hdlr", &[&numbers(&[0, 0]), if video { b"vide" } else { b"soun" }, &[0; 13]]);
    let mdhd = boxed(b"mdhd", &[&numbers(&[0, 0, 0, CLOCK, 0]), &[0x55, 0xc4, 0, 0]]);
    let mdia = boxed(b"mdia", &[&mdhd, &hdlr, &minf]);
    const ONE: u32 = 0x1_0000;
    const LESS: u32 = 0xffff_0000;
    let (w, h) = (t.shape.width << 16, t.shape.height << 16);
    let matrix = match t.shape.turned {
        90 => [0, ONE, 0, LESS, 0, 0, h, 0, 0x4000_0000],
        180 => [LESS, 0, 0, 0, LESS, 0, w, h, 0x4000_0000],
        270 => [0, LESS, 0, ONE, 0, 0, 0, w, 0x4000_0000],
        _ => [ONE, 0, 0, 0, ONE, 0, 0, 0, 0x4000_0000],
    };
    let tkhd = boxed(b"tkhd", &[&numbers(&[7, 0, 0, 1, 0, 0, 0, 0, 0, if video { 0 } else { 0x100_0000 }]), &numbers(&matrix), &numbers(&if video { [w, h] } else { [0, 0] })]);
    let trak = boxed(b"trak", &[&tkhd, &mdia]);
    let mvhd = boxed(b"mvhd", &[&numbers(&[0, 0, 0, CLOCK, 0, ONE, 0x100_0000, 0, 0, ONE, 0, 0, 0, ONE, 0, 0, 0, 0x4000_0000, 0, 0, 0, 0, 0, 0, 2])]);
    let mvex = boxed(b"mvex", &[&boxed(b"trex", &[&numbers(&[0, 1, 1, 0, 0, 0])])]);
    Some([boxed(b"ftyp", &[b"iso6", &[0; 4], b"iso6mp41"]), boxed(b"moov", &[&mvhd, &trak, &mvex])].concat())
}

/// A packet with everything that the box needs to know.
#[derive(Debug, Clone, PartialEq)]
pub struct Sample {
    pub decoded: Time,
    pub shown: Time,
    pub lasts: Time,
    pub key: bool,
    pub data: Vec<u8>,
}

pub fn fragment(number: u32, samples: &[Sample]) -> Vec<u8> {
    let Some(first) = samples.first() else { return Vec::new() };
    let mut run = Vec::with_capacity(samples.len() * 16);
    for s in samples {
        let look = if s.key { 0x200_0000 } else { 0x101_0000 };
        run.extend_from_slice(&numbers(&[s.lasts.clamp(0, 0x7fff_ffff) as u32, s.data.len() as u32, look, (s.shown - s.decoded).clamp(-0x7fff_ffff, 0x7fff_ffff) as i32 as u32]));
    }
    let build = |offset: u32| {
        let trun = boxed(b"trun", &[&numbers(&[0x0100_0f01, samples.len() as u32, offset]), &run]);
        let tfdt = boxed(b"tfdt", &[&numbers(&[0x0100_0000]), &(first.decoded.max(0) as u64).to_be_bytes()]);
        let traf = boxed(b"traf", &[&boxed(b"tfhd", &[&numbers(&[0x2_0000, 1])]), &tfdt, &trun]);
        boxed(b"moof", &[&boxed(b"mfhd", &[&numbers(&[0, number])]), &traf])
    };
    let size = build(0).len() as u32;
    let mut out = build(size + 8);
    let bytes: usize = samples.iter().map(|s| s.data.len()).sum();
    out.extend_from_slice(&(bytes as u32 + 8).to_be_bytes());
    out.extend_from_slice(b"mdat");
    samples.iter().for_each(|s| out.extend_from_slice(&s.data));
    out
}

/// The head of an ADTS packet: how long the head is, how long all is, and what it says as AudioSpecificConfig.
pub fn adts(data: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let h = data.get(..7)?;
    if h[0] != 0xff || h[1] & 0xf6 != 0xf0 {
        return None;
    }
    let size = usize::from(h[3] & 3) << 11 | usize::from(h[4]) << 3 | usize::from(h[5]) >> 5;
    let head = if h[1] & 1 == 1 { 7 } else { 9 };
    let (kind, rate, channels) = (h[2] >> 6, h[2] >> 2 & 15, (h[2] & 1) << 2 | h[3] >> 6);
    let config = vec![(kind + 1) << 3 | rate >> 1, rate << 7 | channels << 3];
    aac(&config)?;
    (size >= head).then_some((head, size, config))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boxes_have_the_length_they_say() {
        let mut t = Track::new(1, Kind::Audio, "aac");
        (t.config, t.rate, t.channels) = (vec![0x12, 0x10], 44100, 2);
        let head = init(&t).unwrap();
        let first = u32::from_be_bytes(head[..4].try_into().unwrap()) as usize;
        let second = u32::from_be_bytes(head[first..first + 4].try_into().unwrap()) as usize;
        assert_eq!(first + second, head.len());
        let s = |n: Time| Sample { decoded: n * 10, shown: n * 10, lasts: 10, key: true, data: vec![n as u8; 3] };
        let piece = fragment(1, &[s(1), s(2)]);
        let moof = u32::from_be_bytes(piece[..4].try_into().unwrap()) as usize;
        assert_eq!(&piece[moof + 8..], [1, 1, 1, 2, 2, 2]);
        assert!(init(&Track::new(1, Kind::Video, "mpeg2")).is_none());
    }

    #[test]
    fn heads_of_aac_packets() {
        // LC, 44.1 kHz, stereo, 100 bytes, no checksum.
        let head = [0xff, 0xf1, 0x50, 0x80, 0x0c, 0x9f, 0xfc];
        assert_eq!(adts(&head), Some((7, 100, vec![0x12, 0x10])));
        assert_eq!(adts(&[0; 9]), None);
    }
}
