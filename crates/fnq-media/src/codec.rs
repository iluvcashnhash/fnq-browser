//! What the codecs are called, and the little of their insides that a new box needs to know.

use crate::input::{Bits, Bytes};
use crate::{Kind, Track};

/// Our name of a codec, from the id in Matroska.
pub fn from_matroska(id: &str) -> String {
    let known = match id {
        "V_MPEG4/ISO/AVC" => "h264",
        "V_MPEGH/ISO/HEVC" => "hevc",
        "V_AV1" => "av1",
        "V_VP9" => "vp9",
        "V_VP8" => "vp8",
        "V_MPEG1" => "mpeg1",
        "V_MPEG2" => "mpeg2",
        "V_MPEG4/ISO/SP" | "V_MPEG4/ISO/ASP" | "V_MPEG4/ISO/AP" => "mpeg4",
        "V_MPEG4/MS/V3" => "divx3",
        "V_MJPEG" => "mjpeg",
        "V_PRORES" => "prores",
        "V_THEORA" => "theora",
        "A_MPEG/L3" => "mp3",
        "A_MPEG/L2" => "mp2",
        "A_MPEG/L1" => "mp1",
        "A_EAC3" => "eac3",
        "A_FLAC" => "flac",
        "A_OPUS" => "opus",
        "A_VORBIS" => "vorbis",
        "A_ALAC" => "alac",
        "A_TRUEHD" | "A_MLP" => "truehd",
        "A_WAVPACK4" => "wavpack",
        "A_TTA1" => "tta",
        "A_PCM/INT/LIT" => "pcm_le",
        "A_PCM/INT/BIG" => "pcm_be",
        "A_PCM/FLOAT/IEEE" => "pcm_float",
        "S_TEXT/UTF8" | "S_TEXT/ASCII" => "srt",
        "S_TEXT/ASS" | "S_ASS" => "ass",
        "S_TEXT/SSA" | "S_SSA" => "ssa",
        "S_TEXT/WEBVTT" | "D_WEBVTT/SUBTITLES" => "vtt",
        "S_HDMV/PGS" => "pgs",
        "S_VOBSUB" => "vobsub",
        "S_DVBSUB" => "dvbsub",
        _ if id.starts_with("A_AAC") => "aac",
        _ if id.starts_with("A_AC3") => "ac3",
        _ if id.starts_with("A_DTS") => "dts",
        _ if id.starts_with("V_REAL/") || id.starts_with("A_REAL/") => "real",
        _ => return crate::tidy(id),
    };
    known.into()
}

/// The same from the four letters of AVI, QuickTime and others. Large and small letters mean the same.
pub fn from_letters(four: &[u8]) -> String {
    let text: String = four.iter().map(|b| if b.is_ascii_graphic() { char::from(*b) } else { ' ' }).collect();
    let known = match text.trim().to_ascii_lowercase().as_str() {
        "avc1" | "avc3" | "h264" | "x264" | "davc" => "h264",
        "hvc1" | "hev1" | "hevc" | "h265" | "x265" | "dvh1" | "dvhe" => "hevc",
        "av01" | "av1" => "av1",
        "vp09" | "vp90" => "vp9",
        "vp08" | "vp80" => "vp8",
        "mp4v" | "xvid" | "divx" | "dx50" | "fmp4" | "m4s2" | "3iv2" | "rmp4" | "blz0" => "mpeg4",
        "div3" | "div4" | "div5" | "div6" | "mp43" | "mpg3" | "ap41" | "col1" => "divx3",
        "mp42" | "div2" | "mp41" | "mpg4" => "msmpeg4",
        "mpg2" | "mp2v" | "m2v1" | "mpeg" | "hdv1" | "hdv2" | "hdv3" | "xdv1" | "xdv2" | "xdvb" | "xdvc" | "xdvd" | "xdve" | "xdvf" => "mpeg2",
        "mpg1" | "mp1v" | "m1v1" | "pim1" => "mpeg1",
        "mjpg" | "mjpa" | "jpeg" | "dmb1" | "avrn" | "ljpg" => "mjpeg",
        "apch" | "apcn" | "apcs" | "apco" | "ap4h" | "ap4x" => "prores",
        "h263" | "s263" | "u263" => "h263",
        "wmv1" => "wmv1",
        "wmv2" => "wmv2",
        "wmv3" => "wmv3",
        "wvc1" | "wmva" | "vc-1" => "vc1",
        "flv1" => "flv1",
        "svq1" | "svq3" => "sorenson",
        "cvid" => "cinepak",
        "mp4a" => "aac",
        "ac-3" | "sac3" => "ac3",
        "ec-3" => "eac3",
        "alac" => "alac",
        "flac" => "flac",
        "opus" => "opus",
        ".mp3" => "mp3",
        "dtsc" | "dtsh" | "dtsl" | "dtse" => "dts",
        "samr" | "sawb" => "amr",
        "sowt" => "pcm_le",
        "twos" | "in24" | "in32" => "pcm_be",
        "fl32" | "fl64" => "pcm_float",
        "tx3g" | "text" => "tx3g",
        "wvtt" => "wvtt",
        other => return other.to_owned(),
    };
    known.into()
}

