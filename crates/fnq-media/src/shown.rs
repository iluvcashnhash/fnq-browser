//! Films that the browser cannot decode. Something else decodes them, and the program beside this one
//! writes the pictures as H.264: macOS does both, except for MPEG-4 as in DivX and Xvid, which is decoded here.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, VecDeque};
use std::io::{Read, Write};

use oxideav_mpeg4video::compat::DecodeOptions;
use oxideav_mpeg4video::decoder::Mpeg4VideoDecoder;
use serde_json::{Value, json};

use crate::fmp4::Sample;
use crate::{Demux, Error, Kind, Packet, Result, SECOND, Time, Track, frames};

/// The program that knows macOS.
pub trait Helper: Read + Write + Send {}
impl<T: Read + Write + Send> Helper for T {}

/// What macOS may decode. `mpeg4` is done here.
pub fn known(t: &Track) -> bool {
    matches!(t.codec.as_str(), "mpeg1" | "mpeg2" | "mpeg4" | "mjpeg" | "prores" | "h263" | "h264" | "hevc")
}

pub struct Shown {
    demux: Box<dyn Demux + Send>,
    helper: Box<dyn Helper>,
    pub track: Track,
    mpeg4: Option<(Mpeg4VideoDecoder, BinaryHeap<Reverse<Time>>)>,
    clock: Clock,
    source: Track,
    /// Nothing that is shown before is of interest.
    from: Time,
    begun: bool,
    held: Option<Sample>,
    rest: VecDeque<Sample>,
    step: Time,
    over: bool,
}

/// MPEG-1 and MPEG-2 number the pictures of a group, and many of them have no time of their own.
#[derive(Default)]
struct Clock {
    zero: Option<Time>,
    most: i64,
}

impl Clock {
    fn time(&mut self, p: &Packet, step: Time) -> Option<Time> {
        let head = p.data.windows(6).find(|w| w[..4] == [0, 0, 1, 0]);
        let Some(head) = head else { return p.at };
        let number = i64::from(head[4]) << 2 | i64::from(head[5] >> 6);
        if p.key {
            self.zero = self.zero.map(|z| z + (self.most + 1) * step);
            self.most = 0;
        }
        self.most = self.most.max(number);
        if let Some(at) = p.at {
            let zero = at - number * step;
            // Small differences come from rounding, and a picture may stay longer than usual.
            if self.zero.is_none_or(|z| (z - zero).abs() > step / 2) {
                self.zero = Some(zero);
            }
            return Some(at);
        }
        Some(self.zero? + number * step)
    }
}

impl Shown {
    pub fn new(mut demux: Box<dyn Demux + Send>, id: u32, at: Time, mut helper: Box<dyn Helper>) -> Result<Self> {
        let source = demux.info().track(id).cloned().ok_or(Error::Broken)?;
        if source.kind != Kind::Video || !known(&source) {
            return Err(Error::Unknown);
        }
        demux.seek(id, at)?;
        let (w, h) = (source.shape.width, source.shape.height);
        if w < 16 || h < 16 || w > 8192 || h > 8192 {
            return Err(Error::Broken);
        }
        let step = source.step.filter(|s| *s > 1000).unwrap_or(SECOND / 25);
        let own = source.codec == "mpeg4";
        let mpeg4 = own.then(|| {
            let mut d = Mpeg4VideoDecoder::with_options(DecodeOptions::ecosystem());
            d.set_threads(std::thread::available_parallelism().map_or(2, |n| n.get().min(4)));
            (d, BinaryHeap::new())
        });
        let four = (source.codec == "prores").then(|| String::from_utf8_lossy(source.config.get(..4).unwrap_or(b"apcn")).into_owned());
        let order = json!({
            "do": "open", "codec": if own { "raw" } else { &source.codec }, "four": four, "width": w, "height": h,
            "rate": SECOND as f64 / step as f64,
            "back": match source.codec.as_str() { "mpeg1" | "mpeg2" => 3, "h264" | "hevc" => 16, _ => 0 },
        });
        frames::write(&mut helper, &order, &source.config)?;
        let mut track = Track::new(1, Kind::Video, "h264");
        (track.shape, track.step) = (source.shape.clone(), Some(step));
        let mut s = Shown { demux, helper, track, mpeg4, clock: Clock::default(), source, from: at, begun: false, held: None, rest: VecDeque::new(), step, over: false };
        let mut first = s.answers()?;
        // The head of the stream is known when the first picture is ready.
        while s.track.config.is_empty() && !s.over {
            first.extend(s.go_on()?);
        }
        if s.track.config.is_empty() {
            return Err(Error::Unknown);
        }
        let mut first = first.into_iter();
        s.held = first.next();
        s.rest = first.collect();
        Ok(s)
    }

    /// Everything that the other program has ready.
    fn answers(&mut self) -> Result<Vec<Sample>> {
        let mut out = Vec::new();
        loop {
            let (head, data) = frames::read(&mut self.helper)?;
            if head["next"] == true {
                return Ok(out);
            }
            if head["error"].is_string() {
                return Err(Error::Unknown);
            }
            if head["head"] == true {
                if self.track.config.is_empty() {
                    self.track.config = data;
                }
            } else if let Some(at) = head["at"].as_i64() {
                out.push(Sample { decoded: at, shown: at, lasts: 0, key: head["key"] == true, data });
            }
        }
    }

