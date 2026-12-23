//! Pictures are decoded and written anew, so the page never meets the bytes of the book.

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::imageops::FilterType as Resize;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, ImageReader, Limits};

/// Wider pictures only cost time.
const WIDEST: u32 = 2400;
const SIDE: u32 = 20_000;
const MEMORY: u64 = 400 * 1024 * 1024;
const COVER: (u32, u32) = (480, 720);

pub struct Picture {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
}

pub fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(SIDE);
    limits.max_image_height = Some(SIDE);
    limits.max_alloc = Some(MEMORY);
    reader.limits(limits);
    reader.decode().ok()
}

/// Width and height without decoding the picture.
pub fn size(bytes: &[u8]) -> Option<(u32, u32)> {
    ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_dimensions().ok()
}

pub fn anew(bytes: &[u8]) -> Option<Picture> {
    let mut picture = decode(bytes)?;
    if picture.width() > WIDEST {
        picture = picture.resize(WIDEST, u32::MAX, Resize::Triangle);
    }
    write(&picture)
}

pub fn cover(picture: &DynamicImage) -> Option<Picture> {
    let small = if picture.width() > COVER.0 || picture.height() > COVER.1 { picture.resize(COVER.0, COVER.1, Resize::Triangle) } else { picture.clone() };
    jpeg(&small, 82)
}

/// Line art and text become PNG, photographs JPEG.
pub fn write(picture: &DynamicImage) -> Option<Picture> {
    let clear = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|p| p.0[3] < 250);
    let png = png(picture)?;
    if clear || png.bytes.len() < 300 * 1024 {
        return Some(png);
    }
    jpeg(picture, 88).map(|j| if j.bytes.len() < png.bytes.len() { j } else { png })
}

fn png(picture: &DynamicImage) -> Option<Picture> {
    let mut bytes = Vec::new();
    let encoder = PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, FilterType::Adaptive);
    let (width, height) = (picture.width(), picture.height());
    if picture.color().has_alpha() {
        encoder.write_image(&picture.to_rgba8(), width, height, ExtendedColorType::Rgba8).ok()?;
    } else if picture.color().has_color() {
        encoder.write_image(&picture.to_rgb8(), width, height, ExtendedColorType::Rgb8).ok()?;
    } else {
        encoder.write_image(&picture.to_luma8(), width, height, ExtendedColorType::L8).ok()?;
    }
    Some(Picture { bytes, mime: "image/png", width, height })
}

fn jpeg(picture: &DynamicImage, quality: u8) -> Option<Picture> {
    let mut bytes = Vec::new();
    let rgb = picture.to_rgb8();
    JpegEncoder::new_with_quality(&mut bytes, quality).encode_image(&rgb).ok()?;
    Some(Picture { bytes, mime: "image/jpeg", width: rgb.width(), height: rgb.height() })
}

/// Bytes of a `data:` address or of FB2 pictures.
pub fn base64(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut bits, mut count) = (0u32, 0);
    for b in text.bytes() {
        let value = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        bits = bits << 6 | u32::from(value);
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_are_written_anew_and_small() {
        let big = DynamicImage::new_rgb8(3000, 1500);
        let mut bytes = Vec::new();
        big.write_to(&mut Cursor::new(&mut bytes), image::ImageFormat::Bmp).unwrap();
        let out = anew(&bytes).unwrap();
        assert_eq!((out.mime, out.width, out.height), ("image/png", 2400, 1200));
        let cover = cover(&big).unwrap();
        assert_eq!((cover.mime, cover.width, cover.height), ("image/jpeg", 480, 240));
        assert!(anew(b"<svg onload='x'/>").is_none());
        assert_eq!(base64("0L/RgNC4\n0LLQtdGC"), "привет".as_bytes());
    }
}