/// The same from the number of a sound in AVI and ASF.
pub fn from_number(tag: u16) -> String {
    match tag {
        0x0001 => "pcm_le",
        0x0003 => "pcm_float",
        0x0050 => "mp2",
        0x0055 => "mp3",
        0x00ff | 0x706d | 0x1600 => "aac",
        0x2000 => "ac3",
        0x2001 => "dts",
        0x0160 | 0x0161 => "wma",
        0x0162 => "wmapro",
        0x0163 => "wmalossless",
        0x000a => "wmavoice",
        0x674f..=0x6771 => "vorbis",
        0xf1ac => "flac",
        0x0002 | 0x0011 => "adpcm",
        _ => return format!("0x{tag:04x}"),
    }
    .into()
}

/// How people call it.
pub fn label(codec: &str) -> String {
    match codec {
        "h264" => "H.264",
        "hevc" => "HEVC",
        "av1" => "AV1",
        "vp9" => "VP9",
        "vp8" => "VP8",
        "mpeg1" => "MPEG-1",
        "mpeg2" => "MPEG-2",
        "mpeg4" => "MPEG-4 (DivX, Xvid)",
        "divx3" | "msmpeg4" => "DivX 3",
        "mjpeg" => "Motion JPEG",
        "prores" => "ProRes",
        "h263" => "H.263",
        "flv1" => "Sorenson Spark",
        "vp6" => "VP6",
        "wmv1" | "wmv2" | "wmv3" => "Windows Media Video",
        "vc1" => "VC-1",
        "sorenson" => "Sorenson Video",
        "cinepak" => "Cinepak",
        "theora" => "Theora",
        "real" => "RealMedia",
        "aac" => "AAC",
        "mp1" => "MP1",
        "mp2" => "MP2",
        "mp3" => "MP3",
        "ac3" => "Dolby Digital",
        "eac3" => "Dolby Digital Plus",
        "truehd" => "Dolby TrueHD",
        "dts" => "DTS",
        "flac" => "FLAC",
        "alac" => "Apple Lossless",
        "opus" => "Opus",
        "vorbis" => "Vorbis",
        "wavpack" => "WavPack",
        "tta" => "TTA",
        "wma" | "wmapro" | "wmalossless" | "wmavoice" => "Windows Media Audio",
        "amr" => "AMR",
        "adpcm" => "ADPCM",
        "pcm_le" | "pcm_be" | "pcm_float" => "PCM",
        "srt" => "SRT",
        "ass" | "ssa" => "ASS",
        "vtt" | "wvtt" => "WebVTT",
        "tx3g" => "MP4",
        "pgs" => "PGS",
        "vobsub" => "VobSub",
        "dvbsub" => "DVB",
        other => return other.to_owned(),
    }
    .into()
}

