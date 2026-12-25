//! Takes films and sounds apart. Everything here reads files that somebody else has made, so nothing
//! in them is believed: every length is checked against what is really there.

pub mod asf;
pub mod avi;
pub mod codec;
pub mod flv;
pub mod fmp4;
pub mod frames;
pub mod input;
pub mod mkv;
pub mod mp4;
pub mod open;
pub mod order;
pub mod repack;
pub mod shown;
pub mod sound;
pub mod text;
pub mod ts;

use std::io;

use serde::Serialize;

/// Seconds as whole microseconds.
pub type Time = i64;
pub const SECOND: Time = 1_000_000;

pub fn seconds(t: Time) -> f64 {
    t as f64 / SECOND as f64
}

pub fn micros(s: f64) -> Time {
    if s.is_finite() { (s.clamp(-1e9, 1e9) * SECOND as f64).round() as Time } else { 0 }
}

#[derive(Debug)]
pub enum Error {
    /// The file ends too early or contradicts itself.
    Broken,
    /// A kind of file that is not known here.
    Unknown,
    /// The owner needs a key for it.
    Locked,
    Io(io::Error),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::Broken | Error::Io(_) => "media_broken",
            Error::Unknown => "media_unknown",
            Error::Locked => "media_locked",
        }
    }
}

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        if e.kind() == io::ErrorKind::UnexpectedEof { Error::Broken } else { Error::Io(e) }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Video,
    Audio,
    Text,
}

#[derive(Debug, Clone, Default)]
pub struct Shape {
    pub width: u32,
    pub height: u32,
    /// The size to show it in, if points are not square.
    pub shown: Option<(u32, u32)>,
    /// Degrees clockwise.
    pub turned: u32,
}

#[derive(Debug, Clone)]
pub struct Track {
    pub id: u32,
    pub kind: Kind,
    /// Our short name of the codec, see [`codec`]. Unknown ones keep the name from the file.
    pub codec: String,
    /// What a decoder needs before the first packet: avcC, hvcC, av1C, AudioSpecificConfig, or the private data of Matroska.
    pub config: Vec<u8>,
    pub lang: String,
    pub name: String,
    pub default: bool,
    pub forced: bool,
    pub shape: Shape,
    pub rate: u32,
    pub channels: u16,
    pub bits: u16,
    /// How long one picture stays, if the file says so.
    pub step: Option<Time>,
}

impl Track {
    pub fn new(id: u32, kind: Kind, codec: &str) -> Self {
        Track {
            id,
            kind,
            codec: codec.into(),
            config: Vec::new(),
            lang: String::new(),
            name: String::new(),
            default: false,
            forced: false,
            shape: Shape::default(),
            rate: 0,
            channels: 0,
            bits: 0,
            step: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Chapter {
    pub at: f64,
    pub title: String,
}

#[derive(Debug, Clone, Default)]
pub struct Info {
    /// The kind of box, as people call it.
    pub format: &'static str,
    /// Seconds, or zero if it is not known.
    pub length: f64,
    pub tracks: Vec<Track>,
    pub chapters: Vec<Chapter>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub lyrics: String,
    pub cover: Option<Vec<u8>>,
    /// The place on the album, with a thousand for each disc.
    pub number: u32,
    /// How much louder to play it, in decibels, if the file says so.
    pub gain: Option<f32>,
}

impl Info {
    pub fn track(&self, id: u32) -> Option<&Track> {
        self.tracks.iter().find(|t| t.id == id)
    }
}

/// One coded picture or piece of sound, in the order in which it has to be decoded.
#[derive(Debug, Clone, Default)]
pub struct Packet {
    /// When it is shown. `None` if the file does not say.
    pub at: Option<Time>,
    pub lasts: Option<Time>,
    pub key: bool,
    pub data: Vec<u8>,
}

/// A box that films come in. One reader follows one track.
pub trait Demux {
    fn info(&self) -> &Info;
    /// Chooses the track and goes to the last picture before `time` from which decoding can begin.
    fn seek(&mut self, track: u32, time: Time) -> Result<()>;
    /// The next packet of the chosen track.
    fn next(&mut self) -> Result<Option<Packet>>;
    /// Whether the lines of a text track can be found without reading the whole film.
    fn listed(&self, _track: u32) -> bool {
        false
    }
    /// The packets that a table leads to, from number `from` on, and the number to go on with.
    fn by_cues(&mut self, _track: u32, _from: usize, _most: usize) -> (Vec<Packet>, Option<usize>) {
        (Vec::new(), None)
    }
}

/// Texts from a file: no signs that do something, and not endless.
pub fn tidy(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(500).collect::<String>().trim().to_owned()
}
