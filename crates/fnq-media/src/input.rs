//! Reads anywhere in a file. Every reader has a place of its own, so many can share one open file.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::os::unix::fs::FileExt;
use std::sync::Arc;

use crate::{Error, Result};

const BUFFER: usize = 128 * 1024;

#[derive(Clone)]
pub struct Input {
    file: Arc<File>,
    size: u64,
    at: u64,
    buffer: Vec<u8>,
    /// Where the buffer begins in the file.
    from: u64,
}

impl Input {
    pub fn new(file: File) -> io::Result<Self> {
        let size = file.metadata()?.len();
        Ok(Input { file: Arc::new(file), size, at: 0, buffer: Vec::new(), from: 0 })
    }

    /// Another reader of the same file, at its beginning.
    pub fn again(&self) -> Self {
        Input { file: Arc::clone(&self.file), size: self.size, at: 0, buffer: Vec::new(), from: 0 }
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    pub fn at(&self) -> u64 {
        self.at
    }

    pub fn left(&self) -> u64 {
        self.size.saturating_sub(self.at)
    }

    pub fn go(&mut self, at: u64) {
        self.at = at.min(self.size);
    }

    pub fn skip(&mut self, n: u64) {
        self.go(self.at.saturating_add(n));
    }

    /// All `n` bytes, or an error if the file ends before.
    pub fn take(&mut self, n: usize) -> Result<Vec<u8>> {
        if n as u64 > self.left() {
            return Err(Error::Broken);
        }
        let mut out = vec![0; n];
        self.read_exact(&mut out)?;
        Ok(out)
    }

    pub fn array<const N: usize>(&mut self) -> Result<[u8; N]> {
        let mut out = [0; N];
        self.read_exact(&mut out)?;
        Ok(out)
    }

    pub fn u8(&mut self) -> Result<u8> {
        Ok(self.array::<1>()?[0])
    }

    pub fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.array()?))
    }

    pub fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_be_bytes(self.array()?))
    }

    pub fn u16le(&mut self) -> Result<u16> {
        Ok(u16::from_le_bytes(self.array()?))
    }

    pub fn u32le(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.array()?))
    }

    pub fn u64le(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.array()?))
    }
}

impl Read for Input {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.len() >= BUFFER {
            let n = self.file.read_at(out, self.at)?;
            self.at += n as u64;
            return Ok(n);
        }
        let inside = self.at >= self.from && self.at < self.from + self.buffer.len() as u64;
        if !inside {
            // Small reads far apart, like the heads of packets, do not each load a large piece.
            let want = if self.at == self.from + self.buffer.len() as u64 { BUFFER } else { 8192 };
            self.buffer.resize(want, 0);
            let n = self.file.read_at(&mut self.buffer, self.at)?;
            self.buffer.truncate(n);
            self.from = self.at;
        }
        let have = &self.buffer[(self.at - self.from) as usize..];
        let n = have.len().min(out.len());
        out[..n].copy_from_slice(&have[..n]);
        self.at += n as u64;
        Ok(n)
    }
}

impl Seek for Input {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let to = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(n) => self.size.checked_add_signed(n),
            SeekFrom::Current(n) => self.at.checked_add_signed(n),
        };
        self.at = to.ok_or(io::ErrorKind::InvalidInput)?;
        Ok(self.at)
    }
}

/// Reads through bytes that are in memory already. After the end everything is zero, and `short` tells of it.
pub struct Bytes<'a> {
    pub all: &'a [u8],
    pub at: usize,
}

impl<'a> Bytes<'a> {
    pub fn new(all: &'a [u8]) -> Self {
        Bytes { all, at: 0 }
    }

    pub fn left(&self) -> usize {
        self.all.len().saturating_sub(self.at)
    }

    pub fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let out = self.all.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(out)
    }

    pub fn uint(&mut self, n: usize) -> Option<u64> {
        Some(self.take(n)?.iter().fold(0, |v, b| v << 8 | u64::from(*b)))
    }

    pub fn u8(&mut self) -> Option<u8> {
        self.uint(1).map(|v| v as u8)
    }

    pub fn u16(&mut self) -> Option<u16> {
        self.uint(2).map(|v| v as u16)
    }

    pub fn u32(&mut self) -> Option<u32> {
        self.uint(4).map(|v| v as u32)
    }

    pub fn u64(&mut self) -> Option<u64> {
        self.uint(8)
    }

    pub fn u16le(&mut self) -> Option<u16> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?))
    }

    pub fn u32le(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    pub fn u64le(&mut self) -> Option<u64> {
        Some(u64::from_le_bytes(self.take(8)?.try_into().ok()?))
    }
}

/// Reads bit by bit, as the heads of video streams are written.
pub struct Bits<'a> {
    all: &'a [u8],
    at: usize,
}

impl<'a> Bits<'a> {
    pub fn new(all: &'a [u8]) -> Self {
        Bits { all, at: 0 }
    }

    pub fn bit(&mut self) -> Option<u32> {
        let byte = *self.all.get(self.at / 8)?;
        let out = byte >> (7 - self.at % 8) & 1;
        self.at += 1;
        Some(u32::from(out))
    }

    pub fn bits(&mut self, n: u32) -> Option<u32> {
        (0..n).try_fold(0u32, |v, _| Some(v << 1 | self.bit()?))
    }

    pub fn skip(&mut self, n: usize) {
        self.at += n;
    }

    /// Exp-Golomb, as H.264 and H.265 write numbers.
    pub fn ue(&mut self) -> Option<u32> {
        let mut zeros = 0;
        while self.bit()? == 0 {
            zeros += 1;
            if zeros > 31 {
                return None;
            }
        }
        Some(((1u64 << zeros) - 1 + u64::from(self.bits(zeros)?)) as u32)
    }

    pub fn se(&mut self) -> Option<i32> {
        let v = i64::from(self.ue()?);
        Some(if v % 2 == 0 { -(v / 2) } else { (v + 1) / 2 } as i32)
    }
}
