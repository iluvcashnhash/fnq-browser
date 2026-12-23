//! JPEG 2000 pictures inside a PDF: boxes, of which only those that draw the picture stay.

use fnq_wire::clean::{Part, Problem};

use crate::{Parts, Result, be16, be32, exif, icc};

const SIGN: &[u8] = b"\0\0\0\x0cjP  ";

pub fn clean(data: &[u8]) -> Result<(Parts, Vec<u8>)> {
    let mut removed = Parts::new();
    // Without boxes there is only the picture itself.
    if data.starts_with(&[0xff, 0x4f]) {
        let picture = drawing(data, &mut removed)?;
        return Ok((removed, picture));
    }
    if !data.starts_with(SIGN) {
        return Err(Problem::Damaged);
    }
    let mut out = Vec::with_capacity(data.len());
    let mut rest = data;
    while !rest.is_empty() {
        let Some((name, part, after)) = first(rest)? else {
            removed.insert(Part::Other);
            break;
        };
        match name {
            b"jP  " | b"ftyp" | b"rreq" | b"jpch" | b"jplh" => put(&mut out, name, part),
            b"jp2h" => put(&mut out, name, &head(part, &mut removed)?),
            b"jp2c" => put(&mut out, name, &drawing(part, &mut removed)?),
            b"xml " => removed.extend(exif::xmp(part)),
            _ => {
                removed.insert(Part::Other);
            }
        }
        rest = after;
    }
    Ok((removed, out))
}

type Split<'a> = Option<(&'a [u8], &'a [u8], &'a [u8])>;

/// Name and content of the first box, and what follows it. Nothing, if too little is left for a box.
fn first(data: &[u8]) -> Result<Split<'_>> {
    let (Some(short), Some(name)) = (be32(data, 0), data.get(4..8)) else { return Ok(None) };
    let (head, length) = match short {
        0 => (8, data.len()),
        1 => (16, be32(data, 12).filter(|_| be32(data, 8) == Some(0)).ok_or(Problem::Damaged)?),
        n => (8, n),
    };
    let part = data.get(head..length).ok_or(Problem::Damaged)?;
    Ok(Some((name, part, &data[length..])))
}

fn put(out: &mut Vec<u8>, name: &[u8], part: &[u8]) {
    out.extend((part.len() as u32 + 8).to_be_bytes());
    out.extend(name);
    out.extend(part);
}

/// Size and colors. A color profile can come with it.
fn head(data: &[u8], removed: &mut Parts) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(data.len());
    let mut rest = data;
    while !rest.is_empty() {
        let (name, part, after) = first(rest)?.ok_or(Problem::Damaged)?;
        match name {
            b"colr" if matches!(part, [2 | 3, _, _, ..]) => {
                let new = icc::clean(&part[3..]).ok_or(Problem::Damaged)?;
                if new != part[3..] {
                    removed.insert(Part::Other);
                }
                put(&mut out, name, &[&part[..3], &new].concat());
            }
            b"ihdr" | b"bpcc" | b"colr" | b"pclr" | b"cmap" | b"cdef" | b"res " => put(&mut out, name, part),
            _ => {
                removed.insert(Part::Other);
            }
        }
        rest = after;
    }
    Ok(out)
}

/// The picture itself. Programs like to write their name in front of it.
fn drawing(data: &[u8], removed: &mut Parts) -> Result<Vec<u8>> {
    const NOTE: usize = 0xff64;
    const FIRST_TILE: usize = 0xff90;
    let mut out = data.get(..2).filter(|start| *start == [0xff, 0x4f]).ok_or(Problem::Damaged)?.to_vec();
    out.reserve(data.len());
    let mut at = 2;
    loop {
        let marker = be16(data, at).filter(|m| *m >= 0xff00).ok_or(Problem::Damaged)?;
        if marker == FIRST_TILE {
            break;
        }
        let end = at + 2 + be16(data, at + 2).filter(|n| *n >= 2).ok_or(Problem::Damaged)?;
        let part = data.get(at..end).ok_or(Problem::Damaged)?;
        if marker == NOTE {
            removed.insert(Part::Program);
        } else {
            out.extend(part);
        }
        at = end;
    }
    out.extend(&data[at..]);
    Ok(out)
}
