//! Chromium native messaging: a 32-bit length in native byte order, then JSON.

use std::io::{self, ErrorKind, Read, Write};

/// Chromium drops the connection above 1 MB.
pub const MAX_OUT: usize = 1024 * 1024;
const MAX_IN: usize = 4 * 1024 * 1024;

pub enum Message {
    Whole(Vec<u8>),
    /// Skipped without keeping it. The id is there to answer with, if it could be found.
    TooLarge { id: Option<u64> },
}

/// Finds the id even in a message whose text cannot be read, such as one with half an emoji.
pub fn id_of(message: impl Read) -> Option<u64> {
    #[derive(serde::Deserialize)]
    struct Id {
        id: u64,
    }
    serde_json::from_reader::<_, Id>(message).ok().map(|m| m.id)
}

/// Returns `None` when the browser closed the connection between messages.
pub fn read(input: &mut impl Read) -> io::Result<Option<Message>> {
    let mut len = [0u8; 4];
    match input.read(&mut len[..1])? {
        0 => return Ok(None),
        _ => input.read_exact(&mut len[1..])?,
    }
    let len = u32::from_ne_bytes(len) as usize;
    if len > MAX_IN {
        let mut rest = input.take(len as u64);
        let id = id_of(io::BufReader::new(&mut rest));
        io::copy(&mut rest, &mut io::sink())?;
        if rest.limit() > 0 {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        return Ok(Some(Message::TooLarge { id }));
    }
    let mut bytes = vec![0; len];
    input.read_exact(&mut bytes)?;
    Ok(Some(Message::Whole(bytes)))
}

pub fn write(out: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    let len = u32::try_from(bytes.len()).map_err(|_| ErrorKind::InvalidInput)?;
    out.write_all(&len.to_ne_bytes())?;
    out.write_all(bytes)?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn whole(input: &mut &[u8]) -> Vec<u8> {
        match read(input).unwrap() {
            Some(Message::Whole(bytes)) => bytes,
            _ => panic!("no whole message"),
        }
    }

    #[test]
    fn an_oversized_message_is_skipped_and_the_next_one_arrives() {
        let mut buf = Vec::new();
        write(&mut buf, format!(r#"{{"id":7,"request":"{}"}}"#, "a".repeat(MAX_IN)).as_bytes()).unwrap();
        write(&mut buf, &vec![b'x'; MAX_IN + 1]).unwrap();
        write(&mut buf, b"next").unwrap();
        let mut input = buf.as_slice();
        assert!(matches!(read(&mut input), Ok(Some(Message::TooLarge { id: Some(7) }))));
        assert!(matches!(read(&mut input), Ok(Some(Message::TooLarge { id: None }))));
        assert_eq!(whole(&mut input), b"next");
    }

    #[test]
    fn the_id_is_found_beside_text_that_cannot_be_read() {
        assert_eq!(id_of(&br#"{"id":3,"request":{"title":"\ud83d"}}"#[..]), Some(3));
        assert_eq!(id_of(&b"{\"id\":4,\"request\":\"\xed\xa0\xbd\"}"[..]), Some(4));
        assert_eq!(id_of(&b"nonsense"[..]), None);
    }

    #[test]
    fn round_trip_then_clean_end() {
        let mut buf = Vec::new();
        write(&mut buf, "привет".as_bytes()).unwrap();
        write(&mut buf, b"").unwrap();
        let mut input = buf.as_slice();
        assert_eq!(whole(&mut input), "привет".as_bytes());
        assert_eq!(whole(&mut input), b"");
        assert!(read(&mut input).unwrap().is_none());
    }

    #[test]
    fn truncated_input_fails() {
        for bad in [&[5u8, 0][..], &[5, 0, 0, 0, b'x'][..], &[0xff; 8][..]] {
            assert!(read(&mut &bad[..]).is_err());
        }
    }
}
