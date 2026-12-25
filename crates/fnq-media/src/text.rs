//! Subtitles and lyrics. Whatever they were written in, lines with a time come out.

use serde::Serialize;

use crate::{Packet, Track, seconds};

const MOST_LINES: usize = 60_000;
const MOST_LETTERS: usize = 2_000;

/// A piece of a line that looks the same.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Run {
    pub t: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub b: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub i: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub u: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub s: bool,
    /// `rrggbb`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub c: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Height of the letters as a part of the height of the picture.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<f32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Cue {
    pub from: f64,
    pub to: f64,
    pub runs: Vec<Run>,
    /// Like the keys of a number pad: 2 is below in the middle.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<u8>,
    /// Where exactly, as parts of the width and the height.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pos: Option<(f32, f32)>,
    /// Goes there until the end: place, and from when to when in seconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_pos: Option<(f32, f32, f32, f32)>,
    /// Color of the edge, its width and the shadow as parts of the height.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edge: Option<(String, f32, f32)>,
    /// Seconds to appear and to go.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fade: Option<(f32, f32)>,
    /// Free space left, right and above or below, as parts of width and height.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub margin: Option<(f32, f32, f32)>,
    #[serde(skip_serializing_if = "is_zero")]
    pub layer: i32,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(n: &i32) -> bool {
    *n == 0
}

