//! AVI, also longer than one gigabyte.

use std::collections::VecDeque;

use crate::codec::{self, Avc};
use crate::input::{Bytes, Input};
use crate::order::arrange;
use crate::{Demux, Error, Info, Kind, Packet, Result, SECOND, Time, Track, tidy};

const MOST_INDEX: u64 = 512 * 1024 * 1024;
const MOST_CHUNKS: usize = 20_000_000;
const MOST_PACKET: u32 = 128 * 1024 * 1024;

#[derive(Clone, Copy)]
struct Chunk {
    at: u64,
    size: u32,
    key: bool,
    /// Pictures or bytes of sound before this one.
    before: u64,
}

#[derive(Default)]
struct Stream {
    scale: u32,
    rate: u32,
    /// Bytes of one piece of sound, or zero if every chunk is one piece.
    piece: u32,
    begin: u32,
    index: Vec<u64>,
    chunks: Vec<Chunk>,
}

impl Stream {
    fn time(&self, before: u64) -> Time {
        let units = if self.piece > 0 { before / u64::from(self.piece) } else { before };
        (i128::from(units + u64::from(self.begin)) * i128::from(self.scale) * i128::from(SECOND) / i128::from(self.rate.max(1))) as Time
    }
}

pub struct Avi {
    input: Input,
    info: Info,
    streams: Vec<Stream>,
    chosen: usize,
    next: usize,
    avc: Option<Avc>,
    ready: VecDeque<Packet>,
}

impl Avi {
    pub fn open(mut i: Input) -> Result<Self> {
        if &i.array::<4>()? != b"RIFF" {
            return Err(Error::Unknown);
        }
        i.skip(4);
        if &i.array::<4>()? != b"AVI " {
            return Err(Error::Unknown);
        }
        let mut a = Avi { input: i, info: Info { format: "AVI", ..Info::default() }, streams: Vec::new(), chosen: 0, next: 0, avc: None, ready: VecDeque::new() };
        let (mut movie, mut old) = (None, None);
        while a.input.left() >= 8 {
            let name = a.input.array::<4>()?;
            let size = u64::from(a.input.u32le()?);
            let from = a.input.at();
            let end = from + size + size % 2;
            match &name {
                b"LIST" => match &a.input.array::<4>()? {
                    b"hdrl" if size < 16 * 1024 * 1024 => {
                        let data = a.input.take((size as usize).saturating_sub(4))?;
                        a.head(&data);
                    }
                    b"INFO" if size < 1024 * 1024 => {
                        let data = a.input.take((size as usize).saturating_sub(4))?;
                        for (name, d) in chunks(&data) {
                            let text = tidy(&crate::text::decode(d).replace('\0', ""));
                            match &name {
                                b"INAM" => a.info.title = text,
                                b"IART" => a.info.artist = text,
                                _ => {}
                            }
                        }
                    }
                    b"movi" if movie.is_none() => movie = Some((from, end.min(a.input.size()))),
                    _ => {}
                },
                b"idx1" if size <= MOST_INDEX => old = Some((from, size)),
                // Further parts of a long file. What is in them is found by the newer index.
                b"RIFF" => break,
                _ => {}
            }
            a.input.go(end);
        }
        if a.info.tracks.is_empty() {
            return Err(Error::Broken);
        }
        let newer = a.streams.iter().any(|s| !s.index.is_empty()) && a.newer().is_ok();
        if !newer || a.streams.iter().all(|s| s.chunks.is_empty()) {
            let Some((from, end)) = movie else { return Err(Error::Broken) };
            let read = old.is_some_and(|(at, size)| a.older(at, size, from).is_ok());
            if !read || a.streams.iter().all(|s| s.chunks.is_empty()) {
                a.streams.iter_mut().for_each(|s| s.chunks.clear());
                a.walk(from + 4, end);
            }
        }
        for s in &mut a.streams {
            let mut before = 0;
            for c in &mut s.chunks {
                c.before = before;
                before += if s.piece > 0 { u64::from(c.size) } else { 1 };
            }
        }
        a.info.length = a.streams.iter().filter_map(|s| s.chunks.last().map(|c| crate::seconds(s.time(c.before + if s.piece > 0 { u64::from(c.size) } else { 1 })))).fold(0.0, f64::max);
        // Films with pictures of uneven length are written as many empty places with a picture here and there.
        for (s, t) in a.streams.iter().zip(1..) {
            let full = s.chunks.iter().filter(|c| c.size > 0).count() as Time;
            if let Some(t) = a.info.tracks.iter_mut().find(|x| x.id == t && x.kind == Kind::Video)
                && full > 0
            {
                t.step = t.step.map(|step| step * s.chunks.len() as Time / full);
            }
        }
        a.heads()?;
        Ok(a)
    }

