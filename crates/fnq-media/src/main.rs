//! Reads one film or sound and answers questions about it.
//!
//! The file is standard input, open for reading only. Standard output is a socket: orders come in as
//! lines of JSON, and answers go out as frames (see `frames.rs`). Standard error is a second socket, to
//! the program that knows the decoders of macOS, if there is one.
//!
//! `fnq-media sheet` reads a file of subtitles or lyrics instead, and answers once.

use std::io::{self, BufRead, BufReader, IsTerminal, Read, Write};
use std::os::fd::AsFd;
use std::os::unix::net::UnixStream;
use std::process::ExitCode;
use std::time::{Duration, Instant};

use fnq_media::input::Input;
use fnq_media::open::{self, Box_};
use fnq_media::repack::{self, Stream};
use fnq_media::shown::{self, Shown};
use fnq_media::sound::{self, Sound};
use fnq_media::text::{self, Cue, Reader};
use fnq_media::{Error, Info, Kind, Result, Time, Track, codec, frames, micros, seconds};
use serde::Deserialize;
use serde_json::{Value, json};

const MOST_SHEET: u64 = 32 * 1024 * 1024;
/// With base64 and what is around it, this fits into one message to the browser.
const MOST: usize = 700_000;
/// Reading a film for its texts is done in turns, so that other questions are answered in between.
const TURN: Duration = Duration::from_millis(300);

#[derive(Deserialize)]
struct Order {
    id: u64,
    #[serde(flatten)]
    what: What,
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
enum What {
    Probe,
    /// Lines of a text track, from `at` on and then from the beginning. `next` is null for a new reading.
    Text { track: u32, at: f64, next: Option<u64> },
    /// One picture for a preview.
    Key { track: u32, at: f64, decode: bool },
    Start { video: Option<u32>, audio: Option<u32>, at: f64, decode: bool },
    More { what: Which },
    Wave { points: usize },
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Which {
    Video,
    Audio,
}

fn main() -> ExitCode {
    // What a damaged file makes this program say is of no use to anybody.
    std::panic::set_hook(Box::new(|_| {}));
    let mode = std::env::args().nth(1).unwrap_or_default();
    // Nested boxes need more room than the first thread has.
    let work = std::thread::Builder::new().stack_size(32 * 1024 * 1024).spawn(move || match mode.as_str() {
        "sheet" => sheet(),
        "serve" => serve(),
        _ => Err(io::Error::other("usage: fnq-media serve | sheet")),
    });
    match work.map(std::thread::JoinHandle::join) {
        Ok(Ok(Ok(()))) => ExitCode::SUCCESS,
        _ => ExitCode::FAILURE,
    }
}

fn sheet() -> io::Result<()> {
    let mut bytes = Vec::new();
    io::stdin().lock().take(MOST_SHEET).read_to_end(&mut bytes)?;
    let mut out = io::stdout().lock();
    match text::read(&bytes) {
        Some(s) => frames::write(&mut out, &json!({ "kind": s.kind, "title": s.title }), &serde_json::to_vec(&s.cues)?),
        None => frames::write(&mut out, &json!({ "error": Error::Unknown.code() }), &[]),
    }
}

fn socket(fd: impl AsFd) -> io::Result<UnixStream> {
    Ok(UnixStream::from(fd.as_fd().try_clone_to_owned()?))
}

fn serve() -> io::Result<()> {
    if io::stdout().is_terminal() {
        return Err(io::Error::other("this program talks to another one"));
    }
    let input = Input::new(std::fs::File::from(io::stdin().as_fd().try_clone_to_owned()?))?;
    let mut out = socket(io::stdout())?;
    let orders = BufReader::new(out.try_clone()?);
    let mut session = Session { input, video: None, audio: None, lines: None };
    for line in orders.lines() {
        let Ok(order) = serde_json::from_str::<Order>(&line?) else { continue };
        let id = order.id;
        // A mistake in reading one file must not take the answers to other questions with it.
        let answer = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| session.run(order, &mut out))).unwrap_or(Err(Error::Broken));
        match answer {
            Ok((mut head, bytes)) => {
                head["id"] = json!(id);
                frames::write(&mut out, &head, &bytes)?;
            }
            Err(e) => frames::write(&mut out, &json!({ "id": id, "error": e.code() }), &[])?,
        }
    }
    Ok(())
}

