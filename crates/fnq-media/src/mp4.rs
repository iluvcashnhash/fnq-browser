//! MP4, MOV, M4A, M4B, 3GP, whole or in fragments.

use crate::codec;
use crate::input::{Bytes, Input};
use crate::{Chapter, Demux, Error, Info, Kind, Packet, Result, SECOND, Time, Track, seconds, tidy};

const MOST_HEAD: u64 = 256 * 1024 * 1024;
const MOST_SAMPLES: usize = 8_000_000;
const MOST_PACKET: u32 = 128 * 1024 * 1024;

/// Boxes that are in memory. Ends quietly at the first broken one.
fn boxes(data: &[u8]) -> impl Iterator<Item = ([u8; 4], &[u8])> {
    let mut b = Bytes::new(data);
    std::iter::from_fn(move || {
        let size = b.u32()? as usize;
        let name = b.take(4)?.try_into().ok()?;
        let size = match size {
            0 => b.left(),
            1 => usize::try_from(b.u64()?).ok()?.checked_sub(16)?,
            _ => size.checked_sub(8)?,
        };
        Some((name, b.take(size.min(b.left()))?))
    })
}

fn find<'a>(data: &'a [u8], name: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(data).find(|(n, _)| n == name).map(|(_, d)| d)
}

fn path<'a>(data: &'a [u8], names: &[&[u8; 4]]) -> Option<&'a [u8]> {
    names.iter().try_fold(data, |d, n| find(d, n))
}

#[derive(Debug, Clone, Copy)]
struct Sample {
    at: u64,
    size: u32,
    /// Both in the clock of the track.
    decoded: i64,
    shown: i64,
    lasts: u32,
    key: bool,
}

#[derive(Default)]
struct Trak {
    id: u32,
    scale: u32,
    /// What the edit list moves the whole track by, in microseconds.
    shift: Time,
    table: Vec<u8>,
    chapters: Vec<u32>,
    /// What a fragment takes when it says nothing else: length, size, flags.
    usual: (u32, u32, u32),
}

pub struct Mp4 {
    input: Input,
    info: Info,
    traks: Vec<Trak>,
    /// Places of the fragments, if there are any.
    fragments: Vec<u64>,
    chosen: Option<u32>,
    samples: Vec<Sample>,
    next: usize,
}

impl Mp4 {
    pub fn open(mut i: Input) -> Result<Self> {
        let (mut moov, mut fragments, mut format) = (None, Vec::new(), "MP4");
        let mut seen = 0;
        while i.left() >= 8 {
            let from = i.at();
            let mut size = u64::from(i.u32()?);
            let name = i.array::<4>()?;
            if size == 1 {
                size = i.u64()?;
            } else if size == 0 {
                size = i.size() - from;
            }
            let end = from.checked_add(size).filter(|e| *e >= i.at());
            let known = [b"ftyp", b"moov", b"mdat", b"free", b"skip", b"wide", b"moof", b"sidx", b"styp", b"pnot", b"uuid", b"udta", b"mfra", b"emsg", b"meta", b"prft", b"PICT"].contains(&&name);
            if !known && seen == 0 {
                return Err(Error::Unknown);
            }
            let Some(end) = end.filter(|_| known || name.iter().all(u8::is_ascii_graphic)) else { break };
            seen += 1;
            match &name {
                b"ftyp" => match &i.array::<4>()? {
                    b"qt  " => format = "MOV",
                    b"M4A " | b"M4B " => format = "M4A",
                    b"heic" | b"mif1" | b"avif" | b"heix" | b"msf1" | b"hevc" | b"crx " => return Err(Error::Unknown),
                    _ => {}
                },
                b"moov" if moov.is_none() => {
                    let left = (end - i.at()).min(i.left());
                    if left > MOST_HEAD {
                        return Err(Error::Broken);
                    }
                    moov = Some(i.take(left as usize)?);
                }
                b"moof" if fragments.len() < 1_000_000 => fragments.push(from),
                _ => {}
            }
            i.go(end);
        }
        let moov = moov.ok_or(if seen > 0 { Error::Broken } else { Error::Unknown })?;
        let mut m = Mp4 { input: i, info: Info { format, ..Info::default() }, traks: Vec::new(), fragments, chosen: None, samples: Vec::new(), next: 0 };
        m.head(&moov)?;
        Ok(m)
    }