    fn head(&mut self, data: &[u8]) {
        for (_, list) in chunks(data).filter(|(n, d)| n == b"LIST" && d.starts_with(b"strl")) {
            let mut s = Stream::default();
            let id = self.streams.len() as u32 + 1;
            let mut track = Track::new(id, Kind::Text, "");
            let mut kind = None;
            for (name, d) in chunks(&list[4..]) {
                let _ = match &name {
                    b"strh" => (|| {
                        kind = Some(<[u8; 4]>::try_from(d.get(..4)?).ok()?);
                        let mut b = Bytes::new(d.get(20..)?);
                        (s.scale, s.rate, s.begin) = (b.u32le()?.max(1), b.u32le()?, b.u32le()?);
                        s.piece = Bytes::new(d.get(44..)?).u32le()?;
                        Some(())
                    })(),
                    b"strf" => (|| {
                        match &kind {
                            Some(k) if k == b"vids" => {
                                let mut b = Bytes::new(d.get(4..)?);
                                (track.kind, track.shape.width) = (Kind::Video, b.u32le()?);
                                track.shape.height = (b.u32le()? as i32).unsigned_abs();
                                let four = d.get(16..20)?;
                                track.codec = codec::from_letters(four);
                                track.config = d.get(40..).unwrap_or_default().to_vec();
                                s.piece = 0;
                            }
                            Some(k) if k == b"auds" => {
                                let mut b = Bytes::new(d);
                                track.kind = Kind::Audio;
                                track.codec = codec::from_number(b.u16le()?);
                                (track.channels, track.rate) = (b.u16le()?, b.u32le()?);
                                b.take(4)?;
                                let block = b.u16le()?;
                                track.bits = b.u16le()?;
                                if s.piece == 0 && track.codec.starts_with("pcm") {
                                    s.piece = block.into();
                                }
                                if let Some(n) = b.u16le() {
                                    track.config = b.take(usize::from(n).min(b.left()))?.to_vec();
                                }
                            }
                            _ => {}
                        }
                        Some(())
                    })(),
                    b"strn" => {
                        track.name = tidy(&crate::text::decode(d).replace('\0', ""));
                        Some(())
                    }
                    b"indx" => (|| {
                        let mut b = Bytes::new(d);
                        let (_, kind, used) = (b.u32le()?, d.get(3)?, b.u32le()?);
                        b.take(16)?;
                        if *kind == 0 {
                            for _ in 0..used.min(100_000) {
                                s.index.push(b.u64le()?);
                                b.take(8)?;
                            }
                        }
                        Some(())
                    })(),
                    _ => None,
                };
            }
            if track.kind == Kind::Video {
                track.step = (s.rate > 0).then(|| (u64::from(s.scale) * SECOND as u64 / u64::from(s.rate)) as Time).filter(|t| *t > 0);
            }
            if track.kind != Kind::Text {
                track.default = self.info.tracks.iter().all(|t| t.kind != track.kind);
                self.info.tracks.push(track);
            }
            self.streams.push(s);
        }
    }

