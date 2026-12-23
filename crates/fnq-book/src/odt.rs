//! Texts of LibreOffice and OpenOffice.

use std::collections::HashMap;

use crate::Result;
use crate::open::{Flow, Meta};
use crate::tree::{Builder, Inline, Link, web};
use crate::xml::{self, Element, Node};
use crate::zipped::{PICTURE, Zipped, join};
use crate::Error;

const MARKS: [Inline; 6] = [Inline::Strong, Inline::Em, Inline::Under, Inline::Strike, Inline::Sup, Inline::Sub];

struct Reader<'a> {
    b: Builder,
    styles: HashMap<&'a str, &'a Element>,
    lists: HashMap<&'a str, &'a Element>,
    notes: Vec<&'a Element>,
    zip: &'a Zipped,
}

pub fn read(zip: Zipped) -> Result<Flow> {
    // Content that is locked with a password is listed here.
    if zip.text("META-INF/manifest.xml").is_ok_and(|m| m.contains("encryption-data")) {
        return Err(Error::Password);
    }
    let content = xml::read(&zip.text("content.xml")?);
    let common = zip.text("styles.xml").map(|t| xml::read(&t)).unwrap_or_default();
    let meta = zip.text("meta.xml").map(|t| xml::read(&t)).unwrap_or_default();
    let groups = || [common.find("styles"), common.find("automatic-styles"), content.find("automatic-styles")].into_iter().flatten();
    let mut r = Reader {
        b: Builder::new(),
        styles: groups().flat_map(|g| g.all("style")).map(|s| (s.attr("name"), s)).collect(),
        lists: groups().flat_map(|g| g.all("list-style")).map(|s| (s.attr("name"), s)).collect(),
        notes: Vec::new(),
        zip: &zip,
    };
    r.b.split_at = 2;
    if let Some(text) = content.find("body").and_then(|b| b.child("text")) {
        r.blocks(text, 0, "");
    }
    for (at, note) in std::mem::take(&mut r.notes).into_iter().enumerate() {
        r.b.open("aside");
        r.b.anchor(format!("#note-{at}"));
        r.b.block("p", None);
        r.b.text(&format!("{}. ", at + 1));
        for (i, p) in note.child("note-body").into_iter().flat_map(Element::elements).enumerate() {
            if i > 0 {
                r.b.line_break();
            }
            r.inlines(p);
        }
        r.b.close("aside");
    }
    let b = std::mem::take(&mut r.b);
    drop(r);
    let field = |name: &str| meta.find(name).map(Element::text).unwrap_or_default();
    let author = [field("initial-creator"), field("creator")].into_iter().find(|a| !a.is_empty()).unwrap_or_default();
    let mut flow = Flow::simple(Meta { title: field("title"), author, lang: field("language") }, b);
    flow.load = Box::new(move |name| zip.get(name, PICTURE).ok());
    Ok(flow)
}

