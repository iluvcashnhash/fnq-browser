//! Finds out what a file is and hands it to the right reader.

use crate::tree::{Builder, Done};
use crate::zipped::Zipped;
use crate::{Error, Result, cbz, djvu, docx, epub, fb2, kindle, odt, pdf, rtf, text};
use image::DynamicImage;

#[derive(Debug, Clone, Default)]
pub struct Meta {
    pub title: String,
    pub author: String,
    pub lang: String,
}

pub struct Toc {
    pub title: String,
    pub level: u8,
    /// The name of an anchor.
    pub to: Option<String>,
}

type Load = Box<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

pub struct Flow {
    pub meta: Meta,
    pub cover: Option<Vec<u8>>,
    pub done: Done,
    pub toc: Vec<Toc>,
    /// Finds the bytes of a picture by its name.
    pub load: Load,
}

impl Flow {
    pub fn simple(meta: Meta, b: Builder) -> Self {
        Flow { meta, cover: None, done: b.done(), toc: Vec::new(), load: Box::new(|_| None) }
    }
}

/// Words that stand together on a page. Everything is measured in parts of the page's width.
#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    /// Clockwise, in degrees.
    pub turn: f32,
    pub text: String,
    /// Follows on the same line, so no line ends before it.
    pub joined: bool,
}

pub struct PageLink {
    /// Left, top, width and height, measured like spans.
    pub place: [f32; 4],
    pub to: PageTo,
}

pub enum PageTo {
    Page(u32),
    Web(String),
}

#[derive(Default)]
pub struct PageText {
    pub width: f32,
    pub height: f32,
    pub spans: Vec<Span>,
    pub links: Vec<PageLink>,
}

/// A book whose pages look as they were printed.
pub trait Paged {
    fn meta(&self) -> Meta;
    fn pages(&self) -> usize;
    fn toc(&self) -> Vec<(String, u8, Option<u32>)>;
    fn text(&self, page: usize) -> PageText;
    /// Draws the page this wide.
    fn draw(&self, page: usize, width: u32) -> Option<DynamicImage>;
}

pub enum Book {
    Flow(Flow),
    Pages(Box<dyn Paged>),
}

const CODE: [&str; 38] = [
    "json", "jsonl", "csv", "tsv", "log", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "srt", "vtt", "ass", "diff", "patch", "sql", "sh", "zsh", "py", "js",
    "mjs", "ts", "tsx", "jsx", "css", "c", "h", "cpp", "java", "go", "rs", "swift", "kt", "rb", "php",
];

/// Files with these endings are never plain text, so text inside means that the file is damaged.
const NOT_TEXT: [&str; 11] = ["epub", "mobi", "azw", "azw3", "prc", "pdf", "djvu", "djv", "docx", "odt", "cbz"];

/// The name only helps where the bytes do not tell enough.
pub fn open(name: &str, bytes: Vec<u8>) -> Result<(&'static str, Book)> {
    let name = name.to_lowercase();
    let ending = name.rsplit_once('.').map_or("", |(_, e)| e);
    let head = &bytes[..bytes.len().min(1024)];
    let has = |mark: &[u8]| head.windows(mark.len()).any(|w| w == mark);
    if head.is_empty() {
        return Err(Error::Empty);
    }
    if has(b"%PDF-") {
        return Ok(("PDF", Book::Pages(Box::new(pdf::open(bytes)?))));
    }
    if head.starts_with(b"AT&TFORM") {
        return Ok(("DjVu", Book::Pages(Box::new(djvu::open(bytes)?))));
    }
    if head.starts_with(b"PK\x03\x04") {
        return zipped(Zipped::open(bytes)?);
    }
    if head.starts_with(b"{\\rtf") {
        return flow("RTF", rtf::read(&bytes));
    }
    if head.get(60..68) == Some(b"BOOKMOBI") {
        // The version is written in the first record.
        let newer = matches!(ending, "azw3" | "azw" | "kf8");
        return flow(if newer { "AZW3" } else { "MOBI" }, kindle::read(&bytes)?);
    }
    if head.starts_with(b"\xeaDRMION\xee") {
        return Err(Error::Protected);
    }
    // Old Word files, other archives and Kindle's newest format.
    if [&b"\xd0\xcf\x11\xe0"[..], b"Rar!", b"7z\xbc\xaf", b"CONT\x02", b"\x1f\x8b", b"ITSF"].iter().any(|m| head.starts_with(m)) || !text::looks_like_text(&bytes) {
        return Err(Error::Unknown);
    }
    let decoded = text::decode_marked(&bytes);
    drop(bytes);
    let start: String = decoded.trim_start_matches('\u{feff}').trim_start().chars().take(3000).collect::<String>().to_lowercase();
    if start.contains("<fictionbook") {
        return flow("FB2", fb2::read(&decoded));
    }
    if matches!(ending, "html" | "htm" | "xhtml") || start.starts_with("<!doctype html") || start.starts_with("<html") {
        return flow("HTML", text::page(&decoded));
    }
    if NOT_TEXT.contains(&ending) {
        return Err(Error::Broken);
    }
    if matches!(ending, "md" | "markdown" | "mdown" | "mkd") {
        return flow("Markdown", text::markdown(&decoded));
    }
    if CODE.contains(&ending) || start.starts_with("<?xml") {
        return flow("TXT", text::lines(&decoded));
    }
    flow("TXT", text::plain(&decoded))
}

fn zipped(zip: Zipped) -> Result<(&'static str, Book)> {
    if zip.has("META-INF/container.xml") || zip.get("mimetype", 200).is_ok_and(|m| m.starts_with(b"application/epub")) {
        return flow("EPUB", epub::read(zip)?);
    }
    if zip.has("word/document.xml") {
        return flow("DOCX", docx::read(zip)?);
    }
    if zip.get("mimetype", 200).is_ok_and(|m| m.starts_with(b"application/vnd.oasis.opendocument.text")) {
        return flow("ODT", odt::read(zip)?);
    }
    let ends = |end: &str| zip.names().iter().find(|n| n.to_lowercase().ends_with(end) && !n.starts_with("__MACOSX")).cloned();
    if let Some(name) = ends(".fb2") {
        return flow("FB2", fb2::read(&zip.text(&name)?));
    }
    if let Some(pages) = cbz::open(zip)? {
        return Ok(("CBZ", Book::Pages(Box::new(pages))));
    }
    Err(Error::Unknown)
}

fn flow(format: &'static str, flow: Flow) -> Result<(&'static str, Book)> {
    if flow.done.is_empty() { Err(Error::Empty) } else { Ok((format, Book::Flow(flow))) }
}