    fn head(&mut self, moov: &[u8]) -> Result<()> {
        let packed = find(moov, b"cmov").and_then(|c| find(c, b"cmvd")).and_then(|d| miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(d.get(4..)?, 64 << 20).ok());
        if let Some(plain) = &packed {
            return self.head(find(plain, b"moov").ok_or(Error::Broken)?);
        }
        let (scale, length) = find(moov, b"mvhd").and_then(clock).unwrap_or((1000, 0));
        self.info.length = length as f64 / f64::from(scale);
        for (_, trak) in boxes(moov).filter(|(n, _)| n == b"trak").take(200) {
            if let Some((trak, track)) = trak_of(trak, scale) {
                if let Some(t) = track {
                    self.info.tracks.push(t);
                }
                self.traks.push(trak);
            }
        }
        for (_, trex) in find(moov, b"mvex").into_iter().flat_map(boxes).filter(|(n, _)| n == b"trex") {
            let mut b = Bytes::new(trex);
            let v: Vec<u32> = std::iter::from_fn(|| b.u32()).take(6).collect();
            if let [_, id, _, lasts, size, flags] = v[..]
                && let Some(t) = self.traks.iter_mut().find(|t| t.id == id)
            {
                t.usual = (lasts, size, flags);
            }
        }
        if self.info.tracks.is_empty() {
            return Err(Error::Broken);
        }
        // A trailing cover of the film is a track to some programs.
        if let Some(udta) = find(moov, b"udta") {
            self.notes(udta);
        }
        if let Some(meta) = find(moov, b"meta") {
            self.meta(meta);
        }
        if self.info.chapters.is_empty() {
            self.text_chapters();
        }
        // Names and pictures of chapters are tracks of their own, but nothing to watch or read.
        let about: Vec<u32> = self.traks.iter().flat_map(|t| t.chapters.iter().copied()).collect();
        self.info.tracks.retain(|t| !about.contains(&t.id));
        if self.info.tracks.is_empty() {
            return Err(Error::Broken);
        }
        if self.info.length <= 0.0 && !self.fragments.is_empty() {
            let first = self.info.tracks[0].id;
            self.choose(first)?;
            let scale = self.traks.iter().find(|t| t.id == first).map_or(1, |t| t.scale);
            self.info.length = self.samples.last().map_or(0.0, |s| (s.shown + i64::from(s.lasts)) as f64 / f64::from(scale));
            self.chosen = None;
        }
        Ok(())
    }

    fn notes(&mut self, udta: &[u8]) {
        if let Some(meta) = find(udta, b"meta") {
            self.meta(meta);
        }
        // Chapters as Nero writes them.
        if let Some(chpl) = find(udta, b"chpl") {
            let mut b = Bytes::new(chpl);
            let newer = b.u8() == Some(1);
            b.take(3);
            if newer {
                b.take(4);
            }
            let count = b.u8().unwrap_or(0);
            for _ in 0..count {
                let (Some(at), Some(n)) = (b.u64(), b.u8()) else { break };
                let Some(title) = b.take(n.into()) else { break };
                self.info.chapters.push(Chapter { at: at as f64 / 1e7, title: tidy(&String::from_utf8_lossy(title)) });
            }
        }
    }

    fn meta(&mut self, meta: &[u8]) {
        // In QuickTime this box has no version in front.
        let inside = if meta.get(4..8) == Some(b"hdlr") { meta } else { meta.get(4..).unwrap_or_default() };
        for (name, item) in find(inside, b"ilst").into_iter().flat_map(boxes) {
            let Some(data) = find(item, b"data").and_then(|d| Some((d.get(3)?, d.get(8..)?))) else { continue };
            let text = || tidy(&String::from_utf8_lossy(data.1));
            match &name {
                b"\xa9nam" => self.info.title = text(),
                b"\xa9ART" => self.info.artist = text(),
                b"aART" if self.info.artist.is_empty() => self.info.artist = text(),
                b"\xa9alb" => self.info.album = text(),
                b"\xa9lyr" => self.info.lyrics = String::from_utf8_lossy(data.1).chars().take(200_000).collect(),
                b"covr" if self.info.cover.is_none() => self.info.cover = Some(data.1.to_vec()),
                _ => {}
            }
        }
    }