/// The name that the browser knows it by, if it can play it at all.
pub fn mime(track: &Track) -> Option<String> {
    let c = &track.config;
    match track.codec.as_str() {
        "h264" => Some(match c.get(1..4) {
            Some([a, b, l]) => format!("avc1.{a:02x}{b:02x}{l:02x}"),
            _ => "avc1.640028".into(),
        }),
        "hevc" => hevc_name(c),
        "av1" => Some(av1_name(c)),
        "vp9" => Some(match c.get(4..7) {
            Some([profile, level, depth]) => format!("vp09.{profile:02}.{level:02}.{:02}", depth >> 4),
            _ => "vp09.00.41.08".into(),
        }),
        "vp8" => Some("vp8".into()),
        "aac" => Some(format!("mp4a.40.{}", c.first().map(|b| b >> 3).filter(|t| *t > 0 && *t < 31).unwrap_or(2))),
        "mp3" => Some("mp3".into()),
        "flac" => Some("flac".into()),
        "opus" => Some("opus".into()),
        "vorbis" => Some("vorbis".into()),
        _ => None,
    }
    .filter(|_| track.kind != Kind::Text)
}

fn hevc_name(c: &[u8]) -> Option<String> {
    let (head, compatible, level) = (*c.get(1)?, u32::from_be_bytes(c.get(2..6)?.try_into().ok()?), *c.get(12)?);
    let space = ["", "A", "B", "C"][usize::from(head >> 6)];
    let tier = if head & 0x20 == 0 { 'L' } else { 'H' };
    let mut out = format!("hvc1.{space}{}.{:x}.{tier}{level}", head & 31, compatible.reverse_bits());
    let limits = c.get(6..12)?;
    for b in &limits[..limits.iter().rposition(|b| *b != 0).map_or(0, |p| p + 1)] {
        out.push_str(&format!(".{b:x}"));
    }
    Some(out)
}

fn av1_name(c: &[u8]) -> String {
    let (Some(a), Some(b)) = (c.get(1), c.get(2)) else { return "av01.0.08M.08".into() };
    let depth = match (b & 0x40 != 0, b & 0x20 != 0) {
        (false, _) => 8,
        (true, false) => 10,
        (true, true) => 12,
    };
    format!("av01.{}.{:02}{}.{depth:02}", a >> 5, a & 31, if b & 0x80 == 0 { 'M' } else { 'H' })
}

/* ---------- pieces of H.264 and H.265 ---------- */

/// The pieces between the start codes `00 00 01`.
pub fn pieces(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= data.len() {
        if data[i + 2] > 1 {
            i += 3;
        } else if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
            starts.push(i + 3);
            i += 3;
        } else {
            i += 1;
        }
    }
    starts
        .iter()
        .enumerate()
        .map(|(n, from)| {
            let end = starts.get(n + 1).map_or(data.len(), |next| next - 3);
            let piece = &data[*from..end];
            &piece[..piece.iter().rposition(|b| *b != 0).map_or(0, |p| p + 1)]
        })
        .filter(|p| !p.is_empty())
        .collect()
}

/// The pieces of a packet from Matroska or MP4, where a length stands before each.
pub fn measured(data: &[u8], size: usize) -> Vec<&[u8]> {
    let mut b = Bytes::new(data);
    let mut out = Vec::new();
    while let Some(piece) = b.uint(size).and_then(|n| b.take(n as usize)) {
        if !piece.is_empty() {
            out.push(piece);
        }
    }
    out
}

pub fn with_lengths<'a>(pieces: impl IntoIterator<Item = &'a [u8]>) -> Vec<u8> {
    let mut out = Vec::new();
    for p in pieces {
        out.extend_from_slice(&(p.len() as u32).to_be_bytes());
        out.extend_from_slice(p);
    }
    out
}

/// Takes out the bytes that only keep start codes from appearing by chance.
fn plain(piece: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(piece.len());
    let mut zeros = 0;
    for &b in piece {
        if zeros >= 2 && b == 3 {
            zeros = 0;
            continue;
        }
        zeros = if b == 0 { zeros + 1 } else { 0 };
        out.push(b);
    }
    out
}

/// What the head of an H.264 stream says.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Avc {
    pub width: u32,
    pub height: u32,
    pub shown: Option<(u32, u32)>,
    /// Pictures a second, if they come evenly.
    pub rate: Option<f64>,
    frame_num_bits: u32,
    order_type: u32,
    order_bits: u32,
    planes: bool,
    whole_frames: bool,
}