/// The reading of a text track, which goes on from question to question.
struct Lines {
    number: u64,
    track: u32,
    demux: Box_,
    reader: Reader,
    /// Where the table is, if there is one.
    listed: Option<usize>,
    from: Time,
    /// The end was reached, and now comes what lies before `from`.
    again: bool,
}

struct Session {
    input: Input,
    video: Option<Stream>,
    audio: Option<Stream>,
    lines: Option<Lines>,
}

type Answer = Result<(Value, Vec<u8>)>;

impl Session {
    fn run(&mut self, order: Order, out: &mut impl Write) -> Answer {
        match order.what {
            What::Probe => {
                let (info, sound) = open::look(&self.input)?;
                Ok((describe(&info, sound), info.cover.unwrap_or_default()))
            }
            What::Text { track, at, next } => self.text(track, micros(at), next),
            What::Key { track, at, decode } => {
                let demux = open::open(&self.input)?;
                let (t, at, data) = if decode {
                    let mut s = Shown::new(demux, track, micros(at), helper()?)?;
                    let first = s.more(1)?.into_iter().next().ok_or(Error::Broken)?;
                    (s.track.clone(), first.shown, first.data)
                } else {
                    repack::picture(demux, track, micros(at))?
                };
                let (w, h) = t.shape.shown.unwrap_or((t.shape.width, t.shape.height));
                let head = json!({ "codec": codec::mime(&t), "config": t.config.len(), "width": w, "height": h, "turned": t.shape.turned, "at": seconds(at) });
                Ok((head, [t.config, data].concat()))
            }
            What::Start { video, audio, at, decode } => self.start(video, audio, micros(at.max(0.0)), decode),
            What::More { what } => {
                let stream = match what {
                    Which::Video => &mut self.video,
                    Which::Audio => &mut self.audio,
                };
                let stream = stream.as_mut().ok_or(Error::Broken)?;
                let (bytes, end) = stream.more(MOST)?;
                Ok((json!({ "until": seconds(stream.until), "end": end }), bytes))
            }
            What::Wave { points } => {
                let sound = self.sound(None, 0)?;
                let mut last = Instant::now();
                let w = sound::wave(sound, points.min(20_000), |done| {
                    if last.elapsed() < Duration::from_millis(500) {
                        return true;
                    }
                    last = Instant::now();
                    frames::write(out, &json!({ "id": order.id, "done": done }), &[]).is_ok()
                })?;
                Ok((json!({ "loudness": w.loudness, "length": w.length }), w.peaks))
            }
        }
    }

    /// Decodes a track, or the first one that can be decoded.
    fn sound(&self, track: Option<u32>, at: Time) -> Result<Sound> {
        match open::open(&self.input) {
            Ok(demux) => {
                let tracks = &demux.info().tracks;
                let found = tracks.iter().find(|t| t.kind == Kind::Audio && track.map_or(sound::known(t), |id| id == t.id)).map(|t| t.id);
                match found {
                    Some(id) => Sound::of_track(demux, id, at),
                    None => Err(Error::Unknown),
                }
            }
            Err(Error::Unknown) => Sound::of_file(self.input.again(), at),
            Err(e) => Err(e),
        }
    }

    fn start(&mut self, video: Option<u32>, audio: Option<u32>, at: Time, decode: bool) -> Answer {
        (self.video, self.audio) = (None, None);
        if let Some(id) = video {
            let demux = open::open(&self.input)?;
            let t = demux.info().track(id).ok_or(Error::Broken)?;
            self.video = Some(if repack::fits(t) && !decode {
                Stream::copy(demux, id, at)?
            } else {
                Stream::shown(Shown::new(demux, id, at, helper()?)?, at)?
            });
        }
        if let Some(id) = audio {
            let track = open::open(&self.input).ok().and_then(|d| d.info().track(id).cloned());
            // Without this, a film whose sound is not known would not play at all.
            let stream = match track {
                Some(t) if repack::fits(&t) => Stream::copy(open::open(&self.input)?, id, at),
                _ => self.sound(Some(id), at).and_then(|s| Stream::sound(s, at)),
            };
            match stream {
                Ok(s) => self.audio = Some(s),
                Err(e) if self.video.is_none() => return Err(e),
                Err(_) => {}
            }
        }
        let tell = |s: &Option<Stream>| s.as_ref().map(|s| json!({ "mime": s.mime(), "from": seconds(s.from) }));
        Ok((json!({ "video": tell(&self.video), "audio": tell(&self.audio), "silent": audio.is_some() && self.audio.is_none() }), Vec::new()))
    }