impl Cue {
    pub fn plain(&self) -> String {
        self.runs.iter().map(|r| r.t.as_str()).collect()
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Sheet {
    pub kind: &'static str,
    pub title: String,
    pub cues: Vec<Cue>,
}

/// Bytes of a text file as text. Old files do not say which alphabet they use.
pub fn decode(bytes: &[u8]) -> String {
    if let Some((encoding, skip)) = encoding_rs::Encoding::for_bom(bytes) {
        return encoding.decode_without_bom_handling(&bytes[skip..]).0.into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.into();
    }
    let mut guess = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    guess.feed(bytes, true);
    guess.guess(None, chardetng::Utf8Detection::Deny).decode_without_bom_handling(bytes).0.into_owned()
}

/// A file of its own beside the film. `None` if it is none that is known here.
pub fn read(bytes: &[u8]) -> Option<Sheet> {
    let text = decode(bytes).replace("\r\n", "\n").replace('\r', "\n");
    let begin = text.trim_start();
    let mut sheet = if begin.starts_with("WEBVTT") {
        Sheet { kind: "vtt", cues: blocks(&text, true), ..Sheet::default() }
    } else if text.contains("[Events]") || begin.starts_with("[Script Info]") {
        Sheet { kind: "ass", cues: ass(&text), ..Sheet::default() }
    } else if text.contains("-->") {
        Sheet { kind: "srt", cues: blocks(&text, false), ..Sheet::default() }
    } else {
        lyrics(&text)?
    };
    sheet.cues.truncate(MOST_LINES);
    sheet.cues.sort_by(|a, b| a.from.total_cmp(&b.from));
    (!sheet.cues.is_empty()).then_some(sheet)
}

/* ---------- SRT and WebVTT ---------- */

/// `01:02:03,456`, also without hours and with a point.
fn stamp(text: &str) -> Option<f64> {
    let mut out = 0.0;
    for part in text.trim().split(':') {
        out = out * 60.0 + part.trim().replace(',', ".").parse::<f64>().ok().filter(|v| (0.0..100_000.0).contains(v))?;
    }
    Some(out)
}

fn blocks(text: &str, web: bool) -> Vec<Cue> {
    let mut out = Vec::new();
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let Some((from, rest)) = line.split_once("-->") else { continue };
        let rest = rest.trim();
        let (to, how) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        let (Some(from), Some(to)) = (stamp(from), stamp(to)) else { continue };
        let mut words = String::new();
        while let Some(line) = lines.peek() {
            // A number and a time without a free line before them begin the next one.
            if line.trim().is_empty() || line.contains("-->") {
                break;
            }
            if words.len() < 4 * MOST_LETTERS {
                words.push_str(line);
                words.push('\n');
            }
            lines.next();
        }
        if !web && lines.peek().is_some_and(|l| l.contains("-->")) {
            let last = words.trim_end().rfind('\n').map_or(0, |p| p + 1);
            if words[last..].trim().parse::<u32>().is_ok() {
                words.truncate(last);
            }
        }
        let mut cue = Cue { from, to, ..Cue::default() };
        if web {
            settings(how, &mut cue);
        }
        tagged(words.trim_end(), &mut cue);
        if to > from && !cue.plain().trim().is_empty() {
            out.push(cue);
        }
        if out.len() > MOST_LINES {
            break;
        }
    }
    out
}

fn settings(how: &str, cue: &mut Cue) {
    let (mut column, mut row) = (2, 0);
    let mut place = (None, None);
    let part = |v: &str| v.split(',').next()?.strip_suffix('%')?.parse::<f32>().ok().filter(|v| (0.0..=100.0).contains(v)).map(|v| v / 100.0);
    for (name, value) in how.split_whitespace().filter_map(|w| w.split_once(':')) {
        match (name, value) {
            ("align", "left" | "start") => column = 1,
            ("align", "right" | "end") => column = 3,
            ("line", v) => match v.split(',').next().and_then(|v| v.parse::<i32>().ok()) {
                Some(n) => row = if (0..8).contains(&n) { 6 } else { 0 },
                None => place.1 = part(v),
            },
            ("position", v) => place.0 = part(v),
            _ => {}
        }
    }
    if let Some(y) = place.1 {
        row = if y < 0.5 { 6 } else { 0 };
        cue.pos = Some((place.0.unwrap_or(0.5), y));
    }
    if column + row != 2 {
        cue.at = Some(column + row);
    }
}

/// Letters with the few tags that subtitles use. All other tags are left out.
fn tagged(text: &str, cue: &mut Cue) {
    let mut open: Vec<(String, Run)> = Vec::new();
    let mut now = Run::default();
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        if c == '<'
            && let Some(end) = rest.find('>').filter(|e| *e < 300)
        {
            let tag = &rest[1..end];
            rest = &rest[end + 1..];
            if let Some(name) = tag.strip_prefix('/') {
                let name = name.trim().to_lowercase();
                if let Some(at) = open.iter().rposition(|(n, _)| *n == name || name.is_empty()) {
                    now = Run { t: String::new(), ..open[at].1.clone() };
                    open.truncate(at);
                }
                continue;
            }
            let (name, more) = tag.split_once([' ', '.']).unwrap_or((tag, ""));
            let name = name.to_lowercase();
            if name.starts_with(|c: char| c.is_ascii_digit()) {
                continue;
            }
            if open.len() < 50 {
                open.push((name.clone(), now.clone()));
            }
            now.t.clear();
            match name.as_str() {
                "b" => now.b = true,
                "i" => now.i = true,
                "u" => now.u = true,
                "s" => now.s = true,
                "font" => {
                    let value = more.to_lowercase().split_once("color").and_then(|(_, v)| Some(v.trim_start_matches([' ', '=', '"', '\'']).split(['"', '\'', ' ']).next()?.to_owned()));
                    now.c = value.and_then(|v| color(&v)).or(now.c);
                }
                "c" => now.c = more.split('.').find_map(color).or(now.c),
                _ => {}
            }
        } else if let Some(end) = rest.find('}').filter(|_| rest.starts_with("{\\")) {
            if let Some(n) = rest[..end].find("\\an").and_then(|p| rest[p + 3..end].bytes().next()).filter(|b| (b'1'..=b'9').contains(b)) {
                cue.at = Some(n - b'0');
            }
            rest = &rest[end + 1..];
        } else if let Some((letter, size)) = entity(rest) {
            push(cue, &now, letter);
            rest = &rest[size..];
        } else {
            push(cue, &now, c);
            rest = &rest[c.len_utf8()..];
        }
    }
}

fn entity(text: &str) -> Option<(char, usize)> {
    [("&amp;", '&'), ("&lt;", '<'), ("&gt;", '>'), ("&nbsp;", '\u{a0}'), ("&quot;", '"'), ("&#39;", '\'')].iter().find(|(n, _)| text.starts_with(n)).map(|(n, c)| (*c, n.len()))
}

