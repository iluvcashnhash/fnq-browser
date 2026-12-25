//! MPEG streams: TS from television and cameras, and PS from discs. They have no table of anything,
//! so the length and every second are found by looking.

use std::collections::{HashMap, VecDeque};

use crate::codec;
use crate::fmp4::adts;
use crate::input::{Bits, Bytes, Input};
use crate::{Demux, Error, Info, Kind, Packet, Result, SECOND, Time, Track};

const TICKS: i128 = 90_000;
/// The clock has 33 bits and begins anew after a day.
const ROUND: i64 = 1 << 33;
const MOST_PACKET: usize = 32 * 1024 * 1024;
/// How much of the beginning is read to find out what is inside.
const LOOK: u64 = 12 * 1024 * 1024;

fn ticks(d: &[u8]) -> Option<i64> {
    let d = d.get(..5)?;
    Some(i64::from(d[0] >> 1 & 7) << 30 | i64::from(d[1]) << 22 | i64::from(d[2] >> 1) << 15 | i64::from(d[3]) << 7 | i64::from(d[4] >> 1))
}

/// A piece of one stream as it lies in the file.
struct Pes {
    stream: u32,
    at: Option<i64>,
    data: Vec<u8>,
}

/// Time and content behind the head of a PES packet, which begins with `00 00 01 id`.
fn pes(data: &[u8]) -> Option<(Option<i64>, &[u8])> {
    let flags = *data.get(6)?;
    if flags >> 6 == 2 {
        let head = usize::from(*data.get(8)?);
        let at = if data.get(7)? & 0x80 != 0 { ticks(data.get(9..)?) } else { None };
        return Some((at, data.get(9 + head..)?));
    }
    // MPEG-1 writes it differently.
    let mut n = 6;
    while *data.get(n)? == 0xff {
        n += 1;
    }
    if data.get(n)? >> 6 == 1 {
        n += 2;
    }
    let at = match data.get(n)? >> 4 {
        2 | 3 => ticks(data.get(n..)?),
        _ => None,
    };
    n += match data.get(n)? >> 4 {
        2 => 5,
        3 => 10,
        _ => 1,
    };
    Some((at, data.get(n..)?))
}

/// Goes through the file piece by piece.
trait Pieces {
    fn next(&mut self) -> Option<Pes>;
    fn go(&mut self, at: u64);
    fn at(&self) -> u64;
}

struct Transport {
    input: Input,
    size: u64,
    /// Bytes before each packet, as Blu-ray has them.
    extra: u64,
    start: u64,
    open: HashMap<u16, Vec<u8>>,
    ready: VecDeque<Pes>,
    maps: Vec<u16>,
    found: Vec<(u32, u8, Vec<u8>)>,
}

impl Transport {
    fn new(mut input: Input) -> Option<Self> {
        let head = input.take(input.size().min(4096) as usize).ok()?;
        for (size, extra) in [(188, 0), (192, 4), (204, 0)] {
            for start in 0..size {
                let mut n = start + extra;
                let mut count = 0;
                while let Some(0x47) = head.get(n) {
                    n += size;
                    count += 1;
                }
                if n >= head.len() && count >= 5.min(head.len() / size) && count > 0 {
                    return Some(Transport {
                        input,
                        size: size as u64,
                        extra: extra as u64,
                        start: start as u64,
                        open: HashMap::new(),
                        ready: VecDeque::new(),
                        maps: Vec::new(),
                        found: Vec::new(),
                    });
                }
            }
        }
        None
    }

    fn finish(&mut self, pid: u16) {
        if let Some(data) = self.open.remove(&pid)
            && let Some((at, content)) = pes(&data)
        {
            self.ready.push_back(Pes { stream: pid.into(), at, data: content.to_vec() });
        }
    }