pub fn avc(sps: &[u8]) -> Option<Avc> {
    let sps = plain(sps);
    let mut b = Bits::new(sps.get(1..)?);
    let profile = b.bits(8)?;
    b.skip(16);
    b.ue()?;
    let (mut chroma, mut planes) = (1, false);
    if [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].contains(&profile) {
        chroma = b.ue()?;
        if chroma == 3 {
            planes = b.bit()? == 1;
        }
        b.ue()?;
        b.ue()?;
        b.bit()?;
        if b.bit()? == 1 {
            for i in 0..if chroma == 3 { 12 } else { 8 } {
                if b.bit()? == 1 {
                    let (mut last, mut next) = (8i32, 8i32);
                    for _ in 0..if i < 6 { 16 } else { 64 } {
                        if next != 0 {
                            next = (last + b.se()?) & 255;
                        }
                        last = if next == 0 { last } else { next };
                    }
                }
            }
        }
    }
    let frame_num_bits = b.ue()? + 4;
    let order_type = b.ue()?;
    let mut order_bits = 0;
    match order_type {
        0 => order_bits = b.ue()? + 4,
        1 => {
            b.bit()?;
            b.se()?;
            b.se()?;
            for _ in 0..b.ue()?.min(255) {
                b.se()?;
            }
        }
        _ => {}
    }
    b.ue()?;
    b.bit()?;
    let (across, down) = (b.ue()?.checked_add(1)?, b.ue()?.checked_add(1)?);
    let whole_frames = b.bit()? == 1;
    if !whole_frames {
        b.bit()?;
    }
    b.bit()?;
    let (mut width, mut height) = (across.checked_mul(16)?, down.checked_mul(if whole_frames { 16 } else { 32 })?);
    if b.bit()? == 1 {
        let (l, r, t, m) = (b.ue()?, b.ue()?, b.ue()?, b.ue()?);
        let x = if chroma == 1 || chroma == 2 { 2 } else { 1 };
        let y = if chroma == 1 { 2 } else { 1 } * if whole_frames { 1 } else { 2 };
        width = width.checked_sub(l.checked_add(r)?.checked_mul(x)?)?;
        height = height.checked_sub(t.checked_add(m)?.checked_mul(y)?)?;
    }
    if width == 0 || height == 0 || width > 16384 || height > 16384 || frame_num_bits > 16 || order_bits > 16 {
        return None;
    }
    let mut out = Avc { width, height, shown: None, rate: None, frame_num_bits, order_type, order_bits, planes, whole_frames };
    if b.bit() == Some(1) {
        let _ = avc_extra(&mut b, &mut out);
    }
    Some(out)
}

fn avc_extra(b: &mut Bits, out: &mut Avc) -> Option<()> {
    const RATIOS: [(u32, u32); 17] =
        [(1, 1), (1, 1), (12, 11), (10, 11), (16, 11), (40, 33), (24, 11), (20, 11), (32, 11), (80, 33), (18, 11), (15, 11), (64, 33), (160, 99), (4, 3), (3, 2), (2, 1)];
    if b.bit()? == 1 {
        let kind = b.bits(8)?;
        let (x, y) = if kind == 255 { (b.bits(16)?, b.bits(16)?) } else { *RATIOS.get(kind as usize)? };
        if x != y && x > 0 && y > 0 {
            out.shown = Some(((u64::from(out.width) * u64::from(x) / u64::from(y)).clamp(1, 32768) as u32, out.height));
        }
    }
    if b.bit()? == 1 {
        b.bit()?;
    }
    if b.bit()? == 1 {
        b.bits(4)?;
        if b.bit()? == 1 {
            b.bits(24)?;
        }
    }
    if b.bit()? == 1 {
        b.ue()?;
        b.ue()?;
    }
    if b.bit()? == 1 {
        let (unit, scale) = (b.bits(32)?, b.bits(32)?);
        b.bit()?;
        if unit > 0 && scale > 0 {
            out.rate = Some(f64::from(scale) / f64::from(unit) / 2.0).filter(|r| (1.0..=300.0).contains(r));
        }
    }
    Some(())
}

