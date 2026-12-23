//! One-time codes for two-step sign-in (RFC 6238).

use hmac::{Hmac, Mac};
use url::Url;
use zeroize::Zeroizing;

use crate::{Error, Result};

#[derive(Clone, Copy, PartialEq)]
enum Hash {
    Sha1,
    Sha256,
    Sha512,
}

struct Setup {
    key: Zeroizing<Vec<u8>>,
    hash: Hash,
    digits: u32,
    period: u64,
}

pub struct Code {
    pub text: Zeroizing<String>,
    /// How many seconds it stays valid.
    pub left: u64,
}

/// Accepts what sites show: a key in letters and digits, or an `otpauth://` address.
pub fn check(setup: &str) -> Result<()> {
    parse(setup).map(drop)
}

pub fn code(setup: &str, now_ms: i64) -> Result<Code> {
    let s = parse(setup)?;
    let now = u64::try_from(now_ms).unwrap_or(0) / 1000;
    let step = (now / s.period).to_be_bytes();
    let sum = match s.hash {
        Hash::Sha1 => sign::<Hmac<sha1::Sha1>>(&s.key, &step),
        Hash::Sha256 => sign::<Hmac<sha2::Sha256>>(&s.key, &step),
        Hash::Sha512 => sign::<Hmac<sha2::Sha512>>(&s.key, &step),
    }?;
    let at = usize::from(sum[sum.len() - 1] & 15);
    let part = u32::from_be_bytes([sum[at] & 0x7f, sum[at + 1], sum[at + 2], sum[at + 3]]);
    let text = Zeroizing::new(format!("{:0width$}", part % 10u32.pow(s.digits), width = s.digits as usize));
    Ok(Code { text, left: s.period - now % s.period })
}

fn sign<M: Mac + hmac::digest::KeyInit>(key: &[u8], step: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let mut mac = <M as Mac>::new_from_slice(key).map_err(|_| Error::BadSetup)?;
    mac.update(step);
    Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
}

fn parse(setup: &str) -> Result<Setup> {
    let setup = setup.trim();
    let (mut key, mut hash, mut digits, mut period) = (Zeroizing::new(setup.to_owned()), Hash::Sha1, 6, 30);
    if setup.to_ascii_lowercase().starts_with("otpauth:") {
        let url = Url::parse(setup).map_err(|_| Error::BadSetup)?;
        // The other kind counts sign-ins instead of time.
        if url.host_str() != Some("totp") {
            return Err(Error::BadSetup);
        }
        key = Zeroizing::default();
        for (name, value) in url.query_pairs() {
            match &*name.to_ascii_lowercase() {
                "secret" => key = Zeroizing::new(value.into_owned()),
                "digits" => digits = value.parse().map_err(|_| Error::BadSetup)?,
                "period" => period = value.parse().map_err(|_| Error::BadSetup)?,
                "algorithm" => {
                    hash = match &*value.to_ascii_uppercase() {
                        "SHA1" => Hash::Sha1,
                        "SHA256" => Hash::Sha256,
                        "SHA512" => Hash::Sha512,
                        _ => return Err(Error::BadSetup),
                    }
                }
                _ => {}
            }
        }
    }
    let key = base32(&key).filter(|k| !k.is_empty()).ok_or(Error::BadSetup)?;
    if !(6..=8).contains(&digits) || !(5..=300).contains(&period) {
        return Err(Error::BadSetup);
    }
    Ok(Setup { key, hash, digits, period })
}

fn base32(text: &str) -> Option<Zeroizing<Vec<u8>>> {
    let mut out = Zeroizing::new(Vec::new());
    let (mut bits, mut count) = (0u32, 0);
    for c in text.trim_end_matches('=').chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let value = match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => c as u32 - 'A' as u32,
            c @ '2'..='7' => c as u32 - '2' as u32 + 26,
            _ => return None,
        };
        bits = (bits << 5 | value) & 0xfff;
        count += 5;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The test values printed in RFC 6238.
    #[test]
    fn matches_the_standard() {
        let short = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        let of = |setup: &str, secs: i64| code(setup, secs * 1000).unwrap().text.to_string();
        let address = |key: &str, hash: &str| format!("otpauth://totp/Me?secret={key}&digits=8&algorithm={hash}");
        assert_eq!(of(&address(short, "SHA1"), 59), "94287082");
        assert_eq!(of(&address(short, "SHA1"), 20_000_000_000), "65353130");
        let k32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====";
        assert_eq!(of(&address(k32, "SHA256"), 59), "46119246");
        let k64 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=";
        assert_eq!(of(&address(k64, "SHA512"), 59), "90693936");
        // As people type it, with the usual six digits.
        assert_eq!(of("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59), "287082");
        assert_eq!(code(short, 59_000).unwrap().left, 1);
    }

    #[test]
    fn nonsense_is_refused() {
        for bad in ["", "not a key!", "otpauth://hotp/x?secret=GEZDGNBV", "otpauth://totp/x", "otpauth://totp/x?secret=GEZDGNBV&digits=99", "otpauth://totp/x?secret=GEZDGNBV&period=0"] {
            assert!(check(bad).is_err(), "{bad}");
        }
    }
}