    fn table(&mut self, pid: u16, data: &[u8]) -> Option<()> {
        let from = usize::from(*data.first()?) + 1;
        let t = data.get(from..)?;
        let size = usize::from(t.get(1)? & 15) << 8 | usize::from(*t.get(2)?);
        let body = t.get(8..(3 + size.checked_sub(4)?).min(t.len()))?;
        if pid == 0 {
            for p in body.chunks_exact(4).filter(|p| p[0] != 0 || p[1] != 0) {
                let map = u16::from(p[2] & 31) << 8 | u16::from(p[3]);
                if !self.maps.contains(&map) && self.maps.len() < 100 {
                    self.maps.push(map);
                }
            }
        } else if t[0] == 2 {
            let mut b = Bytes::new(body);
            b.take(2)?;
            let n = b.u16()? & 0xfff;
            b.take(n.into())?;
            while b.left() >= 5 {
                let (kind, id, n) = (b.u8()?, b.u16()? & 0x1fff, b.u16()? & 0xfff);
                let notes = b.take(usize::from(n).min(b.left()))?.to_vec();
                if self.found.iter().all(|f| f.0 != u32::from(id)) && self.found.len() < 200 {
                    self.found.push((id.into(), kind, notes));
                }
            }
        }
        Some(())
    }
}

impl Pieces for Transport {
    fn next(&mut self) -> Option<Pes> {
        loop {
            if let Some(p) = self.ready.pop_front() {
                return Some(p);
            }
            self.input.skip(self.extra);
            let Ok(p) = self.input.array::<188>() else {
                // What is still open at the end ends as well.
                let pid = *self.open.keys().next()?;
                self.finish(pid);
                continue;
            };
            self.input.skip(self.size - self.extra - 188);
            if p[0] != 0x47 {
                // Something is missing here. Look for the next beginning.
                let here = self.input.at() - self.size + self.extra;
                self.input.go(here + 1);
                let rest = self.input.take(self.input.left().min(4096) as usize).ok()?;
                let next = rest.iter().enumerate().position(|(n, b)| *b == 0x47 && rest.get(n + self.size as usize).is_none_or(|b| *b == 0x47))?;
                self.input.go((here + 1 + next as u64).saturating_sub(self.extra));
                continue;
            }
            let pid = u16::from(p[1] & 31) << 8 | u16::from(p[2]);
            let begins = p[1] & 0x40 != 0;
            let mut from = 4;
            if p[3] & 0x20 != 0 {
                from += 1 + usize::from(p[4]);
            }
            if p[3] & 0x10 == 0 || from >= 188 || pid == 0x1fff {
                continue;
            }
            let body = &p[from..];
            if pid == 0 || self.maps.contains(&pid) {
                if begins {
                    self.table(pid, body);
                }
                continue;
            }
            if p[3] & 0xc0 != 0 && self.found.iter().any(|f| f.0 == u32::from(pid)) {
                // Scrambled.
                if let Some(f) = self.found.iter_mut().find(|f| f.0 == u32::from(pid)) {
                    f.1 = 0xff;
                }
                continue;
            }
            if begins {
                self.finish(pid);
                if body.starts_with(&[0, 0, 1]) {
                    self.open.insert(pid, body.to_vec());
                }
            } else if let Some(open) = self.open.get_mut(&pid) {
                if open.len() > MOST_PACKET {
                    self.open.remove(&pid);
                } else {
                    open.extend_from_slice(body);
                }
            }
        }
    }

    fn go(&mut self, at: u64) {
        self.open.clear();
        self.ready.clear();
        let n = at.saturating_sub(self.start) / self.size;
        self.input.go(self.start + n * self.size);
    }

    fn at(&self) -> u64 {
        self.input.at()
    }
}

/// The stream of a DVD or an old MPEG file.
struct Program {
    input: Input,
}

