//! EPUB 2 and 3.

use std::collections::HashMap;

use crate::css::Css;
use crate::html;
use crate::open::{Flow, Meta, Toc};
use crate::tree::{Builder, Link, web};
use crate::xml::{self, Element};
use crate::zipped::{PICTURE, Zipped, join};
use crate::{Error, Result};

/// The ways to hide fonts that are not a protection of the text.
const FONTS: [&str; 2] = ["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"];
const CHAPTERS: usize = 5_000;

struct Entry {
    path: String,
    kind: String,
    properties: String,
}

pub fn read(zip: Zipped) -> Result<Flow> {
    if protected(&zip) {
        return Err(Error::Protected);
    }
    let container = zip.text("META-INF/container.xml").map(|t| xml::read(&t)).unwrap_or_default();
    let package_path = container
        .find("rootfile")
        .map(|r| r.attr("full-path").trim_start_matches('/').to_owned())
        .filter(|p| zip.has(p))
        .or_else(|| zip.names().iter().find(|n| n.to_lowercase().ends_with(".opf")).cloned())
        .ok_or(Error::Broken)?;
    let package = xml::read(&zip.text(&package_path)?);
    let manifest: HashMap<&str, Entry> = package.find("manifest").into_iter().flat_map(|m| m.all("item")).map(|i| {
        (i.attr("id"), Entry { path: join(&package_path, i.attr("href")), kind: i.attr("media-type").into(), properties: i.attr("properties").into() })
    }).collect();
    let spine = package.find("spine");
    let mut files: Vec<String> = spine.into_iter().flat_map(|s| s.all("itemref")).filter_map(|r| manifest.get(r.attr("idref"))).map(|e| e.path.clone()).filter(|p| zip.has(p)).collect();
    if files.is_empty() {
        files = zip.names().iter().filter(|n| [".xhtml", ".html", ".htm"].iter().any(|e| n.to_lowercase().ends_with(e))).cloned().collect();
        files.sort();
    }
    files.truncate(CHAPTERS);

    let mut css = Css::default();
    for entry in manifest.values().filter(|e| e.kind == "text/css") {
        css.add(&zip.text(&entry.path).unwrap_or_default());
    }
    let mut b = Builder::new();
    for file in &files {
        b.new_part();
        let Ok(text) = zip.text(file) else { continue };
        let link = |href: &str| inside(file, href);
        let picture = |src: &str| {
            let path = join(file, src);
            zip.has(&path).then_some(path)
        };
        html::read(&text, &mut b, &html::Context { css: &css, file: &file.to_lowercase(), link: &link, picture: &picture });
    }

    let nav = manifest.values().find(|e| e.properties.split_whitespace().any(|p| p == "nav")).map(|e| e.path.clone());
    let mut toc = nav.and_then(|path| Some(nav_toc(&xml::read(&zip.text(&path).ok()?), &path))).unwrap_or_default();
    if toc.is_empty() {
        let ncx = spine.and_then(|s| manifest.get(s.attr("toc"))).or_else(|| manifest.values().find(|e| e.kind == "application/x-dtbncx+xml"));
        if let Some((path, text)) = ncx.and_then(|e| Some((&e.path, zip.text(&e.path).ok()?))) {
            xml::read(&text).find("navMap").into_iter().for_each(|m| ncx_toc(m, path, 0, &mut toc));
        }
    }
    let metadata = package.find("metadata");
    let field = |name: &str| metadata.and_then(|m| m.find(name)).map(Element::text).unwrap_or_default();
    let authors: Vec<String> = metadata.into_iter().flat_map(|m| m.all("creator")).map(Element::text).filter(|a| !a.is_empty()).take(4).collect();
    let cover = cover(&zip, &package, &manifest, &files);
    Ok(Flow {
        meta: Meta { title: field("title"), author: authors.join(", "), lang: field("language") },
        cover,
        done: b.done(),
        toc,
        load: Box::new(move |path| zip.get(path, PICTURE).ok()),
    })
}

