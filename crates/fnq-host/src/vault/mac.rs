//! Touch ID, the clipboard and the Keychain of macOS, for the vault.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};

use fnq_core::vault::{Key, Method, SlotKind};
use fnq_core::vault_api::VaultDesktop;
use fnq_core::{Error, Result};
use zeroize::Zeroizing;

use super::desktop;
use crate::desktop::System;
use crate::install::helper_path;

/// Runs the helper. `None` means the person cancelled.
fn helper(command: &str, input: &str) -> Result<Option<Vec<Vec<u8>>>> {
    const CANCELLED: i32 = 2;
    let mut child = Command::new(helper_path().map_err(desktop)?)
        .arg(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(desktop)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes()).map_err(desktop)?;
    }
    let out = child.wait_with_output().map_err(desktop)?;
    if out.status.code() == Some(CANCELLED) {
        return Ok(None);
    }
    if !out.status.success() {
        return Err(desktop(String::from_utf8_lossy(&out.stderr).trim()));
    }
    let text = Zeroizing::new(String::from_utf8(out.stdout).map_err(desktop)?);
    text.lines().map(from_hex).collect::<Option<_>>().map(Some).ok_or_else(|| desktop("bad helper output"))
}

fn from_hex(line: &str) -> Option<Vec<u8>> {
    (0..line.len()).step_by(2).map(|i| u8::from_str_radix(line.get(i..i + 2)?, 16).ok()).collect()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

impl VaultDesktop for System {
    fn enclave_create(&self) -> Result<Method> {
        match helper("create", "")?.as_deref() {
            Some([blob, public]) => {
                Ok(Method { kind: SlotKind::Enclave { blob: blob.clone() }, public: public.clone() })
            }
            _ => Err(desktop("bad helper output")),
        }
    }

    fn enclave_agree(&self, blob: &[u8], ephemeral: &[u8]) -> Result<Option<Key>> {
        let Some(lines) = helper("agree", &format!("{}\n{}\n", to_hex(blob), to_hex(ephemeral)))? else {
            return Ok(None);
        };
        let shared = lines.first().and_then(|l| l.as_slice().try_into().ok());
        shared.map(|s| Some(Key::new(s))).ok_or_else(|| desktop("bad helper output"))
    }

    fn copy_secret(&self, text: &str) -> Result<()> {
        let mut child = Command::new(helper_path().map_err(desktop)?)
            .arg("copy")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(desktop)?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(text.as_bytes()).map_err(desktop)?;
        }
        let mut line = String::new();
        if let Some(out) = child.stdout.take() {
            BufReader::new(out).read_line(&mut line).map_err(desktop)?;
        }
        // The helper stays for a while to clear the clipboard.
        std::thread::spawn(move || child.wait());
        if line.trim() == "ok" { Ok(()) } else { Err(desktop("could not copy")) }
    }

    fn home(&self) -> Result<PathBuf> {
        crate::home().map_err(desktop)
    }

    fn browser_password(&self, service: &str, account: &str) -> Result<Zeroizing<Vec<u8>>> {
        security_framework::passwords::get_generic_password(service, account)
            .map(Zeroizing::new)
            .map_err(|e| no_password(e.code(), &e.to_string()))
    }
}

/// What it means that the Keychain has not given out a browser's password.
fn no_password(status: i32, message: &str) -> Error {
    match status {
        // "Deny" in the question of macOS, and "Cancel" in the one for the password of the Keychain.
        -25293 | -128 => Error::BrowserKeyDenied,
        crate::system::NOT_FOUND => Error::BrowserKeyMissing,
        _ => desktop(message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_round_trip_and_garbage() {
        assert_eq!(from_hex(&to_hex(&[0, 1, 254, 255])).unwrap(), [0, 1, 254, 255]);
        for bad in ["0", "zz", "0é"] {
            assert!(from_hex(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_refusal_is_not_a_missing_key() {
        let code = |status| no_password(status, "?").code();
        assert_eq!([-25293, -128, -25300, -50].map(code), ["browser_key_denied", "browser_key_denied", "browser_key_missing", "desktop"]);
    }
}