impl Pieces for Program {
    fn next(&mut self) -> Option<Pes> {
        loop {
            let from = self.input.at();
            let head = self.input.array::<4>().ok()?;
            if head[..3] != [0, 0, 1] || head[3] < 0xb9 {
                self.input.go(from + 1);
                let rest = self.input.take(self.input.left().min(65536) as usize).ok()?;
                match rest.windows(4).position(|w| w[..3] == [0, 0, 1] && w[3] >= 0xb9) {
                    Some(n) => self.input.go(from + 1 + n as u64),
                    None if rest.len() < 65536 => return None,
                    None => self.input.go(self.input.at() - 3),
                }
                continue;
            }
            match head[3] {
                0xba => {
                    let first = self.input.u8().ok()?;
                    if first >> 6 == 1 {
                        self.input.skip(8);
                        let n = self.input.u8().ok()? & 7;
                        self.input.skip(n.into());
                    } else {
                        self.input.skip(7);
                    }
                }
                0xb9 => {}
                id => {
                    let size = usize::from(u16::from_be_bytes(self.input.array().ok()?));
                    if !matches!(id, 0xbd | 0xc0..=0xef) {
                        self.input.skip(size as u64);
                        continue;
                    }
                    let mut data = vec![0, 0, 1, id, 0, 0];
                    data.extend(self.input.take(size.min(self.input.left() as usize)).ok()?);
                    let Some((at, content)) = pes(&data) else { continue };
                    if id != 0xbd {
                        return Some(Pes { stream: id.into(), at, data: content.to_vec() });
                    }
                    // Private streams of a DVD say in their first byte what they are.
                    let Some(kind) = content.first() else { continue };
                    let skip = if *kind >= 0x80 { 4 } else { 1 };
                    if let Some(d) = content.get(skip..) {
                        return Some(Pes { stream: 0xbd00 | u32::from(*kind), at, data: d.to_vec() });
                    }
                }
            }
        }
    }

    fn go(&mut self, at: u64) {
        self.input.go(at);
    }

    fn at(&self) -> u64 {
        self.input.at()
    }
}

pub struct Mpeg {
    pieces: Box<dyn Pieces + Send>,
    size: u64,
    info: Info,
    /// The clock at the beginning.
    zero: i64,
    track: u32,
    codec: String,
    open: Vec<u8>,
    open_at: Option<i64>,
    /// Whether what is open is a picture, and how far it was looked through for the next one.
    begun: bool,
    searched: usize,
    ready: VecDeque<Packet>,
    /// When the next piece of sound begins, if the file does not say.
    next_at: Option<Time>,
    over: bool,
}

impl Mpeg {
    pub fn open(input: Input) -> Result<Self> {
        let size = input.size();
        let mut head = input.again();
        let first = head.take(size.min(4) as usize)?;
        let program = first == [0, 0, 1, 0xba];
        let transport = if program { None } else { Transport::new(input.again()) };
        let mut found: Vec<(u32, String, Vec<u8>)> = Vec::new();
        let mut zero = None;
        let mut heads: HashMap<u32, Vec<u8>> = HashMap::new();
        let mut look = |pieces: &mut dyn Pieces, found: &dyn Fn(u32) -> bool| {
            let mut enough = 0;
            while let Some(p) = pieces.next() {
                if let Some(at) = p.at {
                    zero = Some(zero.map_or(at, |z: i64| if at < z && z - at < ROUND / 2 { at } else { z }));
                }
                if found(p.stream) {
                    let have = heads.entry(p.stream).or_default();
                    if have.len() < 2 * 1024 * 1024 {
                        have.extend_from_slice(&p.data);
                    }
                }
                enough += 1;
                if pieces.at() > LOOK || enough > 20_000 {
                    break;
                }
            }
        };
        let mut pieces: Box<dyn Pieces + Send> = if program {
            let mut p = Program { input };
            look(&mut p, &|_| true);
            for id in heads.keys() {
                let codec = match id {
                    0xe0..=0xef => "mpeg2",
                    0xc0..=0xdf => "mp2",
                    0xbd80..=0xbd87 => "ac3",
                    0xbd88..=0xbd8f => "dts",
                    0xbda0..=0xbda7 => "lpcm of a DVD",
                    0xbd20..=0xbd3f => "vobsub",
                    _ => continue,
                };
                found.push((*id, codec.into(), Vec::new()));
            }
            Box::new(p)
        } else {
            let mut t = transport.ok_or(Error::Unknown)?;
            look(&mut t, &|_| true);
            for (id, kind, notes) in &t.found {
                found.push((*id, kind_of(*kind, notes).into(), notes.clone()));
            }
            Box::new(t)
        };
        found.sort_by_key(|f| f.0);
        let mut info = Info { format: if program { "MPEG" } else { "TS" }, ..Info::default() };
        for (id, codec, notes) in found {
            let data = heads.remove(&id).unwrap_or_default();
            if let Some(mut t) = track_of(id, codec, &data) {
                t.lang = language(&notes);
                t.default = info.tracks.iter().all(|o| o.kind != t.kind);
                info.tracks.push(t);
            }
        }
        if info.tracks.is_empty() {
            return Err(if program { Error::Broken } else { Error::Unknown });
        }
        pieces.go(0);
        let mut m = Mpeg {
            pieces,
            size,
            info,
            zero: zero.unwrap_or(0),
            track: 0,
            codec: String::new(),
            open: Vec::new(),
            open_at: None,
            begun: false,
            searched: 0,
            ready: VecDeque::new(),
            next_at: None,
            over: false,
        };
        m.info.length = m.length();
        Ok(m)
    }

