//! Made-up pictures. Only their structure is real: the cleaner never looks at pixels.

use std::collections::BTreeSet;
use std::io::{Read, Write};

use fnq_clean::{check, clean};
use fnq_wire::clean::{Part, Problem, Shape};

fn has(data: &[u8], word: &str) -> bool {
    data.windows(word.len()).any(|w| w == word.as_bytes())
}

/// A list of fields with short texts, and a second list with a place, a preview after it.
fn tiff(orientation: u8, big: bool) -> Vec<u8> {
    let n16 = |n: u16| if big { n.to_be_bytes() } else { n.to_le_bytes() };
    let n32 = |n: u32| if big { n.to_be_bytes() } else { n.to_le_bytes() };
    let mut out = if big { b"MM\0*".to_vec() } else { b"II*\0".to_vec() };
    out.extend(n32(8));
    let fields: [(u16, u16, u32, Vec<u8>); 5] = [
        (0x010f, 2, 8, n32(100).to_vec()),
        (0x0112, 3, 1, [n16(u16::from(orientation)).to_vec(), vec![0, 0]].concat()),
        (0x0132, 2, 8, n32(108).to_vec()),
        (0x013b, 2, 8, n32(116).to_vec()),
        (0x8825, 4, 1, n32(124).to_vec()),
    ];
    out.extend(n16(fields.len() as u16));
    for (tag, kind, count, value) in fields {
        out.extend(n16(tag));
        out.extend(n16(kind));
        out.extend(n32(count));
        out.extend(value);
    }
    out.extend(n32(142));
    out.resize(100, 0);
    out.extend(b"MAKERXX\0DATEXXX\0AUTHORX\0");
    out.extend(n16(1));
    out.extend(n16(2));
    out.extend(n16(5));
    out.extend(n32(3));
    out.extend(n32(8));
    out.extend(n32(0));
    out.extend(b"PREVIEW");
    out
}

fn segment(marker: u8, part: &[u8]) -> Vec<u8> {
    let mut out = vec![0xff, marker];
    out.extend((part.len() as u16 + 2).to_be_bytes());
    out.extend(part);
    out
}

const SCANS: [&[u8]; 2] = [&[1, 2, 0xff, 0, 3, 0xff, 0xd0, 4], &[5, 0xff, 0, 6]];

/// A color profile of the older kind.
fn profile(name: &str, more: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let desc = [b"desc\0\0\0\0", &(name.len() as u32 + 1).to_be_bytes()[..], name.as_bytes(), &[0; 80]].concat();
    let mut tags: Vec<(&[u8; 4], &[u8])> = vec![(b"desc", &desc), (b"rTRC", b"curv\0\0\0\0\0\0\0\x01\x02\x33"), (b"gTRC", b"curv\0\0\0\0\0\0\0\x01\x02\x33")];
    tags.extend(more);
    let mut out = vec![0; 128];
    out[8] = 2;
    out[12..24].copy_from_slice(b"mntrRGB XYZ ");
    out[24..26].copy_from_slice(&[7, 231]);
    out[36..40].copy_from_slice(b"acsp");
    out[48..52].copy_from_slice(b"SCRN");
    out.extend((tags.len() as u32).to_be_bytes());
    let mut body = Vec::new();
    for (tag, part) in &tags {
        out.extend(*tag);
        out.extend((132 + tags.len() as u32 * 12 + body.len() as u32).to_be_bytes());
        out.extend((part.len() as u32).to_be_bytes());
        body.extend(*part);
        body.resize(body.len().next_multiple_of(4), 0);
    }
    out.extend(body);
    let length = out.len() as u32;
    out[..4].copy_from_slice(&length.to_be_bytes());
    out
}

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut out = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    out.write_all(data).unwrap();
    out.finish().unwrap()
}

