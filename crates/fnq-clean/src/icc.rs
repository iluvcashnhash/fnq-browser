//! Color profiles. Without one the colors come out wrong, but the profile of a screen can carry its
//! name, its serial number and the day on which it was measured. So only the numbers for the colors stay.

use crate::{be16, be32};

const HEAD: usize = 128;
/// Usual profiles that everybody has. They say nothing about a person and stay as they are.
const USUAL: [&str; 22] = [
    "sRGB", "Display P3", "Adobe RGB (1998)", "Apple RGB", "ColorMatch RGB", "ProPhoto RGB", "ROMM RGB", "Wide Gamut RGB", "DCI(P3) RGB", "ACES",
    "ITU-R BT.", "Rec. ", "Rec709", "Rec2020", "Generic ", "Dot Gain ", "Gray Gamma ", "U.S. Web Coated", "Coated FOGRA", "ISO Coated", "PSO ", "Japan Color ",
];
/// The curves, colors and tables themselves.
const COLORS: [&[u8; 4]; 27] = [
    b"wtpt", b"bkpt", b"chad", b"rXYZ", b"gXYZ", b"bXYZ", b"rTRC", b"gTRC", b"bTRC", b"kTRC", b"aarg", b"aagg", b"aabg", b"cicp", b"gamt", b"A2B0",
    b"A2B1", b"A2B2", b"A2B3", b"B2A0", b"B2A1", b"B2A2", b"B2A3", b"D2B0", b"D2B1", b"B2D0", b"B2D1",
];
/// Kinds of content that consist of numbers.
const NUMBERS: [&[u8; 4]; 10] = [b"XYZ ", b"curv", b"para", b"sf32", b"mft1", b"mft2", b"mAB ", b"mBA ", b"mpet", b"cicp"];
/// What usual profiles say about themselves.
const WORDS: [&[u8; 4]; 11] = [b"desc", b"dscm", b"cprt", b"dmnd", b"dmdd", b"vued", b"view", b"lumi", b"meas", b"tech", b"chrm"];
/// The name that all others get.
const NAME: &str = "Color";

/// The profile without anything private, or nothing if this is none. Programs ignore a broken one.
pub fn clean(data: &[u8]) -> Option<Vec<u8>> {
    if data.get(36..40)? != b"acsp" {
        return None;
    }
    let count = be32(data, HEAD).filter(|n| (1..=100).contains(n))?;
    let mut tags: Vec<(&[u8], &[u8])> = Vec::new();
    for n in 0..count {
        let at = HEAD + 4 + n * 12;
        let (from, length) = (be32(data, at + 4)?, be32(data, at + 8)?);
        tags.push((data.get(at..at + 4)?, data.get(from..from.checked_add(length)?)?));
    }
    let numbers = |name: &[u8], part: &[u8]| COLORS.iter().any(|c| *c == name) && NUMBERS.iter().any(|kind| part.starts_with(*kind));
    let word = |name: &[u8]| WORDS.iter().any(|w| *w == name);
    let title = tags.iter().find(|(name, _)| *name == b"desc").and_then(|(_, part)| title(part)).unwrap_or_default();
    // Nothing may hide behind the end either.
    let whole = be32(data, 0) == Some(data.len());
    if whole && USUAL.iter().any(|usual| title.starts_with(usual)) && tags.iter().all(|(name, part)| numbers(name, part) || word(name)) {
        return Some(data.to_vec());
    }

    let new = data[8] >= 4;
    let (desc, cprt) = (described(new), copyright(new));
    let mut kept: Vec<(&[u8], &[u8])> = vec![(b"desc", &desc), (b"cprt", &cprt)];
    kept.extend(tags.iter().filter(|(name, part)| numbers(name, part)));
    let mut head = [0; HEAD];
    // Version, class, colors, and what the numbers mean. Not the program, the day, the maker and the model.
    for range in [8..24, 36..40, 64..80] {
        head[range.clone()].copy_from_slice(&data[range]);
    }
    head[24..36].copy_from_slice(&[7, 208, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]); // the first day of 2000
    let mut out = head.to_vec();
    out.extend((kept.len() as u32).to_be_bytes());
    let mut body: Vec<u8> = Vec::new();
    let mut places: Vec<(&[u8], usize)> = Vec::new();
    let first = HEAD + 4 + kept.len() * 12;
    for (name, part) in &kept {
        // The three curves are often the same one.
        let at = places.iter().find(|(other, _)| other == part).map(|(_, at)| *at).unwrap_or_else(|| {
            let at = first + body.len();
            body.extend(*part);
            body.resize(body.len().next_multiple_of(4), 0);
            at
        });
        places.push((part, at));
        out.extend(*name);
        out.extend((at as u32).to_be_bytes());
        out.extend((part.len() as u32).to_be_bytes());
    }
    out.extend(body);
    let length = out.len() as u32;
    out[..4].copy_from_slice(&length.to_be_bytes());
    Some(out)
}

fn title(part: &[u8]) -> Option<String> {
    if part.starts_with(b"desc") {
        let length = be32(part, 8)?;
        return Some(String::from_utf8_lossy(part.get(12..12usize.checked_add(length)?)?).trim_end_matches('\0').to_string());
    }
    if !part.starts_with(b"mluc") {
        return None;
    }
    let (length, from) = (be32(part, 20)?, be32(part, 24)?);
    let text = part.get(from..from.checked_add(length)?)?;
    Some((0..length / 2).filter_map(|n| char::from_u32(be16(text, n * 2)? as u32)).collect())
}

fn described(new: bool) -> Vec<u8> {
    if new {
        return words(NAME);
    }
    let mut out = b"desc\0\0\0\0".to_vec();
    out.extend((NAME.len() as u32 + 1).to_be_bytes());
    out.extend(NAME.as_bytes());
    // No text in other alphabets.
    out.resize(out.len() + 1 + 4 + 4 + 2 + 1 + 67, 0);
    out
}

fn copyright(new: bool) -> Vec<u8> {
    if new { words("-") } else { b"text\0\0\0\0-\0".to_vec() }
}

fn words(text: &str) -> Vec<u8> {
    let text: Vec<u8> = text.encode_utf16().flat_map(u16::to_be_bytes).collect();
    let mut out = b"mluc\0\0\0\0\0\0\0\x01\0\0\0\x0cenUS".to_vec();
    out.extend((text.len() as u32).to_be_bytes());
    out.extend(28u32.to_be_bytes());
    out.extend(text);
    out
}
