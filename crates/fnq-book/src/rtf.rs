//! RTF. Text in the code pages of Windows is common in it, so every font has its own.

use encoding_rs::Encoding;

use crate::images::base64;
use crate::open::{Flow, Meta};
use crate::tree::{Builder, Inline, web};

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
enum Place {
    #[default]
    Text,
    Skip,
    Fonts,
    Info,
    Title,
    Author,
    Picture,
    /// What a field does, for example which address it leads to.
    Field,
}

#[derive(Clone, Default)]
struct State {
    place: Place,
    marks: [bool; 6],
    font: i32,
    /// How many letters follow a Unicode letter for programs that do not know it.
    spare: i32,
    link: bool,
    note: bool,
}

const MARKS: [Inline; 6] = [Inline::Strong, Inline::Em, Inline::Under, Inline::Strike, Inline::Sup, Inline::Sub];
const DEEPEST: usize = 2_000;

struct Reader {
    b: Builder,
    state: State,
    stack: Vec<State>,
    fonts: std::collections::HashMap<i32, &'static Encoding>,
    page: &'static Encoding,
    bytes: Vec<u8>,
    /// The first half of a letter from beyond the basic plane.
    half: Option<u16>,
    skip: i32,
    meta: Meta,
    field: String,
    shown: [bool; 6],
    picture: String,
    pictures: Vec<Vec<u8>>,
    in_table: bool,
    level: Option<i32>,
    look: Option<&'static str>,
    fresh: bool,
}

pub fn read(bytes: &[u8]) -> Flow {
    let mut r = Reader {
        b: Builder::new(),
        state: State { spare: 1, ..State::default() },
        stack: Vec::new(),
        fonts: Default::default(),
        page: encoding_rs::WINDOWS_1252,
        bytes: Vec::new(),
        half: None,
        skip: 0,
        meta: Meta::default(),
        field: String::new(),
        shown: [false; 6],
        picture: String::new(),
        pictures: Vec::new(),
        in_table: false,
        level: None,
        look: None,
        fresh: true,
    };
    r.b.split_at = 2;
    r.run(bytes);
    r.flush();
    r.b.end_block();
    let pictures = std::mem::take(&mut r.pictures);
    let mut flow = Flow::simple(r.meta, r.b);
    flow.load = Box::new(move |name| pictures.get(name.parse::<usize>().ok()?).cloned());
    flow
}

impl Reader {
    fn run(&mut self, input: &[u8]) {
        let mut at = 0;
        while at < input.len() {
            let c = input[at];
            at += 1;
            match c {
                b'{' => {
                    self.flush();
                    if self.stack.len() < DEEPEST {
                        self.stack.push(self.state.clone());
                    }
                }
                b'}' => {
                    self.flush();
                    self.leave();
                }
                b'\\' => at = self.control(input, at),
                b'\r' | b'\n' => {}
                c => self.byte(c),
            }
        }
    }

    fn leave(&mut self) {
        let Some(outer) = self.stack.pop() else { return };
        if self.state.place == Place::Picture && outer.place != Place::Picture {
            let bytes = hex(&std::mem::take(&mut self.picture));
            if !bytes.is_empty() {
                self.begin();
                self.b.picture(&self.pictures.len().to_string(), "");
                self.pictures.push(bytes);
            }
        }
        if self.state.note && !outer.note {
            self.letters("]");
        }
        if self.state.link && !outer.link {
            self.b.stop(|i| matches!(i, Inline::Link { .. }));
        }
        self.state = outer;
    }

