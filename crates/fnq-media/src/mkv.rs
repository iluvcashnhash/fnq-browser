//! Matroska and WebM.

use crate::codec;
use crate::input::{Bytes, Input};
use crate::{Chapter, Demux, Error, Info, Kind, Packet, Result, SECOND, Time, Track, seconds, tidy};
use std::collections::VecDeque;

const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1f43_b675;
const CUES: u32 = 0x1c53_bb6b;
const INFO: u32 = 0x1549_a966;
const TRACKS: u32 = 0x1654_ae6b;
const CHAPTERS: u32 = 0x1043_a770;
const TAGS: u32 = 0x1254_c367;
const ATTACHMENTS: u32 = 0x1941_a469;
const SEEK_HEAD: u32 = 0x114d_9b74;
/// Heads, tables and texts. Real ones are far smaller.
const MOST: u64 = 64 * 1024 * 1024;
const MOST_PACKET: u64 = 128 * 1024 * 1024;

/// Id and length. A length of `None` means "until something else begins".
fn head(i: &mut Input) -> Result<(u32, Option<u64>)> {
    let first = i.u8()?;
    let n = first.leading_zeros() as usize;
    if n > 3 {
        return Err(Error::Broken);
    }
    let mut id = u32::from(first);
    for _ in 0..n {
        id = id << 8 | u32::from(i.u8()?);
    }
    let first = i.u8()?;
    let n = first.leading_zeros() as usize;
    if n > 7 {
        return Err(Error::Broken);
    }
    let mut size = u64::from(first) & (0x7f >> n);
    let mut open = size == 0x7f >> n;
    for _ in 0..n {
        let b = i.u8()?;
        open &= b == 0xff;
        size = size << 8 | u64::from(b);
    }
    Ok((id, (!open).then_some(size)))
}

/// A number of variable length inside of a block.
fn vint(b: &mut Bytes) -> Option<(u64, u32)> {
    let first = b.u8()?;
    let n = first.leading_zeros();
    if n > 7 {
        return None;
    }
    let mut v = u64::from(first) & (0x7f >> n);
    for _ in 0..n {
        v = v << 8 | u64::from(b.u8()?);
    }
    Some((v, n + 1))
}

/// Children of an element that is in memory. Ends quietly at the first broken one.
fn children(data: &[u8]) -> impl Iterator<Item = (u32, &[u8])> {
    let mut b = Bytes::new(data);
    std::iter::from_fn(move || {
        let first = *b.all.get(b.at)?;
        let id = b.uint(first.leading_zeros().min(8) as usize + 1)? as u32;
        let (size, _) = vint(&mut b)?;
        let size = usize::try_from(size).ok()?.min(b.left());
        Some((id, b.take(size)?))
    })
}

fn uint(data: &[u8]) -> u64 {
    data.iter().take(8).fold(0, |v, b| v << 8 | u64::from(*b))
}

fn float(data: &[u8]) -> f64 {
    match data.len() {
        4 => f64::from(f32::from_be_bytes(data.try_into().unwrap_or_default())),
        8 => f64::from_be_bytes(data.try_into().unwrap_or_default()),
        _ => 0.0,
    }
}

fn text(data: &[u8]) -> String {
    let end = data.iter().position(|b| *b == 0).unwrap_or(data.len());
    tidy(&String::from_utf8_lossy(&data[..end]))
}

#[derive(Clone, Default)]
struct Coding {
    /// Bytes that were cut from the beginning of every packet.
    cut: Vec<u8>,
    zlib: bool,
    unknown: bool,
}

pub struct Mkv {
    input: Input,
    info: Info,
    codings: Vec<(u32, Coding)>,
    /// Nanoseconds of one step of the clock.
    scale: u64,
    /// Where the content of the segment begins and ends.
    from: u64,
    to: u64,
    first_cluster: u64,
    /// Time, track, place of the cluster, place in the cluster.
    cues: Vec<(Time, u32, u64, Option<u64>)>,
    /// Place of the cluster and its time, as far as they were met.
    clusters: Vec<(u64, Time)>,
    track: u32,
    cluster_time: Time,
    cluster_end: u64,
    ready: VecDeque<Packet>,
}

