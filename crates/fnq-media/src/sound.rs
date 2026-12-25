//! Decodes sound that the browser does not know, and writes it as FLAC, so that nothing of it is lost.

use std::io::{self, Read, Seek, SeekFrom};

use karbon_audio::decoder::{AudioDecoder, AudioPlanes, DecoderOptions, SampleFormat, StreamInput, StreamKind, open_audio_decoder_from, open_stream_decoder};
use karbon_audio::encoder::flac::{FlacEncoder, FlacEncoderSettings};

use crate::fmp4::Sample;
use crate::input::Input;
use crate::{Demux, Error, Kind, Result, SECOND, Time, Track, mkv};

const BLOCK: usize = 4096;
/// What was read a moment ago can be read again. Decoders look at the head more than once.
const BACK: usize = 1024 * 1024;

/// The packets of one track as a small file of their own.
struct Envelope {
    demux: Box<dyn Demux + Send>,
    bytes: Vec<u8>,
    /// Where `bytes` begins, and where the reader is.
    from: u64,
    at: u64,
    start: Time,
    first: Option<Vec<u8>>,
    last: Time,
}

impl Read for Envelope {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        while self.at >= self.from + self.bytes.len() as u64 {
            let more = match self.first.take() {
                Some(first) => first,
                None => match self.demux.next() {
                    Ok(Some(p)) => {
                        self.last = p.at.map_or(self.last, |at| at - self.start).max(self.last);
                        mkv::envelope(self.last, &p.data)
                    }
                    _ => return Ok(0),
                },
            };
            self.bytes.extend_from_slice(&more);
            if self.bytes.len() > 4 * BACK {
                let old = self.bytes.len() - BACK - more.len();
                self.bytes.drain(..old);
                self.from += old as u64;
            }
        }
        let have = &self.bytes[(self.at - self.from) as usize..];
        let n = have.len().min(out.len());
        out[..n].copy_from_slice(&have[..n]);
        self.at += n as u64;
        Ok(n)
    }
}

impl Seek for Envelope {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let to = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => self.at.checked_add_signed(n),
            SeekFrom::End(_) => None,
        };
        let to = to.filter(|t| *t >= self.from).ok_or(io::ErrorKind::Unsupported)?;
        // Ahead means reading on.
        while to > self.from + self.bytes.len() as u64 {
            self.at = self.from + self.bytes.len() as u64;
            if self.read(&mut [0; 4096])? == 0 {
                break;
            }
        }
        self.at = to;
        Ok(to)
    }
}

/// How Matroska calls a codec that can be decoded here.
fn matroska_name(t: &Track) -> Option<&'static str> {
    Some(match t.codec.as_str() {
        "ac3" => "A_AC3",
        "eac3" => "A_EAC3",
        "dts" => "A_DTS",
        "mp1" => "A_MPEG/L1",
        "mp2" => "A_MPEG/L2",
        "mp3" => "A_MPEG/L3",
        "aac" => "A_AAC",
        "flac" => "A_FLAC",
        "alac" => "A_ALAC",
        "opus" => "A_OPUS",
        "vorbis" => "A_VORBIS",
        "tta" => "A_TTA1",
        "wavpack" => "A_WAVPACK4",
        "pcm_le" => "A_PCM/INT/LIT",
        "pcm_be" => "A_PCM/INT/BIG",
        "pcm_float" => "A_PCM/FLOAT/IEEE",
        _ => return None,
    })
}

/// Whether [`Sound`] can decode this track.
pub fn known(t: &Track) -> bool {
    matroska_name(t).is_some()
}

pub struct Sound {
    decoder: Box<dyn AudioDecoder>,
    encoder: FlacEncoder,
    pub track: Track,
    /// How much each channel gives to left and right, if there are more than two.
    mix: Vec<(f32, f32)>,
    start: Time,
    written: u64,
    planes: Vec<Vec<i32>>,
    over: bool,
}

fn odd(e: io::Error) -> Error {
    if e.kind() == io::ErrorKind::Unsupported { Error::Unknown } else { Error::Broken }
}

impl Sound {
    /// One track of a film, from about `at` on.
    pub fn of_track(mut demux: Box<dyn Demux + Send>, id: u32, at: Time) -> Result<Self> {
        let t = demux.info().track(id).cloned().ok_or(Error::Broken)?;
        let name = matroska_name(&t).ok_or(Error::Unknown)?;
        demux.seek(id, at)?;
        // Skip what lies well before. The decoder needs a little to swing in.
        let first = loop {
            let Some(p) = demux.next()? else { return Err(Error::Broken) };
            if p.at.is_none_or(|t| t + SECOND / 10 >= at) {
                break p;
            }
        };
        let start = first.at.unwrap_or(at);
        let mut bytes = mkv::envelope_head(name, &t.config, t.rate, t.channels, t.bits);
        bytes.extend(mkv::envelope(0, &first.data));
        let envelope = Envelope { demux, bytes, from: 0, at: 0, start, first: None, last: 0 };
        let input = StreamInput { reader: Box::new(envelope), kind: StreamKind::Progressive { len: None }, format: None };
        Self::new(open_stream_decoder(input, DecoderOptions { gapless: false }).map_err(odd)?, start)
    }

