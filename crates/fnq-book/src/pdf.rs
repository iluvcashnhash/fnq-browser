//! PDF: the text with its places, links, contents, and pictures of pages.

use std::collections::{HashMap, HashSet};

use hayro::hayro_interpret::font::{Glyph, GlyphRun};
use hayro::hayro_interpret::hayro_cmap::BfString;
use hayro::hayro_interpret::util::TransformExt;
use hayro::hayro_interpret::{BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache, InterpreterSettings, SoftMask, interpret_page};
use hayro::hayro_syntax::object::{Array, Dict, Name, ObjRef, Object, ObjectIdentifier, Rect as PdfRect, String as PdfString};
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::kurbo::{Affine, BezPath, Point, Rect, Vec2};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings, render};
use image::{DynamicImage, RgbaImage};

use crate::open::{Meta, PageLink, PageText, PageTo, Paged, Span};
use crate::tree::{Link, web};
use crate::{Error, Result};

const PAGES: usize = 20_000;
/// A page with more letters is a trap or a table that nobody reads.
const LETTERS: usize = 400_000;

pub struct Document {
    pdf: Pdf,
    places: HashMap<ObjectIdentifier, u32>,
    names: HashMap<Vec<u8>, u32>,
}

pub fn open(bytes: Vec<u8>) -> Result<Document> {
    let pdf = Pdf::new(bytes).map_err(|e| match e {
        LoadPdfError::Decryption(DecryptionError::PasswordProtected) => Error::Password,
        LoadPdfError::Decryption(_) => Error::Protected,
        LoadPdfError::Invalid => Error::Broken,
    })?;
    match pdf.pages().len() {
        0 => return Err(Error::Empty),
        n if n > PAGES => return Err(Error::Large),
        _ => {}
    }
    let places = pdf.pages().iter().enumerate().filter_map(|(i, p)| Some((p.raw().obj_id()?, i as u32))).collect();
    let mut doc = Document { pdf, places, names: HashMap::new() };
    doc.names = doc.named();
    Ok(doc)
}

/// Texts outside of pages are UTF-16, UTF-8 or nearly Latin-1.
fn words(bytes: &[u8]) -> String {
    let text = match bytes {
        [0xfe, 0xff, rest @ ..] => encoding_rs::UTF_16BE.decode_without_bom_handling(rest).0.into_owned(),
        [0xff, 0xfe, rest @ ..] => encoding_rs::UTF_16LE.decode_without_bom_handling(rest).0.into_owned(),
        [0xef, 0xbb, 0xbf, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        // Many programs write other code pages here, against the rules.
        bytes if bytes.iter().filter(|b| **b >= 0x80).count() * 3 > bytes.len() => crate::text::decode(bytes),
        bytes => encoding_rs::WINDOWS_1252.decode_without_bom_handling(bytes).0.into_owned(),
    };
    text.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_owned()
}

impl Document {
    fn root(&self) -> Option<Dict<'_>> {
        self.pdf.xref().get(self.pdf.xref().root_id())
    }

    fn named(&self) -> HashMap<Vec<u8>, u32> {
        let mut out = HashMap::new();
        let Some(root) = self.root() else { return out };
        if let Some(old) = root.get::<Dict>("Dests") {
            for key in old.keys() {
                let page = old.get::<Object>(&*key).and_then(|o| self.target(&o, 0));
                out.extend(page.map(|p| (key.to_vec(), p)));
            }
        }
        let mut todo: Vec<Dict> = root.get::<Dict>("Names").and_then(|n| n.get("Dests")).into_iter().collect();
        let mut seen = 0;
        while let Some(node) = todo.pop() {
            seen += 1;
            if seen > 50_000 {
                break;
            }
            todo.extend(node.get::<Array>("Kids").into_iter().flat_map(|k| k.filter_iter::<Dict>().collect::<Vec<_>>()));
            if let Some(names) = node.get::<Array>("Names") {
                let entries: Vec<Object> = names.iter::<Object>().collect();
                for pair in entries.chunks_exact(2) {
                    if let (Object::String(name), Some(page)) = (&pair[0], self.target(&pair[1], 0)) {
                        out.insert(name.as_bytes().to_vec(), page);
                    }
                }
            }
        }
        out
    }

    /// The page that a destination names.
    fn target(&self, to: &Object, depth: u8) -> Option<u32> {
        match to {
            Object::Array(a) => match a.raw_iter().next()?.as_obj_ref() {
                Some(page) => self.places.get(&ObjectIdentifier::from(page)).copied(),
                None => a.iter::<Object>().next().and_then(|o| match o {
                    Object::Number(n) => Some(n.as_i64() as u32).filter(|n| (*n as usize) < self.pages()),
                    _ => None,
                }),
            },
            Object::Dict(d) if depth < 3 => self.target(&d.get::<Object>("D")?, depth + 1),
            Object::String(s) => self.names.get(s.as_bytes()).copied(),
            Object::Name(n) => self.names.get(&**n).copied(),
            _ => None,
        }
    }

    fn leads_to(&self, dict: &Dict) -> Option<PageTo> {
        if let Some(to) = dict.get::<Object>("Dest") {
            return self.target(&to, 0).map(PageTo::Page);
        }
        let action = dict.get::<Dict>("A")?;
        match action.get::<Name>("S")?.as_str() {
            "GoTo" => self.target(&action.get::<Object>("D")?, 0).map(PageTo::Page),
            "URI" => match web(&words(action.get::<PdfString>("URI")?.as_bytes()))? {
                Link::Web(url) => Some(PageTo::Web(url)),
                Link::Inside(_) => None,
            },
            _ => None,
        }
    }
}