impl Mkv {
    pub fn open(mut i: Input) -> Result<Self> {
        let (id, size) = head(&mut i)?;
        let size = size.filter(|s| id == 0x1a45_dfa3 && *s < 4096).ok_or(Error::Unknown)?;
        let ebml = i.take(size as usize)?;
        let webm = children(&ebml).any(|(id, d)| id == 0x4282 && text(d) == "webm");
        loop {
            let (id, size) = head(&mut i)?;
            if id == SEGMENT {
                let from = i.at();
                let to = size.and_then(|s| from.checked_add(s)).unwrap_or(u64::MAX).min(i.size());
                let info = Info { format: if webm { "WebM" } else { "MKV" }, ..Info::default() };
                let mut m = Mkv {
                    input: i,
                    info,
                    codings: Vec::new(),
                    scale: 1_000_000,
                    from,
                    to,
                    first_cluster: to,
                    cues: Vec::new(),
                    clusters: Vec::new(),
                    track: 0,
                    cluster_time: 0,
                    cluster_end: 0,
                    ready: VecDeque::new(),
                };
                m.heads()?;
                return Ok(m);
            }
            i.skip(size.ok_or(Error::Broken)?);
        }
    }

    fn heads(&mut self) -> Result<()> {
        let mut places: Vec<(u32, u64)> = Vec::new();
        let mut done: Vec<u32> = Vec::new();
        let (mut length, mut late) = (0.0, Vec::new());
        // Everything before the first picture, and then what the table of contents names behind it.
        while self.input.at() < self.to {
            let here = self.input.at();
            let Ok((id, size)) = head(&mut self.input) else { break };
            if id == CLUSTER {
                self.first_cluster = here;
                break;
            }
            let Some(size) = size else { break };
            let next = self.input.at().saturating_add(size);
            if id == SEEK_HEAD && size <= MOST {
                let data = self.input.take(size as usize)?;
                for (_, seek) in children(&data).filter(|(id, _)| *id == 0x4dbb) {
                    let (mut what, mut at) = (0, 0);
                    for (id, d) in children(seek) {
                        match id {
                            0x53ab => what = uint(d) as u32,
                            0x53ac => at = uint(d),
                            _ => {}
                        }
                    }
                    places.push((what, self.from.saturating_add(at)));
                }
            } else if self.element(id, size, &mut length, &mut late)? {
                done.push(id);
            }
            self.input.go(next);
        }
        for (what, at) in places {
            if [CUES, INFO, TRACKS, CHAPTERS, TAGS, ATTACHMENTS].contains(&what) && !done.contains(&what) && at < self.to {
                self.input.go(at);
                if let Ok((id, Some(size))) = head(&mut self.input)
                    && id == what
                    && self.element(id, size, &mut length, &mut late).unwrap_or(false)
                {
                    done.push(id);
                }
            }
        }
        if self.info.tracks.is_empty() {
            return Err(Error::Broken);
        }
        // The clock may be named after the tables that count in it.
        for data in late {
            self.read_cues(&data);
        }
        self.cues.sort_unstable();
        self.info.length = length * self.scale as f64 / 1e9;
        if self.info.length <= 0.0 {
            self.info.length = self.last_time().map_or(0.0, seconds);
        }
        Ok(())
    }

    /// Whether it was something known.
    fn element(&mut self, id: u32, size: u64, length: &mut f64, late: &mut Vec<Vec<u8>>) -> Result<bool> {
        if ![CUES, INFO, TRACKS, CHAPTERS, TAGS, ATTACHMENTS].contains(&id) || size > MOST {
            return Ok(false);
        }
        let data = self.input.take(size as usize)?;
        match id {
            INFO => {
                for (id, d) in children(&data) {
                    match id {
                        0x2a_d7b1 => self.scale = uint(d).clamp(1, 1_000_000_000),
                        0x4489 => *length = float(d).max(0.0),
                        0x7ba9 => self.info.title = text(d),
                        _ => {}
                    }
                }
            }
            TRACKS => {
                for (_, entry) in children(&data).filter(|(id, _)| *id == 0xae).take(200) {
                    if let Some((track, coding)) = track(entry) {
                        self.codings.push((track.id, coding));
                        self.info.tracks.push(track);
                    }
                }
            }
            CUES => late.push(data),
            CHAPTERS => {
                // The first edition is the usual one.
                if let Some((_, edition)) = children(&data).find(|(id, _)| *id == 0x45b9) {
                    chapters(edition, 0, &mut self.info.chapters);
                    self.info.chapters.sort_by(|a, b| a.at.total_cmp(&b.at));
                }
            }
            TAGS => self.tags(&data),
            _ => {
                for (_, file) in children(&data).filter(|(id, _)| *id == 0x61a7) {
                    let (mut name, mut mime, mut body) = (String::new(), String::new(), &[][..]);
                    for (id, d) in children(file) {
                        match id {
                            0x466e => name = text(d).to_lowercase(),
                            0x4660 => mime = text(d),
                            0x465c => body = d,
                            _ => {}
                        }
                    }
                    if mime.starts_with("image/") && (self.info.cover.is_none() || name.starts_with("cover.")) {
                        self.info.cover = Some(body.to_vec());
                    }
                }
            }
        }
        Ok(true)
    }