    /// Chapters as Apple writes them: a track of small texts that another track names.
    fn text_chapters(&mut self) {
        let Some(id) = self.traks.iter().flat_map(|t| &t.chapters).copied().find(|c| self.info.tracks.iter().any(|t| t.id == *c && t.kind == Kind::Text)) else { return };
        if self.choose(id).is_err() {
            return;
        }
        let scale = self.traks.iter().find(|t| t.id == id).map_or(1, |t| t.scale);
        for s in self.samples.clone().into_iter().filter(|s| s.size < 4096).take(5000) {
            self.input.go(s.at);
            let Ok(data) = self.input.take(s.size as usize) else { break };
            let Some(text) = data.get(..2).and_then(|n| data.get(2..2 + usize::from(u16::from_be_bytes([n[0], n[1]])))) else { continue };
            let title = match text {
                [0xfe, 0xff, rest @ ..] => String::from_utf16_lossy(&rest.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()),
                _ => String::from_utf8_lossy(text).into_owned(),
            };
            self.info.chapters.push(Chapter { at: s.shown as f64 / f64::from(scale), title: tidy(&title) });
        }
        self.chosen = None;
    }

    /// Writes down where every sample of one track lies.
    fn choose(&mut self, id: u32) -> Result<()> {
        if self.chosen == Some(id) {
            return Ok(());
        }
        let trak = self.traks.iter().find(|t| t.id == id).ok_or(Error::Broken)?;
        self.samples = table(&trak.table).unwrap_or_default();
        let (usual, places) = (trak.usual, self.fragments.clone());
        let mut clock = self.samples.last().map_or(0, |s| s.decoded + i64::from(s.lasts));
        for place in places {
            self.input.go(place);
            let (size, name) = (self.input.u32()?, self.input.array::<4>()?);
            if &name != b"moof" || size < 8 || u64::from(size) > MOST_HEAD {
                break;
            }
            let Ok(moof) = self.input.take(size as usize - 8) else { break };
            fragment(&moof, place, id, usual, &mut clock, &mut self.samples);
            if self.samples.len() > MOST_SAMPLES {
                break;
            }
        }
        self.chosen = Some(id);
        self.next = 0;
        Ok(())
    }
}

/// Clock and length from `mvhd` or `mdhd`.
fn clock(data: &[u8]) -> Option<(u32, u64)> {
    let mut b = Bytes::new(data);
    let wide = b.u32()? >> 24 == 1;
    b.take(if wide { 16 } else { 8 })?;
    let scale = b.u32()?;
    let length = if wide { b.u64()? } else { u64::from(b.u32()?) };
    let unknown = if wide { u64::MAX } else { u64::from(u32::MAX) };
    (scale > 0).then_some((scale, if length == unknown { 0 } else { length }))
}