impl Paged for Document {
    fn meta(&self) -> Meta {
        let meta = self.pdf.metadata();
        let field = |f: &Option<Box<[u8]>>| f.as_deref().map(words).unwrap_or_default();
        let title = field(&meta.title);
        // Names of files and programs instead of a title help nobody.
        let junk = ["microsoft word", "untitled", "без имени", "документ1"].iter().any(|j| title.to_lowercase().starts_with(j));
        let lang = self.root().and_then(|r| r.get::<PdfString>("Lang")).map(|l| words(l.as_bytes())).unwrap_or_default();
        Meta { title: if junk { String::new() } else { title }, author: field(&meta.author), lang }
    }

    fn pages(&self) -> usize {
        self.pdf.pages().len()
    }

    fn toc(&self) -> Vec<(String, u8, Option<u32>)> {
        let mut out = Vec::new();
        let first = |d: &Dict| d.get_ref("First");
        let Some(start) = self.root().and_then(|r| r.get::<Dict>("Outlines")).and_then(|o| first(&o)) else { return out };
        let mut todo: Vec<(ObjRef, u8)> = vec![(start, 0)];
        let mut seen = HashSet::new();
        while let Some((at, level)) = todo.pop() {
            let id = ObjectIdentifier::from(at);
            // Broken files hold circles.
            if !seen.insert(id) || seen.len() > 20_000 {
                continue;
            }
            let Some(entry) = self.pdf.xref().get::<Dict>(id) else { continue };
            let page = match self.leads_to(&entry) {
                Some(PageTo::Page(p)) => Some(p),
                _ => None,
            };
            let title = entry.get::<PdfString>("Title").map(|t| words(t.as_bytes())).unwrap_or_default();
            out.push((title, level, page));
            todo.extend(entry.get_ref("Next").map(|n| (n, level)));
            todo.extend(first(&entry).map(|k| (k, level.saturating_add(1))));
        }
        out
    }

    fn text(&self, page: usize) -> PageText {
        let Some(page) = self.pdf.pages().get(page) else { return PageText::default() };
        let (width, height) = page.render_dimensions();
        let scale = 1.0 / f64::from(width.max(1.0));
        let transform = Affine::scale(scale) * page.initial_transform(true).to_kurbo();
        let cache = InterpreterCache::new();
        let area = Rect::new(0.0, 0.0, 1.0, f64::from(height) * scale);
        let mut context = Context::new(transform, area, &cache, page.xref(), InterpreterSettings::default());
        let mut lines = Lines { area, ..Lines::default() };
        interpret_page(page, &mut context, &mut lines);
        lines.end();
        let mut links = Vec::new();
        for note in page.raw().get::<Array>("Annots").into_iter().flat_map(|a| a.filter_iter::<Dict>().take(5_000).collect::<Vec<_>>()) {
            if note.get::<Name>("Subtype").is_none_or(|s| s.as_str() != "Link") {
                continue;
            }
            if let (Some(rect), Some(to)) = (note.get::<PdfRect>("Rect"), self.leads_to(&note)) {
                let r = transform.transform_rect_bbox(Rect::new(rect.x0, rect.y0, rect.x1, rect.y1));
                links.push(PageLink { place: [r.x0, r.y0, r.width(), r.height()].map(|v| v as f32), to });
            }
        }
        PageText { width, height, spans: lines.spans, links }
    }