#[test]
fn a_color_profile_keeps_its_colors_and_not_the_name_of_the_screen() {
    let still = [&[0, 0, 0, 0x9d, 1, 0x2a, 40, 0, 30, 0][..], b"pixels"].concat();
    let wrap = |icc: &[u8]| {
        let half = icc.len() / 2;
        let pieces = [segment(0xe2, &[b"ICC_PROFILE\0\x02\x02", &icc[half..]].concat()), segment(0xe2, &[b"ICC_PROFILE\0\x01\x02", &icc[..half]].concat())];
        let plain = [&[0xff, 0xd8][..], &pieces.concat(), &segment(0xc0, &[8, 0, 30, 0, 40, 1, 1, 0x11, 0]), &segment(0xda, &[1, 1, 0, 0, 0x3f, 0]), &[1, 0xff, 0xd9]].concat();
        [plain, png(&[chunk(b"iCCP", &[b"ANNAS SCREEN\0\0", &deflate(icc)[..]].concat())], b""), riff(&[(b"VP8X", &[0x20, 0, 0, 0, 39, 0, 0, 29, 0, 0]), (b"ICCP", icc), (b"VP8 ", &still)])]
    };
    let inside = |file: &[u8]| {
        let mut all = file.to_vec();
        if let Some(at) = file.windows(4).position(|w| w == b"iCCP") {
            all.extend(&file[at + 4..at + 18]);
            flate2::read::ZlibDecoder::new(&file[at + 17..]).read_to_end(&mut all).unwrap();
        }
        all
    };
    let screen = profile("ANNAS SCREEN", &[(b"mmod", b"mmod\0\0\0\0SERIAL12"), (b"vcgt", b"vcgtCALIBRATED"), (b"wtpt", b"XYZ \0\0\0\0WHITEPOINT..")]);
    let sly = profile("sRGB IEC61966-2.1", &[(b"mmod", b"mmod\0\0\0\0SERIAL12")]);
    for icc in [&screen, &sly] {
        for data in wrap(icc) {
            let (report, file) = clean(&data).unwrap();
            let all = inside(&file);
            for secret in ["ANNAS", "SERIAL", "CALIBRATED", "SCRN", "mmod"] {
                assert!(!has(&all, secret), "{secret}");
            }
            assert!(has(&all, "acsp") && has(&all, "curv") && has(&all, "Color"));
            assert_eq!(has(&all, "WHITEPOINT.."), *icc == screen);
            assert_eq!(report.removed, BTreeSet::from([Part::Other]));
            check(&file).unwrap();
        }
    }
    let usual = profile("sRGB IEC61966-2.1", &[]);
    for data in wrap(&usual) {
        let (report, file) = clean(&data).unwrap();
        assert!(report.removed.is_empty());
        assert!(inside(&file).windows(usual.len()).any(|w| w == usual), "the usual ones stay as they are");
        check(&file).unwrap();
    }
    for data in wrap(b"SERIAL and nothing that can be read") {
        let (_, file) = clean(&data).unwrap();
        assert!(!has(&inside(&file), "SERIAL"));
        check(&file).unwrap();
    }
}

/// The parts that draw a progressive picture.
fn drawing() -> Vec<u8> {
    let mut out = segment(0xe2, &[b"ICC_PROFILE\0\x01\x01", &profile("sRGB IEC61966-2.1", &[])[..]].concat());
    out.extend(segment(0xee, b"Adobe\0d\0\0\0\0\x01"));
    out.extend(segment(0xdb, &[0; 65]));
    out.extend(segment(0xc2, &[8, 0, 30, 0, 40, 1, 1, 0x11, 0]));
    for scan in SCANS {
        out.extend(segment(0xc4, &[0; 17]));
        out.extend(segment(0xda, &[1, 1, 0, 0, 0x3f, 0]));
        out.extend(scan);
    }
    out
}

fn jpeg(parts: &[Vec<u8>], tail: &[u8]) -> Vec<u8> {
    [&[0xff, 0xd8][..], &parts.concat(), &drawing(), &[0xff, 0xd9], tail].concat()
}

fn exif(orientation: u8, big: bool) -> Vec<u8> {
    segment(0xe1, &[b"Exif\0\0", &tiff(orientation, big)[..]].concat())
}

