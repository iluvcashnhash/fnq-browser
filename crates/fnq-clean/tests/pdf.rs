//! Made-up documents, put together from their objects.

use std::collections::BTreeSet;
use std::io::{Read, Write};

use fnq_clean::{check, clean};
use fnq_wire::clean::{Part, Problem, Shape, Stay};

fn has(data: &[u8], word: &str) -> bool {
    data.windows(word.len()).any(|w| w == word.as_bytes())
}

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut out = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    out.write_all(data).unwrap();
    out.finish().unwrap()
}

/// Everything in the file, with the streams unpacked.
fn opened(data: &[u8]) -> Vec<u8> {
    let mut all = data.to_vec();
    for at in (0..data.len()).filter(|at| data[*at..].starts_with(b"stream\n")) {
        let _ = flate2::read::ZlibDecoder::new(&data[at + 7..]).read_to_end(&mut all);
    }
    all
}

#[derive(Default)]
struct Pdf {
    data: Vec<u8>,
    last: usize,
}

type One = (u32, Vec<u8>);

fn stream(number: u32, dict: &str, data: &[u8]) -> One {
    (number, [format!("<<{dict}/Length {}>>\nstream\n", data.len()).as_bytes(), data, b"\nendstream"].concat())
}

impl Pdf {
    /// Adds objects and a table. The second call makes a later version of the document.
    fn add(mut self, objects: &[One], trailer: &str) -> Self {
        if self.data.is_empty() {
            self.data = b"%PDF-1.4\n%HEADNOTE\n".to_vec();
        }
        let mut table = "xref\n0 1\n0000000000 65535 f \n".to_string();
        for (number, body) in objects {
            table += &format!("{number} 1\n{:010} 00000 n \n", self.data.len());
            self.data.extend(format!("{number} 0 obj\n").as_bytes());
            self.data.extend(body);
            self.data.extend(b"\nendobj\n");
        }
        let prev = if self.last > 0 { format!("/Prev {}", self.last) } else { String::new() };
        self.last = self.data.len();
        self.data.extend(format!("{table}trailer\n<</Size 99/Root 1 0 R{trailer}{prev}>>\nstartxref\n{}\n%%EOF\n", self.last).as_bytes());
        self
    }
}

