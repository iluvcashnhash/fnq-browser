//! XML as a tree, read as far as possible. Names lose their prefix, and no entity is ever loaded.

use quick_xml::{Error, Reader};
use quick_xml::escape::resolve_html5_entity;
use quick_xml::events::{BytesStart, Event};

/// Deeper elements are taken as if their children stood one level higher.
const DEEPEST: usize = 200;
const MOST: usize = 4_000_000;

#[derive(Debug, Default)]
pub struct Element {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub kids: Vec<Node>,
}

#[derive(Debug)]
pub enum Node {
    Text(String),
    Element(Element),
}

/// Returns a nameless element that holds everything.
pub fn read(text: &str) -> Element {
    let mut reader = Reader::from_str(text);
    let config = reader.config_mut();
    config.check_end_names = false;
    config.allow_unmatched_ends = true;
    config.allow_dangling_amp = true;
    let mut open = vec![Element::default()];
    // Elements beyond the deepest level, by their ends.
    let mut skipped = 0;
    let mut count = 0;
    let mut place = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(tag)) => {
                count += 1;
                if open.len() < DEEPEST { open.push(element(&tag)) } else { skipped += 1 }
            }
            Ok(Event::Empty(tag)) => {
                count += 1;
                add(&mut open, Node::Element(element(&tag)));
            }
            Ok(Event::End(end)) => {
                if skipped > 0 {
                    skipped -= 1;
                    continue;
                }
                let name = local(end.name().as_ref());
                // An end without a beginning is ignored, a missing end is added.
                let Some(at) = open.iter().rposition(|e| e.name == name).filter(|at| *at > 0) else { continue };
                while open.len() > at {
                    let Some(done) = open.pop() else { break };
                    add(&mut open, Node::Element(done));
                }
            }
            Ok(Event::Text(t)) => text_into(&mut open, &t),
            Ok(Event::CData(t)) => text_into(&mut open, &t),
            Ok(Event::GeneralRef(name)) => {
                text_into(&mut open, &entity(&name));
            }
            // A mistake in one place must not cost the rest of the book.
            Err(Error::IllFormed(_)) if reader.buffer_position() > place => {}
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
        place = reader.buffer_position();
        if count > MOST {
            break;
        }
    }
    while open.len() > 1 {
        let Some(done) = open.pop() else { break };
        add(&mut open, Node::Element(done));
    }
    open.pop().unwrap_or_default()
}

fn add(open: &mut [Element], node: Node) {
    if let Some(last) = open.last_mut() {
        last.kids.push(node);
    }
}

fn text_into(open: &mut [Element], text: &str) {
    if let Some(last) = open.last_mut() {
        match last.kids.last_mut() {
            Some(Node::Text(t)) => t.push_str(text),
            _ => last.kids.push(Node::Text(text.into())),
        }
    }
}

fn local(name: &str) -> String {
    name.rsplit(':').next().unwrap_or(name).to_owned()
}

fn entity(name: &str) -> String {
    let number = name.strip_prefix('#').and_then(|n| match n.strip_prefix(['x', 'X']) {
        Some(hex) => u32::from_str_radix(hex, 16).ok(),
        None => n.parse().ok(),
    });
    match number.and_then(char::from_u32) {
        Some(c) => c.to_string(),
        None => resolve_html5_entity(name).unwrap_or_default().to_owned(),
    }
}

fn element(tag: &BytesStart) -> Element {
    let mut attrs = Vec::new();
    for attr in tag.html_attributes().with_checks(false).flatten() {
        attrs.push((local(attr.key.as_ref()), unescape(&attr.value)));
    }
    Element { name: local(tag.name().as_ref()), attrs, kids: Vec::new() }
}

fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at + 1..];
        match rest.find(';').filter(|end| *end < 40) {
            Some(end) => {
                out.push_str(&entity(&rest[..end]));
                rest = &rest[end + 1..];
            }
            None => out.push('&'),
        }
    }
    out + rest
}

impl Element {
    pub fn attr(&self, name: &str) -> &str {
        self.attrs.iter().find(|(n, _)| n == name).map_or("", |(_, v)| v)
    }

    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.kids.iter().filter_map(|k| match k {
            Node::Element(e) => Some(e),
            Node::Text(_) => None,
        })
    }

    pub fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Element> {
        self.elements().filter(move |e| e.name == name)
    }

    pub fn child(&self, name: &str) -> Option<&Element> {
        self.elements().find(|e| e.name == name)
    }

    /// The first element of this name at any depth, this one included.
    pub fn find(&self, name: &str) -> Option<&Element> {
        if self.name == name { Some(self) } else { self.elements().find_map(|e| e.find(name)) }
    }

    pub fn text(&self) -> String {
        let mut out = String::new();
        self.text_to(&mut out);
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    pub fn raw_text(&self) -> String {
        let mut out = String::new();
        self.text_to(&mut out);
        out
    }

    fn text_to(&self, out: &mut String) {
        for kid in &self.kids {
            match kid {
                Node::Text(t) => out.push_str(t),
                Node::Element(e) => {
                    e.text_to(out);
                    out.push(' ');
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broken_files_are_read_as_far_as_possible() {
        let root = read(r#"<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b SYSTEM "file:///etc/passwd">]>
            <o:pkg a:id='1' b="x&amp;y"><t>one &nbsp;&#1071;&a;&b;<i>two</t></b><t/>three"#);
        let pkg = root.child("pkg").unwrap();
        assert_eq!((pkg.attr("id"), pkg.attr("b")), ("1", "x&y"));
        assert_eq!(pkg.child("t").unwrap().raw_text().trim(), "one \u{a0}Яtwo");
        assert_eq!(pkg.all("t").count(), 2);
        assert!(root.text().ends_with("three"));
    }

    #[test]
    fn a_bare_sign_costs_nothing_that_follows() {
        let root = read("<a><p>Tom & Jerry &amp; R&D</p><p>AT&T</p><!-- a -- b --><p>end</p></a>");
        assert_eq!(root.child("a").unwrap().all("p").map(Element::text).collect::<Vec<_>>(), ["Tom & Jerry & R&D", "AT&T", "end"]);
    }

    #[test]
    fn depth_is_limited() {
        let root = read(&format!("{}x{}<y/>", "<a>".repeat(300_000), "</a>".repeat(300_000)));
        assert_eq!(root.text(), "x");
        assert!(root.child("y").is_some());
    }
}