fn trak_of(trak: &[u8], film: u32) -> Option<(Trak, Option<Track>)> {
    let tkhd = find(trak, b"tkhd")?;
    let mut b = Bytes::new(tkhd);
    let flags = b.u32()?;
    b.take(if flags >> 24 == 1 { 16 } else { 8 })?;
    let id = b.u32()?;
    let matrix = tkhd.get(if flags >> 24 == 1 { 52 } else { 40 }..)?;
    let mdia = find(trak, b"mdia")?;
    let mdhd = find(mdia, b"mdhd")?;
    let (scale, _) = clock(mdhd)?;
    let stbl = path(mdia, &[b"minf", b"stbl"])?;
    let kind = find(mdia, b"hdlr").and_then(|h| h.get(8..12));
    let mut out = Trak { id, scale, table: stbl.to_vec(), ..Trak::default() };
    if let Some(chap) = path(trak, &[b"tref", b"chap"]) {
        out.chapters = chap.chunks_exact(4).map(|c| u32::from_be_bytes([c[0], c[1], c[2], c[3]])).collect();
    }
    if let Some(elst) = path(trak, &[b"edts", b"elst"]) {
        out.shift = edits(elst, film, scale).unwrap_or(0);
    }
    let kind = match kind {
        Some(b"vide") => Kind::Video,
        Some(b"soun") => Kind::Audio,
        Some(b"text" | b"sbtl" | b"subt") => Kind::Text,
        _ => return Some((out, None)),
    };
    let stsd = find(stbl, b"stsd")?;
    let (four, entry) = boxes(stsd.get(8..)?).next()?;
    let mut t = Track::new(id, kind, &codec::from_letters(&four));
    t.default = flags & 1 == 1;
    let lang = mdhd.get(if mdhd.first() == Some(&1) { 32 } else { 20 }..)?;
    let lang = u16::from_be_bytes([*lang.first()?, *lang.get(1)?]);
    if lang > 0x400 {
        t.lang = [10, 5, 0].iter().map(|s| char::from((lang >> s & 31) as u8 + 0x60)).collect();
        if t.lang == "und" {
            t.lang.clear();
        }
    }
    if let Some(name) = path(trak, &[b"udta", b"name"]) {
        t.name = tidy(&String::from_utf8_lossy(name));
    }
    match kind {
        Kind::Video => {
            picture(&mut t, entry, matrix)?;
            if t.codec == "prores" {
                // As in Matroska: the letters say which of its kinds it is.
                t.config = four.to_vec();
            }
        }
        Kind::Audio => sound(&mut t, entry, &four)?,
        Kind::Text => {}
    }
    if four == *b"encv" || four == *b"enca" || four == *b"drmi" || four == *b"drms" {
        t.codec = "locked".into();
    }
    Some((out, Some(t)))
}

/// How far the edit list moves the track. Films with real cuts inside are played without them.
fn edits(elst: &[u8], film: u32, scale: u32) -> Option<Time> {
    let mut b = Bytes::new(elst);
    let wide = b.u32()? >> 24 == 1;
    let mut empty = 0u64;
    for _ in 0..b.u32()?.min(100) {
        let (length, from) = if wide { (b.u64()?, b.u64()? as i64) } else { (u64::from(b.u32()?), i64::from(b.u32()? as i32)) };
        b.u32()?;
        if from >= 0 {
            return Some((i128::from(empty) * i128::from(SECOND) / i128::from(film) - i128::from(from) * i128::from(SECOND) / i128::from(scale)) as Time);
        }
        empty = empty.saturating_add(length);
    }
    None
}

fn picture(t: &mut Track, entry: &[u8], matrix: &[u8]) -> Option<()> {
    let mut b = Bytes::new(entry.get(24..)?);
    (t.shape.width, t.shape.height) = (b.u16()?.into(), b.u16()?.into());
    let m: Vec<i32> = matrix.chunks_exact(4).take(5).map(|c| i32::from_be_bytes([c[0], c[1], c[2], c[3]])).collect();
    if let [a, right, _, down, d] = m[..] {
        t.shape.turned = match (a.signum(), right.signum(), down.signum(), d.signum()) {
            (0, 1, -1, 0) => 90,
            (-1, 0, 0, -1) => 180,
            (0, -1, 1, 0) => 270,
            _ => 0,
        };
    }
    for (name, d) in boxes(entry.get(78..)?) {
        match &name {
            b"avcC" | b"hvcC" | b"av1C" | b"vpcC" => t.config = d.to_vec(),
            b"esds" => {
                let (kind, config) = descriptor(d.get(4..)?)?;
                t.config = config;
                t.codec = match kind {
                    0x6a => "mpeg1".into(),
                    0x60..=0x65 => "mpeg2".into(),
                    0x6c => "mjpeg".into(),
                    _ => "mpeg4".into(),
                };
            }
            b"pasp" => {
                let mut b = Bytes::new(d);
                let (x, y) = (u64::from(b.u32()?), u64::from(b.u32()?));
                if x != y && x > 0 && y > 0 {
                    t.shape.shown = Some(((u64::from(t.shape.width) * x / y).clamp(1, 32768) as u32, t.shape.height));
                }
            }
            _ => {}
        }
    }
    Some(())
}