    fn time(&self, at: i64) -> Time {
        let mut passed = at - self.zero;
        if passed < -ROUND / 2 {
            passed += ROUND;
        }
        (i128::from(passed) * i128::from(SECOND) / TICKS) as Time
    }

    /// The first time behind a place in the file.
    fn look_at(&mut self, at: u64) -> Option<Time> {
        self.pieces.go(at);
        for _ in 0..3000 {
            let p = self.pieces.next()?;
            if let Some(t) = p.at.filter(|_| self.info.track(p.stream).is_some()) {
                return Some(self.time(t));
            }
        }
        None
    }

    fn length(&mut self) -> f64 {
        for back in [1u64 << 20, 1 << 23, 1 << 26] {
            self.pieces.go(self.size.saturating_sub(back));
            let mut last = None;
            while let Some(p) = self.pieces.next() {
                if let Some(t) = p.at.filter(|_| self.info.track(p.stream).is_some()) {
                    last = last.max(Some(self.time(t)));
                }
            }
            if let Some(last) = last {
                return crate::seconds(last + SECOND / 25);
            }
            if back >= self.size {
                break;
            }
        }
        0.0
    }

    fn put(&mut self, at: Option<Time>, lasts: Option<Time>, key: bool, data: Vec<u8>) {
        self.ready.push_back(Packet { at, lasts, key, data });
    }

    /// One picture is complete.
    fn picture(&mut self, data: &[u8], at: Option<i64>) {
        let at = at.map(|a| self.time(a));
        match self.codec.as_str() {
            "h264" | "hevc" => {
                let pieces = codec::pieces(data);
                let avc = self.codec == "h264";
                let key = codec::begins(&self.codec, &pieces) || (avc && open_group(&pieces));
                // Heads lie in front of the film already, and marks between pictures say nothing in the new box.
                let keep = |p: &&[u8]| if avc { !matches!(p[0] & 31, 9 | 10 | 11 | 12) } else { !matches!(p[0] >> 1 & 63, 35..=38) };
                let data = codec::with_lengths(pieces.into_iter().filter(keep));
                if !data.is_empty() {
                    self.put(at, None, key, data);
                }
            }
            "mpeg1" | "mpeg2" => {
                let kind = data.windows(6).find(|w| w[..4] == [0, 0, 1, 0]).map(|w| w[5] >> 3 & 7);
                self.put(at, None, kind == Some(1), data.to_vec());
            }
            "mpeg4" => {
                let kind = data.windows(5).find(|w| w[..4] == [0, 0, 1, 0xb6]).map(|w| w[4] >> 6);
                self.put(at, None, kind == Some(0), data.to_vec());
            }
            _ => self.put(at, None, true, data.to_vec()),
        }
    }