/// Puts a letter into the last piece if that looks the same, and else begins a new one.
fn push(cue: &mut Cue, look: &Run, letter: char) {
    if (letter.is_control() && letter != '\n') || cue.runs.iter().map(|r| r.t.len()).sum::<usize>() > 4 * MOST_LETTERS {
        return;
    }
    let same = |r: &Run| (r.b, r.i, r.u, r.s, &r.c, &r.font, r.size) == (look.b, look.i, look.u, look.s, &look.c, &look.font, look.size);
    match cue.runs.last_mut().filter(|r| same(r)) {
        Some(run) => run.t.push(letter),
        None => cue.runs.push(Run { t: letter.into(), ..look.clone() }),
    }
}

fn color(name: &str) -> Option<String> {
    let hex = name.strip_prefix('#').unwrap_or(name);
    if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(hex.to_lowercase());
    }
    Some(
        match name {
            "white" => "ffffff",
            "yellow" => "ffff00",
            "red" => "ff0000",
            "lime" | "green" => "00ff00",
            "cyan" | "aqua" => "00ffff",
            "blue" => "0000ff",
            "magenta" | "fuchsia" => "ff00ff",
            "black" => "000000",
            _ => return None,
        }
        .into(),
    )
}

/* ---------- ASS ---------- */

#[derive(Clone, Default)]
struct Style {
    name: String,
    run: Run,
    edge_color: String,
    edge: f32,
    shadow: f32,
    at: u8,
    margin: (f32, f32, f32),
}

/// The head of an ASS file, by which its lines are drawn.
pub struct Ass {
    styles: Vec<Style>,
    width: f32,
    height: f32,
    events: Vec<String>,
}

/// `&HAABBGGRR` or a decimal number.
fn ass_color(text: &str) -> Option<String> {
    let text = text.trim().trim_matches('&');
    let v = match text.strip_prefix(['H', 'h']) {
        Some(hex) => u32::from_str_radix(hex.get(hex.len().saturating_sub(8)..)?, 16).ok()?,
        None => text.parse::<i64>().ok()? as u32,
    };
    Some(format!("{:02x}{:02x}{:02x}", v & 255, v >> 8 & 255, v >> 16 & 255))
}

fn number(text: &str) -> f32 {
    text.trim().parse::<f32>().ok().filter(|v| v.is_finite()).unwrap_or(0.0)
}

impl Ass {
    pub fn new(head: &str) -> Self {
        let mut out = Ass { styles: Vec::new(), width: 384.0, height: 288.0, events: Vec::new() };
        let (mut section, mut format) = (String::new(), Vec::new());
        let mut size = (None, None);
        let mut raw = Vec::new();
        for line in head.lines().map(str::trim) {
            if line.starts_with('[') {
                section = line.to_lowercase();
                continue;
            }
            let Some((key, value)) = line.split_once(':') else { continue };
            let list = || value.split(',').map(|v| v.trim().to_owned()).collect::<Vec<_>>();
            match (section.as_str(), key.trim()) {
                ("[script info]", "PlayResX") => size.0 = Some(number(value)),
                ("[script info]", "PlayResY") => size.1 = Some(number(value)),
                ("[v4+ styles]" | "[v4 styles]", "Format") => format = list(),
                ("[v4+ styles]" | "[v4 styles]", "Style") if raw.len() < 2000 => raw.push((format.clone(), list(), section == "[v4 styles]")),
                ("[events]", "Format") => out.events = list(),
                _ => {}
            }
        }
        (out.width, out.height) = match size {
            (Some(w), Some(h)) if w > 0.0 && h > 0.0 => (w, h),
            (None, Some(h)) if h > 0.0 => (h * 4.0 / 3.0, h),
            (Some(w), None) if w > 0.0 => (w, w * 3.0 / 4.0),
            _ => (384.0, 288.0),
        };
        for (format, values, old) in raw {
            let get = |name: &str| format.iter().position(|f| f == name).and_then(|p| values.get(p)).map_or("", String::as_str);
            let flag = |name: &str| number(get(name)) != 0.0;
            let at = number(get("Alignment")) as u8;
            out.styles.push(Style {
                name: get("Name").trim_start_matches('*').into(),
                run: Run {
                    t: String::new(),
                    b: flag("Bold"),
                    i: flag("Italic"),
                    u: flag("Underline"),
                    s: flag("StrikeOut"),
                    c: ass_color(get("PrimaryColour")),
                    font: Some(crate::tidy(get("Fontname").trim_start_matches('@'))).filter(|f| !f.is_empty()),
                    size: Some(number(get("Fontsize")) / out.height).filter(|s| *s > 0.0 && *s < 1.0),
                },
                edge_color: ass_color(get("OutlineColour")).filter(|_| !old).unwrap_or_else(|| "000000".into()),
                edge: number(get("Outline")).clamp(0.0, 50.0) / out.height,
                shadow: number(get("Shadow")).clamp(0.0, 50.0) / out.height,
                at: if old { old_place(at) } else { at.clamp(1, 9) },
                margin: (number(get("MarginL")) / out.width, number(get("MarginR")) / out.width, number(get("MarginV")) / out.height),
            });
        }
        out
    }