fn sound(t: &mut Track, entry: &[u8], four: &[u8; 4]) -> Option<()> {
    let mut b = Bytes::new(entry.get(8..)?);
    let version = b.u16()?;
    b.take(6)?;
    (t.channels, t.bits) = (b.u16()?, b.u16()?);
    b.take(4)?;
    t.rate = b.u32()? >> 16;
    let mut rest = 28;
    if version == 1 {
        rest += 16;
    } else if version == 2 {
        b.take(4)?;
        t.rate = f64::from_bits(b.u64()?) as u32;
        t.channels = b.u32()? as u16;
        b.take(4)?;
        t.bits = b.u32()? as u16;
        let flags = b.u32()?;
        if four == b"lpcm" {
            t.codec = if flags & 1 == 1 { "pcm_float" } else if flags & 2 == 2 { "pcm_be" } else { "pcm_le" }.into();
        }
        rest += 36;
    }
    if four == b"in24" {
        t.bits = 24;
    } else if four == b"in32" || four == b"fl32" {
        t.bits = 32;
    }
    let inner = entry.get(rest..).unwrap_or_default();
    // QuickTime puts the same boxes one level deeper.
    let wave = find(inner, b"wave").unwrap_or_default();
    if version == 1 && find(wave, b"enda").is_some_and(|d| d.ends_with(&[1])) && t.codec == "pcm_be" {
        t.codec = "pcm_le".into();
    }
    for (name, d) in boxes(inner).chain(boxes(wave)) {
        match &name {
            b"esds" => {
                let (kind, config) = descriptor(d.get(4..)?)?;
                t.codec = match kind {
                    0x69 | 0x6b => "mp3",
                    0xa5 => "ac3",
                    0xa6 => "eac3",
                    0xa9..=0xac => "dts",
                    0xad => "opus",
                    0xdd => "vorbis",
                    _ => "aac",
                }
                .into();
                if let Some((rate, channels)) = aac(&config).filter(|_| t.codec == "aac") {
                    (t.rate, t.channels) = (rate, channels);
                }
                t.config = config;
            }
            b"alac" if d.len() >= 28 => {
                t.config = d[4..].to_vec();
                t.bits = d[9].into();
                t.channels = d[13].into();
                t.rate = u32::from_be_bytes(d[24..28].try_into().ok()?);
            }
            b"dfLa" => t.config = [b"fLaC", d.get(4..)?].concat(),
            b"dOps" => {
                // The same numbers as in Ogg, the other way round.
                let mut b = Bytes::new(d);
                b.u8()?;
                let (channels, skip, rate, gain) = (b.u8()?, b.u16()?, b.u32()?, b.u16()?);
                t.config = [&b"OpusHead\x01"[..], &[channels], &skip.to_le_bytes(), &rate.to_le_bytes(), &gain.to_le_bytes(), b.take(b.left())?].concat();
                t.rate = 48000;
            }
            _ => {}
        }
    }
    Some(())
}

/// Kind of the stream and what its decoder needs, from the nested descriptions of MPEG-4.
fn descriptor(data: &[u8]) -> Option<(u8, Vec<u8>)> {
    fn one<'a>(b: &mut Bytes<'a>) -> Option<(u8, &'a [u8])> {
        let tag = b.u8()?;
        let mut size = 0usize;
        for _ in 0..4 {
            let v = b.u8()?;
            size = size << 7 | usize::from(v & 0x7f);
            if v < 0x80 {
                break;
            }
        }
        let size = size.min(b.left());
        Some((tag, b.take(size)?))
    }
    let (3, es) = one(&mut Bytes::new(data))? else { return None };
    let flags = *es.get(2)?;
    let mut b = Bytes::new(es.get(3..)?);
    if flags & 0x80 != 0 {
        b.take(2)?;
    }
    if flags & 0x40 != 0 {
        let n = b.u8()?;
        b.take(n.into())?;
    }
    if flags & 0x20 != 0 {
        b.take(2)?;
    }
    let (4, decoder) = one(&mut b)? else { return None };
    let config = decoder.get(13..).and_then(|d| one(&mut Bytes::new(d))).filter(|(tag, _)| *tag == 5).map(|(_, d)| d.to_vec()).unwrap_or_default();
    Some((*decoder.first()?, config))
}