    fn send(&mut self, head: &Value, data: &[u8]) -> Result<Vec<Sample>> {
        frames::write(&mut self.helper, head, data)?;
        self.answers()
    }

    /// Takes one packet of the film.
    fn go_on(&mut self) -> Result<Vec<Sample>> {
        let packet = self.demux.next()?;
        if self.mpeg4.is_some() {
            return self.own(packet);
        }
        let Some(mut p) = packet else {
            self.over = true;
            return self.send(&json!({ "do": "flush" }), &[]);
        };
        if p.data.is_empty() || (!self.begun && !p.key) {
            return Ok(Vec::new());
        }
        self.begun = true;
        if matches!(self.source.codec.as_str(), "mpeg1" | "mpeg2") {
            p.at = self.clock.time(&p, self.step);
        }
        let Some(at) = p.at else { return Ok(Vec::new()) };
        // Pictures before the wanted place are needed to decode it, but not to be shown.
        self.send(&json!({ "do": "frame", "at": at, "show": at + self.step > self.from }), &p.data)
    }

    fn own(&mut self, packet: Option<Packet>) -> Result<Vec<Sample>> {
        let Some((decoder, times)) = &mut self.mpeg4 else { return Err(Error::Broken) };
        let pictures = match packet {
            Some(p) => {
                if !self.begun && !p.key {
                    return Ok(Vec::new());
                }
                if !self.begun && !self.source.config.is_empty() {
                    let _ = decoder.decode(&self.source.config);
                }
                self.begun = true;
                times.extend(p.at.map(Reverse));
                // A damaged picture is left out, and the next one comes.
                decoder.decode(&p.data).unwrap_or_default()
            }
            None => {
                self.over = true;
                decoder.flush()
            }
        };
        let (w, h) = (self.source.shape.width as usize, self.source.shape.height as usize);
        let mut ready = Vec::new();
        for f in pictures {
            // They come in the order of being shown, so the earliest time that is left belongs to this one.
            while times.len() > 4 {
                times.pop();
            }
            let Some(Reverse(at)) = times.pop() else { continue };
            if at + self.step <= self.from {
                continue;
            }
            let (fw, fh) = (f.width(), f.height());
            let (y, u, v) = (f.luma_samples(), f.cb_samples(), f.cr_samples());
            if fw < w || fh < h || y.len() < fw * fh || u.len() < fw / 2 * (fh / 2) || v.len() < u.len() {
                return Err(Error::Broken);
            }
            let (ew, eh) = (w & !1, h & !1);
            let mut nv12 = Vec::with_capacity(ew * eh * 3 / 2);
            y.chunks_exact(fw).take(eh).for_each(|row| nv12.extend_from_slice(&row[..ew]));
            for (u, v) in u.chunks_exact(fw / 2).zip(v.chunks_exact(fw / 2)).take(eh / 2) {
                nv12.extend(u[..ew / 2].iter().zip(&v[..ew / 2]).flat_map(|(a, b)| [*a, *b]));
            }
            ready.push((at, nv12));
        }
        let mut out = Vec::new();
        for (at, picture) in ready {
            out.extend(self.send(&json!({ "do": "frame", "at": at, "show": true }), &picture)?);
        }
        if self.over {
            out.extend(self.send(&json!({ "do": "flush" }), &[])?);
        }
        Ok(out)
    }

    pub fn more(&mut self, length: Time) -> Result<Vec<Sample>> {
        let mut out: Vec<Sample> = Vec::new();
        loop {
            // Each picture stays until the next one comes, so one is always held back.
            let next = match self.rest.pop_front() {
                Some(s) => Some(s),
                None if self.over => None,
                None => {
                    let more = self.go_on()?;
                    self.rest.extend(more);
                    continue;
                }
            };
            let Some(mut held) = std::mem::replace(&mut self.held, next) else {
                if self.held.is_none() {
                    break;
                }
                continue;
            };
            held.lasts = self.held.as_ref().map(|n| n.decoded - held.decoded).filter(|d| *d > 0 && *d < 5 * SECOND).unwrap_or(self.step);
            out.push(held);
            if out.last().is_some_and(|l| l.decoded + l.lasts - out[0].decoded >= length) || (self.held.is_none() && self.over && self.rest.is_empty()) {
                break;
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_of_a_group_become_times() {
        let picture = |n: u8, key: bool, at: Option<Time>| Packet { at, key, lasts: None, data: vec![0, 0, 1, 0, n >> 2, n << 6] };
        let mut c = Clock::default();
        // I2 B0 B1 P5 B3 B4, and then the next group.
        let list = [(2, true, Some(1_080_000)), (0, false, None), (1, false, None), (5, false, None), (3, false, None), (4, false, None), (0, true, None), (1, false, None)];
        let times: Vec<_> = list.iter().map(|(n, key, at)| c.time(&picture(*n, *key, *at), 40_000).unwrap() / 40_000).collect();
        assert_eq!(times, [27, 25, 26, 30, 28, 29, 31, 32]);
    }
}
