use std::fs::File;
use std::io::{Seek, Write};

use fnq_media::input::Input;
use fnq_media::open::{look, open};
use fnq_media::repack::{Stream, fits, picture};
use fnq_media::sound::{Sound, wave};
use fnq_media::{Demux, Kind, Packet, SECOND, Track, codec, seconds};

fn input(name: &str) -> Input {
    Input::new(File::open(format!("{}/tests/samples/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

fn packets(d: &mut dyn Demux, track: u32) -> Vec<Packet> {
    d.seek(track, 0).unwrap();
    std::iter::from_fn(|| d.next().unwrap()).collect()
}

fn of(d: &dyn Demux, kind: Kind) -> Track {
    d.info().tracks.iter().find(|t| t.kind == kind).unwrap().clone()
}

/// Everything that the browser would get, read again as a file.
fn written(mut s: Stream) -> (Input, f64) {
    let mut file = tempfile();
    loop {
        // An odd size, because the borders mean nothing.
        let (bytes, end) = s.more(7001).unwrap();
        file.write_all(&bytes).unwrap();
        if end {
            break;
        }
    }
    file.rewind().unwrap();
    (Input::new(file).unwrap(), seconds(s.until))
}

fn tempfile() -> File {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let path = std::env::temp_dir().join(format!("fnq-media-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    let file = File::options().read(true).write(true).create_new(true).open(&path).unwrap();
    std::fs::remove_file(path).unwrap();
    file
}

#[test]
fn what_is_inside() {
    let list = [
        ("h264.ts", "TS", "h264", "ac3"),
        ("h264.avi", "AVI", "h264", "mp3"),
        ("h264.flv", "FLV", "h264", "aac"),
        ("hevc.mkv", "MKV", "hevc", "eac3"),
        ("xvid.avi", "AVI", "mpeg4", "mp3"),
        ("mpeg2.mpg", "MPEG", "mpeg2", "mp2"),
        ("vp9.webm", "WebM", "vp9", "opus"),
        ("windows.wmv", "Windows Media", "wmv2", "wma"),
    ];
    for (name, format, video, audio) in list {
        let (info, _) = look(&input(name)).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let find = |kind| info.tracks.iter().find(|t| t.kind == kind).unwrap_or_else(|| panic!("{name}: {:?}", info.tracks));
        let (v, a) = (find(Kind::Video), find(Kind::Audio));
        assert_eq!((info.format, v.codec.as_str(), a.codec.as_str()), (format, video, audio), "{name}");
        assert_eq!((v.shape.width, v.shape.height), (160, 90), "{name}");
        assert!((info.length - 5.0).abs() < 0.25, "{name}: {}", info.length);
    }
    let (info, _) = look(&input("prores.mov")).unwrap();
    assert_eq!((info.tracks[0].codec.as_str(), &info.tracks[0].config[..]), ("prores", &b"apco"[..]));
    assert_eq!(info.tracks[1].codec, "pcm_be");
    for name in ["tone.aiff", "tone.mp3"] {
        let (info, whole) = look(&input(name)).unwrap();
        assert!(whole);
        assert_eq!((info.title.as_str(), info.artist.as_str(), info.album.as_str(), info.number), ("Tone", "Nobody", "Tones", 3), "{name}");
        assert!((info.length - 2.0).abs() < 0.1, "{name}: {}", info.length);
    }
}

#[test]
fn pictures_are_the_same_in_the_new_box() {
    for name in ["h264.mkv", "h264.mp4", "h264.ts", "h264.avi", "h264.flv", "hevc.mkv", "vp9.webm"] {
        let mut d = open(&input(name)).unwrap();
        let t = of(&*d, Kind::Video);
        assert!(fits(&t), "{name}");
        let old = packets(&mut *d, t.id);
        assert_eq!(old.len(), 125, "{name}");
        let (new, until) = written(Stream::copy(d, t.id, 0).unwrap());
        let mut d = open(&new).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let t = of(&*d, Kind::Video);
        assert_eq!((t.shape.width, t.shape.height), (160, 90), "{name}");
        let new = packets(&mut *d, t.id);
        assert_eq!(new.len(), 125, "{name}");
        for (a, b) in old.iter().zip(&new) {
            assert!(a.data == b.data && a.key == b.key && (a.at.unwrap() - b.at.unwrap()).abs() < 3, "{name}: {:?} {:?}", a.at, b.at);
        }
        assert!((until - 5.0).abs() < 0.15, "{name}: {until}");
        let mut shown: Vec<f64> = new.iter().map(|p| seconds(p.at.unwrap())).collect();
        shown.sort_by(f64::total_cmp);
        assert!(shown.windows(2).all(|w| (w[1] - w[0] - 0.04).abs() < 0.003), "{name}: {shown:?}");
    }
}

#[test]
fn begins_at_the_key_picture_before() {
    for name in ["h264.mkv", "h264.mp4", "h264.ts", "h264.avi", "h264.flv", "hevc.mkv", "vp9.webm"] {
        let d = open(&input(name)).unwrap();
        let t = of(&*d, Kind::Video);
        // Here the first picture comes a little after the first sound.
        let zero = if matches!(name, "h264.ts" | "h264.flv") { 0.08 } else { 0.0 };
        let s = Stream::copy(d, t.id, 3 * SECOND).unwrap();
        assert!((seconds(s.from) - 2.0).abs() <= zero + 0.01, "{name}: {}", seconds(s.from));
        let (_, at, data) = picture(open(&input(name)).unwrap(), t.id, 4 * SECOND + SECOND / 2).unwrap();
        assert!((seconds(at) - 4.0).abs() <= zero + 0.01 && !data.is_empty(), "{name}: {at}");
    }
}

#[test]
fn the_wanted_sound_is_taken() {
    let list: Vec<u32> = open(&input("tracks.mkv")).unwrap().info().tracks.iter().filter(|t| t.kind == Kind::Audio).map(|t| t.id).collect();
    assert_eq!(list.len(), 2);
    for (id, height) in list.into_iter().zip([440.0, 880.0]) {
        let s = Sound::of_track(open(&input("tracks.mkv")).unwrap(), id, 0).unwrap();
        let (samples, rate) = heard(written(Stream::sound(s, 0).unwrap()).0);
        let tone = hertz(&samples[rate as usize / 4..rate as usize / 2], rate);
        assert!((tone - height).abs() < 12.0, "{id}: {tone}");
    }
}

/// How often the wave crosses zero tells the height of the tone.
fn hertz(samples: &[f32], rate: u32) -> f64 {
    samples.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f64 * f64::from(rate) / samples.len() as f64
}

fn heard(file: Input) -> (Vec<f32>, u32) {
    use karbon_audio::decoder::{AudioPlanes, DecoderOptions, open_audio_decoder_from};
    let mut d = open_audio_decoder_from(Box::new(file), DecoderOptions::default()).unwrap();
    let rate = d.spec().sample_rate;
    let mut out = Vec::new();
    while let Some(b) = d.next_block().unwrap() {
        match b.planes {
            AudioPlanes::Int(p) => out.extend(p[0][..b.frames].iter().map(|v| *v as f32)),
            AudioPlanes::Float(p) => out.extend(&p[0][..b.frames]),
            AudioPlanes::Dsd(_) => panic!(),
        }
    }
    (out, rate)
}

#[test]
fn other_sounds_become_flac() {
    for name in ["h264.ts", "h264.avi", "hevc.mkv", "mpeg2.mpg", "prores.mov"] {
        let d = open(&input(name)).unwrap();
        let t = of(&*d, Kind::Audio);
        let length = if name == "prores.mov" { 1.0 } else { 5.0 };
        for at in [0, SECOND / 2] {
            let s = Sound::of_track(open(&input(name)).unwrap(), t.id, at).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            let (new, _) = written(Stream::sound(s, at).unwrap());
            let (samples, rate) = heard(new);
            let lasts = samples.len() as f64 / f64::from(rate);
            assert!((lasts - (length - seconds(at))).abs() < 0.2, "{name}: {lasts}");
            let tone = hertz(&samples[rate as usize / 4..rate as usize / 2], rate);
            assert!((tone - 440.0).abs() < 6.0, "{name}: {tone}");
        }
    }
    for name in ["tone.aiff", "tone.mp3", "windows.wmv"] {
        let s = Sound::of_file(input(name), 0).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(codec::mime(&s.track).as_deref(), Some("flac"));
        let (samples, rate) = heard(written(Stream::sound(s, 0).unwrap()).0);
        let tone = hertz(&samples[rate as usize / 4..rate as usize / 2], rate);
        assert!((tone - 440.0).abs() < 6.0, "{name}: {tone}");
    }
}

#[test]
fn the_wave_of_a_tone_is_flat_and_as_loud_as_it_should_be() {
    let w = wave(Sound::of_file(input("tone.aiff"), 0).unwrap(), 50, |_| true).unwrap();
    assert_eq!(w.peaks.len(), 50);
    assert!(w.peaks.iter().all(|p| (30..34).contains(p)), "{:?}", w.peaks);
    // A sine of an eighth: -18 dB at its top, 3 less in power. One channel, 440 Hz pass the filters nearly as they are.
    let l = w.loudness.unwrap();
    assert!((l + 21.7).abs() < 0.6, "{l}");
}

#[test]
fn damaged_films_end_and_do_not_crash() {
    for name in ["h264.ts", "h264.avi", "h264.flv", "xvid.avi", "mpeg2.mpg", "prores.mov", "windows.wmv", "vp9.webm", "tone.aiff", "tone.mp3"] {
        let bytes = std::fs::read(format!("{}/tests/samples/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut seed = 7u32;
        for round in 0..30 {
            let mut bad = bytes.clone();
            for _ in 0..40 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                // Mostly the heads, where the lengths are.
                let span = if round % 2 == 0 { 2000.min(bad.len()) } else { bad.len() };
                let at = seed as usize % span;
                bad[at] = (seed >> 16) as u8;
            }
            if round % 3 == 0 {
                bad.truncate(bad.len() * 2 / 3);
            }
            let mut file = tempfile();
            file.write_all(&bad).unwrap();
            let i = Input::new(file).unwrap();
            let _ = look(&i);
            let Ok(d) = open(&i) else { continue };
            for t in d.info().tracks.clone() {
                let Ok(mut d) = open(&i) else { continue };
                let _ = d.seek(t.id, SECOND);
                for _ in 0..500 {
                    if !matches!(d.next(), Ok(Some(_))) {
                        break;
                    }
                }
            }
        }
    }
}
