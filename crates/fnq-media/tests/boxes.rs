use std::fs::File;

use fnq_media::input::Input;
use fnq_media::open::open;
use fnq_media::text::Reader;
use fnq_media::{Chapter, Demux, Kind, Packet, SECOND, seconds};

pub fn sample(name: &str) -> Box<dyn Demux + Send> {
    let path = format!("{}/tests/samples/{name}", env!("CARGO_MANIFEST_DIR"));
    open(&Input::new(File::open(path).unwrap()).unwrap()).unwrap()
}

fn all(d: &mut dyn Demux) -> Vec<Packet> {
    std::iter::from_fn(|| d.next().unwrap()).collect()
}

fn track(d: &dyn Demux, kind: Kind) -> u32 {
    d.info().tracks.iter().find(|t| t.kind == kind).unwrap().id
}

fn times(p: &[Packet]) -> Vec<f64> {
    let mut t: Vec<f64> = p.iter().map(|p| seconds(p.at.unwrap())).collect();
    t.sort_by(f64::total_cmp);
    t
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.03
}

/// Written while it was recorded, this one has no list that takes back the delay of two pictures.
fn late(name: &str) -> f64 {
    if name == "fragments.mp4" { 0.08 } else { 0.0 }
}

#[test]
fn the_same_film_in_three_boxes() {
    for (name, format) in [("h264.mkv", "MKV"), ("h264.mp4", "MP4"), ("fragments.mp4", "MP4")] {
        let mut d = sample(name);
        let info = d.info().clone();
        assert_eq!(info.format, format, "{name}");
        assert!((info.length - 5.0).abs() < 0.1, "{name}: {}", info.length);
        let video = info.tracks.iter().find(|t| t.kind == Kind::Video).unwrap();
        assert_eq!((video.codec.as_str(), video.shape.width, video.shape.height, video.config[0]), ("h264", 160, 90, 1), "{name}");
        let sound = info.tracks.iter().find(|t| t.kind == Kind::Audio).unwrap();
        assert_eq!((sound.codec.as_str(), sound.rate, sound.channels), ("aac", 44100, 1), "{name}");
        d.seek(video.id, 0).unwrap();
        let packets = all(&mut *d);
        assert_eq!(packets.len(), 125, "{name}");
        assert_eq!(packets.iter().filter(|p| p.key).count(), 3, "{name}");
        let shown = times(&packets);
        assert!(near(shown[0], late(name)) && near(shown[124], 4.96 + late(name)), "{name}: {} {}", shown[0], shown[124]);
        d.seek(sound.id, 0).unwrap();
        let packets = all(&mut *d);
        assert!((214..=218).contains(&packets.len()), "{name}: {}", packets.len());
        assert!(shown.windows(2).all(|w| near(w[1] - w[0], 0.04)), "{name}");
    }
}

#[test]
fn seeking_lands_on_the_key_picture_before() {
    for name in ["h264.mkv", "h264.mp4", "fragments.mp4"] {
        let mut d = sample(name);
        let video = track(&*d, Kind::Video);
        for (to, key) in [(4.9, 4.0), (4.1, 4.0), (3.9, 2.0), (0.1, 0.0), (99.0, 4.0)] {
            d.seek(video, (to * SECOND as f64) as i64).unwrap();
            // In Matroska reading begins with a cluster, and the first key picture may come a little later.
            let first = std::iter::from_fn(|| d.next().unwrap()).filter(|p| p.key).take_while(|p| seconds(p.at.unwrap()) <= to + 0.001).last().unwrap();
            assert!(near(seconds(first.at.unwrap()), key + late(name)), "{name} to {to}: {:?}", first.at);
        }
    }
}

#[test]
fn chapters_notes_and_texts() {
    for name in ["h264.mkv", "h264.mp4"] {
        let mut d = sample(name);
        let info = d.info().clone();
        assert_eq!((info.title.as_str(), info.artist.as_str()), ("Test film", "Nobody"), "{name}");
        assert_eq!(info.chapters, [Chapter { at: 0.0, title: "One".into() }, Chapter { at: 2.0, title: "Two".into() }], "{name}");
        let texts: Vec<_> = info.tracks.iter().filter(|t| t.kind == Kind::Text).collect();
        assert_eq!(texts.len(), 1, "{name}");
        let reader = Reader::new(texts[0]).unwrap();
        d.seek(texts[0].id, 0).unwrap();
        let cues: Vec<_> = all(&mut *d).iter().filter_map(|p| reader.cue(p)).map(|c| (c.from, c.to, c.plain())).collect();
        assert_eq!(cues, [(0.5, 1.5, "First line".into()), (2.0, 3.0, "Вторая".into())], "{name}");
    }
}

/// Nothing that is cut off or damaged may end the program or run on for ever.
#[test]
fn damaged_files_end_quietly() {
    let dir = std::env::temp_dir().join(format!("fnq-media-damaged-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut seed = 7u32;
    let mut random = move || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as usize
    };
    for name in std::fs::read_dir(format!("{}/tests/samples", env!("CARGO_MANIFEST_DIR"))).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_none_or(|e| e != "sh")) {
        let whole = std::fs::read(&name).unwrap();
        for round in 0..60 {
            let mut bytes = whole.clone();
            if round % 3 == 0 {
                bytes.truncate(random() % whole.len());
            } else {
                for _ in 0..1 + random() % 20 {
                    // Heads lie at the beginning or the end.
                    let near = random() % 4096.min(whole.len());
                    let at = match round % 3 {
                        1 => near,
                        _ => whole.len() - 1 - near,
                    };
                    bytes[at] = random() as u8;
                }
            }
            let path = dir.join("x");
            std::fs::write(&path, &bytes).unwrap();
            let Ok(mut d) = open(&Input::new(File::open(&path).unwrap()).unwrap()) else { continue };
            for t in d.info().tracks.clone() {
                if d.seek(t.id, 3 * SECOND).is_ok() {
                    for _ in 0..2000 {
                        if !matches!(d.next(), Ok(Some(_))) {
                            break;
                        }
                    }
                }
            }
        }
    }
    std::fs::remove_dir_all(dir).unwrap();
}