    /// The index of long files: one list for each stream and part.
    fn newer(&mut self) -> Result<()> {
        for n in 0..self.streams.len() {
            for at in self.streams[n].index.clone() {
                self.input.go(at + 4);
                let size = u64::from(self.input.u32le()?);
                if size > MOST_INDEX {
                    return Err(Error::Broken);
                }
                let data = self.input.take(size as usize)?;
                let mut b = Bytes::new(&data);
                let mut read = || {
                    b.take(4)?;
                    let used = b.u32le()?;
                    b.take(4)?;
                    let base = b.u64le()?;
                    b.take(4)?;
                    for _ in 0..used {
                        let (at, size) = (b.u32le()?, b.u32le()?);
                        self.streams[n].chunks.push(Chunk { at: base.checked_add(at.into())?, size: size & 0x7fff_ffff, key: size >> 31 == 0, before: 0 });
                    }
                    Some(())
                };
                read().ok_or(Error::Broken)?;
                if self.streams[n].chunks.len() > MOST_CHUNKS {
                    return Err(Error::Broken);
                }
            }
        }
        Ok(())
    }

    fn older(&mut self, at: u64, size: u64, movie: u64) -> Result<()> {
        self.input.go(at);
        let data = self.input.take(size.min(self.input.left()) as usize)?;
        let mut base = None;
        for e in data.chunks_exact(16).take(MOST_CHUNKS) {
            let Some(n) = stream_of(&e[..4]) else { continue };
            let word = |n: usize| u32::from_le_bytes([e[n], e[n + 1], e[n + 2], e[n + 3]]);
            let place = u64::from(word(8));
            // Some count from the beginning of the film, others from the beginning of the file.
            let base = *base.get_or_insert_with(|| {
                self.input.go(movie + place);
                if self.input.array::<4>().is_ok_and(|n| n == e[..4]) { movie } else { 0 }
            });
            if let Some(s) = self.streams.get_mut(n) {
                s.chunks.push(Chunk { at: base + place + 8, size: word(12), key: word(4) & 0x10 != 0, before: 0 });
            }
        }
        Ok(())
    }

    /// Without any index: from chunk to chunk. Then nobody says where the key pictures are, so they are looked at.
    fn walk(&mut self, from: u64, end: u64) {
        self.input.go(from);
        let mut count = 0;
        while self.input.at() + 8 <= end && count < MOST_CHUNKS {
            let Ok(name) = self.input.array::<4>() else { break };
            let Ok(size) = self.input.u32le() else { break };
            if &name == b"LIST" {
                self.input.skip(4);
                continue;
            }
            let at = self.input.at();
            if let Some(n) = stream_of(&name) {
                let codec = self.info.track(n as u32 + 1).map(|t| t.codec.clone()).unwrap_or_default();
                let head = self.input.take(size.min(64) as usize).unwrap_or_default();
                let key = match codec.as_str() {
                    "mpeg4" => head.windows(5).any(|w| w[..4] == [0, 0, 1, 0xb6] && w[4] >> 6 == 0),
                    "h264" => codec::begins("h264", &codec::pieces(&head)),
                    _ => true,
                };
                if let Some(s) = self.streams.get_mut(n) {
                    s.chunks.push(Chunk { at, size, key, before: 0 });
                }
            } else if !name.iter().all(|b| b.is_ascii_graphic() || *b == b' ') {
                break;
            }
            count += 1;
            self.input.go(at + u64::from(size) + u64::from(size % 2));
        }
    }

    /// Puts together what an MP4 has to say about the picture in front.
    fn heads(&mut self) -> Result<()> {
        for n in 0..self.info.tracks.len() {
            let t = &self.info.tracks[n];
            if t.codec == "aac" && t.config.is_empty() {
                let id = t.id;
                if let Some((_, _, config)) = self.first(id).and_then(|d| crate::fmp4::adts(&d)) {
                    self.info.tracks[n].config = config;
                }
            }
            let t = &self.info.tracks[n];
            if t.codec != "h264" {
                continue;
            }
            let id = t.id;
            let data = if t.config.is_empty() { self.first(id).unwrap_or_default() } else { t.config.clone() };
            let pieces = codec::pieces(&data);
            let find = |kind: u8| pieces.iter().find(|p| p[0] & 31 == kind);
            if let (Some(sps), Some(pps)) = (find(7), find(8)) {
                self.avc = codec::avc(sps);
                self.info.tracks[n].config = codec::avc_config(sps, pps);
            } else {
                self.info.tracks[n].codec = "h264 without its head".into();
            }
        }
        Ok(())
    }

