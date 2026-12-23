//! Checks that a ZIP file holds exactly what its index lists.
//!
//! Some programs follow the index at the end, others read from the start. A
//! file where the two disagree can show one thing here and unpack to another.

use std::io::{self, Read};
use std::ops::Range;

use fnq_wire::MAX_FILE;
use memchr::memmem;

const LOCAL: &[u8] = b"PK\x03\x04";
const CENTRAL: &[u8] = b"PK\x01\x02";
const END: &[u8] = b"PK\x05\x06";
const END64: &[u8] = b"PK\x06\x06";
const LOCATOR64: &[u8] = b"PK\x06\x07";
const DEFLATE: u16 = 8;

pub struct Layout {
    /// The archive itself, without anything before or after it.
    pub range: Range<usize>,
    pub entries: usize,
    /// Something in the file is not in the index, or contradicts it.
    pub flawed: bool,
}

pub fn array<const N: usize>(data: &[u8], at: usize) -> Option<[u8; N]> {
    data.get(at..at.checked_add(N)?)?.try_into().ok()
}
fn n16(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(array(data, at)?))
}
fn n32(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(array(data, at)?))
}
fn n64(data: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_le_bytes(array(data, at)?))
}
fn is(data: &[u8], at: usize, sign: &[u8]) -> bool {
    data.get(at..).is_some_and(|d| d.starts_with(sign))
}
fn has(data: Option<&[u8]>, sign: &[u8]) -> bool {
    data.is_none_or(|d| memmem::find(d, sign).is_some())
}

/// `None` if there is no usable index.
pub fn zip(data: &[u8]) -> Option<Layout> {
    let from = data.len().saturating_sub(70_000);
    let mut to = data.len();
    while let Some(found) = memmem::rfind(&data[from..to], END) {
        if let Some(layout) = read(data, from + found) {
            return Some(layout);
        }
        to = from + found;
    }
    None
}

struct Entry {
    at: usize,
    flags: u16,
    method: u16,
    size: usize,
}

fn read(data: &[u8], at: usize) -> Option<Layout> {
    let mut count = u64::from(n16(data, at + 10)?);
    let mut size = u64::from(n32(data, at + 12)?);
    let mut offset = u64::from(n32(data, at + 16)?);
    let mut index_end = at;
    if count == 0xffff || size == 0xffff_ffff || offset == 0xffff_ffff {
        let end64 = at.checked_sub(76);
        if let Some(end64) = end64.filter(|e| is(data, *e, END64) && is(data, at - 20, LOCATOR64)) {
            count = n64(data, end64 + 32)?;
            size = n64(data, end64 + 40)?;
            offset = n64(data, end64 + 48)?;
            index_end = end64;
        }
    }
    let index = index_end.checked_sub(usize::try_from(size).ok()?)?;
    let start = index.checked_sub(usize::try_from(offset).ok()?)?;
    if size > 0 && !is(data, index, CENTRAL) {
        return None;
    }
    let end = (at + 22).checked_add(usize::from(n16(data, at + 20)?))?;
    let mut flawed = end > data.len() || has(data.get(at + 4..), END) || has(data.get(end.min(data.len())..), LOCAL);
    let end = end.min(data.len());

    let mut entries = Vec::new();
    let mut next = index;
    while next < index_end {
        let Some((entry, len)) = entry(data, next, start) else {
            flawed = true;
            break;
        };
        entries.push(entry);
        next += len;
    }
    // Some programs count only up to 65535 and start again.
    flawed |= next != index_end || (entries.len() as u64 ^ count) & 0xffff != 0;

    entries.sort_by_key(|e| e.at);
    // Programs that read from the start see everything, the others only what follows `start`.
    let mut last = if data.starts_with(LOCAL) { 0 } else { start };
    for e in &entries {
        let body = local(data, e);
        flawed |= e.at < last || has(data.get(last..e.at.max(last)), LOCAL) || body.is_none();
        last = last.max(body.unwrap_or(e.at));
    }
    flawed |= last > index || has(data.get(last..index.max(last)), LOCAL);
    Some(Layout { range: start..end, entries: entries.len(), flawed })
}

fn entry(data: &[u8], at: usize, start: usize) -> Option<(Entry, usize)> {
    if !is(data, at, CENTRAL) {
        return None;
    }
    let [name, extra, comment] = [n16(data, at + 28)?, n16(data, at + 30)?, n16(data, at + 32)?].map(usize::from);
    let (mut size, mut offset) = (u64::from(n32(data, at + 20)?), u64::from(n32(data, at + 42)?));
    let full = u64::from(u32::MAX);
    if size == full || offset == full || n32(data, at + 24)? == u32::MAX {
        let mut field = data.get(at + 46 + name..at + 46 + name + extra)?;
        while n16(field, 0)? != 1 {
            field = field.get(4 + usize::from(n16(field, 2)?)..)?;
        }
        let mut wide = 4;
        let mut take = |value: &mut u64| {
            *value = n64(field, wide)?;
            wide += 8;
            Some(())
        };
        if n32(data, at + 24)? == u32::MAX {
            take(&mut 0)?;
        }
        if size == full {
            take(&mut size)?;
        }
        if offset == full {
            take(&mut offset)?;
        }
    }
    let entry = Entry {
        at: start.checked_add(usize::try_from(offset).ok()?)?,
        flags: n16(data, at + 8)?,
        method: n16(data, at + 10)?,
        size: usize::try_from(size).ok()?,
    };
    Some((entry, 46 + name + extra + comment))
}

/// Where the content ends, if the header in front of it agrees with the index.
fn local(data: &[u8], e: &Entry) -> Option<usize> {
    let size = n32(data, e.at.checked_add(18)?)?;
    let later = e.flags & 8 != 0; // the size follows the content
    let same = is(data, e.at, LOCAL)
        && n16(data, e.at + 8)? == e.method
        && (n16(data, e.at + 6)? ^ e.flags) & 1 == 0
        && (size as usize == e.size || size == u32::MAX || (later && size == 0));
    let body = e.at + 30 + usize::from(n16(data, e.at + 26)?) + usize::from(n16(data, e.at + 28)?);
    let content = data.get(body..body.checked_add(e.size)?)?;
    // Another file could hide behind the end of the compressed data.
    let hides = e.method == DEFLATE && has(Some(content), LOCAL) && deflated(content) != content.len() as u64;
    (same && !hides).then_some(body + e.size)
}

fn deflated(data: &[u8]) -> u64 {
    let mut unpack = flate2::read::DeflateDecoder::new(data);
    let _ = io::copy(&mut unpack.by_ref().take(MAX_FILE), &mut io::sink());
    unpack.total_in()
}
