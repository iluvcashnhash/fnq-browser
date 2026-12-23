//! MOBI and AZW3. They are turned into EPUB in memory, which puts links and pictures in order.

use std::io::Cursor;

use boko::{Book, Format};

use crate::open::Flow;
use crate::zipped::Zipped;
use crate::{Error, Result, epub};

pub fn read(bytes: &[u8]) -> Result<Flow> {
    let refuse = |e: boko::Error| match e {
        boko::Error::DrmProtected(_) => Error::Protected,
        _ => Error::Broken,
    };
    // A file that holds both kinds is best read as the newer one.
    let book = match Book::from_bytes(bytes, Format::Azw3) {
        Ok(book) => book,
        Err(e @ boko::Error::DrmProtected(_)) => return Err(refuse(e)),
        Err(_) => Book::from_bytes(bytes, Format::Mobi).map_err(refuse)?,
    };
    let mut out = Cursor::new(Vec::new());
    book.export(Format::Epub, &mut out).map_err(refuse)?;
    epub::read(Zipped::open(out.into_inner())?)
}