    /// Cuts sound into its pieces. A piece may lie over the border of two packets.
    fn sound(&mut self) {
        let mut data = std::mem::take(&mut self.open);
        let mut at = 0;
        while let Some((skip, size, lasts)) = next_sound(&self.codec, &data[at..]) {
            let begin = at + skip;
            if begin + size > data.len() {
                at = begin;
                break;
            }
            let time = self.next_at;
            let content = &data[begin..begin + size];
            let content = match adts(content).filter(|_| self.codec == "aac") {
                Some((head, ..)) => content[head..].to_vec(),
                None => content.to_vec(),
            };
            self.put(time, Some(lasts), true, content);
            self.next_at = time.map(|t| t + lasts);
            at = begin + size;
        }
        data.drain(..at.min(data.len()));
        if data.len() > 1024 * 1024 {
            data.clear();
        }
        self.open = data;
    }
}

/// Television often begins its groups with a picture that is not marked, but has the heads in front.
fn open_group(pieces: &[&[u8]]) -> bool {
    pieces.iter().any(|p| p[0] & 31 == 7)
        && pieces.iter().find(|p| matches!(p[0] & 31, 1 | 5)).is_some_and(|p| {
            let mut b = Bits::new(&p[1..]);
            b.ue();
            matches!(b.ue(), Some(2 | 4 | 7 | 9))
        })
}

fn kind_of(kind: u8, notes: &[u8]) -> &'static str {
    match kind {
        0x01 => "mpeg1",
        0x02 => "mpeg2",
        0x03 | 0x04 => "mp2",
        0x0f => "aac",
        0x10 => "mpeg4",
        0x11 => "AAC LATM",
        0x1b => "h264",
        0x24 => "hevc",
        0x81 => "ac3",
        0x82 | 0x85 | 0x86 | 0x8a => "dts",
        0x83 => "truehd",
        0x84 | 0x87 => "eac3",
        0x90 => "pgs",
        0xea => "vc1",
        0xff => "locked",
        0x06 => {
            let mut b = Bytes::new(notes);
            while let (Some(tag), Some(n)) = (b.u8(), b.u8()) {
                let d = b.take(n.into()).unwrap_or_default();
                match tag {
                    0x6a => return "ac3",
                    0x7a => return "eac3",
                    0x7b => return "dts",
                    0x59 => return "dvbsub",
                    0x05 if d == b"AC-3" => return "ac3",
                    0x05 if d == b"HEVC" => return "hevc",
                    0x05 if d == b"Opus" => return "opus in TS",
                    _ => {}
                }
            }
            ""
        }
        _ => "",
    }
}

fn language(notes: &[u8]) -> String {
    let mut b = Bytes::new(notes);
    while let (Some(tag), Some(n)) = (b.u8(), b.u8()) {
        let Some(d) = b.take(n.into()) else { break };
        if tag == 0x0a && d.len() >= 3 && d[..3].iter().all(u8::is_ascii_lowercase) {
            return d[..3].iter().map(|b| char::from(*b)).collect();
        }
    }
    String::new()
}

