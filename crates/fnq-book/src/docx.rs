//! Word files of the newer kind.

use std::collections::HashMap;

use crate::open::{Flow, Meta};
use crate::tree::{Builder, Inline, Link, web};
use crate::xml::{self, Element, Node};
use crate::zipped::{PICTURE, Zipped, join};
use crate::Result;

const FILE: &str = "word/document.xml";

#[derive(Clone, Copy, Default)]
struct Style {
    level: Option<u8>,
    marks: [Option<bool>; 6],
    align: Option<&'static str>,
}

const MARKS: [Inline; 6] = [Inline::Strong, Inline::Em, Inline::Under, Inline::Strike, Inline::Sup, Inline::Sub];

struct Reader<'a> {
    b: Builder,
    styles: HashMap<&'a str, &'a Element>,
    /// Whether the items of a list are numbered, by list and level.
    numbered: HashMap<(String, String), bool>,
    links: HashMap<String, (String, bool)>,
    zip: &'a Zipped,
    lists: Vec<&'static str>,
    notes: Vec<(String, String)>,
}

pub fn read(zip: Zipped) -> Result<Flow> {
    let document = xml::read(&zip.text(FILE)?);
    let file = |name: &str| zip.text(name).map(|t| xml::read(&t)).unwrap_or_default();
    let (styles, numbers, relations, core) = (file("word/styles.xml"), file("word/numbering.xml"), file("word/_rels/document.xml.rels"), file("docProps/core.xml"));
    let abstracts: HashMap<&str, &Element> = numbers.find("numbering").into_iter().flat_map(|n| n.all("abstractNum")).map(|a| (a.attr("abstractNumId"), a)).collect();
    let mut numbered = HashMap::new();
    for num in numbers.find("numbering").into_iter().flat_map(|n| n.all("num")) {
        let list = num.child("abstractNumId").and_then(|a| abstracts.get(a.attr("val")));
        for level in list.into_iter().flat_map(|l| l.all("lvl")) {
            let bullet = level.child("numFmt").is_none_or(|f| matches!(f.attr("val"), "bullet" | "none"));
            numbered.insert((num.attr("numId").to_owned(), level.attr("ilvl").to_owned()), !bullet);
        }
    }
    let links = relations.find("Relationships").into_iter().flat_map(|r| r.all("Relationship"));
    let mut r = Reader {
        b: Builder::new(),
        styles: styles.find("styles").into_iter().flat_map(|s| s.all("style")).map(|s| (s.attr("styleId"), s)).collect(),
        numbered,
        links: links.map(|l| (l.attr("Id").into(), (l.attr("Target").into(), l.attr("TargetMode") == "External"))).collect(),
        zip: &zip,
        lists: Vec::new(),
        notes: Vec::new(),
    };
    r.b.split_at = 2;
    if let Some(body) = document.find("body") {
        r.blocks(body);
    }
    r.end_lists();
    for (kind, name) in [("footnote", "word/footnotes.xml"), ("endnote", "word/endnotes.xml")] {
        if r.notes.iter().any(|(k, _)| k == kind) {
            r.asides(kind, &file(name));
        }
    }
    let b = std::mem::take(&mut r.b);
    drop(r);
    let field = |name: &str| core.find(name).map(Element::text).unwrap_or_default();
    let meta = Meta { title: field("title"), author: field("creator"), lang: field("language") };
    let mut flow = Flow::simple(meta, b);
    flow.load = Box::new(move |name| zip.get(name, PICTURE).ok());
    Ok(flow)
}

fn on(e: Option<&Element>) -> Option<bool> {
    e.map(|e| !matches!(e.attr("val"), "0" | "false" | "none" | "off"))
}

impl<'a> Reader<'a> {
    fn style(&self, id: &str, depth: u8) -> Style {
        let Some(style) = self.styles.get(id) else { return Style::default() };
        let mut out = match style.child("basedOn") {
            Some(base) if depth < 20 => self.style(base.attr("val"), depth + 1),
            _ => Style::default(),
        };
        let name = style.child("name").map(|n| n.attr("val").to_lowercase()).unwrap_or_default();
        if name == "title" {
            out.level = Some(0);
        } else if let Some(level) = name.strip_prefix("heading ").and_then(|n| n.parse::<u8>().ok()) {
            out.level = Some(level.clamp(1, 6) - 1);
        }
        properties(style.child("pPr"), &mut out);
        marks(style.child("rPr"), &mut out);
        out
    }

