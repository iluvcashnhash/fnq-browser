//! Comics: pictures in an archive, in the order of their names.

use image::DynamicImage;
use image::imageops::FilterType;

use crate::open::{Meta, PageText, Paged};
use crate::xml::{self, Element};
use crate::zipped::{PICTURE, Zipped};
use crate::{Result, images};

pub struct Comic {
    zip: Zipped,
    names: Vec<String>,
}

/// `None` if the archive holds something else.
pub fn open(zip: Zipped) -> Result<Option<Comic>> {
    let hidden = |n: &str| n.starts_with("__MACOSX") || n.rsplit('/').next().is_some_and(|f| f.starts_with('.'));
    let files = zip.names().iter().filter(|n| !n.ends_with('/') && !hidden(n)).count();
    let mut names: Vec<String> = zip.names().iter().filter(|n| {
        !hidden(n) && [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].iter().any(|e| n.to_lowercase().ends_with(e))
    }).cloned().collect();
    if names.is_empty() || names.len() * 2 < files {
        return Ok(None);
    }
    names.sort_by_cached_key(|n| natural(n));
    Ok(Some(Comic { zip, names }))
}

/// "Page 10" comes after "page 9".
fn natural(name: &str) -> Vec<(u64, String)> {
    let mut out = Vec::new();
    let mut rest = name.to_lowercase();
    while !rest.is_empty() {
        let digits = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
        let number = rest[..digits].parse().unwrap_or(0);
        let tail = rest.split_off(digits);
        let words = tail.find(|c: char| c.is_ascii_digit()).unwrap_or(tail.len());
        out.push((number, tail[..words].to_owned()));
        rest = tail[words..].to_owned();
    }
    out
}

impl Paged for Comic {
    fn meta(&self) -> Meta {
        let info = self.zip.text("ComicInfo.xml").map(|t| xml::read(&t)).unwrap_or_default();
        let field = |n: &str| info.find(n).map(Element::text).unwrap_or_default();
        let title = [field("Series"), field("Number"), field("Title")].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
        Meta { title, author: field("Writer"), lang: field("LanguageISO") }
    }

    fn pages(&self) -> usize {
        self.names.len()
    }

    fn toc(&self) -> Vec<(String, u8, Option<u32>)> {
        Vec::new()
    }

    fn text(&self, page: usize) -> PageText {
        let size = self.zip.get(&self.names[page], PICTURE).ok().and_then(|b| images::size(&b)).unwrap_or((2, 3));
        PageText { width: size.0 as f32, height: size.1 as f32, ..PageText::default() }
    }

    fn draw(&self, page: usize, width: u32) -> Option<DynamicImage> {
        let picture = images::decode(&self.zip.again(self.names.get(page)?, PICTURE).ok()?)?;
        Some(if picture.width() > width { picture.resize(width, u32::MAX, FilterType::Triangle) } else { picture })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn numbers_are_sorted_as_numbers() {
        let mut names = vec!["b/10.jpg", "b/9.jpg", "a 2/1.jpg", "a 10/1.jpg"];
        names.sort_by_cached_key(|n| super::natural(n));
        assert_eq!(names, ["a 2/1.jpg", "a 10/1.jpg", "b/9.jpg", "b/10.jpg"]);
    }
}