fn track_of(id: u32, codec: String, data: &[u8]) -> Option<Track> {
    let kind = match codec.as_str() {
        "" => return None,
        "mpeg1" | "mpeg2" | "mpeg4" | "h264" | "hevc" | "vc1" => Kind::Video,
        "pgs" | "dvbsub" | "vobsub" => Kind::Text,
        _ => Kind::Audio,
    };
    let mut t = Track::new(id, kind, &codec);
    let pieces = if matches!(codec.as_str(), "h264" | "hevc") { codec::pieces(data) } else { Vec::new() };
    match codec.as_str() {
        "h264" => {
            let find = |kind: u8| pieces.iter().find(|p| p[0] & 31 == kind);
            let (sps, pps) = (find(7)?, find(8)?);
            let avc = codec::avc(sps)?;
            t.config = codec::avc_config(sps, pps);
            (t.shape.width, t.shape.height, t.shape.shown) = (avc.width, avc.height, avc.shown);
            t.step = avc.rate.map(|r| (SECOND as f64 / r) as Time);
        }
        "hevc" => {
            let find = |kind: u8| pieces.iter().find(|p| p[0] >> 1 & 63 == kind);
            let (vps, sps, pps) = (find(32)?, find(33)?, find(34)?);
            let shape = codec::hevc_shape(sps)?;
            t.config = codec::hevc_config(vps, sps, pps)?;
            (t.shape.width, t.shape.height) = (shape.width, shape.height);
        }
        "mpeg1" | "mpeg2" => {
            let at = data.windows(4).position(|w| w == [0, 0, 1, 0xb3])?;
            let mut b = Bits::new(data.get(at + 4..)?);
            let (w, h, shape, rate) = (b.bits(12)?, b.bits(12)?, b.bits(4)?, b.bits(4)?);
            (t.shape.width, t.shape.height) = (w, h);
            t.step = [24000.0 / 1001.0, 24.0, 25.0, 30000.0 / 1001.0, 30.0, 50.0, 60000.0 / 1001.0, 60.0].get(rate.checked_sub(1)? as usize).map(|r| (SECOND as f64 / r) as Time);
            // An extension follows only in MPEG-2.
            let newer = data[at + 4..].windows(4).find(|w| w[..3] == [0, 0, 1] && w[3] != 0).is_some_and(|w| w[3] == 0xb5);
            t.codec = if newer { "mpeg2" } else { "mpeg1" }.into();
            t.shape.shown = match shape {
                2 if newer => Some((h * 4 / 3, h)),
                3 if newer => Some((h * 16 / 9, h)),
                4 if newer => Some((h * 221 / 100, h)),
                _ => None,
            };
        }
        "aac" => {
            let at = (0..data.len().saturating_sub(7)).find(|n| adts(&data[*n..]).is_some_and(|(_, size, _)| data.get(n + size).is_none_or(|b| *b == 0xff)))?;
            t.config = adts(&data[at..])?.2;
            (t.rate, t.channels) = crate::mp4::aac(&t.config)?;
        }
        _ if kind == Kind::Audio => {
            t.rate = 48000;
            t.channels = 2;
        }
        _ => {}
    }
    Some(t)
}

