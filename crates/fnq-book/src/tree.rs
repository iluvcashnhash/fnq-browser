//! What a flowing book becomes: parts made of a small, fixed set of elements.
//!
//! Containers hold blocks, blocks hold text. Every block carries the offset of its first
//! letter in the plain text of its part, counted in UTF-16 units as the page counts them.

use std::collections::HashMap;

use serde_json::{Value, json};

/// A part grows to about this many bytes of JSON and then ends at the next paragraph.
const SOFT: usize = 150_000;
/// Inside a long list or table the part ends here all the same.
const HARD: usize = 380_000;
/// A paragraph longer than this is cut at a space.
const LONG: usize = 100_000;
const DEEPEST: usize = 24;
const INLINES: usize = 12;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Link {
    Web(String),
    /// The name of an anchor, which may come later than the link.
    Inside(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Inline {
    Em,
    Strong,
    Under,
    Strike,
    Sub,
    Sup,
    Code,
    Link { to: Link, note: bool },
}

impl Inline {
    fn tag(&self) -> &'static str {
        match self {
            Inline::Em => "em",
            Inline::Strong => "strong",
            Inline::Under => "u",
            Inline::Strike => "s",
            Inline::Sub => "sub",
            Inline::Sup => "sup",
            Inline::Code => "code",
            Inline::Link { .. } => "a",
        }
    }
}

#[derive(Debug, Clone)]
enum Attr {
    Number(u32),
    Name(&'static str),
    Text(String),
    Link(Link),
}

#[derive(Debug, Clone)]
enum Node {
    Text(String),
    Element { tag: &'static str, attrs: Vec<(&'static str, Attr)>, kids: Vec<Node> },
}

/// A block that holds blocks.
#[derive(Debug, Clone)]
struct Holder {
    tag: &'static str,
    attrs: Vec<(&'static str, Attr)>,
    kids: Vec<Node>,
}

#[derive(Debug)]
struct Leaf {
    tag: &'static str,
    look: Option<&'static str>,
    offset: u32,
    kids: Vec<Node>,
    open: Vec<(Inline, Vec<Node>)>,
    /// A space that is written only if a letter follows, in the inline where it stood.
    space: Option<usize>,
    weight: usize,
}

#[derive(Debug, Default)]
struct Part {
    body: Vec<Node>,
    text: String,
    units: u32,
    weight: usize,
    /// Goes on where the last part ended, in the middle of a chapter.
    goes_on: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub level: u8,
    pub title: String,
    pub place: (u32, u32),
}

#[derive(Default)]
pub struct Builder {
    parts: Vec<Part>,
    now: Part,
    holders: Vec<Holder>,
    /// Containers that would lie too deep.
    ignored: Vec<&'static str>,
    leaf: Option<Leaf>,
    active: Vec<Inline>,
    anchors: HashMap<String, (u32, u32)>,
    waiting: Vec<String>,
    pictures: Vec<String>,
    heads: Vec<Head>,
    /// How blocks look that do not say it themselves.
    pub look: Option<&'static str>,
    /// Headings up to this level begin a part of their own.
    pub split_at: u8,
}

pub struct Done {
    parts: Vec<Part>,
    pub anchors: HashMap<String, (u32, u32)>,
    /// Names of the pictures. Elements refer to them by number.
    pub pictures: Vec<String>,
    pub heads: Vec<Head>,
}

pub struct Ready {
    pub body: String,
    pub text: String,
    pub units: u32,
    pub goes_on: bool,
}

impl Builder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Opens a block of text: `p`, `h1` to `h6`, `pre` or `figcaption`.
    pub fn block(&mut self, tag: &'static str, look: Option<&'static str>) {
        self.end_block();
        self.allow_block();
        let level = tag.strip_prefix('h').and_then(|n| n.parse::<u8>().ok());
        // A title right after another one, or after a line or two, stays with it.
        if level.is_some_and(|l| l <= self.split_at) && self.holders.is_empty() && self.now.weight > 1_500 {
            self.flush(false);
        }
        let place = (self.parts.len() as u32, self.now.units);
        for name in self.waiting.drain(..) {
            self.anchors.entry(name).or_insert(place);
        }
        let open = self.active.iter().map(|i| (i.clone(), Vec::new())).collect();
        self.leaf = Some(Leaf { tag, look: look.or(self.look), offset: self.now.units, kids: Vec::new(), open, space: None, weight: 0 });
    }

    pub fn end_block(&mut self) {
        let Some(mut leaf) = self.leaf.take() else { return };
        while let Some((inline, kids)) = leaf.open.pop() {
            leaf.put_inline(inline, kids);
        }
        if leaf.kids.is_empty() {
            return;
        }
        let title = &self.now.text[self.now.text.len() - units_to_bytes(&self.now.text, self.now.units - leaf.offset)..];
        if let Some(level) = leaf.tag.strip_prefix('h').and_then(|n| n.parse().ok())
            && !title.trim().is_empty()
        {
            let title = title.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect();
            self.heads.push(Head { level, title, place: (self.parts.len() as u32, leaf.offset) });
        }
        self.now.text.push('\n');
        self.now.units += 1;
        let mut attrs = vec![("o", Attr::Number(leaf.offset))];
        if let Some(look) = leaf.look {
            attrs.push(("c", Attr::Name(look)));
        }
        self.put(Node::Element { tag: leaf.tag, attrs, kids: leaf.kids }, leaf.weight + 30);
        if self.now.weight > if self.holders.is_empty() { SOFT } else { HARD } {
            self.cut();
        }
    }

    /// Opens a container: `blockquote`, `ul`, `ol`, `li`, `table`, `tr`, `td`, `th`, `dd` or `aside`.
    pub fn open(&mut self, tag: &'static str) {
        self.open_sized(tag, 1, 1);
    }

    pub fn open_sized(&mut self, tag: &'static str, columns: u32, rows: u32) {
        self.end_block();
        if self.holders.len() >= DEEPEST || !self.ignored.is_empty() {
            self.ignored.push(tag);
            return;
        }
        match tag {
            "li" if !self.inside(&["ul", "ol"]) => self.open("ul"),
            "tr" if !self.inside(&["table"]) => self.open("table"),
            "td" | "th" if !self.inside(&["tr"]) => self.open("tr"),
            "li" | "tr" | "td" | "th" => {}
            _ => self.allow_block(),
        }
        let mut attrs = Vec::new();
        for (name, count) in [("cs", columns), ("rs", rows)] {
            if (2..=100).contains(&count) {
                attrs.push((name, Attr::Number(count)));
            }
        }
        self.holders.push(Holder { tag, attrs, kids: Vec::new() });
    }

    /// Closes the nearest container of this kind and everything in it.
    pub fn close(&mut self, tag: &str) {
        self.end_block();
        if let Some(at) = self.ignored.iter().rposition(|t| *t == tag) {
            self.ignored.truncate(at);
            return;
        }
        let Some(at) = self.holders.iter().rposition(|h| h.tag == tag) else { return };
        self.ignored.clear();
        while self.holders.len() > at {
            self.close_last();
        }
    }

    fn close_last(&mut self) {
        let Some(Holder { tag, attrs, kids }) = self.holders.pop() else { return };
        // An empty cell keeps the others in their columns.
        if !kids.is_empty() || matches!(tag, "td" | "th") {
            self.put(Node::Element { tag, attrs, kids }, 20);
        }
    }

    fn inside(&self, tags: &[&str]) -> bool {
        self.holders.last().is_some_and(|h| tags.contains(&h.tag))
    }

    /// Lists and tables hold only their own elements, so what lies between those gets one around it.
    fn allow_block(&mut self) {
        match self.holders.last().map(|h| h.tag) {
            Some("ul" | "ol") => self.open("li"),
            Some("table" | "tr") => self.open("td"),
            _ => {}
        }
    }

    fn put(&mut self, node: Node, weight: usize) {
        self.now.weight += weight;
        match self.holders.last_mut() {
            Some(h) => h.kids.push(node),
            None => self.now.body.push(node),
        }
    }

    pub fn start(&mut self, inline: Inline) {
        if self.active.len() < INLINES {
            if let Some(leaf) = &mut self.leaf {
                leaf.open.push((inline.clone(), Vec::new()));
            }
            self.active.push(inline);
        }
    }

    /// Ends the last inline that `is` accepts. Others that began inside it go on.
    pub fn stop(&mut self, is: impl Fn(&Inline) -> bool) {
        let Some(at) = self.active.iter().rposition(is) else { return };
        self.active.remove(at);
        let Some(leaf) = &mut self.leaf else { return };
        leaf.space = leaf.space.map(|depth| depth.min(at));
        while leaf.open.len() > at {
            let Some((inline, kids)) = leaf.open.pop() else { break };
            leaf.put_inline(inline, kids);
        }
        leaf.open.extend(self.active[at..].iter().map(|i| (i.clone(), Vec::new())));
    }

    pub fn text(&mut self, text: &str) {
        if self.leaf.is_none() {
            if text.chars().all(blank) {
                return;
            }
            self.block("p", None);
        }
        let raw = self.leaf.as_ref().is_some_and(|l| l.tag == "pre");
        let mut run = String::new();
        for c in text.chars() {
            let Some(leaf) = &mut self.leaf else { break };
            match c {
                // Soft hyphens hide words from the search, and the page breaks words itself.
                '\u{ad}' | '\r' | '\u{feff}' | '\0' => continue,
                c if !raw && blank(c) => {
                    if leaf.weight > 0 {
                        leaf.space.get_or_insert(leaf.open.len());
                    }
                    continue;
                }
                _ => {}
            }
            if let Some(depth) = leaf.space.take()
                && !self.now.text.ends_with('\n')
            {
                if depth == leaf.open.len() {
                    run.push(' ');
                } else {
                    leaf.push_at(depth, Node::Text(" ".into()));
                }
                self.now.text.push(' ');
                self.now.units += 1;
                leaf.weight += 1;
                if leaf.weight > LONG {
                    leaf.push(Node::Text(std::mem::take(&mut run)));
                    let (tag, look) = (leaf.tag, leaf.look);
                    self.block(tag, look);
                }
            }
            let Some(leaf) = &mut self.leaf else { break };
            run.push(c);
            self.now.text.push(c);
            self.now.units += c.len_utf16() as u32;
            leaf.weight += c.len_utf8();
            // Text without a single space.
            if leaf.weight > 2 * LONG {
                leaf.push(Node::Text(std::mem::take(&mut run)));
                let (tag, look) = (leaf.tag, leaf.look);
                self.block(tag, look);
            }
        }
        if let Some(leaf) = &mut self.leaf
            && !run.is_empty()
        {
            leaf.push(Node::Text(run));
        }
    }

    pub fn line_break(&mut self) {
        let Some(leaf) = &mut self.leaf else { return };
        if leaf.weight > 0 {
            leaf.space = None;
            leaf.weight += 6;
            leaf.push(Node::Element { tag: "br", attrs: Vec::new(), kids: Vec::new() });
            self.now.text.push('\n');
            self.now.units += 1;
        }
    }

    pub fn picture(&mut self, name: &str, alt: &str) {
        if self.leaf.is_none() {
            self.block("p", Some("picture"));
        }
        let number = self.pictures.iter().position(|p| p == name).unwrap_or_else(|| {
            self.pictures.push(name.into());
            self.pictures.len() - 1
        });
        let Some(leaf) = &mut self.leaf else { return };
        if let Some(depth) = leaf.space.take()
            && !self.now.text.ends_with('\n')
        {
            leaf.push_at(depth, Node::Text(" ".into()));
            self.now.text.push(' ');
            self.now.units += 1;
        }
        let alt: String = alt.chars().take(500).collect();
        leaf.weight += 40 + alt.len();
        leaf.push(Node::Element { tag: "img", attrs: vec![("src", Attr::Number(number as u32)), ("alt", Attr::Text(alt))], kids: Vec::new() });
    }

    pub fn rule(&mut self) {
        self.between(Vec::new());
    }

    /// An empty line between paragraphs.
    pub fn gap(&mut self) {
        self.between(vec![("c", Attr::Name("gap"))]);
    }

    fn between(&mut self, attrs: Vec<(&'static str, Attr)>) {
        self.end_block();
        self.allow_block();
        self.put(Node::Element { tag: "hr", attrs, kids: Vec::new() }, 10);
    }

    /// Goes into the cell that is open, or begins the next one.
    pub fn open_cell(&mut self) {
        self.end_block();
        if !self.holders.iter().any(|h| matches!(h.tag, "td" | "th")) {
            self.open("td");
        }
    }

    pub fn anchor(&mut self, name: String) {
        if self.leaf.is_some() {
            self.anchors.entry(name).or_insert((self.parts.len() as u32, self.now.units));
        } else {
            self.waiting.push(name);
        }
    }

    /// A new chapter begins.
    pub fn new_part(&mut self) {
        self.end_block();
        while !self.holders.is_empty() {
            self.close_last();
        }
        self.ignored.clear();
        self.active.clear();
        self.look = None;
        self.flush(false);
    }

    fn flush(&mut self, goes_on: bool) {
        if !self.now.body.is_empty() {
            self.parts.push(std::mem::take(&mut self.now));
            self.now.goes_on = goes_on;
        }
    }

    /// Ends the part here. What is open goes on in the next one.
    fn cut(&mut self) {
        let shells: Vec<Holder> = self.holders.iter().map(|h| Holder { kids: Vec::new(), ..h.clone() }).collect();
        while !self.holders.is_empty() {
            self.close_last();
        }
        self.flush(true);
        self.holders = shells;
    }

    pub fn done(mut self) -> Done {
        self.new_part();
        let last = self.parts.last().map_or((0, 0), |p| (self.parts.len() as u32 - 1, p.units.saturating_sub(1)));
        for name in self.waiting.drain(..) {
            self.anchors.entry(name).or_insert(last);
        }
        Done { parts: self.parts, anchors: self.anchors, pictures: self.pictures, heads: self.heads }
    }
}

/// What HTML calls white space. A no-break space is a letter here.
fn blank(c: char) -> bool {
    matches!(c, ' ' | '\n' | '\t' | '\r' | '\x0c')
}

/// How many bytes at the end of `text` make up `units`.
fn units_to_bytes(text: &str, units: u32) -> usize {
    let mut left = units;
    text.chars().rev().take_while(|c| {
        let go = left > 0;
        left = left.saturating_sub(c.len_utf16() as u32);
        go
    }).map(char::len_utf8).sum()
}

impl Leaf {
    fn push(&mut self, node: Node) {
        self.push_at(self.open.len(), node);
    }

    /// Adds to the inline that is this deep, or to the block itself.
    fn push_at(&mut self, depth: usize, node: Node) {
        let kids = match depth.min(self.open.len()) {
            0 => &mut self.kids,
            n => &mut self.open[n - 1].1,
        };
        match (kids.last_mut(), node) {
            (Some(Node::Text(last)), Node::Text(more)) => last.push_str(&more),
            (_, node) => kids.push(node),
        }
    }

    fn put_inline(&mut self, inline: Inline, kids: Vec<Node>) {
        if kids.is_empty() {
            return;
        }
        self.weight += 12 + if let Inline::Link { to: Link::Web(url), .. } = &inline { url.len() } else { 0 };
        let tag = inline.tag();
        let mut attrs = Vec::new();
        if let Inline::Link { to, note } = inline {
            attrs.push(("to", Attr::Link(to)));
            if note {
                attrs.push(("n", Attr::Number(1)));
            }
        }
        self.push(Node::Element { tag, attrs, kids });
    }
}

impl Done {
    pub fn len(&self) -> usize {
        self.parts.len()
    }

    pub fn is_empty(&self) -> bool {
        self.parts.is_empty()
    }

    pub fn place(&self, name: &str) -> Option<(u32, u32)> {
        self.anchors.get(name).copied()
    }

    /// Hands out one part and forgets it. `pictures` tells which ones could be read.
    pub fn take(&mut self, at: usize, pictures: &[bool]) -> Ready {
        let part = std::mem::take(&mut self.parts[at]);
        let body: Vec<Value> = part.body.into_iter().filter_map(|n| self.json(n, pictures)).collect();
        Ready { body: Value::Array(body).to_string(), text: part.text, units: part.units, goes_on: part.goes_on }
    }

    fn json(&self, node: Node, pictures: &[bool]) -> Option<Value> {
        let (tag, mut attrs, kids) = match node {
            Node::Text(text) => return Some(Value::String(text)),
            Node::Element { tag, attrs, kids } => (tag, attrs, kids),
        };
        // The same book gives the same bytes, however the JSON library was built.
        attrs.sort_by_key(|(name, _)| *name);
        let mut out = serde_json::Map::new();
        for (name, attr) in attrs {
            let value = match attr {
                Attr::Number(n) if name == "src" && !pictures.get(n as usize).copied().unwrap_or(false) => return None,
                Attr::Number(n) => json!(n),
                Attr::Name(n) => json!(n),
                Attr::Text(t) => json!(t),
                Attr::Link(Link::Web(url)) => json!(url),
                Attr::Link(Link::Inside(name)) => match self.place(&name) {
                    Some((part, offset)) => json!([part, offset]),
                    None => continue,
                },
            };
            out.insert(name.into(), value);
        }
        let kids = kids.into_iter().filter_map(|k| self.json(k, pictures));
        Some(Value::Array([json!(tag), Value::Object(out)].into_iter().chain(kids).collect()))
    }
}

/// A web address that may be opened after a click.
pub fn web(text: &str) -> Option<Link> {
    let text = text.trim();
    let known = ["http://", "https://", "mailto:"].iter().any(|s| text.get(..s.len()).is_some_and(|t| t.eq_ignore_ascii_case(s)));
    (known && text.len() < 4096 && !text.chars().any(char::is_control)).then(|| Link::Web(text.into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts(b: Builder) -> Vec<Ready> {
        let mut done = b.done();
        (0..done.len()).map(|i| done.take(i, &[])).collect()
    }

    #[test]
    fn spaces_shrink_and_offsets_count_utf16() {
        let mut b = Builder::new();
        b.text("  Привет,\n  ");
        b.start(Inline::Em);
        b.text("мир 🦊");
        b.stop(|i| *i == Inline::Em);
        b.block("p", None);
        b.anchor("x".into());
        b.text("дальше");
        let mut done = b.done();
        assert_eq!(done.place("x"), Some((0, 15)));
        let part = done.take(0, &[]);
        assert_eq!(part.text, "Привет, мир 🦊\nдальше\n");
        assert_eq!(part.body, r#"[["p",{"o":0},"Привет, ",["em",{},"мир 🦊"]],["p",{"o":15},"дальше"]]"#);
        assert_eq!(part.units as usize, part.text.encode_utf16().count());
    }

    #[test]
    fn overlapping_inlines_and_loose_text_in_tables_are_put_right() {
        let mut b = Builder::new();
        b.start(Inline::Em);
        b.text("a");
        b.start(Inline::Strong);
        b.text("b");
        b.stop(|i| *i == Inline::Em);
        b.text("c");
        b.stop(|i| *i == Inline::Strong);
        b.open("table");
        b.text("cell");
        b.close("table");
        assert_eq!(
            parts(b)[0].body,
            r#"[["p",{"o":0},["em",{},"a",["strong",{},"b"]],["strong",{},"c"]],["table",{},["tr",{},["td",{},["p",{"o":4},"cell"]]]]]"#
        );
    }

    #[test]
    fn long_texts_are_cut_and_nothing_is_lost() {
        let mut b = Builder::new();
        b.open("ul");
        let word = "слово ".repeat(300_000);
        b.text(&word);
        b.close("ul");
        b.block("p", None);
        b.text(&"я".repeat(900_000));
        let parts = parts(b);
        assert!(parts.len() > 5);
        assert!(parts.iter().all(|p| p.body.len() < 700_000), "{:?}", parts.iter().map(|p| p.body.len()).collect::<Vec<_>>());
        assert!(!parts[0].goes_on && parts[1..].iter().all(|p| p.goes_on));
        assert_eq!(parts.iter().map(|p| p.text.matches("слово").count()).sum::<usize>(), 300_000);
        assert_eq!(parts.iter().map(|p| p.text.matches('я').count()).sum::<usize>(), 900_000);
        assert!(parts.iter().all(|p| p.units as usize == p.text.encode_utf16().count()));
    }

    #[test]
    fn deep_nesting_ends_somewhere() {
        let mut b = Builder::new();
        for _ in 0..100_000 {
            b.open("blockquote");
        }
        b.text("deep");
        for _ in 0..100_000 {
            b.close("blockquote");
        }
        b.text("flat");
        assert!(parts(b)[0].body.ends_with(r#"["p",{"o":5},"flat"]]"#));
    }

    #[test]
    fn only_web_addresses_are_links() {
        assert!(web(" HTTPS://example.org/a ").is_some());
        for bad in ["javascript:alert(1)", "file:///etc/passwd", "chrome://settings", "data:text/html,x", "http://a\nb"] {
            assert_eq!(web(bad), None, "{bad}");
        }
    }
}