    fn tags(&mut self, data: &[u8]) {
        for (_, tag) in children(data).filter(|(id, _)| *id == 0x7373) {
            let mut whole = true;
            let mut found = Vec::new();
            for (id, d) in children(tag) {
                if id == 0x63c0 {
                    // Notes about one track or one chapter are not about the film.
                    whole = !children(d).any(|(id, d)| matches!(id, 0x63c5 | 0x63c4) && uint(d) != 0);
                } else if id == 0x67c8 {
                    let (mut name, mut value) = (String::new(), String::new());
                    for (id, d) in children(d) {
                        match id {
                            0x45a3 => name = text(d).to_uppercase(),
                            0x4487 => value = text(d),
                            _ => {}
                        }
                    }
                    found.push((name, value));
                }
            }
            for (name, value) in found.into_iter().filter(|_| whole) {
                match name.as_str() {
                    "TITLE" if self.info.title.is_empty() => self.info.title = value,
                    "ARTIST" => self.info.artist = value,
                    "ALBUM" => self.info.album = value,
                    _ => {}
                }
            }
        }
    }

    fn time(&self, ticks: i64) -> Time {
        (i128::from(ticks) * i128::from(self.scale) / 1000) as Time
    }

    fn read_cues(&mut self, data: &[u8]) {
        for (_, point) in children(data).filter(|(id, _)| *id == 0xbb) {
            let mut time = 0;
            for (id, d) in children(point) {
                if id == 0xb3 {
                    time = self.time(uint(d) as i64);
                } else if id == 0xb7 {
                    let (mut track, mut at, mut inside) = (0, None, None);
                    for (id, d) in children(d) {
                        match id {
                            0xf7 => track = uint(d) as u32,
                            0xf1 => at = self.from.checked_add(uint(d)),
                            0xf0 => inside = Some(uint(d)),
                            _ => {}
                        }
                    }
                    if let Some(at) = at.filter(|a| *a < self.to) {
                        self.cues.push((time, track, at, inside));
                    }
                }
            }
        }
    }

    /// The time of the last cluster, for files that were not finished.
    fn last_time(&mut self) -> Option<Time> {
        let last = self.walk(Time::MAX)?;
        Some(last.1)
    }

    /// The last cluster that begins at `time` or before. Goes from head to head without reading pictures.
    fn walk(&mut self, time: Time) -> Option<(u64, Time)> {
        let mut at = self.clusters.last().map_or(self.first_cluster, |c| c.0);
        let mut again = !self.clusters.is_empty();
        while at < self.to && self.clusters.last().is_none_or(|c| c.1 <= time) && self.clusters.len() < 2_000_000 {
            self.input.go(at);
            let Ok((id, size)) = head(&mut self.input) else { break };
            if id == CLUSTER {
                if !again {
                    let Some(t) = self.cluster_clock() else { break };
                    self.clusters.push((at, t));
                }
                again = false;
                match size {
                    Some(size) => {
                        self.input.go(at);
                        let _ = head(&mut self.input);
                        self.input.skip(size);
                    }
                    None => self.pass_open_cluster(at),
                }
            } else {
                self.input.skip(size.unwrap_or(u64::MAX));
            }
            at = self.input.at();
        }
        let n = self.clusters.partition_point(|c| c.1 <= time);
        self.clusters.get(n.saturating_sub(1)).copied()
    }