    fn blocks(&mut self, e: &Element) {
        for kid in e.elements() {
            match kid.name.as_str() {
                "p" => self.paragraph(kid),
                "tbl" => {
                    self.end_lists();
                    self.b.open("table");
                    for row in kid.all("tr") {
                        self.b.open("tr");
                        for cell in row.all("tc") {
                            let span = cell.child("tcPr").and_then(|p| p.child("gridSpan")).and_then(|s| s.attr("val").parse().ok()).unwrap_or(1);
                            self.b.open_sized("td", span, 1);
                            let outside = std::mem::take(&mut self.lists);
                            self.blocks(cell);
                            self.end_lists();
                            self.lists = outside;
                            self.b.close("td");
                        }
                        self.b.close("tr");
                    }
                    self.b.close("table");
                }
                "sdt" => {
                    // The contents that Word itself made would only repeat the headings.
                    let made = kid.child("sdtPr").and_then(|p| p.find("docPartGallery")).is_some_and(|g| g.attr("val").contains("Contents"));
                    if !made && let Some(content) = kid.child("sdtContent") {
                        self.blocks(content);
                    }
                }
                "sdtContent" | "ins" | "moveTo" | "customXml" | "smartTag" => self.blocks(kid),
                "bookmarkStart" => self.b.anchor(format!("#{}", kid.attr("name"))),
                _ => {}
            }
        }
    }

    fn paragraph(&mut self, p: &Element) {
        let own = p.child("pPr");
        let named = own.and_then(|o| o.child("pStyle")).map(|s| s.attr("val")).unwrap_or("Normal");
        let mut style = self.style(named, 0);
        properties(own, &mut style);
        let number = own.and_then(|o| o.child("numPr")).or_else(|| self.styles.get(named)?.child("pPr")?.child("numPr"));
        let list = number.filter(|_| style.level.is_none()).map(|n| {
            let value = |name| n.child(name).map_or("0", |v| v.attr("val")).to_owned();
            (value("numId"), value("ilvl"))
        });
        match list {
            Some((id, level)) if id != "0" => {
                let kind = if self.numbered.get(&(id, level.clone())).copied().unwrap_or(false) { "ol" } else { "ul" };
                item(&mut self.b, &mut self.lists, level.parse().unwrap_or(0), kind);
            }
            _ => self.end_lists(),
        }
        let tag = style.level.map_or("p", |l| ["h1", "h2", "h3", "h4", "h5", "h6"][usize::from(l.min(5))]);
        self.b.block(tag, style.align);
        if style.level.is_some() {
            style.marks[0] = None;
        }
        self.runs(p, &style);
        self.b.end_block();
        let mut found = Vec::new();
        boxes(p, &mut found);
        for text in found {
            self.blocks(text);
        }
    }

    fn end_lists(&mut self) {
        for kind in self.lists.drain(..).rev() {
            self.b.close(kind);
        }
    }

    fn runs(&mut self, e: &Element, style: &Style) {
        for kid in e.elements() {
            match kid.name.as_str() {
                "r" => self.run(kid, style),
                "hyperlink" => {
                    let outside = self.links.get(kid.attr("id")).and_then(|(to, _)| web(to));
                    let to = outside.or_else(|| (!kid.attr("anchor").is_empty()).then(|| Link::Inside(format!("#{}", kid.attr("anchor")))));
                    let Some(to) = to else {
                        self.runs(kid, style);
                        continue;
                    };
                    self.b.start(Inline::Link { to, note: false });
                    self.runs(kid, style);
                    self.b.stop(|i| matches!(i, Inline::Link { .. }));
                }
                "ins" | "moveTo" | "smartTag" | "sdt" | "sdtContent" | "fldSimple" | "customXml" => self.runs(kid, style),
                "bookmarkStart" => self.b.anchor(format!("#{}", kid.attr("name"))),
                _ => {}
            }
        }
    }

    fn run(&mut self, run: &Element, style: &Style) {
        let mut look = *style;
        if let Some(own) = run.child("rPr") {
            if let Some(named) = own.child("rStyle") {
                let named = self.style(named.attr("val"), 0);
                look.marks.iter_mut().zip(named.marks).for_each(|(m, n)| *m = n.or(*m));
            }
            marks(Some(own), &mut look);
        }
        let active: Vec<&Inline> = MARKS.iter().zip(look.marks).filter(|(_, on)| *on == Some(true)).map(|(m, _)| m).collect();
        for mark in &active {
            self.b.start((*mark).clone());
        }
        self.content(run);
        for mark in active.iter().rev() {
            self.b.stop(|i| i == *mark);
        }
    }