/// Where the next piece of sound begins, how long it is, and how long it lasts.
fn next_sound(codec: &str, d: &[u8]) -> Option<(usize, usize, Time)> {
    let find = |test: &dyn Fn(&[u8]) -> Option<(usize, Time)>| (0..d.len().saturating_sub(9)).find_map(|n| test(&d[n..]).map(|(size, lasts)| (n, size, lasts)));
    let lasts = |samples: u32, rate: u32| Time::from(samples) * SECOND / Time::from(rate.max(1));
    match codec {
        "aac" => find(&|d| adts(d).map(|(_, size, config)| (size, lasts(1024, crate::mp4::aac(&config).map_or(48000, |c| c.0))))),
        "mp2" | "mp1" | "mp3" => find(&|d| {
            let h = u32::from_be_bytes(d.get(..4)?.try_into().ok()?);
            if h >> 21 != 0x7ff {
                return None;
            }
            let (version, layer, rate, sound, pad) = (h >> 19 & 3, h >> 17 & 3, h >> 12 & 15, h >> 10 & 3, h >> 9 & 1);
            if version == 1 || layer != 2 || rate == 0 || rate == 15 || sound == 3 {
                return None;
            }
            const NEW: [u32; 14] = [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
            const LOW: [u32; 14] = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
            let hertz = [44100, 48000, 32000][sound as usize] >> if version == 3 { 0 } else { 3 - version };
            let bits = if version == 3 { NEW } else { LOW }[rate as usize - 1];
            Some(((144_000 * bits / hertz + pad) as usize, lasts(1152, hertz)))
        }),
        "ac3" | "eac3" => {
            let one = |d: &[u8]| -> Option<(usize, Time, bool)> {
                if d.get(..2)? != [0x0b, 0x77] {
                    return None;
                }
                if d.get(5)? >> 3 <= 10 {
                    const KBITS: [usize; 19] = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
                    let (rate, code) = (d[4] >> 6, usize::from(d[4] & 63));
                    let kbits = KBITS.get(code / 2)?;
                    let (words, hertz) = match rate {
                        0 => (kbits * 2, 48000),
                        1 => (kbits * 96000 / 44100 + code % 2, 44100),
                        2 => (kbits * 3, 32000),
                        _ => return None,
                    };
                    return Some((words * 2, lasts(1536, hertz), false));
                }
                let size = ((usize::from(d[2] & 7) << 8 | usize::from(d[3])) + 1) * 2;
                let (rate, blocks) = (d[4] >> 6, d[4] >> 4 & 3);
                let (hertz, blocks) = if rate == 3 { ([24000, 22050, 16000, 0][usize::from(blocks)], 6) } else { ([48000, 44100, 32000][usize::from(rate)], [1, 2, 3, 6][usize::from(blocks)]) };
                Some((size, lasts(256 * blocks, hertz), d[2] >> 6 == 1))
            };
            let (n, (mut size, time, _)) = (0..d.len().saturating_sub(9)).find_map(|n| one(&d[n..]).filter(|o| !o.2).map(|o| (n, o)))?;
            // Further channels follow as pieces that belong to this one.
            while let Some((more, _, true)) = d.get(n + size..).and_then(one) {
                size += more;
            }
            Some((n, size, time))
        }
        "dts" => {
            const SYNC: [u8; 4] = [0x7f, 0xfe, 0x80, 0x01];
            let n = d.windows(4).position(|w| w == SYNC)?;
            let mut b = Bits::new(d.get(n + 4..)?);
            b.skip(1 + 5 + 1);
            let (blocks, size, _, rate) = (b.bits(7)? + 1, b.bits(14)? as usize + 1, b.bits(6)?, b.bits(4)?);
            let hertz = *[0, 8000, 16000, 32000, 0, 0, 11025, 22050, 44100, 0, 0, 12000, 24000, 48000, 0, 0].get(rate as usize).filter(|h| **h > 0)?;
            // What makes it better lies behind the core, up to the next one.
            let next = d.get(n + size..)?.windows(4).position(|w| w == SYNC)?;
            Some((n, size + next, lasts(32 * blocks, hertz)))
        }
        _ => None,
    }
}

impl Demux for Mpeg {
    fn info(&self) -> &Info {
        &self.info
    }

    fn seek(&mut self, track: u32, time: Time) -> Result<()> {
        let t = self.info.track(track).ok_or(Error::Broken)?;
        let video = t.kind == Kind::Video;
        self.codec = t.codec.clone();
        // Key pictures are marked nowhere, so reading begins a little earlier.
        let goal = time - if video { 3 * SECOND } else { SECOND / 2 };
        let (mut low, mut high) = (0, self.size);
        if goal > 0 {
            while high - low > 512 * 1024 {
                let middle = low + (high - low) / 2;
                match self.look_at(middle) {
                    Some(t) if t < goal => low = middle,
                    _ => high = middle,
                }
            }
        }
        self.pieces.go(low);
        self.track = track;
        self.open.clear();
        self.ready.clear();
        (self.open_at, self.next_at, self.over) = (None, None, false);
        (self.begun, self.searched) = (false, 0);
        Ok(())
    }

    fn next(&mut self) -> Result<Option<Packet>> {
        let video = self.info.track(self.track).ok_or(Error::Broken)?.kind == Kind::Video;
        loop {
            if let Some(p) = self.ready.pop_front() {
                return Ok(Some(p));
            }
            if self.over {
                return Ok(None);
            }
            let Some(p) = self.pieces.next() else {
                self.over = true;
                let data = std::mem::take(&mut self.open);
                if video && self.begun {
                    let at = self.open_at.take();
                    self.picture(&data, at);
                }
                continue;
            };
            if p.stream != self.track {
                continue;
            }
            if !video {
                if let Some(at) = p.at {
                    // The time belongs to the first piece that begins in this packet.
                    let at = self.time(at);
                    let keep = self.next_at.is_some_and(|n| (n - at).abs() < SECOND / 10);
                    if !keep {
                        self.open.clear();
                        self.next_at = Some(at);
                    }
                }
                self.open.extend_from_slice(&p.data);
                self.sound();
                continue;
            }
            self.pictures(&p);
        }
    }
}

impl Mpeg {
    /// Pictures and packets need not begin together, so the border is found by what a picture begins with.
    fn pictures(&mut self, p: &Pes) {
        self.open.extend_from_slice(&p.data);
        // A picture whose head begins inside of this packet gets its time.
        let mut time = p.at;
        loop {
            match next_picture(&self.codec, &self.open, self.searched) {
                Err(on) => {
                    self.searched = on;
                    break;
                }
                Ok((begin, inside)) => {
                    let rest = self.open.split_off(begin);
                    let done = std::mem::replace(&mut self.open, rest);
                    let at = self.open_at.take();
                    // What lies in front of the first one is the end of a picture that nobody has seen begin.
                    if std::mem::replace(&mut self.begun, true) {
                        self.picture(&done, at);
                    }
                    self.open_at = time.take();
                    self.searched = inside - begin + 4;
                }
            }
        }
        if self.open.len() > MOST_PACKET {
            self.open.clear();
            (self.begun, self.searched) = (false, 0);
        }
    }
}

/// Where the next picture begins with the heads in front of it, and where it begins itself. Only what lies behind `from`
/// counts. Without one, the answer is where to go on once there is more.
fn next_picture(codec: &str, d: &[u8], from: usize) -> std::result::Result<(usize, usize), usize> {
    let mut n = from;
    // Heads that lie between two pictures belong to the second.
    let mut heads: Option<usize> = None;
    while n + 5 < d.len() {
        if d[n..n + 3] != [0, 0, 1] {
            n += 1;
            continue;
        }
        let b = d[n + 3];
        let (picture, head) = match codec {
            "h264" => (matches!(b & 31, 1 | 5) && d[n + 4] & 0x80 != 0, matches!(b & 31, 6..=9)),
            "hevc" => ((b >> 1 & 63) < 32 && d[n + 5] & 0x80 != 0, matches!(b >> 1 & 63, 32..=35 | 39)),
            "mpeg4" => (b == 0xb6, matches!(b, 0x00..=0x2f | 0xb0 | 0xb3 | 0xb5)),
            _ => (b == 0, matches!(b, 0xb3 | 0xb8)),
        };
        // One zero more may stand in front.
        let begin = if n > 0 && d[n - 1] == 0 { n - 1 } else { n };
        if picture {
            return Ok((heads.unwrap_or(begin), n));
        }
        if head {
            heads.get_or_insert(begin);
        }
        n += 3;
    }
    Err(heads.unwrap_or(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_of_packets() {
        // 1 second, as PTS only.
        let data = [0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, 0x21, 0, 5, 0xbf, 0x21, 7, 7];
        let (at, rest) = pes(&data).unwrap();
        assert_eq!((at, rest), (Some(90_000), &[7u8, 7][..]));
    }

    #[test]
    fn heads_belong_to_the_picture_behind_them() {
        // A mark, two heads and a picture, then a mark and a picture.
        let one = [0, 0, 0, 1, 9, 16, 0, 0, 1, 0x67, 1, 0, 0, 1, 0x68, 1, 0, 0, 1, 0x65, 0x88, 7, 7, 7];
        let two = [0, 0, 0, 1, 9, 16, 0, 0, 1, 0x41, 0x9a, 7, 7, 7];
        let all = [&one[..], &two].concat();
        assert_eq!(next_picture("h264", &all, 0), Ok((0, 16)));
        assert_eq!(next_picture("h264", &all, 20), Ok((one.len(), one.len() + 6)));
        // The mark is there, but its picture has yet to come.
        assert_eq!(next_picture("h264", &all[..one.len() + 7], 20), Err(one.len()));
        assert!(next_picture("h264", &one, 20).is_err());
    }

    #[test]
    fn sizes_of_sound() {
        // AC-3, 48 kHz, 192 kbit/s
        let mut d = vec![0x0b, 0x77, 0, 0, 20, 8 << 3, 0, 0, 0, 0];
        d.resize(800, 0);
        assert_eq!(next_sound("ac3", &d), Some((0, 768, 32_000)));
        // MP2, 48 kHz, 192 kbit/s
        let mut d = vec![9, 0xff, 0xfd, 0xa4, 0];
        d.resize(600, 0);
        assert_eq!(next_sound("mp2", &d), Some((1, 576, 24_000)));
    }
}