    /// Steps over what is in a cluster that does not say how long it is.
    fn pass_open_cluster(&mut self, at: u64) {
        self.input.go(at);
        let _ = head(&mut self.input);
        while self.input.at() < self.to {
            let here = self.input.at();
            match head(&mut self.input) {
                Ok((id, Some(size))) if id <= 0xffff && id != CLUSTER => self.input.skip(size),
                Ok(_) => {
                    self.input.go(here);
                    return;
                }
                Err(_) => break,
            }
        }
        self.input.go(self.to);
    }

    /// The clock of the cluster whose content begins here.
    fn cluster_clock(&mut self) -> Option<Time> {
        for _ in 0..8 {
            let (id, size) = head(&mut self.input).ok()?;
            let size = size.filter(|s| *s <= MOST)?;
            if id == 0xe7 && size <= 8 {
                let clock = uint(&self.input.take(size as usize).ok()?) as i64;
                return Some(self.time(clock));
            }
            if matches!(id, 0xa3 | 0xa0) {
                return Some(0);
            }
            self.input.skip(size);
        }
        None
    }

    fn enter(&mut self, at: u64) {
        self.ready.clear();
        self.cluster_end = 0;
        self.input.go(at);
    }

    fn block(&mut self, id: u32, size: u64) -> Result<()> {
        let end = self.input.at().saturating_add(size);
        if id == 0xa3 {
            let first = self.packets(size)?;
            if let Some((mut packets, flags)) = first {
                packets.iter_mut().for_each(|p| p.key = flags & 0x80 != 0);
                self.ready.extend(packets);
            }
        } else if id == 0xa0 {
            let (mut found, mut lasts, mut key) = (None, None, true);
            while self.input.at() < end {
                let (id, size) = head(&mut self.input)?;
                let size = size.ok_or(Error::Broken)?;
                let next = self.input.at().saturating_add(size);
                match id {
                    0xa1 => found = self.packets(size)?,
                    0x9b if size <= 8 => lasts = Some(uint(&self.input.take(size as usize)?)),
                    0xfb => key = false,
                    _ => {}
                }
                self.input.go(next);
            }
            if let Some((mut packets, _)) = found {
                let lasts = lasts.map(|l| self.time(l as i64) / packets.len().max(1) as i64);
                for p in &mut packets {
                    p.key = key;
                    p.lasts = lasts.or(p.lasts);
                }
                self.ready.extend(packets);
            }
        }
        self.input.go(end);
        Ok(())
    }

    /// The packets of one block, or `None` if it belongs to another track.
    fn packets(&mut self, size: u64) -> Result<Option<(Vec<Packet>, u8)>> {
        let start = self.input.at();
        let first = self.input.u8()?;
        let n = first.leading_zeros();
        if n > 3 {
            return Err(Error::Broken);
        }
        let mut number = u32::from(first) & (0x7f >> n);
        for _ in 0..n {
            number = number << 8 | u32::from(self.input.u8()?);
        }
        if number != self.track {
            return Ok(None);
        }
        let [a, b, flags] = self.input.array()?;
        let at = self.cluster_time + self.time(i64::from(i16::from_be_bytes([a, b])));
        let left = size.checked_sub(self.input.at() - start).filter(|l| *l <= MOST_PACKET).ok_or(Error::Broken)?;
        let data = self.input.take(left as usize)?;
        let step = self.info.track(number).and_then(|t| t.step);
        let coding = self.codings.iter().find(|c| c.0 == number).map(|c| c.1.clone()).unwrap_or_default();
        let mut out = Vec::new();
        for (n, piece) in laced(&data, flags >> 1 & 3).ok_or(Error::Broken)?.into_iter().enumerate() {
            let data = if coding.zlib {
                miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(piece, 8 * 1024 * 1024).map_err(|_| Error::Broken)?
            } else {
                [&coding.cut[..], piece].concat()
            };
            // Only the first piece of a block has a time of its own.
            let at = if n == 0 { Some(at) } else { step.map(|s| at + s * n as i64) };
            out.push(Packet { at, lasts: step, key: false, data });
        }
        Ok(Some((out, flags)))
    }
}