    /// A file that holds only sound, or whose sound track is easy to find.
    pub fn of_file(input: Input, at: Time) -> Result<Self> {
        let mut decoder = open_audio_decoder_from(Box::new(input), DecoderOptions::default()).map_err(odd)?;
        let rate = u64::from(decoder.spec().sample_rate.max(1));
        let mut start = 0;
        if at > 0 {
            let frame = (at as u64).saturating_mul(rate) / SECOND as u64;
            start = (decoder.seek_near(frame).map_err(odd)? * SECOND as u64 / rate) as Time;
        }
        Self::new(decoder, start)
    }

    fn new(decoder: Box<dyn AudioDecoder>, start: Time) -> Result<Self> {
        let spec = decoder.spec();
        let channels = spec.channels.min(2);
        let bits = match spec.format {
            SampleFormat::Int { bits } if bits <= 16 => 16,
            SampleFormat::Int { .. } | SampleFormat::Float => 24,
            _ => return Err(Error::Unknown),
        };
        // A plain sum would be far too quiet, so it is made louder by half and cut off at the top.
        let mix = if spec.channels > 2 {
            karbon_audio::dsp::stereo_coefficients(spec.channels.into()).into_iter().map(|(l, r)| (l * 1.5, r * 1.5)).collect()
        } else {
            Vec::new()
        };
        let encoder = FlacEncoder::new(FlacEncoderSettings { max_lpc_order: 0, ..FlacEncoderSettings::new(spec.sample_rate, channels, bits) }).map_err(|_| Error::Unknown)?;
        let mut track = Track::new(1, Kind::Audio, "flac");
        (track.config, track.rate, track.channels, track.bits) = (encoder.header(), spec.sample_rate, channels, bits.into());
        Ok(Sound { decoder, encoder, track, mix, start, written: 0, planes: vec![Vec::new(); channels.into()], over: false })
    }

    fn time(&self, frames: u64) -> Time {
        self.start + (u128::from(frames) * SECOND as u128 / u128::from(self.track.rate)) as Time
    }

    /// About `length` more of it. Empty at the end.
    pub fn more(&mut self, length: Time) -> Result<Vec<Sample>> {
        let wanted = self.time(self.written) + length;
        let mut out = Vec::new();
        while self.time(self.written) < wanted {
            while self.planes[0].len() < BLOCK && !self.over {
                self.fill()?;
            }
            let n = self.planes[0].len().min(BLOCK);
            if n == 0 {
                break;
            }
            let mut data = Vec::new();
            let block: Vec<&[i32]> = self.planes.iter().map(|p| &p[..n]).collect();
            self.encoder.write(&block, &mut data).map_err(odd)?;
            if n < BLOCK {
                self.encoder.finish(&mut data);
            }
            self.planes.iter_mut().for_each(|p| drop(p.drain(..n)));
            let (from, to) = (self.time(self.written), self.time(self.written + n as u64));
            self.written += n as u64;
            out.push(Sample { decoded: from, shown: from, lasts: to - from, key: true, data });
        }
        Ok(out)
    }

    fn fill(&mut self) -> Result<()> {
        let top = if self.track.bits == 16 { 32767.0 } else { 8_388_607.0 };
        let block = match self.decoder.next_block() {
            Ok(Some(b)) => b,
            Ok(None) => {
                self.over = true;
                return Ok(());
            }
            // A damaged end is only an end, but a file that gives nothing at all is broken.
            Err(e) => {
                self.over = true;
                return if self.written == 0 && self.planes[0].is_empty() { Err(odd(e)) } else { Ok(()) };
            }
        };
        let n = block.frames;
        let bits = if let SampleFormat::Int { bits } = block.spec.format { u32::from(bits) } else { 0 };
        if !self.mix.is_empty() {
            let scale = 1.0 / (1i64 << (bits.max(1) - 1)) as f32;
            let value = |c: usize, i: usize| match block.planes {
                AudioPlanes::Int(p) => p.get(c).and_then(|p| p.get(i)).map_or(0.0, |v| *v as f32 * scale),
                AudioPlanes::Float(p) => p.get(c).and_then(|p| p.get(i)).copied().unwrap_or(0.0),
                AudioPlanes::Dsd(_) => 0.0,
            };
            for i in 0..n {
                let (l, r) = self.mix.iter().enumerate().fold((0.0, 0.0), |(l, r), (c, (a, b))| (l + a * value(c, i), r + b * value(c, i)));
                self.planes[0].push((l.clamp(-1.0, 1.0) * top) as i32);
                self.planes[1].push((r.clamp(-1.0, 1.0) * top) as i32);
            }
            return Ok(());
        }
        for (c, out) in self.planes.iter_mut().enumerate() {
            match block.planes {
                AudioPlanes::Int(p) => {
                    let Some(p) = p.get(c).and_then(|p| p.get(..n)) else { return Err(Error::Broken) };
                    let want = u32::from(self.track.bits);
                    out.extend(p.iter().map(|v| if bits > want { v >> (bits - want) } else { v << (want - bits) }));
                }
                AudioPlanes::Float(p) => {
                    let Some(p) = p.get(c).and_then(|p| p.get(..n)) else { return Err(Error::Broken) };
                    out.extend(p.iter().map(|v| (v.clamp(-1.0, 1.0) * top) as i32));
                }
                AudioPlanes::Dsd(_) => return Err(Error::Unknown),
            }
        }
        Ok(())
    }
}