    fn draw(&self, page: usize, width: u32) -> Option<DynamicImage> {
        let page = self.pdf.pages().get(page)?;
        let (w, h) = page.render_dimensions();
        let scale = (width as f32 / w.max(1.0)).min(16_000.0 / h.max(1.0)).min(20.0);
        let settings = PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE };
        let pixels = render(page, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &settings);
        let (w, h) = (u32::from(pixels.width()), u32::from(pixels.height()));
        Some(DynamicImage::ImageRgba8(RgbaImage::from_raw(w, h, pixels.data_as_u8_slice().to_vec())?).into_rgb8().into())
    }
}

/// Puts letters together to words and lines, in the order in which the page draws them.
#[derive(Default)]
struct Lines {
    area: Rect,
    spans: Vec<Span>,
    now: Option<Run>,
    count: usize,
}

struct Run {
    text: String,
    start: Point,
    end: Point,
    along: Vec2,
    size: f64,
    joined: bool,
    /// Where the last letter began, to notice the same one drawn twice.
    last: Point,
}

impl Lines {
    fn letter(&mut self, text: &str, at: Affine, advance: f64) {
        self.count += 1;
        if self.count > LETTERS || text.is_empty() {
            return;
        }
        let start = at * Point::ZERO;
        let end = at * Point::new(advance, 0.0);
        let up = at * Point::new(0.0, 1000.0) - start;
        let size = up.hypot();
        // The direction of the line, also for letters without a width.
        let along = Vec2::new(-up.y, up.x) / size.max(1e-9);
        let along = if (at * Point::new(1000.0, 0.0) - start).dot(along) < 0.0 { -along } else { along };
        if !size.is_finite() || size < 1e-4 || !self.area.inflate(0.05, 0.05).contains(start) {
            return;
        }
        let space = text.chars().all(char::is_whitespace);
        if let Some(run) = &mut self.now {
            let step = start - run.end;
            let (gap, off) = (step.dot(run.along), step.cross(run.along).abs());
            let same = run.along.dot(along) > 0.999 && off < 0.35 * run.size && (size / run.size - 1.0).abs() < 0.25;
            if same && !space && (start - run.last).hypot() < 0.08 * size && run.text.ends_with(text) {
                return;
            }
            if same && gap > -0.35 * size && gap < 1.0 * size {
                if (space || gap > 0.17 * size) && !run.text.ends_with(' ') {
                    run.text.push(' ');
                }
                if !space {
                    run.text.push_str(text);
                }
                (run.end, run.last) = (end, start);
                return;
            }
        }
        if space {
            return;
        }
        // The next piece of the same line, for example in a table.
        let joined = self.now.as_ref().is_some_and(|run| {
            let step = start - run.end;
            run.along.dot(along) > 0.999 && step.cross(run.along).abs() < 0.35 * run.size && step.dot(run.along) > 0.0
        });
        self.end();
        self.now = Some(Run { text: text.into(), start, end, along, size, joined, last: start });
    }

    fn end(&mut self) {
        let Some(run) = self.now.take() else { return };
        // From the base line up to where the letters begin.
        let top = run.start + Vec2::new(run.along.y, -run.along.x) * 0.85 * run.size;
        let span = Span {
            x: top.x as f32,
            y: top.y as f32,
            width: (run.end - run.start).dot(run.along).max(0.0) as f32,
            height: (1.1 * run.size) as f32,
            turn: run.along.y.atan2(run.along.x).to_degrees() as f32,
            text: run.text.trim_end().into(),
            joined: run.joined,
        };
        // Shadows and outlines draw the same words again.
        let twice = self.spans.iter().rev().take(8).any(|s| s.text == span.text && (s.x - span.x).hypot(s.y - span.y) < 0.2 * span.height);
        if !span.text.is_empty() && !twice {
            self.spans.push(span);
        }
    }
}

impl<'a> Device<'a> for Lines {
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, _: &DrawMode) {
        for glyph in run.glyphs() {
            let text = match glyph.as_unicode() {
                Some(BfString::Char(c)) => c.to_string(),
                Some(BfString::String(s)) => s,
                None => continue,
            };
            let text: String = text.chars().filter(|c| *c != '\u{ad}' && *c != '\0').collect();
            let advance = match &**glyph {
                Glyph::Outline(g) => g.advance_width(),
                Glyph::Type3(g) => g.advance_width(),
            };
            self.letter(&ligatures(&text), props.transform * glyph.transform(), f64::from(advance.unwrap_or(500.0)));
        }
    }

    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

/// Letters that are drawn together would hide words from the search.
fn ligatures(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            'ﬀ' => out.push_str("ff"),
            'ﬁ' => out.push_str("fi"),
            'ﬂ' => out.push_str("fl"),
            'ﬃ' => out.push_str("ffi"),
            'ﬄ' => out.push_str("ffl"),
            'ﬅ' | 'ﬆ' => out.push_str("st"),
            c => out.push(c),
        }
    }
    out
}
