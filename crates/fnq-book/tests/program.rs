//! The program as the host sees it: one book in, frames out, whatever the book holds.

use std::io::{Cursor, Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

fn run(mode: &str, name: &str, bytes: &[u8], orders: &str) -> Vec<(Value, Vec<u8>)> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_fnq-book"))
        .arg(mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let start = [&(name.len() as u32).to_le_bytes()[..], name.as_bytes(), &(bytes.len() as u64).to_le_bytes(), bytes, orders.as_bytes()].concat();
    let feed = std::thread::spawn(move || input.write_all(&start));
    let mut out = Vec::new();
    child.stdout.take().unwrap().read_to_end(&mut out).unwrap();
    // A program that refuses early does not read everything.
    let _ = feed.join().unwrap();
    child.wait().unwrap();
    let (mut frames, mut rest) = (Vec::new(), &out[..]);
    while !rest.is_empty() {
        let size = |at: usize| u32::from_le_bytes(rest[at..at + 4].try_into().unwrap()) as usize;
        let (head, blob) = (size(0), size(4));
        frames.push((serde_json::from_slice(&rest[8..8 + head]).unwrap(), rest[8 + head..8 + head + blob].to_vec()));
        rest = &rest[8 + head + blob..];
    }
    frames
}

fn texts(frames: &[(Value, Vec<u8>)]) -> Vec<String> {
    frames.iter().filter(|(h, _)| h["part"].is_u64()).map(|(h, blob)| String::from_utf8(blob[h["body"].as_u64().unwrap() as usize..].to_vec()).unwrap()).collect()
}

fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in files {
        out.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        out.write_all(bytes).unwrap();
    }
    out.finish().unwrap().into_inner()
}

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(width, height).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

#[test]
fn a_text_comes_in_frames_in_the_right_order() {
    let (text, _, _) = encoding_rs::WINDOWS_1251.encode("Глава 1\n\nЖила-была лиса, и было ей хорошо в большом тёмном лесу.\n");
    let frames = run("read", "Лиса.txt", &text, "");
    assert_eq!(frames[0].0["book"]["format"], "TXT");
    assert_eq!(frames.last().unwrap().0, json!({ "done": true }));
    assert!(texts(&frames).concat().contains("Жила-была лиса"), "{:?}", texts(&frames));
    for (head, blob) in frames.iter().filter(|(h, _)| h["part"].is_u64()) {
        let text = std::str::from_utf8(&blob[head["body"].as_u64().unwrap() as usize..]).unwrap();
        assert_eq!(head["units"].as_u64().unwrap() as usize, text.encode_utf16().count());
    }
}

#[test]
fn broken_and_strange_files_end_with_an_error() {
    let noise: Vec<u8> = (0..50_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
    let kindle = [&[0; 60][..], b"BOOKMOBI", &[0; 40]].concat();
    for (name, bytes) in [("a.epub", &b"PK\x03\x04 nothing"[..]), ("b.epub", b"PK not an archive"), ("a.pdf", b"%PDF-1.7 nothing"), ("a.djvu", b"AT&TFORM\0\0\0\x04DJVU"), ("a.bin", &noise), ("a.txt", b""), ("a.mobi", &kindle)] {
        let frames = run("read", name, bytes, "");
        let code = frames.last().map(|(h, _)| h["error"].as_str().unwrap_or("none").to_string());
        assert!(code.as_deref().is_some_and(|c| c.starts_with("book_")), "{name}: {code:?}");
    }
}

#[test]
fn a_long_text_opens_wherever_the_first_look_at_it_ends() {
    for shift in ["", "a"] {
        let frames = run("read", "a.txt", format!("{shift}{}", "лес ".repeat(60_000)).as_bytes(), "");
        assert_eq!(frames.last().unwrap().0, json!({ "done": true }), "{shift:?}");
        assert_eq!(texts(&frames).concat().matches("лес").count(), 60_000);
    }
}

#[test]
fn an_archive_that_grows_without_end_is_refused_quickly() {
    // 300 MB of the same letter in one chapter, a few hundred KB when packed.
    let bomb = vec![b'a'; 300 * 1024 * 1024];
    let book = zip(&[
        ("META-INF/container.xml", br#"<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>"#),
        ("b.opf", br#"<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>"#),
        ("a.xhtml", &bomb),
    ]);
    assert!(book.len() < 2_000_000);
    let start = Instant::now();
    let frames = run("read", "a.epub", &book, "");
    assert!(frames.last().unwrap().0["error"].is_string(), "{:?}", frames.last().unwrap().0);
    assert!(start.elapsed() < Duration::from_secs(20), "{:?}", start.elapsed());
}

#[test]
fn a_chapter_of_ten_megabytes_comes_in_parts_that_fit_into_a_message() {
    let line = format!("<p>{}</p>", "Лиса бежала через поле. ".repeat(20));
    let long = format!("<html><body>{}<p>{}</p></body></html>", line.repeat(8_000), "слово ".repeat(400_000));
    let frames = run("read", "a.html", long.as_bytes(), "");
    assert!(frames.last().unwrap().0["done"].is_boolean(), "{:?}", frames.last().unwrap().0);
    let all = texts(&frames);
    assert!(all.len() > 10);
    for (head, blob) in frames.iter().filter(|(h, _)| h["part"].is_u64()) {
        let body = &blob[..head["body"].as_u64().unwrap() as usize];
        assert!(serde_json::to_string(std::str::from_utf8(body).unwrap()).unwrap().len() < 900_000, "{head}");
    }
    assert_eq!(all.concat().matches("слово").count(), 400_000);
    assert_eq!(all.concat().matches("поле").count(), 160_000);
}

#[test]
fn long_addresses_do_not_make_a_part_too_large() {
    let link = format!("<a href=\"https://e.org/{}\">link</a> ", "x".repeat(2_000));
    let frames = run("read", "a.html", format!("<p>{}</p>{}", link.repeat(700), format!("<p>{link}</p>").repeat(700)).as_bytes(), "");
    assert_eq!(frames.last().unwrap().0, json!({ "done": true }));
    for (head, _) in frames.iter().filter(|(h, _)| h["part"].is_u64()) {
        assert!(head["body"].as_u64().unwrap() <= 900_000, "{head}");
    }
    assert_eq!(texts(&frames).concat().matches("link").count(), 1_400);
}

#[test]
fn pages_are_drawn_on_demand_and_a_wrong_order_hurts_nobody() {
    let book = zip(&[("1.png", &png(60, 80)), ("2.png", &png(80, 60))]);
    let frames = run("pages", "a.cbz", &book, "{\"id\":1,\"page\":1,\"width\":40}\nnonsense\n{\"id\":2,\"page\":9,\"width\":40}\n{\"id\":3,\"page\":0,\"width\":0}\n");
    let heads: Vec<_> = frames.iter().map(|(h, _)| h.clone()).collect();
    assert_eq!(heads.len(), 3, "{heads:?}");
    assert_eq!((&heads[0]["id"], &heads[0]["width"], &heads[0]["height"]), (&json!(1), &json!(40), &json!(30)));
    assert!(image::load_from_memory(&frames[0].1).is_ok());
    assert_eq!(heads[1], json!({ "id": 2, "error": "book_broken" }));
    assert_eq!(heads[2]["id"], 3);
}
