//! The code that the computer shows and the phone reads.
//!
//! `FNQ1.` and then base64url without padding of: the computer's public key (32 bytes), the one-time secret
//! (32 bytes), and texts, each with its length in one byte: the name of the computer and its addresses.

use base64::prelude::{BASE64_URL_SAFE_NO_PAD, Engine};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

const START: &str = "FNQ1.";
/// More than this makes a picture that a phone cannot read well.
const MAX_ADDRESSES: usize = 6;

#[derive(Clone, PartialEq)]
pub struct Code {
    pub key: [u8; 32],
    pub secret: Zeroizing<[u8; 32]>,
    pub name: String,
    /// `192.168.1.5:47123` or `name.local:47123`, the best one first.
    pub addresses: Vec<String>,
}

fn is_address(text: &str) -> bool {
    let Some((host, port)) = text.rsplit_once(':') else { return false };
    let host = host.strip_prefix('[').and_then(|h| h.strip_suffix(']')).unwrap_or(host);
    !host.is_empty() && text.len() <= 255 && host.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:%_".contains(&b)) && port.parse::<u16>().is_ok_and(|p| p > 0)
}

impl Code {
    pub fn text(&self) -> Result<String> {
        if self.addresses.is_empty() || self.addresses.len() > MAX_ADDRESSES || !self.addresses.iter().all(|a| is_address(a)) {
            return Err(Error::Core(fnq_core::Error::Invalid("not an address")));
        }
        let mut bytes = Zeroizing::new([self.key, *self.secret].concat());
        let mut name = self.name.as_str();
        while name.len() > 60 {
            name = &name[..name.char_indices().next_back().map_or(0, |(at, _)| at)];
        }
        for text in std::iter::once(name).chain(self.addresses.iter().map(String::as_str)) {
            bytes.push(text.len() as u8);
            bytes.extend_from_slice(text.as_bytes());
        }
        Ok(format!("{START}{}", BASE64_URL_SAFE_NO_PAD.encode(&*bytes)))
    }

    pub fn read(text: &str) -> Result<Self> {
        let bytes = text.trim().strip_prefix(START).and_then(|t| BASE64_URL_SAFE_NO_PAD.decode(t).ok()).map(Zeroizing::new).ok_or(Error::BadCode)?;
        let (key, rest) = bytes.split_first_chunk::<32>().ok_or(Error::BadCode)?;
        let (secret, mut rest) = rest.split_first_chunk::<32>().ok_or(Error::BadCode)?;
        let mut texts = Vec::new();
        while let Some((length, more)) = rest.split_first() {
            let (text, more) = more.split_at_checked(usize::from(*length)).ok_or(Error::BadCode)?;
            texts.push(String::from_utf8(text.to_vec()).map_err(|_| Error::BadCode)?);
            rest = more;
        }
        if texts.len() < 2 || texts.len() > MAX_ADDRESSES + 1 || !texts[1..].iter().all(|a| is_address(a)) {
            return Err(Error::BadCode);
        }
        let name = texts.remove(0);
        Ok(Code { key: *key, secret: Zeroizing::new(*secret), name, addresses: texts })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code() -> Code {
        Code { key: [1; 32], secret: [2; 32].into(), name: "Компьютер".into(), addresses: vec!["192.168.1.5:47123".into(), "made-up.local:47123".into(), "[fe80::1%en0]:47123".into()] }
    }

    #[test]
    fn a_code_is_read_as_it_was_written() {
        let text = code().text().unwrap();
        assert!(text.len() < 260, "{}", text.len());
        assert!(Code::read(&format!(" {text}\n")).unwrap() == code());
        let long = Code { name: "ы".repeat(200), ..code() };
        assert_eq!(Code::read(&long.text().unwrap()).unwrap().name, "ы".repeat(30));
    }

    #[test]
    fn anything_else_is_no_code() {
        let text = code().text().unwrap();
        for bad in ["", "FNQ1.", "https://example.org/", &text[5..], &text[..text.len() - 4], &text.replace("FNQ1", "FNQ2"), &format!("{text}!")] {
            assert!(matches!(Code::read(bad), Err(Error::BadCode)), "{bad}");
        }
        for address in ["example.org", "a b:1", "host:0", "host:70000", ":80", "http://a:80/x"] {
            assert!(Code { addresses: vec![address.into()], ..code() }.text().is_err(), "{address}");
        }
        assert!(Code { addresses: vec![], ..code() }.text().is_err());
    }
}
