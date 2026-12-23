//! FictionBook 2.

use std::collections::HashMap;

use crate::open::{Flow, Meta};
use crate::tree::{Builder, Inline, Link, web};
use crate::xml::{self, Element, Node};

pub fn read(text: &str) -> Flow {
    let root = xml::read(text);
    let info = root.find("title-info");
    let field = |name: &str| info.and_then(|i| i.child(name)).map(Element::text).unwrap_or_default();
    let authors: Vec<String> = info.into_iter().flat_map(|i| i.all("author")).map(|a| {
        let parts = ["first-name", "middle-name", "last-name"].map(|n| a.child(n).map(Element::text).unwrap_or_default());
        let name = parts.iter().filter(|p| !p.is_empty()).cloned().collect::<Vec<_>>().join(" ");
        if name.is_empty() { a.child("nickname").map(Element::text).unwrap_or_default() } else { name }
    }).filter(|a| !a.is_empty()).take(4).collect();

    let pictures: HashMap<String, Vec<u8>> = root.find("FictionBook").unwrap_or(&root).all("binary").map(|b| (b.attr("id").into(), crate::images::base64(&b.raw_text()))).collect();
    let cover = info.and_then(|i| i.child("coverpage")).and_then(|c| c.find("image")).and_then(|i| pictures.get(i.attr("href").trim_start_matches('#')).cloned());

    let mut b = Builder::new();
    for body in root.find("FictionBook").unwrap_or(&root).all("body") {
        b.new_part();
        let notes = matches!(body.attr("name"), "notes" | "comments" | "footnotes");
        blocks(body, 0, notes, &mut b);
    }
    let meta = Meta { title: field("book-title"), author: authors.join(", "), lang: field("lang") };
    Flow { meta, cover, toc: Vec::new(), done: b.done(), load: Box::new(move |name| pictures.get(name).cloned()) }
}

fn blocks(e: &Element, depth: u8, notes: bool, b: &mut Builder) {
    for kid in e.elements() {
        if !kid.attr("id").is_empty() {
            b.anchor(format!("#{}", kid.attr("id")));
        }
        match kid.name.as_str() {
            "section" => {
                // Chapters of a book, and chapters of its volumes.
                if !notes && (depth == 0 || (depth == 1 && e.all("section").count() > 1)) {
                    b.new_part();
                    if !kid.attr("id").is_empty() {
                        b.anchor(format!("#{}", kid.attr("id")));
                    }
                }
                // Each note stands apart, so that the voice can leave it out.
                let note = notes && depth == 0;
                if note {
                    b.open("aside");
                }
                blocks(kid, depth.saturating_add(1), notes, b);
                if note {
                    b.close("aside");
                }
            }
            "title" => {
                let tag = match depth {
                    _ if notes && depth > 0 => "p",
                    0 => "h1",
                    1 => "h2",
                    2 => "h3",
                    3 => "h4",
                    _ => "h5",
                };
                b.block(tag, None);
                let strong = tag == "p";
                if strong {
                    b.start(Inline::Strong);
                }
                for (i, line) in kid.all("p").enumerate() {
                    if i > 0 {
                        b.line_break();
                    }
                    inlines(line, b);
                }
                if strong {
                    b.stop(|i| *i == Inline::Strong);
                }
                b.end_block();
            }
            "subtitle" => paragraph(kid, "p", Some("subtitle"), b),
            "p" => paragraph(kid, "p", None, b),
            "text-author" => paragraph(kid, "p", Some("right"), b),
            "date" => paragraph(kid, "p", Some("right"), b),
            "epigraph" | "annotation" => {
                let before = b.look.replace("epigraph");
                blocks(kid, depth, true, b);
                b.end_block();
                b.look = before;
            }
            "cite" => {
                b.open("blockquote");
                blocks(kid, depth, true, b);
                b.close("blockquote");
            }
            "poem" => blocks(kid, depth.max(4), true, b),
            "stanza" => {
                b.block("p", Some("poem"));
                for (i, line) in kid.all("v").enumerate() {
                    if i > 0 {
                        b.line_break();
                    }
                    inlines(line, b);
                }
                b.end_block();
            }
            "v" => paragraph(kid, "p", Some("poem"), b),
            "empty-line" => b.gap(),
            "image" => {
                b.block("p", Some("picture"));
                b.picture(kid.attr("href").trim_start_matches('#'), kid.attr("alt"));
                b.end_block();
            }
            "table" => {
                b.open("table");
                for row in kid.all("tr") {
                    b.open("tr");
                    for cell in row.elements() {
                        let tag = if cell.name == "th" { "th" } else { "td" };
                        b.open_sized(tag, cell.attr("colspan").parse().unwrap_or(1), cell.attr("rowspan").parse().unwrap_or(1));
                        inlines(cell, b);
                        b.close(tag);
                    }
                    b.close("tr");
                }
                b.close("table");
            }
            _ => blocks(kid, depth, notes, b),
        }
    }
}

fn paragraph(e: &Element, tag: &'static str, look: Option<&'static str>, b: &mut Builder) {
    b.block(tag, look);
    inlines(e, b);
    b.end_block();
}

fn inlines(e: &Element, b: &mut Builder) {
    for kid in &e.kids {
        let kid = match kid {
            Node::Text(text) => {
                b.text(text);
                continue;
            }
            Node::Element(kid) => kid,
        };
        let inline = match kid.name.as_str() {
            "emphasis" => Inline::Em,
            "strong" => Inline::Strong,
            "strikethrough" => Inline::Strike,
            "sub" => Inline::Sub,
            "sup" => Inline::Sup,
            "code" => Inline::Code,
            "a" => {
                let href = kid.attr("href");
                let to = match href.strip_prefix('#') {
                    Some(id) => Some(Link::Inside(format!("#{id}"))),
                    None => web(href),
                };
                match to {
                    Some(to) => Inline::Link { to, note: kid.attr("type") == "note" },
                    None => {
                        inlines(kid, b);
                        continue;
                    }
                }
            }
            "image" => {
                b.picture(kid.attr("href").trim_start_matches('#'), kid.attr("alt"));
                continue;
            }
            _ => {
                inlines(kid, b);
                continue;
            }
        };
        b.start(inline.clone());
        inlines(kid, b);
        b.stop(|i| *i == inline);
    }
}