    fn first(&mut self, id: u32) -> Option<Vec<u8>> {
        let c = *self.streams.get(id as usize - 1)?.chunks.iter().find(|c| c.size > 0)?;
        self.input.go(c.at);
        self.input.take(c.size.min(1 << 20) as usize).ok()
    }

    fn read(&mut self, n: usize) -> Result<Option<Packet>> {
        let s = &self.streams[self.chosen];
        let Some(c) = s.chunks.get(n).copied() else { return Ok(None) };
        let at = s.time(c.before);
        if c.size > MOST_PACKET {
            return Err(Error::Broken);
        }
        self.input.go(c.at);
        let Ok(data) = self.input.take(c.size as usize) else { return Ok(None) };
        Ok(Some(Packet { at: Some(at), lasts: self.info.track(self.chosen as u32 + 1).and_then(|t| t.step), key: c.key, data }))
    }
}

fn stream_of(name: &[u8]) -> Option<usize> {
    let (a, b) = (char::from(name[0]).to_digit(10)?, char::from(name[1]).to_digit(10)?);
    matches!(&name[2..4], b"dc" | b"db" | b"wb" | b"iv").then_some((a * 10 + b) as usize)
}

fn chunks(data: &[u8]) -> impl Iterator<Item = ([u8; 4], &[u8])> {
    let mut b = Bytes::new(data);
    std::iter::from_fn(move || {
        let name = b.take(4)?.try_into().ok()?;
        let size = b.u32le()? as usize;
        let d = b.take(size.min(b.left()))?;
        b.take(size % 2);
        Some((name, d))
    })
}

impl Demux for Avi {
    fn info(&self) -> &Info {
        &self.info
    }

    fn seek(&mut self, track: u32, time: Time) -> Result<()> {
        let video = self.info.track(track).ok_or(Error::Broken)?.kind == Kind::Video;
        self.chosen = track as usize - 1;
        self.ready.clear();
        let s = &self.streams[self.chosen];
        let n = s.chunks.partition_point(|c| s.time(c.before) <= time);
        self.next = if video { s.chunks[..n].iter().rposition(|c| c.key).unwrap_or(0) } else { n.saturating_sub(1) };
        Ok(())
    }

    fn next(&mut self) -> Result<Option<Packet>> {
        if let Some(p) = self.ready.pop_front() {
            return Ok(Some(p));
        }
        let track = self.info.track(self.chosen as u32 + 1).ok_or(Error::Broken)?;
        if track.codec == "h264"
            && let Some(avc) = self.avc.clone()
        {
            let step = track.step.unwrap_or(SECOND / 25);
            let mut group: Vec<Packet> = Vec::new();
            while let Some(p) = self.read(self.next)? {
                if (p.key && !group.is_empty()) || group.len() >= 2000 {
                    break;
                }
                self.next += 1;
                if !p.data.is_empty() {
                    group.push(p);
                }
            }
            if group.is_empty() {
                return Ok(None);
            }
            arrange(&mut group, &avc, step, codec::pieces);
            for p in &mut group {
                let pieces = codec::pieces(&p.data);
                p.data = codec::with_lengths(pieces.into_iter().filter(|p| !matches!(p[0] & 31, 7..=9)));
            }
            self.ready = group.into();
            return Ok(self.ready.pop_front());
        }
        let aac = track.codec == "aac";
        let p = self.read(self.next)?;
        self.next += 1;
        Ok(p.map(|mut p| {
            if aac && let Some((head, ..)) = crate::fmp4::adts(&p.data) {
                p.data.drain(..head);
            }
            p
        }))
    }
}