    fn control(&mut self, input: &[u8], mut at: usize) -> usize {
        let Some(&c) = input.get(at) else { return at };
        if !c.is_ascii_alphabetic() {
            at += 1;
            match c {
                b'\'' => {
                    let value = input.get(at..at + 2).and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
                    if let Some(value) = value {
                        self.byte(value);
                    }
                    return at + 2;
                }
                b'\\' | b'{' | b'}' => self.byte(c),
                b'~' => self.letters("\u{a0}"),
                b'_' => self.letters("\u{2011}"),
                b'*' => {
                    // What only some programs understand. A few of these hold content.
                    let known = [&b"\\shppict"[..], b"\\fldinst"].iter().any(|w| input[at..].starts_with(w));
                    if !known {
                        self.state.place = Place::Skip;
                    }
                }
                b'\r' | b'\n' => self.paragraph(),
                _ => {}
            }
            return at;
        }
        let start = at;
        while input.get(at).is_some_and(u8::is_ascii_alphabetic) {
            at += 1;
        }
        let word = &input[start..at];
        let digits = at;
        if input.get(at) == Some(&b'-') {
            at += 1;
        }
        while input.get(at).is_some_and(u8::is_ascii_digit) {
            at += 1;
        }
        let number: Option<i32> = std::str::from_utf8(&input[digits..at]).ok().and_then(|n| n.parse().ok());
        if input.get(at) == Some(&b' ') {
            at += 1;
        }
        if word == b"bin" {
            return at.saturating_add(number.unwrap_or(0).max(0) as usize).min(input.len());
        }
        self.word(word, number);
        at
    }

    fn word(&mut self, word: &[u8], number: Option<i32>) {
        if word == b"u" {
            let unit = number.unwrap_or(0) as u16;
            self.flush();
            match (self.half.take(), unit) {
                (_, 0xd800..=0xdbff) => self.half = Some(unit),
                (Some(high), low) => {
                    let text = String::from_utf16_lossy(&[high, low]);
                    self.letters(&text);
                }
                (None, unit) => {
                    let text = String::from_utf16_lossy(&[unit]);
                    self.letters(&text);
                }
            }
            self.skip = self.state.spare;
            return;
        }
        self.flush();
        self.skip = 0;
        let on = number != Some(0);
        let mark = |s: &mut Self, at: usize, on: bool| s.state.marks[at] = on;
        match word {
            b"b" => mark(self, 0, on),
            b"i" => mark(self, 1, on),
            b"ul" => mark(self, 2, on),
            b"ulnone" => mark(self, 2, false),
            b"strike" => mark(self, 3, on),
            b"super" => {
                mark(self, 4, on);
                mark(self, 5, false);
            }
            b"sub" => {
                mark(self, 5, on);
                mark(self, 4, false);
            }
            b"nosupersub" => {
                mark(self, 4, false);
                mark(self, 5, false);
            }
            b"plain" => self.state.marks = [false; 6],
            b"f" => self.state.font = number.unwrap_or(0),
            b"uc" => self.state.spare = number.unwrap_or(1).clamp(0, 16),
            b"ansicpg" => self.page = number.and_then(page).unwrap_or(self.page),
            b"mac" => self.page = encoding_rs::MACINTOSH,
            b"fcharset" if self.state.place == Place::Fonts => {
                if let Some(page) = number.and_then(charset) {
                    self.fonts.insert(self.state.font, page);
                }
            }
            b"par" | b"sect" | b"page" => self.paragraph(),
            b"line" => self.b.line_break(),
            b"tab" => self.letters(" "),
            b"emdash" => self.letters("—"),
            b"endash" => self.letters("–"),
            b"lquote" => self.letters("‘"),
            b"rquote" => self.letters("’"),
            b"ldblquote" => self.letters("“"),
            b"rdblquote" => self.letters("”"),
            b"bullet" => self.letters("•"),
            b"pard" => {
                self.level = None;
                self.look = None;
                self.in_table = false;
            }
            b"outlinelevel" => self.level = number.filter(|n| (0..6).contains(n)),
            b"qc" => self.look = Some("center"),
            b"qr" => self.look = Some("right"),
            b"ql" | b"qj" => self.look = None,
            b"intbl" => self.in_table = true,
            b"cell" => {
                self.b.open_cell();
                self.b.close("td");
            }
            b"row" => self.b.close("tr"),
            b"fonttbl" => self.state.place = Place::Fonts,
            b"info" => self.state.place = Place::Info,
            b"title" if self.state.place == Place::Info => self.state.place = Place::Title,
            b"author" if self.state.place == Place::Info => self.state.place = Place::Author,
            b"fldinst" => {
                self.state.place = Place::Field;
                self.field.clear();
            }
            b"fldrslt" => self.enter_link(),
            b"pict" if self.state.place == Place::Text => {
                self.state.place = Place::Picture;
                self.picture.clear();
            }
            b"colortbl" | b"stylesheet" | b"nonshppict" | b"object" | b"header" | b"headerl" | b"headerr" | b"headerf" | b"footer" | b"footerl"
            | b"footerr" | b"footerf" | b"listtext" | b"pntext" => self.state.place = Place::Skip,
            b"footnote" => {
                self.letters(" [");
                self.state.note = true;
            }
            _ => {}
        }
        if word == b"cell" {
            self.fresh = true;
        }
    }