    fn text(&mut self, track: u32, at: Time, next: Option<u64>) -> Answer {
        if next.is_none() {
            let mut demux = open::open(&self.input)?;
            let reader = Reader::new(demux.info().track(track).ok_or(Error::Broken)?).ok_or(Error::Unknown)?;
            let listed = demux.listed(track).then_some(0);
            if listed.is_none() {
                demux.seek(track, at)?;
            }
            let number = self.lines.as_ref().map_or(1, |l| l.number + 1);
            self.lines = Some(Lines { number, track, demux, reader, listed, from: at, again: at <= 0 });
        }
        let l = self.lines.as_mut().filter(|l| next.is_none_or(|n| n == l.number)).ok_or(Error::Broken)?;
        let begun = Instant::now();
        let (mut cues, mut size, mut over): (Vec<Cue>, usize, bool) = (Vec::new(), 0, false);
        while !over && begun.elapsed() < TURN && size < MOST / 2 {
            let packets = if let Some(from) = l.listed {
                let (packets, next) = l.demux.by_cues(l.track, from, 100);
                l.listed = Some(next.unwrap_or(from));
                over = next.is_none();
                packets
            } else {
                match l.demux.next()? {
                    Some(p) if l.again && l.from > 0 && p.at.is_some_and(|t| t >= l.from) => {
                        over = true;
                        Vec::new()
                    }
                    Some(p) => vec![p],
                    None if l.again => {
                        over = true;
                        Vec::new()
                    }
                    None => {
                        l.again = true;
                        l.demux.seek(l.track, 0)?;
                        Vec::new()
                    }
                }
            };
            for cue in packets.iter().filter_map(|p| l.reader.cue(p)) {
                size += cue.runs.iter().map(|r| r.t.len() + 120).sum::<usize>() + 80;
                cues.push(cue);
            }
        }
        let next = (!over).then_some(l.number);
        if over {
            // The number stays, so that a late question does not reach the next reading.
            l.demux.seek(l.track, 0)?;
        }
        Ok((json!({ "next": next }), serde_json::to_vec(&cues).map_err(|_| Error::Broken)?))
    }
}

fn helper() -> Result<Box<dyn shown::Helper>> {
    let s = socket(io::stderr()).map_err(|_| Error::Unknown)?;
    // Whatever else standard error may be, it is not the other program.
    s.peer_addr().map_err(|_| Error::Unknown)?;
    Ok(Box::new(s))
}

fn describe(info: &Info, sound: bool) -> Value {
    let picture = |t: &Track| {
        let (w, h) = t.shape.shown.unwrap_or((t.shape.width, t.shape.height));
        let turned = t.shape.turned % 180 != 0;
        json!({
            "id": t.id, "codec": t.codec, "name": codec::label(&t.codec), "mime": codec::mime(t), "fits": repack::fits(t), "decodes": shown::known(t) && !sound,
            "width": if turned { h } else { w }, "height": if turned { w } else { h }, "turned": t.shape.turned, "step": t.step.map(seconds),
        })
    };
    let hear = |t: &Track| {
        json!({
            "id": t.id, "codec": t.codec, "name": codec::label(&t.codec), "mime": codec::mime(t), "decodes": sound || sound::known(t) || repack::fits(t),
            "channels": t.channels, "rate": t.rate, "bits": t.bits, "lang": t.lang, "title": t.name, "default": t.default,
        })
    };
    let read = |t: &Track| {
        json!({
            "id": t.id, "codec": t.codec, "name": codec::label(&t.codec), "lang": t.lang, "title": t.name, "default": t.default, "forced": t.forced,
            "reads": Reader::new(t).is_some(),
        })
    };
    let of = |kind: Kind| info.tracks.iter().filter(move |t| t.kind == kind).take(200);
    // A cover inside of a song is no film.
    let films = of(Kind::Video).map(picture).collect::<Vec<_>>();
    json!({
        "format": info.format, "length": info.length, "whole": sound,
        "video": films, "audio": of(Kind::Audio).map(hear).collect::<Vec<_>>(), "text": of(Kind::Text).map(read).collect::<Vec<_>>(),
        "chapters": info.chapters, "title": info.title, "artist": info.artist, "album": info.album, "lyrics": info.lyrics,
        "number": info.number, "gain": info.gain,
    })
}
