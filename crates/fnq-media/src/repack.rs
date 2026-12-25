//! Puts a track into a new box while the film is playing.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, VecDeque};

use crate::fmp4::{self, Sample};
use crate::shown::Shown;
use crate::sound::Sound;
use crate::{Demux, Error, Kind, Packet, Result, SECOND, Time, Track, codec};

/// No codec puts more pictures than this between two that are shown one after another.
const AHEAD: usize = 20;
/// The length of a fragment. Short ones let the film begin sooner.
const PIECE: Time = SECOND;

/// Whether the browser may understand the packets as they are. What it really can do, it says itself.
pub fn fits(t: &Track) -> bool {
    match t.codec.as_str() {
        "h264" | "hevc" => t.config.len() > 6,
        "av1" => t.config.len() >= 4,
        "vp9" | "opus" => true,
        "aac" => crate::mp4::aac(&t.config).is_some(),
        "flac" => t.config.len() >= 42,
        _ => false,
    }
}

/// Packets as they are, in a new box.
struct Copy {
    demux: Box<dyn Demux + Send>,
    video: bool,
    /// Read, but its time of decoding is not known before those behind it are read too.
    waiting: VecDeque<Packet>,
    times: BinaryHeap<Reverse<Time>>,
    /// When the first picture is shown. What comes before it cannot be decoded.
    first: Option<Time>,
    last: Time,
    step: Time,
    over: bool,
}

impl Copy {
    fn new(mut demux: Box<dyn Demux + Send>, id: u32, at: Time) -> Result<(Self, Track)> {
        let mut t = demux.info().track(id).cloned().ok_or(Error::Broken)?;
        let video = t.kind == Kind::Video;
        demux.seek(id, at)?;
        let step = t.step.unwrap_or(if video { SECOND / 25 } else { 1024 * SECOND / Time::from(t.rate.max(8000)) });
        let mut c = Copy { demux, video, waiting: VecDeque::new(), times: BinaryHeap::new(), first: None, last: 0, step, over: false };
        c.fill()?;
        if video {
            c.nearer(at)?;
        }
        if t.codec == "vp9" && t.config.len() < 8 {
            let frame = c.waiting.front().ok_or(Error::Broken)?;
            t.config = codec::vp9_config(&frame.data, t.shape.width, t.shape.height).ok_or(Error::Broken)?;
        }
        if t.codec == "opus" && !t.config.starts_with(b"OpusHead") {
            t.config = [&b"OpusHead\x01"[..], &[t.channels.clamp(1, 2) as u8], &312u16.to_le_bytes(), &48000u32.to_le_bytes(), &[0, 0, 0]].concat();
        }
        Ok((c, t))
    }

    /// Goes on to the last key picture before `at`, if the search ended too early.
    fn nearer(&mut self, at: Time) -> Result<()> {
        let begin = self.first;
        loop {
            // Look through what has been read, and drop everything before a later key picture.
            let later = self.waiting.iter().enumerate().skip(1).filter(|(_, p)| p.key && p.at.is_some_and(|t| t <= at)).map(|(n, _)| n).next_back();
            if let Some(n) = later {
                self.waiting.drain(..n);
                self.first = self.waiting[0].at;
                self.sort_out();
            }
            let newest = self.waiting.iter().filter_map(|p| p.at).max().unwrap_or(at);
            if self.over || newest > at || self.waiting.len() > 3000 || begin.is_none() {
                return Ok(());
            }
            let n = self.waiting.len();
            self.read_to(n + AHEAD)?;
        }
    }

    /// Leaves out pictures that are shown before the one that decoding begins with.
    fn sort_out(&mut self) {
        let first = self.first.unwrap_or(0);
        self.waiting.retain(|p| p.at.is_none_or(|t| t >= first));
        self.times = self.waiting.iter().filter_map(|p| p.at).map(Reverse).collect();
    }

    fn fill(&mut self) -> Result<()> {
        self.read_to(AHEAD + 1)
    }

    fn read_to(&mut self, count: usize) -> Result<()> {
        let mut looked = 0;
        while self.waiting.len() < count && !self.over {
            let Some(mut p) = self.demux.next()? else {
                self.over = true;
                break;
            };
            looked += 1;
            if p.data.is_empty() {
                continue;
            }
            if self.video && self.first.is_none() {
                if !p.key && looked < 3000 {
                    continue;
                }
                p.key = true;
                self.first = Some(p.at.unwrap_or(0).max(0));
            }
            let at = match (p.at, self.waiting.back_mut()) {
                (Some(at), _) => at,
                // The second half of a picture in two fields.
                (None, Some(before)) if self.video && !p.key => {
                    before.data.append(&mut p.data);
                    continue;
                }
                (None, before) => before.and_then(|b| b.at).unwrap_or(self.last) + self.step,
            };
            if at < self.first.unwrap_or(0) {
                continue;
            }
            p.at = Some(at);
            self.times.push(Reverse(at));
            self.waiting.push_back(p);
        }
        Ok(())
    }