/// Several small packets can share one block.
fn laced(data: &[u8], how: u8) -> Option<Vec<&[u8]>> {
    if how == 0 {
        return Some(vec![data]);
    }
    let mut b = Bytes::new(data);
    let count = usize::from(b.u8()?) + 1;
    let mut sizes = Vec::with_capacity(count);
    match how {
        1 => {
            for _ in 1..count {
                let mut size = 0;
                loop {
                    let v = b.u8()?;
                    size += usize::from(v);
                    if v < 255 {
                        break;
                    }
                }
                sizes.push(size);
            }
        }
        3 => {
            let mut size = 0i64;
            for n in 1..count {
                let (v, bytes) = vint(&mut b)?;
                size = if n == 1 { v as i64 } else { size.checked_add(v as i64 - ((1i64 << (7 * bytes - 1)) - 1))? };
                sizes.push(usize::try_from(size).ok()?);
            }
        }
        _ => {
            let left = b.left();
            if left % count != 0 {
                return None;
            }
            sizes = vec![left / count; count - 1];
        }
    }
    let mut out = Vec::with_capacity(count);
    for size in sizes {
        out.push(b.take(size)?);
    }
    out.push(b.take(b.left())?);
    Some(out)
}

fn track(entry: &[u8]) -> Option<(Track, Coding)> {
    let mut t = Track::new(0, Kind::Text, "");
    t.default = true;
    let (mut kind, mut id, mut lang) = (0, String::new(), None);
    let mut coding = Coding::default();
    let mut shown = (0, 0, 0);
    for (key, d) in children(entry) {
        match key {
            0xd7 => t.id = uint(d) as u32,
            0x83 => kind = uint(d),
            0x86 => id = text(d),
            0x63a2 => t.config = d.to_vec(),
            0x536e => t.name = text(d),
            0x22_b59c if lang.is_none() => lang = Some(text(d)),
            0x22_b59d => lang = Some(text(d)),
            0x88 => t.default = uint(d) == 1,
            0x55aa => t.forced = uint(d) == 1,
            0x23_e383 => t.step = Some((uint(d) / 1000) as Time).filter(|s| *s > 0 && *s < 60 * SECOND),
            0xe0 => {
                for (key, d) in children(d) {
                    match key {
                        0xb0 => t.shape.width = uint(d) as u32,
                        0xba => t.shape.height = uint(d) as u32,
                        0x54b0 => shown.0 = uint(d) as u32,
                        0x54ba => shown.1 = uint(d) as u32,
                        0x54b2 => shown.2 = uint(d),
                        0x7670 => {
                            // Turned pictures of phones that somebody has put into another box.
                            let roll = children(d).find(|(k, _)| *k == 0x7675).map_or(0.0, |(_, d)| float(d));
                            t.shape.turned = ((-roll).rem_euclid(360.0) / 90.0).round() as u32 % 4 * 90;
                        }
                        _ => {}
                    }
                }
            }
            0xe1 => {
                for (key, d) in children(d) {
                    match key {
                        0xb5 => t.rate = float(d).clamp(0.0, 1e6) as u32,
                        0x9f => t.channels = uint(d) as u16,
                        0x6264 => t.bits = uint(d) as u16,
                        _ => {}
                    }
                }
            }
            0x6d80 => {
                for (_, one) in children(d).filter(|(k, _)| *k == 0x6240) {
                    let (mut compression, mut scope, mut kind) = (None, 1, 0);
                    for (key, d) in children(one) {
                        match key {
                            0x5032 => scope = uint(d),
                            0x5033 => kind = uint(d),
                            0x5034 => {
                                let (mut how, mut cut) = (0, Vec::new());
                                for (key, d) in children(d) {
                                    match key {
                                        0x4254 => how = uint(d),
                                        0x4255 => cut = d.to_vec(),
                                        _ => {}
                                    }
                                }
                                compression = Some((how, cut));
                            }
                            _ => {}
                        }
                    }
                    match compression {
                        Some((0, _)) if kind == 0 && scope & 1 == 1 => coding.zlib = true,
                        Some((3, cut)) if kind == 0 && scope & 1 == 1 => coding.cut = cut,
                        _ if kind == 0 && scope & 1 == 0 => {}
                        _ => coding.unknown = true,
                    }
                }
            }
            _ => {}
        }
    }
    t.kind = match kind {
        1 => Kind::Video,
        2 => Kind::Audio,
        17 => Kind::Text,
        _ => return None,
    };
    if shown.0 > 0 && shown.1 > 0 && shown.2 <= 3 && u64::from(shown.0) * u64::from(t.shape.height) != u64::from(shown.1) * u64::from(t.shape.width) {
        t.shape.shown = Some((shown.0, shown.1));
    }
    t.lang = lang.unwrap_or_default();
    t.codec = match id.as_str() {
        // The names of old Windows live on in here.
        "V_MS/VFW/FOURCC" => {
            let four = codec::from_letters(t.config.get(16..20)?);
            t.config = t.config.get(40..).unwrap_or_default().to_vec();
            four
        }
        "A_MS/ACM" => {
            let tag = u16::from_le_bytes(t.config.get(..2)?.try_into().ok()?);
            codec::from_number(tag)
        }
        "V_QUICKTIME" => codec::from_letters(t.config.get(4..8).or(t.config.get(..4))?),
        _ => codec::from_matroska(&id),
    };
    if coding.unknown {
        t.codec = "locked".into();
    }
    (t.id > 0).then_some((t, coding))
}