    fn style(&self, name: &str) -> Style {
        let name = name.trim().trim_start_matches('*');
        let fallback = || Style { at: 2, edge: 0.007, edge_color: "000000".into(), ..Style::default() };
        self.styles.iter().find(|s| s.name == name).or_else(|| self.styles.iter().find(|s| s.name == "Default")).cloned().unwrap_or_else(fallback)
    }

    /// One line of the picture: its text and what stands before it.
    fn cue(&self, from: f64, to: f64, layer: i32, style: &str, margins: [&str; 3], text: &str) -> Option<Cue> {
        let base = self.style(style);
        let mut look = base.run.clone();
        let mut cue = Cue { from, to, layer, at: Some(base.at), margin: Some(base.margin), edge: Some((base.edge_color.clone(), base.edge, base.shadow)), ..Cue::default() };
        if let Some(m) = &mut cue.margin {
            for (slot, (value, whole)) in [&mut m.0, &mut m.1, &mut m.2].into_iter().zip(margins.into_iter().zip([self.width, self.width, self.height])) {
                if number(value) > 0.0 {
                    *slot = number(value) / whole;
                }
            }
        }
        let mut drawing = false;
        let mut rest = text;
        while let Some(c) = rest.chars().next() {
            if c == '{'
                && let Some(end) = rest.find('}')
            {
                self.orders(&rest[1..end], &base, &mut look, &mut cue, &mut drawing);
                rest = &rest[end + 1..];
                continue;
            }
            let (letter, size) = match rest.get(..2) {
                Some("\\N" | "\\n") => ('\n', 2),
                Some("\\h") => ('\u{a0}', 2),
                _ => (c, c.len_utf8()),
            };
            if !drawing {
                push(&mut cue, &look, letter);
            }
            rest = &rest[size..];
        }
        (to > from && !cue.plain().trim().is_empty()).then_some(cue)
    }