impl Avc {
    /// The number by which pictures are put in order, and whether counting begins anew here.
    /// `None` if this piece is no picture, or is counted in a way that means "in the order in which it comes".
    pub fn order(&self, piece: &[u8]) -> Option<(u32, bool)> {
        let kind = piece.first()? & 31;
        if !matches!(kind, 1 | 5) || self.order_type != 0 {
            return None;
        }
        let head = plain(piece.get(1..piece.len().min(40))?);
        let mut b = Bits::new(&head);
        b.ue()?;
        b.ue()?;
        b.ue()?;
        if self.planes {
            b.bits(2)?;
        }
        b.bits(self.frame_num_bits)?;
        if !self.whole_frames && b.bit()? == 1 {
            b.bit()?;
        }
        if kind == 5 {
            b.ue()?;
        }
        Some((b.bits(self.order_bits)?, kind == 5))
    }

    pub fn order_range(&self) -> u32 {
        1 << self.order_bits
    }
}

/// The head of an MP4 track of H.264.
pub fn avc_config(sps: &[u8], pps: &[u8]) -> Vec<u8> {
    let mut out = vec![1, sps.get(1).copied().unwrap_or(100), sps.get(2).copied().unwrap_or(0), sps.get(3).copied().unwrap_or(40), 0xff, 0xe1];
    out.extend_from_slice(&(sps.len() as u16).to_be_bytes());
    out.extend_from_slice(sps);
    out.push(1);
    out.extend_from_slice(&(pps.len() as u16).to_be_bytes());
    out.extend_from_slice(pps);
    out
}

/// The heads that lie in an avcC: the first SPS and all pieces.
pub fn avc_heads(config: &[u8]) -> Option<(usize, Vec<Vec<u8>>)> {
    let mut b = Bytes::new(config);
    let size = usize::from(b.take(5)?.get(4)? & 3) + 1;
    let mut out = Vec::new();
    for mask in [31, 255] {
        for _ in 0..b.u8()? & mask {
            let n = b.u16()?;
            out.push(b.take(n.into())?.to_vec());
        }
    }
    Some((size, out))
}

