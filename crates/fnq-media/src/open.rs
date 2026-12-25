//! Finds out what kind of file it is. The name says nothing.

use karbon_audio::decoder::SampleFormat;
use karbon_audio::metadata::read_metadata_from;
use karbon_audio::source::codec::AudioCodec;
use karbon_audio::source::format::AudioFileFormat;
use karbon_audio::tags::{PictureData, TagKey, load_picture, read_chapters_from};

use crate::avi::Avi;
use crate::flv::Flv;
use crate::input::Input;
use crate::mkv::Mkv;
use crate::mp4::Mp4;
use crate::ts::Mpeg;
use crate::{Chapter, Demux, Error, Info, Kind, Result, Track, asf, tidy};

/// A reader of any kind of box.
pub type Box_ = Box<dyn Demux + Send>;

const MOST_COVER: usize = 32 * 1024 * 1024;

/// Opens a box that can hold a film. `Unknown` may still be a sound.
pub fn open(input: &Input) -> Result<Box_> {
    let mut i = input.again();
    let head = i.take(input.size().min(16) as usize)?;
    if head.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Ok(Box::new(Mkv::open(input.again())?));
    }
    if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"AVI ") {
        return Ok(Box::new(Avi::open(input.again())?));
    }
    if head.starts_with(b"FLV\x01") {
        return Ok(Box::new(Flv::open(input.again())?));
    }
    if head.get(4..8).is_some_and(|n| n.iter().all(|b| b.is_ascii_graphic() || *b == b' ')) {
        match Mp4::open(input.again()) {
            Err(Error::Unknown) => {}
            other => return Ok(Box::new(other?)),
        }
    }
    if head.starts_with(&[0, 0, 1, 0xba]) || head.contains(&0x47) {
        return Ok(Box::new(Mpeg::open(input.again())?));
    }
    Err(Error::Unknown)
}

/// What is inside. The second value says whether the file has to be opened as a sound.
pub fn look(input: &Input) -> Result<(Info, bool)> {
    let head = input.again().take(input.size().min(16) as usize)?;
    if asf::is(&head) {
        let mut info = asf::info(input.again())?;
        add_notes(input, &mut info);
        return Ok((info, true));
    }
    match open(input) {
        Ok(b) => {
            let mut info = b.info().clone();
            if info.tracks.iter().all(|t| t.kind != Kind::Video) {
                add_notes(input, &mut info);
            }
            Ok((info, false))
        }
        Err(Error::Unknown) => {
            let mut info = Info::default();
            if add_notes(input, &mut info) { Ok((info, true)) } else { Err(Error::Unknown) }
        }
        Err(e) => Err(e),
    }
}

fn name_of(codec: AudioCodec) -> &'static str {
    match codec {
        AudioCodec::Flac => "flac",
        AudioCodec::Mp1 => "mp1",
        AudioCodec::Mp2 => "mp2",
        AudioCodec::Mp3 => "mp3",
        AudioCodec::Aac => "aac",
        AudioCodec::Alac => "alac",
        AudioCodec::Pcm => "pcm_le",
        AudioCodec::G711Alaw | AudioCodec::G711Mulaw => "G.711",
        AudioCodec::Adpcm => "adpcm",
        AudioCodec::Vorbis => "vorbis",
        AudioCodec::Opus => "opus",
        AudioCodec::Speex => "Speex",
        AudioCodec::AmrNb | AudioCodec::AmrWb => "amr",
        AudioCodec::Wma => "wma",
        AudioCodec::Dsd | AudioCodec::Dst => "DSD",
        AudioCodec::Ape => "Monkey's Audio",
        AudioCodec::WavPack => "wavpack",
        AudioCodec::Tta => "tta",
        AudioCodec::Musepack => "Musepack",
        AudioCodec::Dts => "dts",
        AudioCodec::Ac3 => "ac3",
        AudioCodec::Eac3 => "eac3",
        _ => "",
    }
}

fn format_of(format: AudioFileFormat) -> &'static str {
    match format {
        AudioFileFormat::Flac | AudioFileFormat::RawFlac => "FLAC",
        AudioFileFormat::MpegAudio => "MP3",
        AudioFileFormat::Wave => "WAV",
        AudioFileFormat::W64 => "Wave64",
        AudioFileFormat::Aiff => "AIFF",
        AudioFileFormat::Au => "AU",
        AudioFileFormat::Caf => "CAF",
        AudioFileFormat::Ogg => "OGG",
        AudioFileFormat::Asf => "Windows Media",
        AudioFileFormat::Dsf | AudioFileFormat::Dff | AudioFileFormat::SacdIso => "DSD",
        AudioFileFormat::Ape => "APE",
        AudioFileFormat::WavPack => "WavPack",
        AudioFileFormat::Tta => "TTA",
        AudioFileFormat::Amr => "AMR",
        AudioFileFormat::Musepack => "Musepack",
        AudioFileFormat::Dts => "DTS",
        AudioFileFormat::Ac3 | AudioFileFormat::Eac3 => "AC-3",
        AudioFileFormat::RawAac => "AAC",
        _ => "",
    }
}

/// What the notes of a sound say. They do not take the place of what is known already.
fn add_notes(input: &Input, info: &mut Info) -> bool {
    let Ok(meta) = read_metadata_from(Box::new(input.again())) else { return false };
    let (tags, p) = (&meta.tags, &meta.properties);
    let fill = |to: &mut String, key: &TagKey| {
        if to.is_empty() {
            *to = tidy(tags.get(key).unwrap_or_default());
        }
    };
    fill(&mut info.title, &TagKey::Title);
    fill(&mut info.artist, &TagKey::Artist);
    fill(&mut info.artist, &TagKey::AlbumArtist);
    fill(&mut info.album, &TagKey::Album);
    if info.lyrics.is_empty() {
        info.lyrics = tags.get(&TagKey::Lyrics).unwrap_or_default().chars().take(100_000).collect();
    }
    info.number = tags.track_number().unwrap_or(0) + 1000 * tags.disc_number().unwrap_or(0).min(99);
    info.gain = tags.replay_gain().track_gain;
    if info.cover.is_none()
        && let Some(picture) = tags.front_cover()
    {
        let small = match &picture.data {
            PictureData::Loaded(d) => d.len() <= MOST_COVER,
            PictureData::Deferred { len, .. } => *len <= MOST_COVER as u64,
        };
        if small {
            info.cover = load_picture(&mut input.again(), picture).ok().filter(|c| !c.is_empty());
        }
    }
    if info.chapters.is_empty()
        && let Ok(list) = read_chapters_from(input.again())
    {
        info.chapters = list.into_iter().take(5000).map(|c| Chapter { at: c.start_seconds, title: tidy(&c.title.unwrap_or_default()) }).collect();
    }
    if info.tracks.is_empty() {
        let mut t = Track::new(1, Kind::Audio, name_of(p.codec));
        (t.rate, t.channels, t.default) = (p.sample_rate, p.channels, true);
        if let SampleFormat::Int { bits } = p.sample_format {
            t.bits = bits.into();
        }
        info.tracks.push(t);
        info.format = format_of(p.format);
    }
    if info.length <= 0.0 {
        info.length = p.duration().map_or(0.0, |d| d.as_secs_f64());
    }
    true
}