    fn orders(&self, block: &str, base: &Style, look: &mut Run, cue: &mut Cue, drawing: &mut bool) {
        // Moves with brackets inside (`\t(…)`) are not drawn step by step, so their inside must not be read as orders.
        let mut depth = 0;
        let mut start = 0;
        let mut found = Vec::new();
        for (n, c) in block.char_indices() {
            match c {
                '(' => depth += 1,
                ')' => depth -= 1,
                '\\' if depth <= 0 => {
                    found.push(&block[start..n]);
                    start = n + 1;
                }
                _ => {}
            }
        }
        found.push(&block[start..]);
        for order in found {
            let order = order.trim();
            let inside = |name: &str| -> Option<Vec<f32>> { Some(order.strip_prefix(name)?.strip_prefix('(')?.trim_end_matches(')').split(',').map(number).collect()) };
            let on = |v: &str, usual: bool| if v.is_empty() { usual } else { number(v) != 0.0 };
            if let Some(v) = inside("pos").filter(|v| v.len() >= 2) {
                cue.pos = Some((v[0] / self.width, v[1] / self.height));
            } else if let Some(v) = inside("move").filter(|v| v.len() >= 4) {
                cue.pos = Some((v[0] / self.width, v[1] / self.height));
                let whole = (cue.to - cue.from) as f32;
                let (a, b) = if v.len() >= 6 && v[5] > v[4] { (v[4] / 1000.0, v[5] / 1000.0) } else { (0.0, whole) };
                cue.to_pos = Some((v[2] / self.width, v[3] / self.height, a, b));
            } else if let Some(v) = inside("fad").filter(|v| v.len() >= 2) {
                cue.fade = Some((v[0].clamp(0.0, 60_000.0) / 1000.0, v[1].clamp(0.0, 60_000.0) / 1000.0));
            } else if order.contains('(') {
            } else if let Some(v) = order.strip_prefix("an") {
                cue.at = Some((number(v) as u8).clamp(1, 9));
            } else if let Some(v) = order.strip_prefix("alpha").or_else(|| order.strip_prefix("1a")) {
                let _ = v;
            } else if let Some(v) = order.strip_prefix("fn") {
                look.font = Some(crate::tidy(v)).filter(|f| !f.is_empty()).or_else(|| base.run.font.clone());
            } else if let Some(v) = order.strip_prefix("fs").filter(|v| v.is_empty() || v.starts_with(|c: char| c.is_ascii_digit())) {
                look.size = Some(number(v) / self.height).filter(|s| *s > 0.0 && *s < 2.0).or(base.run.size);
            } else if let Some(v) = order.strip_prefix("3c") {
                if let (Some(c), Some(e)) = (ass_color(v), &mut cue.edge) {
                    e.0 = c;
                }
            } else if let Some(v) = order.strip_prefix("1c").or_else(|| order.strip_prefix('c').filter(|v| v.starts_with('&') || v.is_empty())) {
                look.c = ass_color(v).filter(|_| !v.is_empty()).or_else(|| base.run.c.clone());
            } else if let Some(v) = order.strip_prefix("bord") {
                if let Some(e) = &mut cue.edge {
                    e.1 = number(v).clamp(0.0, 50.0) / self.height;
                }
            } else if let Some(v) = order.strip_prefix("shad") {
                if let Some(e) = &mut cue.edge {
                    e.2 = number(v).clamp(0.0, 50.0) / self.height;
                }
            } else if let Some(v) = order.strip_prefix('p').filter(|v| v.bytes().all(|b| b.is_ascii_digit())) {
                *drawing = number(v) > 0.0;
            } else if let Some(v) = order.strip_prefix('r') {
                *look = if v.is_empty() { base.run.clone() } else { self.style(v).run };
            } else if let Some(v) = order.strip_prefix('a').filter(|v| v.bytes().all(|b| b.is_ascii_digit()) && !v.is_empty()) {
                cue.at = Some(old_place(number(v) as u8));
            } else if let Some(v) = order.strip_prefix('b').filter(|v| v.bytes().all(|b| b.is_ascii_digit())) {
                look.b = on(v, base.run.b);
            } else if let Some(v) = order.strip_prefix('i').filter(|v| v.bytes().all(|b| b.is_ascii_digit())) {
                look.i = on(v, base.run.i);
            } else if let Some(v) = order.strip_prefix('u').filter(|v| v.bytes().all(|b| b.is_ascii_digit())) {
                look.u = on(v, base.run.u);
            } else if let Some(v) = order.strip_prefix('s').filter(|v| v.bytes().all(|b| b.is_ascii_digit())) {
                look.s = on(v, base.run.s);
            }
        }
    }

    /// A line as Matroska keeps it: number, layer, style, name, margins, effect, text.
    fn packed(&self, line: &str, from: f64, to: f64) -> Option<Cue> {
        let v: Vec<&str> = line.splitn(9, ',').collect();
        let [_, layer, style, _, l, r, m, _, text] = v[..] else { return None };
        self.cue(from, to, number(layer) as i32, style, [l, r, m], text)
    }
}

/// SSA counts 1 to 3 below, 5 to 7 above, 9 to 11 in the middle.
fn old_place(n: u8) -> u8 {
    match n {
        5..=7 => n + 2,
        9..=11 => n - 5,
        1..=3 => n,
        _ => 2,
    }
}

fn ass(text: &str) -> Vec<Cue> {
    let head = Ass::new(text);
    let usual = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"].map(String::from);
    let format: &[String] = if head.events.is_empty() { &usual } else { &head.events };
    text.lines()
        .filter_map(|l| l.trim_start().strip_prefix("Dialogue:"))
        .take(MOST_LINES)
        .filter_map(|line| {
            let values: Vec<&str> = line.trim_start().splitn(format.len(), ',').collect();
            let get = |name: &str| format.iter().position(|f| f == name).and_then(|p| values.get(p)).copied().unwrap_or("");
            head.cue(stamp(get("Start"))?, stamp(get("End"))?, number(get("Layer")) as i32, get("Style"), [get("MarginL"), get("MarginR"), get("MarginV")], get("Text"))
        })
        .collect()
}