    fn more(&mut self, length: Time) -> Result<Vec<Sample>> {
        let mut out: Vec<Sample> = Vec::new();
        loop {
            self.fill()?;
            let (Some(p), Some(Reverse(decoded))) = (self.waiting.pop_front(), self.times.pop()) else { break };
            let shown = p.at.unwrap_or(decoded);
            let next = self.times.peek().map(|t| t.0);
            let lasts = match next {
                // A gap is a gap, and not a very long picture.
                Some(n) if n - decoded > 5 * SECOND => self.step,
                Some(n) => (n - decoded).max(1),
                None => p.lasts.filter(|l| *l > 0).unwrap_or(self.step),
            };
            self.last = decoded;
            out.push(Sample { decoded, shown, lasts, key: p.key || !self.video, data: p.data });
            let far = next.is_some_and(|n| n - decoded > 5 * SECOND);
            if far || decoded + lasts - out[0].decoded >= length {
                break;
            }
        }
        Ok(out)
    }
}

enum Source {
    Copy(Box<Copy>),
    Sound(Box<Sound>),
    Shown(Box<Shown>),
}

/// One track on its way to the browser, as bytes that can be cut anywhere.
pub struct Stream {
    source: Source,
    pub track: Track,
    ready: VecDeque<u8>,
    number: u32,
    /// Everything before is in the bytes that were handed out or are ready.
    pub until: Time,
    pub from: Time,
    over: bool,
}

impl Stream {
    pub fn copy(demux: Box<dyn Demux + Send>, id: u32, at: Time) -> Result<Self> {
        let (c, track) = Copy::new(demux, id, at)?;
        let from = c.waiting.iter().filter_map(|p| p.at).min().ok_or(Error::Broken)?;
        Self::new(Source::Copy(Box::new(c)), track, from)
    }

    pub fn sound(s: Sound, at: Time) -> Result<Self> {
        let track = s.track.clone();
        Self::new(Source::Sound(Box::new(s)), track, at)
    }

    pub fn shown(s: Shown, at: Time) -> Result<Self> {
        let track = s.track.clone();
        Self::new(Source::Shown(Box::new(s)), track, at)
    }

    fn new(source: Source, track: Track, from: Time) -> Result<Self> {
        let head = fmp4::init(&track).ok_or(Error::Unknown)?;
        Ok(Stream { source, track, ready: head.into(), number: 0, until: from, from, over: false })
    }

    /// The name of the stream for `MediaSource`.
    pub fn mime(&self) -> Option<String> {
        let kind = if self.track.kind == Kind::Video { "video" } else { "audio" };
        Some(format!("{kind}/mp4; codecs=\"{}\"", codec::mime(&self.track)?))
    }

    /// The next bytes, and whether they are the last ones.
    pub fn more(&mut self, most: usize) -> Result<(Vec<u8>, bool)> {
        while self.ready.is_empty() && !self.over {
            let samples = match &mut self.source {
                Source::Copy(c) => c.more(PIECE)?,
                Source::Sound(s) => s.more(PIECE)?,
                Source::Shown(s) => s.more(PIECE)?,
            };
            let Some(last) = samples.last() else {
                self.over = true;
                break;
            };
            self.until = last.decoded + last.lasts;
            self.number += 1;
            self.ready = fmp4::fragment(self.number, &samples).into();
        }
        let n = self.ready.len().min(most);
        let out: Vec<u8> = self.ready.drain(..n).collect();
        Ok((out, self.over && self.ready.is_empty()))
    }
}

/// One picture that can be decoded alone, for a preview.
pub fn picture(mut demux: Box<dyn Demux + Send>, id: u32, at: Time) -> Result<(Track, Time, Vec<u8>)> {
    demux.seek(id, at)?;
    let mut t = demux.info().track(id).cloned().ok_or(Error::Broken)?;
    let mut best: Option<Packet> = None;
    for _ in 0..3000 {
        let Some(p) = demux.next()? else { break };
        if best.is_some() && p.at.is_some_and(|t| t > at) {
            break;
        }
        if p.key {
            best = Some(p);
        }
    }
    let p = best.ok_or(Error::Broken)?;
    if t.codec == "vp9" && t.config.len() < 8 {
        t.config = codec::vp9_config(&p.data, t.shape.width, t.shape.height).ok_or(Error::Broken)?;
    }
    Ok((t, p.at.unwrap_or(at), p.data))
}