/// How loud a sound is over its whole length, for the picture of it.
pub struct Wave {
    /// From 0 to 255, evenly over the length.
    pub peaks: Vec<u8>,
    /// In LUFS, by ITU-R BS.1770 with its gates. `None` for silence.
    pub loudness: Option<f64>,
    pub length: f64,
}

/// One of the two filters that hear like an ear.
#[derive(Clone, Copy, Default)]
struct Filter {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Filter {
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }

    fn pair(rate: f64) -> [Filter; 2] {
        let k = (std::f64::consts::PI * 1_681.974_450_955_533 / rate).tan();
        let (q, vh) = (0.707_175_236_955_419_6, 10f64.powf(3.999_843_853_973_347 / 20.0));
        let vb = vh.powf(0.499_666_774_154_541_6);
        let d = 1.0 + k / q + k * k;
        let shelf = Filter {
            b: [(vh + vb * k / q + k * k) / d, 2.0 * (k * k - vh) / d, (vh - vb * k / q + k * k) / d],
            a: [2.0 * (k * k - 1.0) / d, (1.0 - k / q + k * k) / d],
            z: [0.0; 2],
        };
        let k = (std::f64::consts::PI * 38.135_470_876_024_44 / rate).tan();
        let q = 0.500_327_037_323_877_3;
        let d = 1.0 + k / q + k * k;
        let low = Filter { b: [1.0, -2.0, 1.0], a: [2.0 * (k * k - 1.0) / d, (1.0 - k / q + k * k) / d], z: [0.0; 2] };
        [shelf, low]
    }
}

/// Listens to everything once. `goes_on` is asked now and then whether anybody still waits.
pub fn wave(mut s: Sound, points: usize, mut goes_on: impl FnMut(f64) -> bool) -> Result<Wave> {
    let rate = f64::from(s.track.rate);
    let top = f64::from(1u32 << (s.track.bits - 1));
    let mut filters = vec![Filter::pair(rate); s.planes.len()];
    // Peaks of short pieces first, because the length is known only at the end.
    let short = (s.track.rate / 50).max(1) as usize;
    let (mut fine, mut peak, mut inside) = (Vec::new(), 0u32, 0);
    let tenth = (s.track.rate / 10).max(1) as usize;
    let (mut powers, mut sum, mut count, mut frames) = (Vec::new(), 0.0, 0, 0u64);
    while !s.over {
        s.fill()?;
        let n = s.planes[0].len();
        for i in 0..n {
            for (plane, f) in s.planes.iter().zip(&mut filters) {
                peak = peak.max(plane[i].unsigned_abs());
                let y = f[0].run(f64::from(plane[i]) / top);
                sum += f[1].run(y).powi(2);
            }
            inside += 1;
            if inside == short {
                fine.push(peak);
                (peak, inside) = (0, 0);
            }
            count += 1;
            if count == tenth {
                powers.push(sum / tenth as f64);
                (sum, count) = (0.0, 0);
            }
        }
        frames += n as u64;
        s.planes.iter_mut().for_each(Vec::clear);
        s.written += n as u64;
        if !goes_on(frames as f64 / rate) {
            return Err(Error::Broken);
        }
    }
    fine.push(peak);
    let points = points.clamp(1, fine.len());
    let peaks = (0..points)
        .map(|n| {
            let part = &fine[n * fine.len() / points..((n + 1) * fine.len() / points).max(n * fine.len() / points + 1)];
            (f64::from(part.iter().copied().max().unwrap_or(0)) / top * 255.0).round().min(255.0) as u8
        })
        .collect();
    let blocks: Vec<f64> = powers.windows(4).map(|w| w.iter().sum::<f64>() / 4.0).collect();
    let level = |p: f64| -0.691 + 10.0 * p.log10();
    let mean = |v: &[f64]| (!v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64);
    let heard: Vec<f64> = blocks.iter().copied().filter(|p| level(*p) > -70.0).collect();
    let loudness = mean(&heard).and_then(|m| mean(&heard.iter().copied().filter(|p| level(*p) > level(m) - 10.0).collect::<Vec<_>>())).map(level);
    Ok(Wave { peaks, loudness, length: frames as f64 / rate })
}