/* ---------- lyrics ---------- */

/// LRC: `[01:02.50]words`, several times before one line, and notes like `[ti:…]`.
fn lyrics(text: &str) -> Option<Sheet> {
    let (mut cues, mut title, mut shift) = (Vec::new(), String::new(), 0.0);
    for line in text.lines().take(MOST_LINES) {
        let mut rest = line.trim();
        let mut times = Vec::new();
        while let Some((tag, more)) = rest.strip_prefix('[').and_then(|r| r.split_once(']')) {
            if tag.starts_with(|c: char| c.is_ascii_digit()) {
                match stamp(tag) {
                    Some(t) => times.push(t),
                    None => break,
                }
            } else if let Some((name, value)) = tag.split_once(':') {
                match name.trim().to_lowercase().as_str() {
                    "ti" => title = crate::tidy(value),
                    "offset" => shift = f64::from(number(value)) / 1000.0,
                    _ => {}
                }
            } else {
                break;
            }
            rest = more.trim_start();
        }
        // Times of single words are left out.
        let mut words = String::new();
        let mut inside = false;
        for c in rest.chars().take(MOST_LETTERS) {
            match c {
                '<' if !inside && rest.contains(':') => inside = true,
                '>' if inside => inside = false,
                c if !inside && !c.is_control() => words.push(c),
                _ => {}
            }
        }
        for t in times {
            cues.push((t, words.trim().to_owned()));
        }
    }
    if cues.is_empty() {
        return None;
    }
    cues.sort_by(|a, b| a.0.total_cmp(&b.0));
    let ends: Vec<f64> = cues.iter().skip(1).map(|c| c.0).chain([f64::INFINITY]).collect();
    // An empty line only ends the one before it.
    let cues = cues
        .into_iter()
        .zip(ends)
        .filter(|((_, t), _)| !t.is_empty())
        .map(|((from, t), to)| Cue { from: (from - shift).max(0.0), to: (to.min(from + 30.0) - shift).max(0.0), runs: vec![Run { t, ..Run::default() }], ..Cue::default() })
        .collect();
    Some(Sheet { kind: "lrc", title, cues })
}

/* ---------- inside of films ---------- */

/// Reads the packets of one text track.
pub struct Reader {
    codec: String,
    head: Option<Ass>,
}

impl Reader {
    /// `None` if the lines are pictures or of an unknown kind.
    pub fn new(track: &Track) -> Option<Self> {
        let head = matches!(track.codec.as_str(), "ass" | "ssa").then(|| Ass::new(&decode(&track.config)));
        matches!(track.codec.as_str(), "srt" | "vtt" | "ass" | "ssa" | "tx3g" | "wvtt").then(|| Reader { codec: track.codec.clone(), head })
    }