/// Rate and channels from the AudioSpecificConfig.
pub fn aac(config: &[u8]) -> Option<(u32, u16)> {
    const RATES: [u32; 13] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    let mut b = crate::input::Bits::new(config);
    let kind = b.bits(5)?;
    if kind == 31 {
        b.bits(6)?;
    }
    let mut rate = || match b.bits(4)? {
        15 => b.bits(24),
        n => RATES.get(n as usize).copied(),
    };
    let low = rate()?;
    let channels = match b.bits(4)? {
        7 => 8,
        n => n as u16,
    };
    Some((if kind == 5 || kind == 29 { match b.bits(4)? { 15 => b.bits(24)?, n => *RATES.get(n as usize)? } } else { low }, channels))
}

/// Joins the tables that say where the samples of a track lie.
fn table(stbl: &[u8]) -> Option<Vec<Sample>> {
    let numbers = |name: &[u8; 4], skip: usize| -> Vec<u32> {
        find(stbl, name).and_then(|d| d.get(skip..)).map(|d| d.chunks_exact(4).map(|c| u32::from_be_bytes([c[0], c[1], c[2], c[3]])).collect()).unwrap_or_default()
    };
    let sizes = numbers(b"stsz", 4);
    let same = sizes.first().copied().unwrap_or(0);
    let count = sizes.get(1).copied().unwrap_or(0) as usize;
    let small = find(stbl, b"stz2");
    let count = if let Some(d) = small { u32::from_be_bytes(d.get(8..12)?.try_into().ok()?) as usize } else { count };
    if count > MOST_SAMPLES || (small.is_none() && same == 0 && sizes.len() < count + 2) {
        return None;
    }
    let size = |n: usize| -> Option<u32> {
        match small {
            None if same > 0 => Some(same),
            None => sizes.get(n + 2).copied(),
            Some(d) => {
                let (bits, d) = (d[7], &d[12..]);
                Some(match bits {
                    4 => u32::from(d.get(n / 2)? >> if n % 2 == 0 { 4 } else { 0 } & 15),
                    8 => u32::from(*d.get(n)?),
                    _ => u32::from(u16::from_be_bytes([*d.get(2 * n)?, *d.get(2 * n + 1)?])),
                })
            }
        }
    };
    let chunks: Vec<u64> = match find(stbl, b"co64") {
        Some(d) => d.get(8..)?.chunks_exact(8).map(|c| u64::from_be_bytes(c.try_into().unwrap_or_default())).collect(),
        None => numbers(b"stco", 8).into_iter().map(u64::from).collect(),
    };
    let groups = numbers(b"stsc", 8);
    let mut out: Vec<Sample> = Vec::with_capacity(count);
    'all: for (n, group) in groups.chunks_exact(3).enumerate() {
        let first = (group[0] as usize).checked_sub(1)?;
        let last = groups.get(3 * n + 3).map_or(chunks.len(), |f| (*f as usize).saturating_sub(1)).min(chunks.len());
        for chunk in chunks.get(first..last.max(first))? {
            let mut at = *chunk;
            for _ in 0..group[1] {
                if out.len() == count {
                    break 'all;
                }
                let size = size(out.len())?;
                out.push(Sample { at, size, decoded: 0, shown: 0, lasts: 0, key: false });
                at = at.checked_add(size.into())?;
            }
        }
    }
    let mut n = 0;
    let mut time = 0i64;
    for run in numbers(b"stts", 8).chunks_exact(2) {
        for s in out.iter_mut().skip(n).take(run[0] as usize) {
            (s.decoded, s.shown, s.lasts) = (time, time, run[1]);
            time = time.checked_add(run[1].into())?;
        }
        n = n.saturating_add(run[0] as usize);
    }
    n = 0;
    for run in numbers(b"ctts", 8).chunks_exact(2) {
        for s in out.iter_mut().skip(n).take(run[0] as usize) {
            s.shown = s.decoded + i64::from(run[1] as i32);
        }
        n = n.saturating_add(run[0] as usize);
    }
    if find(stbl, b"stss").is_some() {
        for key in numbers(b"stss", 8) {
            if let Some(s) = (key as usize).checked_sub(1).and_then(|k| out.get_mut(k)) {
                s.key = true;
            }
        }
    } else {
        out.iter_mut().for_each(|s| s.key = true);
    }
    Some(out)
}