impl<'a> Reader<'a> {
    /// What the style and the styles that it builds on say about one property.
    fn property(&self, style: &str, name: &str) -> Option<&'a str> {
        let mut style = *self.styles.get(style)?;
        for _ in 0..20 {
            let found = style.elements().filter(|e| e.name.ends_with("-properties")).map(|e| e.attr(name)).find(|v| !v.is_empty());
            if found.is_some() {
                return found;
            }
            style = self.styles.get(style.attr("parent-style-name"))?;
        }
        None
    }

    fn marks(&self, style: &str) -> [bool; 6] {
        let has = |name: &str, what: &[&str]| self.property(style, name).is_some_and(|v| what.contains(&v));
        let line = |name: &str| self.property(style, name).is_some_and(|v| v != "none");
        let raised = self.property(style, "text-position").unwrap_or("");
        [
            has("font-weight", &["bold", "600", "700", "800", "900"]),
            has("font-style", &["italic", "oblique"]),
            line("text-underline-style"),
            line("text-line-through-style"),
            raised.starts_with("super"),
            raised.starts_with("sub"),
        ]
    }

    fn blocks(&mut self, e: &'a Element, level: usize, list: &'a str) {
        for kid in e.elements() {
            match kid.name.as_str() {
                "h" => {
                    let level = kid.attr("outline-level").parse::<usize>().unwrap_or(1).clamp(1, 6);
                    self.paragraph(kid, ["h1", "h2", "h3", "h4", "h5", "h6"][level - 1]);
                }
                "p" => self.paragraph(kid, if self.styles.get(kid.attr("style-name")).is_some_and(|s| s.attr("parent-style-name") == "Title") || kid.attr("style-name") == "Title" { "h1" } else { "p" }),
                "list" => {
                    let name = if kid.attr("style-name").is_empty() { list } else { kid.attr("style-name") };
                    let wanted = (level + 1).to_string();
                    let numbered = self.lists.get(name).is_some_and(|l| l.all("list-level-style-number").any(|s| s.attr("level") == wanted));
                    let tag = if numbered { "ol" } else { "ul" };
                    self.b.open(tag);
                    for item in kid.elements() {
                        self.b.open("li");
                        self.blocks(item, level + 1, name);
                        self.b.close("li");
                    }
                    self.b.close(tag);
                }
                "table" => {
                    self.b.open("table");
                    self.rows(kid);
                    self.b.close("table");
                }
                "section" | "index-body" | "text-box" | "frame" => self.blocks(kid, level, list),
                "bookmark" | "bookmark-start" => self.b.anchor(format!("#{}", kid.attr("name"))),
                _ => {}
            }
        }
    }

    fn rows(&mut self, e: &'a Element) {
        for kid in e.elements() {
            match kid.name.as_str() {
                "table-row" => {
                    self.b.open("tr");
                    for cell in kid.all("table-cell") {
                        let span = |n| cell.attr(n).parse().unwrap_or(1);
                        self.b.open_sized("td", span("number-columns-spanned"), span("number-rows-spanned"));
                        self.blocks(cell, 0, "");
                        self.b.close("td");
                    }
                    self.b.close("tr");
                }
                "table-rows" | "table-header-rows" | "table-row-group" => self.rows(kid),
                _ => {}
            }
        }
    }

    fn paragraph(&mut self, e: &'a Element, tag: &'static str) {
        let style = e.attr("style-name");
        let look = match self.property(style, "text-align") {
            Some("center") => Some("center"),
            Some("end" | "right") => Some("right"),
            _ => None,
        };
        self.b.block(tag, look);
        let mut marks = self.marks(style);
        marks[0] &= tag == "p";
        self.marked(marks, |r| r.inlines(e));
        self.b.end_block();
    }

    fn marked(&mut self, marks: [bool; 6], content: impl FnOnce(&mut Self)) {
        let on = || MARKS.iter().zip(marks).filter(|(_, on)| *on).map(|(m, _)| m);
        on().for_each(|m| self.b.start(m.clone()));
        content(self);
        on().collect::<Vec<_>>().into_iter().rev().for_each(|m| self.b.stop(|i| i == m));
    }

    fn inlines(&mut self, e: &'a Element) {
        for kid in &e.kids {
            let kid = match kid {
                Node::Text(text) => {
                    self.b.text(text);
                    continue;
                }
                Node::Element(kid) => kid,
            };
            match kid.name.as_str() {
                "span" => self.marked(self.marks(kid.attr("style-name")), |r| r.inlines(kid)),
                "a" => {
                    let href = kid.attr("href");
                    let to = web(href).or_else(|| Some(Link::Inside(format!("#{}", href.strip_prefix('#')?.trim_end_matches("|outline")))));
                    let Some(to) = to else {
                        self.inlines(kid);
                        continue;
                    };
                    self.b.start(Inline::Link { to, note: false });
                    self.inlines(kid);
                    self.b.stop(|i| matches!(i, Inline::Link { .. }));
                }
                "s" | "tab" => self.b.text(" "),
                "line-break" => self.b.line_break(),
                "frame" | "g" => {
                    let path = kid.find("image").map(|i| join("content.xml", i.attr("href")));
                    if let Some(path) = path.filter(|p| self.zip.has(p)) {
                        let alt = kid.child("desc").or(kid.child("title")).map(Element::text).unwrap_or_default();
                        self.b.picture(&path, &alt);
                    }
                }
                "note" => {
                    self.b.start(Inline::Link { to: Link::Inside(format!("#note-{}", self.notes.len())), note: true });
                    self.notes.push(kid);
                    let number = self.notes.len().to_string();
                    self.b.text(&number);
                    self.b.stop(|i| matches!(i, Inline::Link { .. }));
                }
                "bookmark" | "bookmark-start" => self.b.anchor(format!("#{}", kid.attr("name"))),
                "annotation" | "tracked-changes" => {}
                _ => self.inlines(kid),
            }
        }
    }
}