    pub fn cue(&self, p: &Packet) -> Option<Cue> {
        let from = seconds(p.at?);
        let to = from + p.lasts.map_or(4.0, seconds);
        let mut cue = Cue { from, to, ..Cue::default() };
        match self.codec.as_str() {
            "ass" | "ssa" => return self.head.as_ref()?.packed(&decode(&p.data), from, to),
            "tx3g" => {
                let size = usize::from(u16::from_be_bytes(p.data.get(..2)?.try_into().ok()?));
                let text = decode(p.data.get(2..2 + size)?);
                text.chars().for_each(|c| push(&mut cue, &Run::default(), if c == '\r' { '\n' } else { c }));
            }
            "wvtt" => {
                let at = p.data.windows(4).position(|w| w == b"payl")?;
                let size = u32::from_be_bytes(p.data.get(at.checked_sub(4)?..at)?.try_into().ok()?) as usize;
                tagged(&decode(p.data.get(at + 4..at + size.checked_sub(4)?)?), &mut cue);
            }
            _ => tagged(decode(&p.data).replace("\r\n", "\n").trim_end_matches(['\n', '\0']), &mut cue),
        }
        (to > from && !cue.plain().trim().is_empty()).then_some(cue)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(s: &Sheet) -> Vec<(f64, f64, String)> {
        s.cues.iter().map(|c| (c.from, c.to, c.plain())).collect()
    }

    #[test]
    fn srt_with_tags_and_a_missing_free_line() {
        let s = read("1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>One</i> &amp; <font color=\"#FF0000\">red</font>\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n{\\an8}Up\r\nthere\r\n".as_bytes()).unwrap();
        assert_eq!(texts(&s), [(1.0, 2.5, "One & red".into()), (3.0, 4.0, "Up\nthere".into())]);
        assert!(s.cues[0].runs[0].i && !s.cues[0].runs[1].i);
        assert_eq!(s.cues[0].runs[2].c.as_deref(), Some("ff0000"));
        assert_eq!(s.cues[1].at, Some(8));
    }

    #[test]
    fn old_russian_letters() {
        let (bytes, _, _) = encoding_rs::WINDOWS_1251.encode("1\n00:00:01,000 --> 00:00:02,000\nЛиса вышла на пустую улицу и прислушалась.\n");
        assert_eq!(read(&bytes).unwrap().cues[0].plain(), "Лиса вышла на пустую улицу и прислушалась.");
    }

    #[test]
    fn webvtt_with_places() {
        let s = read(b"WEBVTT\n\nNOTE x\n\nid\n00:01.000 --> 00:02.000 line:0 align:start\n<v Ann>Hi <c.yellow>you</c>\n\n01:00:00.000 --> 01:00:01.000 line:20% position:30%\nx\n").unwrap();
        assert_eq!(texts(&s), [(1.0, 2.0, "Hi you".into()), (3600.0, 3601.0, "x".into())]);
        assert_eq!(s.cues[0].at, Some(7));
        assert_eq!(s.cues[0].runs[1].c.as_deref(), Some("ffff00"));
        assert_eq!(s.cues[1].pos, Some((0.3, 0.2)));
    }

    const ASS: &str = "[Script Info]\nPlayResX: 1000\nPlayResY: 500\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, Bold, Italic, Alignment, MarginL, MarginR, MarginV, Outline, Shadow\nStyle: Default,Arial,50,&H00FFFFFF,&H00000000,0,0,2,10,10,25,2,0\nStyle: Sign,Georgia,25,&H000000FF,&H00000000,-1,0,8,0,0,0,0,0\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";

    #[test]
    fn ass_with_styles_and_orders() {
        let s = read(format!("{ASS}Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Plain, with a comma\\N{{\\i1\\c&H00FF00&}}green{{\\r}} back\nDialogue: 1,0:00:02.00,0:00:04.00,Sign,,0,0,0,,{{\\pos(500,250)\\fad(200,300)\\t(0,1,\\fs90)}}Sign\nDialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{{\\p1}}m 0 0 l 1 1{{\\p0}}\n").as_bytes()).unwrap();
        assert_eq!(texts(&s), [(1.0, 3.0, "Plain, with a comma\ngreen back".into()), (2.0, 4.0, "Sign".into())]);
        let [a, b] = &s.cues[..] else { panic!() };
        assert_eq!((a.runs[0].size, a.at), (Some(0.1), Some(2)));
        assert!(a.runs[1].i && a.runs[1].c.as_deref() == Some("00ff00") && !a.runs[2].i);
        assert_eq!((b.pos, b.fade, b.layer, b.at), (Some((0.5, 0.5)), Some((0.2, 0.3)), 1, Some(8)));
        assert!(b.runs[0].b && b.runs[0].c.as_deref() == Some("ff0000") && b.runs[0].size == Some(0.05));
    }

    #[test]
    fn lyrics_with_several_times() {
        let s = read(b"[ti: Song ]\n[offset:500]\n[00:01.00][00:05.00]again\n[00:02.50]<00:02.50>word <00:03.00>by word\n[00:04.00]\n").unwrap();
        assert_eq!((s.kind, s.title.as_str()), ("lrc", "Song"));
        assert_eq!(texts(&s), [(0.5, 2.0, "again".into()), (2.0, 3.5, "word by word".into()), (4.5, 34.5, "again".into())]);
        assert!(read(b"just a text\nwithout times").is_none());
    }
}