fn fragment(moof: &[u8], place: u64, id: u32, usual: (u32, u32, u32), clock: &mut i64, out: &mut Vec<Sample>) {
    for (_, traf) in boxes(moof).filter(|(n, _)| n == b"traf") {
        let _ = (|| {
            let mut b = Bytes::new(find(traf, b"tfhd")?);
            let flags = b.u32()?;
            if b.u32()? != id {
                return None;
            }
            let base = if flags & 1 != 0 { b.u64()? } else { place };
            if flags & 2 != 0 {
                b.u32()?;
            }
            let lasts = if flags & 8 != 0 { b.u32()? } else { usual.0 };
            let size = if flags & 0x10 != 0 { b.u32()? } else { usual.1 };
            let look = if flags & 0x20 != 0 { b.u32()? } else { usual.2 };
            if let Some(d) = find(traf, b"tfdt") {
                let mut b = Bytes::new(d);
                *clock = if b.u32()? >> 24 == 1 { b.u64()? as i64 } else { b.u32()?.into() };
            }
            let mut at = base;
            for (_, run) in boxes(traf).filter(|(n, _)| n == b"trun") {
                let mut b = Bytes::new(run);
                let flags = b.u32()?;
                let count = b.u32()?;
                if flags & 1 != 0 {
                    at = base.checked_add_signed(i64::from(b.u32()? as i32))?;
                }
                let first = if flags & 4 != 0 { Some(b.u32()?) } else { None };
                for n in 0..count.min(1_000_000) {
                    let lasts = if flags & 0x100 != 0 { b.u32()? } else { lasts };
                    let size = if flags & 0x200 != 0 { b.u32()? } else { size };
                    let mut look = if flags & 0x400 != 0 { b.u32()? } else { look };
                    if let Some(first) = first.filter(|_| n == 0) {
                        look = first;
                    }
                    let later = if flags & 0x800 != 0 { b.u32()? as i32 } else { 0 };
                    out.push(Sample { at, size, decoded: *clock, shown: clock.checked_add(later.into())?, lasts, key: look & 0x1_0000 == 0 });
                    at = at.checked_add(size.into())?;
                    *clock = clock.checked_add(lasts.into())?;
                }
            }
            Some(())
        })();
    }
}

impl Demux for Mp4 {
    fn info(&self) -> &Info {
        &self.info
    }

    fn seek(&mut self, track: u32, time: Time) -> Result<()> {
        self.choose(track)?;
        let trak = self.traks.iter().find(|t| t.id == track).ok_or(Error::Broken)?;
        let wanted = (i128::from(time - trak.shift) * i128::from(trak.scale) / i128::from(SECOND)) as i64;
        // Pictures are stored in the order of decoding, and what is shown first may lie a little later.
        let n = self.samples.partition_point(|s| s.decoded <= wanted);
        let before = |s: &Sample| s.key && s.shown <= wanted;
        self.next = self.samples[..n].iter().rposition(before).or_else(|| self.samples.iter().position(|s| s.key)).unwrap_or(0);
        Ok(())
    }

    fn next(&mut self) -> Result<Option<Packet>> {
        let Some(s) = self.samples.get(self.next).copied() else { return Ok(None) };
        let trak = self.traks.iter().find(|t| Some(t.id) == self.chosen).ok_or(Error::Broken)?;
        let time = |v: i64| (i128::from(v) * i128::from(SECOND) / i128::from(trak.scale)) as Time;
        self.next += 1;
        if s.size > MOST_PACKET {
            return Err(Error::Broken);
        }
        self.input.go(s.at);
        // A file that was cut off plays as far as it goes.
        let Ok(data) = self.input.take(s.size as usize) else { return Ok(None) };
        Ok(Some(Packet { at: Some(time(s.shown) + trak.shift), lasts: Some(time(s.lasts.into())), key: s.key, data }))
    }
}

/// Seconds of a sample time, for tests and lists.
pub fn shown(p: &Packet) -> f64 {
    p.at.map_or(0.0, seconds)
}
