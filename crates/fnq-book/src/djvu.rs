//! DjVu.

use djvu_rs::djvu_render::Resampling;
use djvu_rs::text::{TextZone, TextZoneKind};
use djvu_rs::{DjVuBookmark, Document};
use image::{DynamicImage, RgbaImage};

use crate::open::{Meta, PageText, Paged, Span};
use crate::{Error, Result};

pub struct Scan(Document);

pub fn open(bytes: Vec<u8>) -> Result<Scan> {
    let doc = Document::from_bytes(bytes).map_err(|_| Error::Broken)?;
    if doc.page_count() == 0 { Err(Error::Empty) } else { Ok(Scan(doc)) }
}

impl Paged for Scan {
    fn meta(&self) -> Meta {
        let meta = self.0.inner().metadata().ok().flatten();
        meta.map(|m| Meta { title: m.title.unwrap_or_default(), author: m.author.unwrap_or_default(), lang: String::new() }).unwrap_or_default()
    }

    fn pages(&self) -> usize {
        self.0.page_count()
    }

    fn toc(&self) -> Vec<(String, u8, Option<u32>)> {
        fn walk(marks: &[DjVuBookmark], level: u8, count: usize, out: &mut Vec<(String, u8, Option<u32>)>) {
            for mark in marks {
                // `#12` is the twelfth page. Other names are left without a place.
                let page = mark.url.trim_start_matches('#').parse::<u32>().ok().filter(|p| (1..=count as u32).contains(p));
                out.push((mark.title.clone(), level, page.map(|p| p - 1)));
                walk(&mark.children, level.saturating_add(1), count, out);
            }
        }
        let mut out = Vec::new();
        walk(self.0.inner().bookmarks(), 0, self.pages(), &mut out);
        out
    }

    fn text(&self, page: usize) -> PageText {
        let Ok(page) = self.0.page(page) else { return PageText { width: 2.0, height: 3.0, ..PageText::default() } };
        let (width, height) = (page.display_width() as f32, page.display_height() as f32);
        let mut out = PageText { width, height, ..PageText::default() };
        if let Ok(Some(layer)) = page.text_layer() {
            for zone in &layer.zones {
                words(zone, width.max(1.0), false, &mut out.spans);
            }
        }
        out
    }

    fn draw(&self, page: usize, width: u32) -> Option<DynamicImage> {
        let page = self.0.page(page).ok()?;
        let width = width.min(page.display_width().max(1) * 2);
        let height = (u64::from(width) * u64::from(page.display_height()) / u64::from(page.display_width().max(1))).clamp(1, 20_000) as u32;
        let resampling = if width < page.display_width() { Resampling::Lanczos3 } else { Resampling::Bilinear };
        let options = page.options_for_size(width, height).with_permissive(true).with_resampling(resampling).with_mask_aa(true);
        let pixels = page.render_with(&options).or_else(|_| page.render_to_size(width, height)).ok()?;
        Some(DynamicImage::ImageRgba8(RgbaImage::from_raw(pixels.width, pixels.height, pixels.data)?))
    }
}

fn words(zone: &TextZone, scale: f32, joined: bool, out: &mut Vec<Span>) {
    let whole = zone.children.is_empty() || matches!(zone.kind, TextZoneKind::Word | TextZoneKind::Character);
    if whole {
        let text = zone.text.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.is_empty() {
            let r = &zone.rect;
            let [x, y, width, height] = [r.x, r.y, r.width, r.height].map(|v| v as f32 / scale);
            out.push(Span { x, y, width, height, turn: 0.0, text, joined });
        }
        return;
    }
    let before = out.len();
    for kid in &zone.children {
        words(kid, scale, zone.kind == TextZoneKind::Line && out.len() > before, out);
    }
}