/// The head of an MP4 track of H.265, from its VPS, SPS and PPS.
pub fn hevc_config(vps: &[u8], sps: &[u8], pps: &[u8]) -> Option<Vec<u8>> {
    let inside = plain(sps);
    // Two bytes of the piece, one with the layers, and then twelve with profile, tier and level.
    let layers = (inside.get(2)? >> 1 & 7) + 1;
    let profile = inside.get(3..15)?;
    let mut out = vec![1];
    out.extend_from_slice(profile);
    let (chroma, luma_bits, chroma_bits) = hevc_shape(sps).map_or((1, 0, 0), |s| (s.chroma, s.luma_bits, s.chroma_bits));
    out.extend_from_slice(&[0xf0, 0, 0xfc, 0xfc | chroma as u8, 0xf8 | luma_bits as u8, 0xf8 | chroma_bits as u8, 0, 0, layers << 3 | 4 | 3, 3]);
    for (kind, piece) in [(32, vps), (33, sps), (34, pps)] {
        out.extend_from_slice(&[0x80 | kind, 0, 1]);
        out.extend_from_slice(&(piece.len() as u16).to_be_bytes());
        out.extend_from_slice(piece);
    }
    Some(out)
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hevc {
    pub width: u32,
    pub height: u32,
    pub chroma: u32,
    pub luma_bits: u32,
    pub chroma_bits: u32,
}

pub fn hevc_shape(sps: &[u8]) -> Option<Hevc> {
    let sps = plain(sps);
    let mut b = Bits::new(sps.get(2..)?);
    b.bits(4)?;
    let layers = b.bits(3)?;
    b.bit()?;
    b.skip(88);
    b.bits(8)?;
    let mut present = Vec::new();
    for _ in 0..layers {
        present.push((b.bit()?, b.bit()?));
    }
    if layers > 0 {
        b.skip(2 * (8 - layers as usize));
    }
    for (profile, level) in present {
        b.skip(88 * profile as usize + 8 * level as usize);
    }
    b.ue()?;
    let chroma = b.ue()?;
    if chroma == 3 {
        b.bit()?;
    }
    let (mut width, mut height) = (b.ue()?, b.ue()?);
    if b.bit()? == 1 {
        let (l, r, t, m) = (b.ue()?, b.ue()?, b.ue()?, b.ue()?);
        let (x, y) = (if chroma == 1 || chroma == 2 { 2 } else { 1 }, if chroma == 1 { 2 } else { 1 });
        width = width.checked_sub(l.checked_add(r)?.checked_mul(x)?)?;
        height = height.checked_sub(t.checked_add(m)?.checked_mul(y)?)?;
    }
    let (luma_bits, chroma_bits) = (b.ue()?, b.ue()?);
    (width > 0 && height > 0 && width <= 16384 && height <= 16384 && chroma < 4 && luma_bits < 8 && chroma_bits < 8).then_some(Hevc { width, height, chroma, luma_bits, chroma_bits })
}

/// Whether decoding can begin with this picture.
pub fn begins(codec: &str, pieces: &[&[u8]]) -> bool {
    pieces.iter().any(|p| match codec {
        "h264" => p[0] & 31 == 5,
        "hevc" => (16..=21).contains(&(p[0] >> 1 & 63)),
        _ => false,
    })
}

/// The head of an MP4 track of VP9, from the first picture that can be decoded alone.
pub fn vp9_config(frame: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let mut b = Bits::new(frame);
    if b.bits(2)? != 2 {
        return None;
    }
    let profile = b.bit()? | b.bit()? << 1;
    if profile == 3 {
        b.bit()?;
    }
    // Not a repeated picture, and a key picture.
    if b.bit()? == 1 || b.bit()? == 1 {
        return None;
    }
    b.skip(2);
    if b.bits(24)? != 0x49_8342 {
        return None;
    }
    let depth = if profile >= 2 { 10 + 2 * b.bit()? } else { 8 };
    let space = b.bits(3)?;
    let (mut full, mut chroma) = (1, 3);
    if space != 7 {
        full = b.bit()?;
        chroma = if profile & 1 == 1 { if b.bit()? == 1 { 2 } else { 3 } } else { 1 };
    }
    let dots = u64::from(width) * u64::from(height);
    let level = [(36864, 10), (73728, 11), (122_880, 20), (245_760, 21), (552_960, 30), (983_040, 31), (2_228_224, 41), (8_912_896, 51)].iter().find(|(most, _)| dots <= *most).map_or(62, |(_, l)| *l);
    Some(vec![1, 0, 0, 0, profile as u8, level, (depth << 4 | chroma << 1 | full) as u8, 2, 2, 2, 0, 0])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_of_variable_length() {
        // 1, 010, 011, 00100
        let mut b = Bits::new(&[0b1010_0110, 0b0100_0000]);
        assert_eq!([b.ue(), b.ue(), b.ue(), b.ue()], [Some(0), Some(1), Some(2), Some(3)]);
        assert_eq!(Bits::new(&[0; 8]).ue(), None);
    }

    #[test]
    fn splits_at_start_codes() {
        assert_eq!(pieces(&[0, 0, 0, 1, 9, 8, 0, 0, 1, 7, 0, 0, 0, 1, 5]), [&[9u8, 8][..], &[7], &[5]]);
        assert!(pieces(&[1, 2, 3]).is_empty());
        let joined = with_lengths([&[1u8, 2][..], &[3]]);
        assert_eq!(measured(&joined, 4), [&[1u8, 2][..], &[3]]);
        assert_eq!(measured(&[0, 0, 0, 9, 1], 4), Vec::<&[u8]>::new());
    }

    #[test]
    fn names_for_the_browser() {
        let mut t = Track::new(1, Kind::Video, "hevc");
        t.config = vec![1, 1, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93];
        assert_eq!(mime(&t).unwrap(), "hvc1.1.6.L93.90");
        t.codec = "av1".into();
        t.config = vec![0x81, 0x05, 0x0c, 0];
        assert_eq!(mime(&t).unwrap(), "av01.0.05M.08");
        t.codec = "mpeg2".into();
        assert_eq!(mime(&t), None);
    }
}