const SECRETS: [&str; 12] =
    ["MAKERXX", "DATEXXX", "AUTHORX", "PREVIEW", "GPSLatitude", "BYLINEX", "NOTEXXX", "SMALLXX", "SECONDX", "VENDORX", "TAILXXX", "SOFTXXX"];

fn full(orientation: u8, big: bool) -> Vec<u8> {
    jpeg(
        &[
            segment(0xe0, b"JFIF\0\x01\x02\x01\0\x48\0\x48\x01\x01SMALLXX"),
            exif(orientation, big),
            segment(0xe1, b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPSLatitude tiff:Model</x:xmpmeta>"),
            segment(0xe2, b"MPF\0SECONDX"),
            segment(0xe5, b"VENDORX"),
            segment(0xed, b"Photoshop 3.0\08BIM\x04\x04\0\0\0\0\0\x0c\x1c\x02\x50\0\x07BYLINEX"),
            segment(0xfe, b"NOTEXXX"),
        ],
        b"TAILXXX",
    )
}

#[test]
fn a_photo_keeps_its_picture_and_orientation_and_nothing_else() {
    for big in [true, false] {
        for orientation in 1..=8 {
            let (report, file) = clean(&full(orientation, big)).unwrap();
            assert_eq!(report.shape, Shape::Picture { width: 40, height: 30, orientation });
            for secret in SECRETS {
                assert!(!has(&file, secret), "{secret}");
            }
            assert!(file.windows(drawing().len()).any(|w| w == drawing()), "the picture is the same byte by byte");
            assert_eq!(has(&file, "Exif"), orientation != 1);
            use Part::*;
            assert_eq!(report.removed, BTreeSet::from([Location, Date, Camera, Author, Comment, Preview, Other]));
            let again = check(&file).unwrap();
            assert_eq!((again.shape, again.removed.len()), (report.shape, 0));
        }
    }
}

#[test]
fn the_check_refuses_what_was_not_cleaned() {
    for bad in [full(6, true), jpeg(&[exif(1, true)], b""), jpeg(&[segment(0xfe, b"x")], b""), jpeg(&[], b"tail"), png(&[chunk(b"tEXt", b"Author\0me")], b"")] {
        assert_eq!(check(&bad), Err(Problem::NotClean));
    }
    // Hidden in a part that has to stay.
    let sly = jpeg(&[segment(0xdb, b"Exif\0\0MM\0*GPS")], b"");
    assert_eq!(check(&clean(&sly).unwrap().1), Err(Problem::NotClean));
}

#[test]
fn a_photo_without_anything_private_says_so() {
    let (report, _) = clean(&jpeg(&[segment(0xe0, b"JFIF\0\x01\x02\x01\0\x48\0\x48\0\0")], b"\0\0")).unwrap();
    assert!(report.removed.is_empty());
}

#[test]
fn an_unreadable_note_is_dropped_too() {
    for sick in [&b"nonsense"[..], b"MM\0*\xff\xff\xff\xff", b"MM\0*\0\0\0\x08\xff\xff", b""] {
        let (report, file) = clean(&jpeg(&[segment(0xe1, &[b"Exif\0\0", sick].concat())], b"")).unwrap();
        assert!(!has(&file, "Exif"));
        assert_eq!(report.removed, BTreeSet::from([Part::Other]));
    }
}

fn chunk(name: &[u8; 4], part: &[u8]) -> Vec<u8> {
    let named = [name, part].concat();
    let mut crc = flate2::Crc::new();
    crc.update(&named);
    [&(part.len() as u32).to_be_bytes()[..], &named, &crc.sum().to_be_bytes()].concat()
}

fn png(extra: &[Vec<u8>], tail: &[u8]) -> Vec<u8> {
    let head = chunk(b"IHDR", &[0, 0, 0, 40, 0, 0, 0, 30, 8, 2, 0, 0, 0]);
    [b"\x89PNG\r\n\x1a\n", &head[..], &extra.concat(), &chunk(b"pHYs", &[0; 9]), &chunk(b"IDAT", b"pixels"), &chunk(b"IEND", b""), tail].concat()
}

#[test]
fn a_png_keeps_its_picture_and_orientation() {
    let extra = [
        chunk(b"eXIf", &tiff(6, true)),
        chunk(b"tEXt", b"Software\0SOFTXXX"),
        chunk(b"iTXt", b"XML:com.adobe.xmp\0\0\0\0\0GPSLatitude"),
        chunk(b"tIME", &[0; 7]),
        chunk(b"caBX", b"VENDORX"),
    ];
    let (report, file) = clean(&png(&extra, b"TAILXXX")).unwrap();
    assert_eq!(report.shape, Shape::Picture { width: 40, height: 30, orientation: 6 });
    for secret in SECRETS {
        assert!(!has(&file, secret), "{secret}");
    }
    for name in ["IHDR", "eXIf", "pHYs", "IDAT", "IEND"] {
        assert!(has(&file, name), "{name}");
    }
    assert_eq!(check(&file).unwrap().shape, report.shape);
    let mut bent = png(&[], b"");
    let at = bent.len() - 20;
    bent[at] ^= 1;
    assert_eq!(clean(&bent), Err(Problem::Damaged));
    assert_eq!(clean(&png(&[chunk(b"CgBI", b"")], b"")), Err(Problem::Unsupported));
}

fn riff(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let mut body = b"WEBP".to_vec();
    for (name, part) in chunks {
        body.extend(*name);
        body.extend((part.len() as u32).to_le_bytes());
        body.extend(*part);
        body.extend(vec![0; part.len() % 2]);
    }
    [b"RIFF", &(body.len() as u32).to_le_bytes()[..], &body].concat()
}

#[test]
fn a_webp_keeps_its_picture_and_orientation() {
    let still = [&[0, 0, 0, 0x9d, 1, 0x2a, 40, 0, 30, 0][..], b"pixels"].concat();
    let head = [0x3c, 0, 0, 0, 39, 0, 0, 29, 0, 0];
    let frame = [&[0u8; 16][..], b"JUNK\x07\0\0\0VENDORX\0VP8 \x03\0\0\0abc\0"].concat();
    let data = [
        riff(&[(b"VP8X", &head), (b"ICCP", &profile("Display P3", &[])), (b"ANMF", &frame), (b"VP8 ", &still), (b"EXIF", &tiff(8, false)), (b"XMP ", b"GPSLatitude")]),
        b"TAILXXX".to_vec(),
    ]
    .concat();
    let (report, file) = clean(&data).unwrap();
    assert_eq!(report.shape, Shape::Picture { width: 40, height: 30, orientation: 8 });
    for secret in SECRETS {
        assert!(!has(&file, secret), "{secret}");
    }
    assert!(has(&file, "pixels") && has(&file, "abc") && has(&file, "Display P3"));
    assert_eq!(file[20], 0x38, "the head promises EXIF and no XMP");
    assert_eq!(check(&file).unwrap().shape, report.shape);
    let plain = riff(&[(b"VP8 ", &still)]);
    assert_eq!(clean(&plain).unwrap().1, plain);
}

#[test]
fn cut_and_random_files_never_pass_and_never_crash() {
    for whole in [full(3, true), png(&[chunk(b"eXIf", &tiff(3, true))], b"")] {
        let used = whole.len() - if whole[0] == 0xff { 7 } else { 0 };
        for end in 0..used {
            assert!(clean(&whole[..end]).is_err(), "{end}");
        }
    }
    let mut seed = 7u32;
    let mut random = move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        seed >> 16
    };
    for whole in [full(3, true), png(&[], b"")] {
        for _ in 0..20_000 {
            let mut data = whole.clone();
            for _ in 0..3 {
                let at = random() as usize % data.len();
                data[at] = random() as u8;
            }
            if let Ok((_, file)) = clean(&data) {
                assert_ne!(check(&file), Err(Problem::Damaged));
            }
        }
    }
    for other in [&b""[..], b"GIF89a", b"\0\0\0\x18ftypheic", b"II*\0"] {
        assert_eq!(clean(other), Err(Problem::Unsupported));
    }
}