fn chapters(data: &[u8], depth: u8, out: &mut Vec<Chapter>) {
    for (_, atom) in children(data).filter(|(id, _)| *id == 0xb6) {
        let (mut at, mut title, mut shown) = (0.0, String::new(), true);
        for (id, d) in children(atom) {
            match id {
                0x91 => at = uint(d) as f64 / 1e9,
                0x98 => shown = uint(d) == 0,
                0x80 if title.is_empty() => title = children(d).find(|(id, _)| *id == 0x85).map(|(_, d)| text(d)).unwrap_or_default(),
                _ => {}
            }
        }
        if shown && out.len() < 5000 {
            out.push(Chapter { at, title });
        }
        if depth < 4 {
            chapters(atom, depth + 1, out);
        }
    }
}

impl Demux for Mkv {
    fn info(&self) -> &Info {
        &self.info
    }

    fn seek(&mut self, track: u32, time: Time) -> Result<()> {
        self.info.track(track).ok_or(Error::Broken)?;
        self.track = track;
        let video = self.info.tracks.iter().find(|t| t.kind == Kind::Video).map(|t| t.id);
        let best = |id: Option<u32>| self.cues.iter().rfind(|c| c.0 <= time && id.is_none_or(|id| id == c.1)).copied();
        let cue = best(Some(track)).or_else(|| best(video)).or_else(|| best(None));
        let at = match cue {
            Some((_, _, at, _)) => at,
            // In a file without a table the way leads over all clusters, and then back to one with a key picture.
            None if time > 0 => {
                let back = if video == Some(track) { 15 * SECOND } else { SECOND };
                self.walk((time - back).max(0)).map_or(self.first_cluster, |c| c.0)
            }
            None => self.first_cluster,
        };
        self.enter(at);
        Ok(())
    }

    fn next(&mut self) -> Result<Option<Packet>> {
        loop {
            if let Some(p) = self.ready.pop_front() {
                return Ok(Some(p));
            }
            if self.input.at() >= self.to {
                return Ok(None);
            }
            // A file that was cut off plays as far as it goes.
            let Ok((id, size)) = head(&mut self.input) else { return Ok(None) };
            match (id, size) {
                (CLUSTER, size) => self.cluster_end = size.and_then(|s| self.input.at().checked_add(s)).unwrap_or(self.to),
                (0xe7, Some(size)) if size <= 8 => {
                    let clock = uint(&self.input.take(size as usize)?) as i64;
                    self.cluster_time = self.time(clock);
                }
                (0xa3 | 0xa0, Some(size)) => {
                    if self.block(id, size).is_err() {
                        return Ok(None);
                    }
                }
                (_, Some(size)) => self.input.skip(size),
                (_, None) => return Ok(None),
            }
        }
    }

    fn listed(&self, track: u32) -> bool {
        self.cues.iter().any(|c| c.1 == track && c.3.is_some())
    }

    fn by_cues(&mut self, track: u32, from: usize, most: usize) -> (Vec<Packet>, Option<usize>) {
        let mine: Vec<_> = self.cues.iter().filter(|c| c.1 == track).copied().collect();
        self.track = track;
        let mut out = Vec::new();
        for (_, _, at, inside) in mine.iter().skip(from).take(most) {
            self.enter(*at);
            let Ok((CLUSTER, _)) = head(&mut self.input) else { continue };
            let start = self.input.at();
            let Some(clock) = self.cluster_clock() else { continue };
            self.cluster_time = clock;
            let Some(place) = inside.and_then(|i| start.checked_add(i)) else { continue };
            self.input.go(place);
            if let Ok((id, Some(size))) = head(&mut self.input) {
                let _ = self.block(id, size);
            }
            out.extend(self.ready.drain(..));
        }
        let end = from + most;
        (out, (end < mine.len()).then_some(end))
    }
}