fn inside(file: &str, href: &str) -> Option<Link> {
    if let Some(link) = web(href) {
        return Some(link);
    }
    let (path, id) = href.split_once('#').unwrap_or((href, ""));
    if path.contains(':') {
        return None;
    }
    let path = if path.is_empty() { file.to_lowercase() } else { join(file, path).to_lowercase() };
    let id = percent_encoding::percent_decode_str(id).decode_utf8_lossy();
    Some(Link::Inside(if id.is_empty() { path } else { format!("{path}#{id}") }))
}

fn protected(zip: &Zipped) -> bool {
    if ["META-INF/rights.xml", "META-INF/sinf.xml", "META-INF/license.lcpl"].iter().any(|n| zip.has(n)) {
        return true;
    }
    let Ok(text) = zip.text("META-INF/encryption.xml") else { return false };
    fn any(e: &Element) -> bool {
        e.elements().any(|e| (e.name == "EncryptionMethod" && !FONTS.contains(&e.attr("Algorithm")) && !e.attr("Algorithm").contains("aes128-cbc-key")) || any(e))
    }
    let root = xml::read(&text);
    // The key itself is encrypted too, which says nothing about the content.
    root.find("encryption").is_some_and(|e| e.all("EncryptedData").any(any))
}

fn nav_toc(root: &Element, path: &str) -> Vec<Toc> {
    fn navs<'a>(e: &'a Element, out: &mut Vec<&'a Element>) {
        for kid in e.elements() {
            if kid.name == "nav" { out.push(kid) } else { navs(kid, out) }
        }
    }
    fn list(e: &Element, path: &str, level: u8, out: &mut Vec<Toc>) {
        for item in e.all("ol").flat_map(|ol| ol.all("li")) {
            if let Some(a) = item.child("a").or_else(|| item.child("span")) {
                let to = inside(path, a.attr("href")).filter(|_| !a.attr("href").is_empty());
                out.push(Toc { title: a.text(), level, to: to.and_then(anchor) });
            }
            list(item, path, level.saturating_add(1), out);
        }
    }
    let mut found = Vec::new();
    navs(root, &mut found);
    let mut toc = Vec::new();
    if let Some(nav) = found.iter().find(|n| n.attr("type") == "toc").or(found.first()) {
        list(nav, path, 0, &mut toc);
    }
    toc
}

fn ncx_toc(e: &Element, path: &str, level: u8, out: &mut Vec<Toc>) {
    for point in e.all("navPoint") {
        let title = point.child("navLabel").map(Element::text).unwrap_or_default();
        let to = point.child("content").and_then(|c| inside(path, c.attr("src"))).and_then(anchor);
        out.push(Toc { title, level, to });
        ncx_toc(point, path, level.saturating_add(1), out);
    }
}

fn anchor(link: Link) -> Option<String> {
    match link {
        Link::Inside(name) => Some(name),
        Link::Web(_) => None,
    }
}

fn cover(zip: &Zipped, package: &Element, manifest: &HashMap<&str, Entry>, files: &[String]) -> Option<Vec<u8>> {
    let named = package.find("metadata")?.all("meta").find(|m| m.attr("name") == "cover").map(|m| m.attr("content"));
    let listed = manifest.values().find(|e| e.properties.split_whitespace().any(|p| p == "cover-image"))
        .or_else(|| manifest.get(named?))
        .filter(|e| e.kind.starts_with("image/"));
    if let Some(bytes) = listed.and_then(|e| zip.get(&e.path, PICTURE).ok()) {
        return Some(bytes);
    }
    // Otherwise the picture on the first page, if it holds hardly any text.
    let file = files.first()?;
    let page = xml::read(&zip.text(file).ok()?);
    let picture = page.find("image").or_else(|| page.find("img"))?;
    let src = if picture.name == "img" { picture.attr("src") } else { picture.attr("href") };
    (page.find("body")?.text().len() < 200).then(|| zip.get(&join(file, src), PICTURE).ok()).flatten()
}