    fn enter_link(&mut self) {
        let field = std::mem::take(&mut self.field);
        let Some(rest) = field.trim().strip_prefix("HYPERLINK") else { return };
        let address = rest.trim().trim_matches('"').split('"').next().unwrap_or("");
        if let Some(to) = web(address) {
            self.state.link = true;
            self.b.start(Inline::Link { to, note: false });
        }
    }

    fn paragraph(&mut self) {
        // The paragraphs of a note stay inside its brackets.
        if self.state.place == Place::Text && !self.state.note {
            self.b.end_block();
            self.fresh = true;
        }
    }

    fn byte(&mut self, c: u8) {
        if self.skip > 0 {
            self.skip -= 1;
            return;
        }
        match self.state.place {
            Place::Skip | Place::Fonts | Place::Info => {}
            Place::Picture => self.picture.push(c as char),
            _ => self.bytes.push(c),
        }
    }

    fn flush(&mut self) {
        if self.bytes.is_empty() {
            return;
        }
        let bytes = std::mem::take(&mut self.bytes);
        let encoding = self.fonts.get(&self.state.font).copied().unwrap_or(self.page);
        let text = encoding.decode_without_bom_handling(&bytes).0.into_owned();
        self.letters(&text);
    }

    fn letters(&mut self, text: &str) {
        self.flush();
        match self.state.place {
            Place::Title => self.meta.title.push_str(text),
            Place::Author => self.meta.author.push_str(text),
            Place::Field => self.field.push_str(text),
            Place::Text => {
                if !text.trim().is_empty() {
                    self.begin();
                }
                for (at, mark) in MARKS.iter().enumerate() {
                    if self.shown[at] != self.state.marks[at] {
                        if self.state.marks[at] { self.b.start(mark.clone()) } else { self.b.stop(|i| i == mark) }
                        self.shown[at] = self.state.marks[at];
                    }
                }
                self.b.text(text);
            }
            _ => {}
        }
    }

    /// Opens the paragraph that its first letter or picture belongs to.
    fn begin(&mut self) {
        if !std::mem::take(&mut self.fresh) {
            return;
        }
        if self.in_table {
            self.b.open_cell();
        } else {
            self.b.close("table");
        }
        let tag = match self.level {
            Some(level) => ["h1", "h2", "h3", "h4", "h5", "h6"][level as usize],
            None => "p",
        };
        self.b.block(tag, self.look);
    }
}

fn page(number: i32) -> Option<&'static Encoding> {
    let label = match number {
        65001 => "utf-8".into(),
        866 => "ibm866".into(),
        932 => "shift_jis".into(),
        936 => "gbk".into(),
        949 => "euc-kr".into(),
        950 => "big5".into(),
        10000 => "macintosh".into(),
        10007 => "x-mac-cyrillic".into(),
        20866 => "koi8-r".into(),
        n => format!("windows-{n}"),
    };
    Encoding::for_label(label.as_bytes())
}

fn charset(number: i32) -> Option<&'static Encoding> {
    page(match number {
        77 => 10000,
        128 => 932,
        129 => 949,
        134 => 936,
        136 => 950,
        161 => 1253,
        162 => 1254,
        163 => 1258,
        177 => 1255,
        178 => 1256,
        186 => 1257,
        204 => 1251,
        222 => 874,
        238 => 1250,
        _ => return None,
    })
}

fn hex(text: &str) -> Vec<u8> {
    let digits: Vec<u8> = text.chars().filter_map(|c| c.to_digit(16)).map(|d| d as u8).collect();
    let bytes: Vec<u8> = digits.chunks_exact(2).map(|p| p[0] << 4 | p[1]).collect();
    // Some programs write base64 here, against the rules.
    if bytes.starts_with(b"\x89PNG") || bytes.starts_with(&[0xff, 0xd8]) { bytes } else { base64(text) }
}
