//! How the programs around a film talk to each other: two lengths, a piece of JSON, and bytes that belong to it.

use std::io::{self, Read, Write};

use serde_json::Value;

const MOST_HEAD: u32 = 1024 * 1024;
const MOST_BYTES: u32 = 256 * 1024 * 1024;

pub fn write(out: &mut impl Write, head: &Value, bytes: &[u8]) -> io::Result<()> {
    let head = head.to_string();
    let mut start = Vec::with_capacity(8 + head.len());
    start.extend_from_slice(&(head.len() as u32).to_le_bytes());
    start.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    start.extend_from_slice(head.as_bytes());
    out.write_all(&start)?;
    out.write_all(bytes)?;
    out.flush()
}

pub fn read(input: &mut impl Read) -> io::Result<(Value, Vec<u8>)> {
    let mut lengths = [0; 8];
    input.read_exact(&mut lengths)?;
    let [a, b, c, d, e, f, g, h] = lengths;
    let (head, bytes) = (u32::from_le_bytes([a, b, c, d]), u32::from_le_bytes([e, f, g, h]));
    if head > MOST_HEAD || bytes > MOST_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut text = vec![0; head as usize];
    input.read_exact(&mut text)?;
    let mut data = vec![0; bytes as usize];
    input.read_exact(&mut data)?;
    Ok((serde_json::from_slice(&text)?, data))
}
