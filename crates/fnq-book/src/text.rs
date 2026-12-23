//! Plain text in any encoding, and Markdown.

use encoding_rs::Encoding;

use crate::css::Css;
use crate::html;
use crate::open::{Flow, Meta};
use crate::tree::{Builder, Link, web};

/// Text of a file that says its own encoding, in XML or HTML. If it does not, the letters tell.
pub fn decode_marked(bytes: &[u8]) -> String {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_ascii_lowercase();
    let label = ["encoding=", "charset="].iter().find_map(|mark| {
        let rest = head[head.find(mark)? + mark.len()..].trim_start_matches(['"', '\'']);
        rest.split(|c: char| !(c.is_ascii_alphanumeric() || "-_:".contains(c))).next()
    });
    if Encoding::for_bom(bytes).is_some() || std::str::from_utf8(bytes).is_ok() {
        return decode(bytes);
    }
    match label.and_then(|l| Encoding::for_label(l.as_bytes())) {
        Some(encoding) => encoding.decode(bytes).0.into_owned(),
        None => decode(bytes),
    }
}

pub fn decode(bytes: &[u8]) -> String {
    if let Some((encoding, _)) = Encoding::for_bom(bytes) {
        return encoding.decode(bytes).0.into_owned();
    }
    // UTF-16 without its mark: every second byte is zero in Latin text and 4 in Cyrillic.
    let sample = &bytes[..bytes.len().min(4096)];
    let zeros = |odd: usize| sample.iter().skip(odd).step_by(2).filter(|b| matches!(b, 0 | 4)).count() * 5 > sample.len();
    if zeros(1) {
        return encoding_rs::UTF_16LE.decode(bytes).0.into_owned();
    }
    if zeros(0) {
        return encoding_rs::UTF_16BE.decode(bytes).0.into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_owned();
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    detector.feed(&bytes[..bytes.len().min(1024 * 1024)], true);
    let guess = detector.guess(None, chardetng::Utf8Detection::Allow);
    guess.decode(bytes).0.into_owned()
}

/// Whether the bytes are text at all.
pub fn looks_like_text(bytes: &[u8]) -> bool {
    if Encoding::for_bom(bytes).is_some() {
        return true;
    }
    let mut start = &bytes[..bytes.len().min(64 * 1024)];
    // The cut can go through the middle of a letter, which must not make UTF-8 look like something else.
    if let Err(e) = std::str::from_utf8(start)
        && e.error_len().is_none()
    {
        start = &start[..e.valid_up_to()];
    }
    let sample: String = decode(start).chars().take(20_000).collect();
    let strange = sample.chars().filter(|c| (c.is_control() && !"\n\r\t\x0c\x1b".contains(*c)) || *c == '\u{fffd}').count();
    !sample.trim().is_empty() && strange * 100 <= sample.chars().count()
}

pub fn plain(text: &str) -> Flow {
    let mut b = Builder::new();
    let lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    let full: Vec<usize> = lines.iter().map(|l| l.chars().count()).filter(|n| *n > 0).collect();
    // Lines cut by hand are all of about the same length, and most are followed by another.
    let even = full.iter().filter(|n| (40..=100).contains(*n)).count() * 2 > full.len();
    let followed = lines.windows(2).filter(|w| w[0].chars().count() >= 40 && !w[1].is_empty()).count();
    let wrapped = even && full.iter().filter(|n| **n > 120).count() * 50 < full.len().max(1) && followed * 2 > full.iter().filter(|n| **n >= 40).count();
    let mut open = false;
    for (at, line) in lines.iter().enumerate() {
        let empty = |i: Option<usize>| i.and_then(|i| lines.get(i)).is_none_or(|l| l.is_empty());
        if line.trim().is_empty() {
            b.end_block();
            open = false;
            continue;
        }
        if empty(at.checked_sub(1)) && title(line.trim(), empty(Some(at + 1))) {
            b.new_part();
            b.block("h2", None);
            b.text(line);
            b.end_block();
            open = false;
            continue;
        }
        let indented = line.starts_with([' ', '\t', '\u{a0}', '\u{3000}']);
        if !wrapped || !open || indented {
            b.block("p", None);
            open = true;
        } else {
            b.text(" ");
        }
        b.text(line);
    }
    Flow::simple(Meta::default(), b)
}

fn title(line: &str, alone: bool) -> bool {
    if line.chars().count() > 80 {
        return false;
    }
    const WORDS: [&str; 22] = [
        "глава", "часть", "книга", "том", "пролог", "эпилог", "предисловие", "послесловие", "введение", "заключение", "приложение", "chapter", "part", "book",
        "volume", "prologue", "epilogue", "preface", "introduction", "afterword", "appendix", "contents",
    ];
    let low = line.to_lowercase();
    let first = low.split(|c: char| !c.is_alphanumeric()).next().unwrap_or("");
    if WORDS.contains(&first) && !line.ends_with([',', ';', '…']) && low.split_whitespace().count() <= 12 {
        return true;
    }
    if !alone {
        return false;
    }
    let bare = line.trim_matches(|c: char| c == '.' || c.is_whitespace());
    let number = !bare.is_empty() && (bare.len() <= 3 && bare.bytes().all(|b| b.is_ascii_digit()) || bare.len() <= 8 && bare.bytes().all(|b| b"IVXLC".contains(&b)));
    let letters: Vec<char> = line.chars().filter(|c| c.is_alphabetic()).collect();
    number || (letters.len() >= 3 && line.chars().count() <= 60 && letters.iter().all(|c| c.is_uppercase()))
}

/// Code, tables and logs keep their lines and spaces.
pub fn lines(text: &str) -> Flow {
    let mut b = Builder::new();
    let lines: Vec<&str> = text.lines().collect();
    for chunk in lines.chunks(200) {
        b.block("pre", None);
        b.text(&chunk.join("\n"));
        b.end_block();
    }
    Flow::simple(Meta::default(), b)
}

pub fn markdown(text: &str) -> Flow {
    // The settings at the top of notes are not a part of the text.
    let text = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---\n")).map_or(text, |(_, rest)| rest);
    let options = pulldown_cmark::Options::ENABLE_TABLES
        | pulldown_cmark::Options::ENABLE_STRIKETHROUGH
        | pulldown_cmark::Options::ENABLE_FOOTNOTES
        | pulldown_cmark::Options::ENABLE_HEADING_ATTRIBUTES;
    let mut out = String::with_capacity(text.len() * 5 / 4);
    pulldown_cmark::html::push_html(&mut out, pulldown_cmark::Parser::new_ext(text, options));
    page(&out)
}

/// One HTML file on its own. Pictures count only if they are inside of it.
pub fn page(html: &str) -> Flow {
    let mut b = Builder::new();
    b.split_at = 2;
    let link = |href: &str| web(href).or_else(|| Some(Link::Inside(format!("#{}", percent_encoding::percent_decode_str(href.strip_prefix('#')?).decode_utf8_lossy()))));
    let picture = |src: &str| src.trim_start().starts_with("data:image/").then(|| src.to_owned());
    let title = html::read(html, &mut b, &html::Context { css: &Css::default(), file: "", link: &link, picture: &picture });
    let mut flow = Flow::simple(Meta { title, ..Meta::default() }, b);
    flow.load = Box::new(|src| {
        let (head, data) = src.split_once(',')?;
        Some(if head.ends_with(";base64") { crate::images::base64(data) } else { percent_encoding::percent_decode_str(data).collect() })
    });
    flow
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(flow: Flow) -> Vec<String> {
        let mut done = flow.done;
        (0..done.len()).map(|i| done.take(i, &[]).text).collect()
    }

    #[test]
    fn cyrillic_is_recognized() {
        let text = "Говорили, что на набережной появилось новое лицо. Ёлка и съезд.";
        for encoding in [encoding_rs::WINDOWS_1251, encoding_rs::KOI8_R, encoding_rs::IBM866] {
            assert_eq!(decode(&encoding.encode(text).0), text, "{}", encoding.name());
        }
        let wide: Vec<u8> = "Plain text".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(decode(&wide), "Plain text");
        let marked = format!("<?xml version=\"1.0\" encoding=\"windows-1251\"?><a>{text}</a>");
        assert!(decode_marked(&encoding_rs::WINDOWS_1251.encode(&marked).0).contains(text));
        assert!(!looks_like_text(&[0, 1, 2, 3, 200, 0, 7, 9]));
    }

    #[test]
    fn paragraphs_and_chapters_are_found() {
        let line = "Эта строка перенесена руками на шестидесятом знаке, как раньше";
        let text = format!("ГЛАВА ПЕРВАЯ\n\n{line}\n{line}\nконец.\n\nВторой абзац\n\nII\n\n{line}\n{line}\n{line}\n");
        let parts = texts(plain(&text));
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], format!("ГЛАВА ПЕРВАЯ\n{line} {line} конец.\nВторой абзац\n"));
        assert!(parts[1].starts_with("II\n"));
        // Verse and dialogue keep their lines.
        assert_eq!(texts(plain("Мороз и солнце;\nдень чудесный!\n"))[0], "Мороз и солнце;\nдень чудесный!\n");
    }

    #[test]
    fn markdown_becomes_the_same_safe_elements() {
        let mut done = markdown("---\ntags: x\n---\n# A\n\n*b* <script>x</script><b onclick=x>c</b> [d](javascript:x)\n\n- [e](https://e.org)\n\n```\n  f\n```\n").done;
        assert_eq!(
            done.take(0, &[]).body,
            r#"[["h1",{"o":0},"A"],["p",{"o":2},["em",{},"b"]," ",["strong",{},"c"]," d"],["ul",{},["li",{},["p",{"o":8},["a",{"to":"https://e.org"},"e"]]]],["pre",{"o":10},["code",{},"  f\n"]]]"#
        );
        assert_eq!(done.heads[0].title, "A");
    }
}
