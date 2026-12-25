//! Flash video.

use crate::codec;
use crate::input::{Bytes, Input};
use crate::{Demux, Error, Info, Kind, Packet, Result, SECOND, Time, Track};

const VIDEO: u32 = 1;
const AUDIO: u32 = 2;

#[derive(Clone, Copy)]
struct Tag {
    at: u64,
    size: u32,
    time: Time,
    kind: u8,
    key: bool,
}

pub struct Flv {
    input: Input,
    info: Info,
    tags: Vec<Tag>,
    chosen: u32,
    next: usize,
}

impl Flv {
    pub fn open(mut i: Input) -> Result<Self> {
        if &i.array::<3>()? != b"FLV" {
            return Err(Error::Unknown);
        }
        i.skip(2);
        let head = i.u32()?;
        i.go(u64::from(head) + 4);
        let mut f = Flv { input: i, info: Info { format: "FLV", ..Info::default() }, tags: Vec::new(), chosen: 0, next: 0 };
        while f.input.left() > 11 && f.tags.len() < 10_000_000 {
            let h = f.input.array::<11>()?;
            let size = u32::from_be_bytes([0, h[1], h[2], h[3]]);
            let time = Time::from(u32::from_be_bytes([h[7], h[4], h[5], h[6]]) as i32) * 1000;
            let at = f.input.at();
            if size > 1 && matches!(h[0], 8 | 9) {
                f.tag(h[0], at, size, time)?;
            } else if !matches!(h[0], 8 | 9 | 18) {
                break;
            }
            f.input.go(at + u64::from(size) + 4);
        }
        if f.info.tracks.is_empty() {
            return Err(Error::Broken);
        }
        f.info.length = f.tags.last().map_or(0.0, |t| crate::seconds(t.time));
        Ok(f)
    }

    fn tag(&mut self, kind: u8, at: u64, size: u32, time: Time) -> Result<()> {
        let first = self.input.u8()?;
        let (id, codec) = if kind == 9 {
            (VIDEO, match first & 15 {
                2 => "flv1",
                4 | 5 => "vp6",
                7 => "h264",
                12 => "hevc",
                _ => "flash",
            })
        } else {
            (AUDIO, match first >> 4 {
                2 | 14 => "mp3",
                10 => "aac",
                3 => "pcm_le",
                11 => "speex",
                _ => "adpcm",
            })
        };
        if self.info.track(id).is_none() {
            let mut t = Track::new(id, if kind == 9 { Kind::Video } else { Kind::Audio }, codec);
            t.default = true;
            if kind == 8 {
                t.rate = [5512, 11025, 22050, 44100][usize::from(first >> 2 & 3)];
                t.bits = if first & 2 == 2 { 16 } else { 8 };
                t.channels = 1 + u16::from(first & 1);
            }
            self.info.tracks.push(t);
        }
        let wrapped = matches!(codec, "h264" | "hevc" | "aac");
        let mut skip = 1;
        if wrapped {
            let what = self.input.u8()?;
            skip = if kind == 9 { 5 } else { 2 };
            if what == 0 && size > skip {
                self.input.go(at + u64::from(skip));
                let config = self.input.take((size - skip).min(65536) as usize)?;
                let track = self.info.tracks.iter_mut().find(|t| t.id == id).ok_or(Error::Broken)?;
                if codec == "aac" {
                    if let Some((rate, channels)) = crate::mp4::aac(&config) {
                        (track.rate, track.channels) = (rate, channels);
                    }
                } else if codec == "h264"
                    && let Some(avc) = codec::avc_heads(&config).and_then(|(_, p)| codec::avc(p.first()?))
                {
                    (track.shape.width, track.shape.height, track.shape.shown) = (avc.width, avc.height, avc.shown);
                }
                track.config = config;
                return Ok(());
            }
            if what != 1 || size <= skip {
                return Ok(());
            }
        }
        self.tags.push(Tag { at: at + u64::from(skip), size: size - skip, time, kind, key: kind == 8 || first >> 4 == 1 });
        Ok(())
    }
}

impl Demux for Flv {
    fn info(&self) -> &Info {
        &self.info
    }

    fn seek(&mut self, track: u32, time: Time) -> Result<()> {
        self.info.track(track).ok_or(Error::Broken)?;
        self.chosen = track;
        let kind = if track == VIDEO { 9 } else { 8 };
        let n = self.tags.partition_point(|t| t.time <= time);
        self.next = self.tags[..n].iter().rposition(|t| t.kind == kind && t.key).unwrap_or(0);
        Ok(())
    }

    fn next(&mut self) -> Result<Option<Packet>> {
        let kind = if self.chosen == VIDEO { 9 } else { 8 };
        let Some(n) = self.tags.iter().skip(self.next).position(|t| t.kind == kind) else { return Ok(None) };
        let tag = self.tags[self.next + n];
        self.next += n + 1;
        let mut at = tag.time;
        let codec = self.info.track(self.chosen).map(|t| t.codec.as_str());
        if kind == 9 && matches!(codec, Some("h264" | "hevc")) {
            // How much later it is shown than decoded.
            self.input.go(tag.at - 3);
            let later = Bytes::new(&self.input.array::<3>()?).uint(3).unwrap_or(0) as i32;
            at += Time::from(later << 8 >> 8) * SECOND / 1000;
        }
        self.input.go(tag.at);
        let Ok(data) = self.input.take(tag.size as usize) else { return Ok(None) };
        Ok(Some(Packet { at: Some(at), lasts: None, key: tag.key, data }))
    }
}