/// The beginning of a Matroska stream with one sound track, for a decoder that wants a whole file.
/// `private` is what the codec needs, and packets follow through [`envelope`].
pub fn envelope_head(codec_id: &str, private: &[u8], rate: u32, channels: u16, bits: u16) -> Vec<u8> {
    let mut audio = Vec::new();
    element(&mut audio, 0xb5, &f64::from(rate).to_be_bytes());
    element(&mut audio, 0x9f, &channels.to_be_bytes());
    if bits > 0 {
        element(&mut audio, 0x6264, &bits.to_be_bytes());
    }
    let mut entry = Vec::new();
    element(&mut entry, 0xd7, &[1]);
    element(&mut entry, 0x73c5, &[1]);
    element(&mut entry, 0x83, &[2]);
    element(&mut entry, 0x86, codec_id.as_bytes());
    if !private.is_empty() {
        element(&mut entry, 0x63a2, private);
    }
    element(&mut entry, 0xe1, &audio);
    let mut tracks = Vec::new();
    element(&mut tracks, 0xae, &entry);
    let mut ebml = Vec::new();
    element(&mut ebml, 0x4282, b"matroska");
    element(&mut ebml, 0x4287, &[4]);
    element(&mut ebml, 0x4285, &[2]);
    let mut info = Vec::new();
    element(&mut info, 0x2a_d7b1, &1_000_000u32.to_be_bytes());
    let mut out = Vec::new();
    element(&mut out, 0x1a45_dfa3, &ebml);
    out.extend_from_slice(&SEGMENT.to_be_bytes());
    out.extend_from_slice(&[0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    element(&mut out, INFO, &info);
    element(&mut out, TRACKS, &tracks);
    out
}

/// One packet as a cluster of its own.
pub fn envelope(at: Time, data: &[u8]) -> Vec<u8> {
    let mut cluster = Vec::new();
    element(&mut cluster, 0xe7, &((at / 1000).max(0) as u64).to_be_bytes());
    let block = [&[0x81, 0, 0, 0x80][..], data].concat();
    element(&mut cluster, 0xa3, &block);
    let mut out = Vec::new();
    element(&mut out, CLUSTER, &cluster);
    out
}

fn element(out: &mut Vec<u8>, id: u32, data: &[u8]) {
    let bytes = id.to_be_bytes();
    out.extend_from_slice(&bytes[(id.leading_zeros() / 8) as usize..]);
    out.push(0x01);
    out.extend_from_slice(&(data.len() as u64).to_be_bytes()[1..]);
    out.extend_from_slice(data);
}

#[cfg(test)]
mod tests {
    use crate::micros;
    use super::*;

    #[test]
    fn packets_that_share_a_block() {
        assert_eq!(laced(&[1, 2, 3], 0).unwrap(), [&[1u8, 2, 3][..]]);
        assert_eq!(laced(&[1, 2, 9, 9, 8], 1).unwrap(), [&[9u8, 9][..], &[8]]);
        assert_eq!(laced(&[1, 7, 7, 8, 8], 2).unwrap(), [&[7u8, 7][..], &[8, 8]]);
        // Lengths 2, then one more than before, then the rest.
        assert_eq!(laced(&[2, 0x82, 0xc0, 1, 1, 2, 2, 2, 3], 3).unwrap(), [&[1u8, 1][..], &[2, 2, 2], &[3]]);
        assert!(laced(&[1, 9, 1], 1).is_none());
    }

    #[test]
    fn a_length_can_be_left_open() {
        let file = std::env::temp_dir().join(format!("fnq-media-{}", std::process::id()));
        std::fs::write(&file, [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xa3, 0x85]).unwrap();
        let mut i = Input::new(std::fs::File::open(&file).unwrap()).unwrap();
        assert_eq!(head(&mut i).unwrap(), (CLUSTER, None));
        assert_eq!(head(&mut i).unwrap(), (0xa3, Some(5)));
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn times_are_kept() {
        assert_eq!(micros(1.5), 1_500_000);
        assert_eq!(micros(f64::NAN), 0);
    }
}