fn page(more: &str) -> Vec<One> {
    vec![
        (1, format!("<</Type/Catalog/Pages 2 0 R{more}>>").into_bytes()),
        (2, b"<</Type/Pages/Kids[3 0 R]/Count 1>>".to_vec()),
        (3, b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Annots[5 0 R]/LastModified(D:20200101)/Thumb 4 0 R/PieceInfo<</App<</Private(PIECE)>>>>/Resources<</Font<</Author 6 0 R/Metadata 6 0 R>>/XObject<</Creator 7 0 R>>>>>>".to_vec()),
        stream(4, "", b"BT /Author 12 Tf (Visible text) Tj ET"),
        (5, b"<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/M(D:20200101)/A<</S/URI/URI(https://example.org/\\(a\\))>>>>".to_vec()),
        (6, b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".to_vec()),
        photo(7),
    ]
}

/// A photo with a camera in it, packed once more on top, as some programs do.
fn photo(number: u32) -> One {
    let mut jpeg = b"\xff\xd8\xff\xe1\0\x22Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x0f\0\x02\0\0\0\x04CAM\0\0\0\0\0".to_vec();
    jpeg.extend(b"\xff\xfe\0\x09PHOTOBY\xff\xc0\0\x0b\x08\0\x10\0\x10\x01\x01\x11\0\xff\xda\0\x08\x01\x01\0\0\x3f\0PIXELS\xff\xd9");
    stream(number, "/Type/XObject/Subtype/Image/Width 16/Height 16/ColorSpace/DeviceGray/BitsPerComponent 8/Filter[/FlateDecode/DCTDecode]/Metadata 8 0 R", &deflate(&jpeg))
}

fn with(mut objects: Vec<One>, more: Vec<One>) -> Vec<One> {
    for one in more {
        objects.retain(|(n, _)| *n != one.0);
        objects.push(one);
    }
    objects
}

fn xmp(number: u32, text: &str) -> One {
    stream(number, "/Type/Metadata/Subtype/XML", format!("<x:xmpmeta>XMPNOTE dc:creator {text}</x:xmpmeta>").as_bytes())
}

fn sample() -> Vec<u8> {
    let info = (9, b"<</Author(ANNA)/Title(PLAN)/Producer(APP)/CreationDate(D:20200101)/Own(THING)>>".to_vec());
    let first = with(page("/Metadata 8 0 R/PageLabels<</Nums[0<</S/D>>]>>"), vec![info, xmp(8, ""), stream(10, "", b"LOSTOBJECT"), stream(4, "", b"OLDVERSION")]);
    Pdf::default().add(&first, "/Info 9 0 R/ID[(IDENTITY)(IDENTITY)]").add(&[page("").remove(3)], "/Info 9 0 R").data
}

#[test]
fn a_document_keeps_its_content_and_loses_its_history() {
    let (report, file) = clean(&sample()).unwrap();
    let inside = opened(&file);
    for secret in ["ANNA", "PLAN", "APP)", "D:2020", "THING", "XMPNOTE", "LOSTOBJECT", "OLDVERSION", "IDENTITY", "HEADNOTE", "PIECE", "CAM\0", "PHOTOBY", "/Info", "/Prev", "/Thumb"] {
        assert!(!has(&inside, secret), "{secret}");
    }
    for kept in ["Visible text", "https://example.org/\\(a\\)", "/PageLabels", "/Font <</Author ", "/XObject <</Creator ", "PIXELS", "/Filter /DCTDecode"] {
        assert!(has(&inside, kept), "{kept}");
    }
    assert_eq!(report.shape, Shape::Pages(1));
    use Part::*;
    assert_eq!(report.removed, BTreeSet::from([Date, Camera, Author, Title, Program, Comment, Preview, History, Other]));
    assert!(report.stays.is_empty());
    let again = check(&file).unwrap();
    assert_eq!((again.shape, again.removed.len()), (report.shape, 0));
    assert_eq!(check(&sample()), Err(Problem::NotClean));
}

#[test]
fn packed_objects_stay_packed() {
    // The same document as newer programs write it: small objects in a pack, and a table that is a stream.
    let (mut head, mut body) = (String::new(), Vec::new());
    let objects = page("");
    let small: Vec<_> = objects.iter().filter(|(n, _)| ![4, 7].contains(n)).collect();
    for (number, text) in &small {
        head += &format!("{number} {} ", body.len());
        body.extend(text);
        body.push(b' ');
    }
    let mut data = b"%PDF-1.5\n".to_vec();
    let mut places = vec![(0u8, 0usize, 0usize); 13];
    let mut put = |number: u32, body: &[u8]| {
        places[number as usize] = (1, data.len(), 0);
        data.extend([format!("{number} 0 obj\n").as_bytes(), body, b"\nendobj\n"].concat());
    };
    put(4, &objects[3].1);
    put(7, &photo(7).1);
    put(11, &stream(11, &format!("/Type/ObjStm/N {}/First {}/Filter/FlateDecode", small.len(), head.len()), &deflate(&[head.as_bytes(), &body].concat())).1);
    for (index, (number, _)) in small.iter().enumerate() {
        places[*number as usize] = (2, 11, index);
    }
    let at = data.len();
    places[12] = (1, at, 0);
    // Each row is stored as the difference to the one above.
    let rows: Vec<[u8; 4]> = places.iter().map(|(k, a, b)| [*k, (a >> 8) as u8, *a as u8, *b as u8]).collect();
    let mut table = Vec::new();
    for (n, row) in rows.iter().enumerate() {
        table.push(2);
        table.extend(row.iter().enumerate().map(|(i, b)| b.wrapping_sub(if n > 0 { rows[n - 1][i] } else { 0 })));
    }
    let dict = "/Type/XRef/Size 13/W[1 2 1]/Root 1 0 R/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 4>>";
    data.extend([b"12 0 obj\n", &stream(12, dict, &deflate(&table)).1[..], format!("\nendobj\nstartxref\n{at}\n%%EOF\n").as_bytes()].concat());

    let (report, file) = clean(&data).unwrap();
    assert_eq!(report.shape, Shape::Pages(1));
    let inside = opened(&file);
    assert!(has(&file, "/ObjStm") && has(&inside, "Visible text") && has(&inside, "https://example.org/"));
    assert!(!has(&inside, "D:2020") && !has(&inside, "PIECE") && !has(&inside, "PHOTOBY"));
    check(&file).unwrap();
}

#[test]
fn an_archive_keeps_only_its_claim() {
    for claim in ["<pdfaid:part>2</pdfaid:part> <pdfaid:conformance>B</pdfaid:conformance>", "pdfaid:part=\"2\" pdfaid:conformance='B'"] {
        let data = Pdf::default().add(&with(page("/Metadata 8 0 R"), vec![xmp(8, claim)]), "").data;
        let (report, file) = clean(&data).unwrap();
        assert!(has(&file, "pdfaid:part=\"2\" pdfaid:conformance=\"B\"") && has(&file, "/ID ["));
        assert!(!has(&file, "XMPNOTE"));
        assert!(report.removed.contains(&Part::Author));
        check(&file).unwrap();
    }
}

#[test]
fn signed_and_locked_documents_are_left_alone() {
    let plain = page("/AcroForm<</Fields[]>>");
    let pdf = |more: Vec<One>, trailer: &str| clean(&Pdf::default().add(&with(plain.clone(), more), trailer).data).map(|_| ());
    assert_eq!(pdf(vec![], ""), Ok(()));
    let catalog = |more: &str| vec![page(more).remove(0)];
    assert_eq!(pdf(vec![(5, b"<</Type/Sig/ByteRange[0 1 2 3]/Contents<00>>>".to_vec())], ""), Err(Problem::Signed));
    // Written in another way, and still found.
    assert_eq!(pdf(vec![(5, b"<</Type/Sig/Byte#52ange[0 1 2 3]/Contents<00>>>".to_vec())], ""), Err(Problem::Signed));
    assert_eq!(pdf(catalog("/Perms<</DocMDP 5 0 R>>"), ""), Err(Problem::Signed));
    assert_eq!(pdf(catalog("/AcroForm<</Fields[]/SigFlags 3>>"), ""), Err(Problem::Signed));
    assert_eq!(pdf(catalog("/AcroForm<</Fields[]/XFA[]>>"), ""), Err(Problem::Unsupported));
    assert_eq!(pdf(vec![(20, b"<</Filter/Standard>>".to_vec())], "/Encrypt 20 0 R"), Err(Problem::Locked));
}

#[test]
fn comments_and_attachments_are_told() {
    let stays = |one: &[u8]| clean(&Pdf::default().add(&with(page(""), vec![(5, one.to_vec())]), "").data).unwrap().0.stays;
    assert_eq!(stays(b"<</Subtype/Highlight/Rect[0 0 1 1]/T(ANNA)>>"), BTreeSet::from([Stay::Comments]));
    assert_eq!(stays(b"<</Type/Filespec/F(a.txt)/EF<</F 4 0 R>>>>"), BTreeSet::from([Stay::Attachments]));
    assert_eq!(stays(b"<</Subtype/Redact/Rect[0 0 1 1]/T(ANNA)>>"), BTreeSet::from([Stay::Comments]));
    assert_eq!(stays(b"<</Subtype/Widget/Rect[0 0 1 1]/T(field)>>"), BTreeSet::new());
}

#[test]
fn a_photo_that_cannot_be_read_stops_the_document() {
    let sick = stream(7, "/Subtype/Image/Filter/DCTDecode", b"\xff\xd8\xff\xe1\0\x10Exif");
    assert_eq!(clean(&Pdf::default().add(&with(page(""), vec![sick]), "").data).map(|_| ()), Err(Problem::Damaged));
    let odd = stream(7, "/Subtype/Image/Filter[/LZWDecode/DCTDecode]", b"x");
    assert_eq!(clean(&Pdf::default().add(&with(page(""), vec![odd]), "").data).map(|_| ()), Err(Problem::Unsupported));
}

#[test]
fn a_wrong_length_is_mended() {
    let text = String::from_utf8_lossy(&page("").remove(3).1).replace("/Length 37", "/Length 11").into_bytes();
    let (_, file) = clean(&Pdf::default().add(&with(page(""), vec![(4, text)]), "").data).unwrap();
    assert!(has(&file, "(Visible text) Tj ET\nendstream"));
}

#[test]
fn traps_and_random_bytes_end_soon() {
    let pdf = |more: Vec<One>, trailer: &str| clean(&Pdf::default().add(&with(page(""), more), trailer).data).map(|_| ());
    assert_eq!(pdf(vec![(6, "[".repeat(100_000).into_bytes())], ""), Err(Problem::Damaged));
    assert_eq!(pdf(vec![(2, b"<</Kids[2 0 R]>>".to_vec())], ""), Err(Problem::Damaged));
    assert_eq!(pdf(vec![(2, b"2 0 R".to_vec())], ""), Err(Problem::Damaged));
    assert!(clean(&Pdf::default().add(&page(""), "/Prev 19").data).is_err());
    let whole = sample();
    let mut seed = 5u32;
    let mut random = move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        seed >> 8
    };
    for _ in 0..20_000 {
        let mut data = whole.clone();
        for _ in 0..3 {
            let at = random() as usize % data.len();
            data[at] = random() as u8;
        }
        if let Ok((_, file)) = clean(&data) {
            let _ = check(&file);
        }
    }
}

#[test]
fn a_page_that_was_taken_out_does_not_come_back_through_a_link() {
    let more = vec![
        (5, b"<</Subtype/Link/Rect[0 0 9 9]/Dest[20 0 R/Fit]>>".to_vec()),
        (20, b"<</Type/Page/Parent 21 0 R/Contents 22 0 R>>".to_vec()),
        (21, b"<</Type/Pages/Kids[20 0 R]/Count 1>>".to_vec()),
        stream(22, "", b"(TAKENOUT) Tj"),
    ];
    let (report, file) = clean(&Pdf::default().add(&with(page(""), more), "").data).unwrap();
    assert!(!has(&file, "TAKENOUT") && has(&file, "Visible text"));
    assert!(report.removed.contains(&Part::History));
    check(&file).unwrap();
}

#[test]
fn paths_lose_the_folders_and_other_links_stay() {
    let run = |one: &str| {
        let (report, file) = clean(&Pdf::default().add(&with(page(""), vec![(5, one.as_bytes().to_vec())]), "").data).unwrap();
        check(&file).unwrap();
        assert!(!has(&file, "anna"), "{one}");
        (report.removed.contains(&Part::Other), file)
    };
    for (one, kept) in [
        ("<</Subtype/Link/A<</S/URI/URI(file:///C:/Users/anna/plan.docx)>>>>", "/URI (plan.docx)"),
        ("<</Alt(C:\\\\Users\\\\anna\\\\photo.jpg)>>", "/Alt (photo.jpg)"),
        ("<</Alt<FEFF002F00550073006500720073002F0061006E006E0061002F0070>>>", "/Alt (\u{0}"),
        ("<</S/Launch/F<</Type/Filespec/F(/home/anna/a.pdf)/UF(/Users/anna/a.pdf)>>>>", "/F (a.pdf)/UF (a.pdf)"),
    ] {
        let (told, file) = run(one);
        assert!(told);
        assert!(has(&file, kept) || kept.contains('\u{0}') && file.windows(4).any(|w| w == [0xfe, 0xff, 0, b'p']), "{one}");
    }
    for same in ["/URI (https://example.org/home/a)", "/URI (mailto:a@example.org)", "/Alt (A house: big)", "/F (other.pdf)"] {
        assert!(has(&run(&format!("<<{same}>>")).1, same), "{same}");
    }
}

#[test]
fn a_space_behind_the_word_stream_belongs_to_nobody() {
    let packed = deflate(b"(Visible text) Tj");
    let body = [format!("<</Filter/FlateDecode/Length {}>>\nstream \r\n", packed.len()).as_bytes(), &packed, b"\r\nendstream"].concat();
    let (_, file) = clean(&Pdf::default().add(&with(page(""), vec![(4, body)]), "").data).unwrap();
    assert!(file.windows(packed.len() + 7).any(|w| w.starts_with(b"stream\n") && w[7..] == packed));
}

#[test]
fn many_large_pages_are_no_trap() {
    // More than a gigabyte of white pixels, in a few megabytes.
    let white = deflate(&vec![0xff; 64 * 1024 * 1024]);
    let mut more: Vec<One> = (30..50).map(|n| stream(n, "/Subtype/Image/Filter/FlateDecode", &white)).collect();
    more.push((5, format!("[{}]", (30..50).map(|n| format!("{n} 0 R ")).collect::<String>()).into_bytes()));
    let (_, file) = clean(&Pdf::default().add(&with(page(""), more), "").data).unwrap();
    check(&file).unwrap();
}

#[test]
fn color_profiles_and_jpeg_2000_inside_lose_their_notes() {
    let mut icc = vec![0; 128];
    icc[36..40].copy_from_slice(b"acsp");
    icc.extend(b"\0\0\0\x02mmod\0\0\0\x9c\0\0\0\x0crTRC\0\0\0\xa8\0\0\0\x0emmod\0\0\0\0SCRNcurv\0\0\0\0\0\0\0\x01\x02\x33");
    let jpx = [
        &b"\0\0\0\x0cjP  \r\n\x87\n"[..],
        &(icc.len() as u32 + 19).to_be_bytes(), b"jp2h", &(icc.len() as u32 + 11).to_be_bytes(), b"colr\x02\0\0", &icc,
        b"\0\0\0\0jp2c\xff\x4f\xff\x51\0\x04ab\xff\x64\0\x08ENCODR\xff\x90\0\x03cPIXELS",
    ].concat();
    let more = vec![
        (5, b"[/ICCBased 30 0 R 31 0 R]".to_vec()),
        stream(30, "/N 3/Filter/FlateDecode", &deflate(&icc)),
        stream(31, "/Subtype/Image/Filter/JPXDecode", &jpx),
    ];
    let (report, file) = clean(&Pdf::default().add(&with(page(""), more), "").data).unwrap();
    let inside = opened(&file);
    assert!(!has(&inside, "SCRN") && !has(&inside, "ENCODR"));
    assert_eq!(inside.windows(4).filter(|w| w == b"acsp").count(), 2);
    assert!(has(&inside, "PIXELS") && report.removed.contains(&Part::Program));
    check(&file).unwrap();
}