    fn content(&mut self, e: &Element) {
        for kid in e.elements() {
            match kid.name.as_str() {
                "t" => {
                    for node in &kid.kids {
                        if let Node::Text(text) = node {
                            self.b.text(text);
                        }
                    }
                }
                "tab" => self.b.text(" "),
                "br" | "cr" => self.b.line_break(),
                "noBreakHyphen" => self.b.text("\u{2011}"),
                "footnoteReference" | "endnoteReference" => {
                    let kind = kid.name.trim_end_matches("Reference").to_owned();
                    self.notes.push((kind.clone(), kid.attr("id").into()));
                    let number = self.notes.len().to_string();
                    self.b.start(Inline::Link { to: Link::Inside(format!("#{kind}-{}", kid.attr("id"))), note: true });
                    self.b.text(&number);
                    self.b.stop(|i| matches!(i, Inline::Link { .. }));
                }
                "drawing" | "pict" | "object" => {
                    let id = kid.find("blip").map(|b| b.attr("embed")).or_else(|| kid.find("imagedata").map(|i| i.attr("id")));
                    if let Some((target, false)) = id.and_then(|id| self.links.get(id)) {
                        let path = join(FILE, target);
                        if self.zip.has(&path) {
                            let alt = kid.find("docPr").map(|d| d.attr("descr")).unwrap_or_default();
                            self.b.picture(&path, alt);
                        }
                    }
                }
                // The same thing once more, for older programs.
                "AlternateContent" => {
                    if let Some(choice) = kid.child("Choice") {
                        self.content(choice);
                    }
                }
                _ => {}
            }
        }
    }

    fn asides(&mut self, kind: &str, root: &Element) {
        let notes = std::mem::take(&mut self.notes);
        for (at, (k, id)) in notes.iter().enumerate() {
            let note = root.elements().flat_map(|e| e.all(kind)).find(|n| k == kind && n.attr("id") == id);
            if let Some(note) = note {
                self.b.open("aside");
                self.b.anchor(format!("#{kind}-{id}"));
                self.b.block("p", None);
                self.b.text(&format!("{}. ", at + 1));
                for (i, p) in note.all("p").enumerate() {
                    if i > 0 {
                        self.b.line_break();
                    }
                    self.runs(p, &Style::default());
                }
                self.b.close("aside");
            }
        }
        self.notes = notes;
    }
}

/// Text in frames that stand beside a paragraph.
fn boxes<'a>(e: &'a Element, found: &mut Vec<&'a Element>) {
    for kid in e.elements() {
        match kid.name.as_str() {
            "txbxContent" => found.push(kid),
            // The same thing once more, for older programs.
            "Fallback" => {}
            _ => boxes(kid, found),
        }
    }
}

/// Begins the next item, and the lists that it lies in.
pub fn item(b: &mut Builder, lists: &mut Vec<&'static str>, level: usize, kind: &'static str) {
    let level = level.min(8);
    while lists.len() > level + 1 || (lists.len() == level + 1 && lists.last() != Some(&kind)) {
        if let Some(last) = lists.pop() {
            b.close(last);
        }
    }
    if lists.len() == level + 1 {
        b.close("li");
    }
    while lists.len() < level + 1 {
        b.open(kind);
        lists.push(kind);
    }
    b.open("li");
}

fn properties(p: Option<&Element>, style: &mut Style) {
    let Some(p) = p else { return };
    if let Some(level) = p.child("outlineLvl").and_then(|l| l.attr("val").parse::<u8>().ok()) {
        style.level = (level < 9).then_some(level);
    }
    if let Some(align) = p.child("jc") {
        style.align = match align.attr("val") {
            "center" => Some("center"),
            "right" | "end" => Some("right"),
            _ => None,
        };
    }
}

fn marks(p: Option<&Element>, style: &mut Style) {
    let Some(p) = p else { return };
    let raised = p.child("vertAlign").map(|v| v.attr("val"));
    let own = [on(p.child("b")), on(p.child("i")), on(p.child("u")), on(p.child("strike")), raised.map(|r| r == "superscript"), raised.map(|r| r == "subscript")];
    style.marks.iter_mut().zip(own).for_each(|(m, o)| *m = o.or(*m));
}
