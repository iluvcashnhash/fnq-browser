//! The list of vaults that Obsidian keeps for itself. fnq reads the list and never the vaults.

use std::collections::HashMap;
use std::path::PathBuf;

use fnq_core::shelf::Vault;
use fnq_core::{Error, Result};
use serde::Deserialize;
use serde_json::Value;

/// Far more than any real list needs.
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const SLASH: &[char] = if cfg!(windows) { &['/', '\\'] } else { &['/'] };

#[derive(Deserialize)]
struct List {
    #[serde(default)]
    vaults: HashMap<String, Value>,
}

/// An id goes into an address, so only plain letters and digits are taken.
pub fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// Takes what can be used from the text of `obsidian.json`.
pub fn read(text: &str) -> Vec<Vault> {
    let Ok(List { vaults }) = serde_json::from_str(text) else { return Vec::new() };
    let mut out: Vec<Vault> = vaults
        .into_iter()
        .filter(|(id, _)| is_id(id))
        .filter_map(|(id, about)| {
            let name = about["path"].as_str()?.trim_end_matches(SLASH).rsplit(SLASH).next().filter(|n| !n.is_empty())?.to_owned();
            Some(Vault { id, name })
        })
        .collect();
    out.sort_by(|a, b| (a.name.to_lowercase(), &a.id).cmp(&(b.name.to_lowercase(), &b.id)));
    out
}

fn list_file() -> std::io::Result<PathBuf> {
    // Tests never look at the real list.
    #[cfg(feature = "insecure-test-key")]
    return Ok(crate::data_dir()?.join("obsidian.json"));
    #[cfg(not(feature = "insecure-test-key"))]
    crate::system::obsidian()
}

pub fn vaults() -> Result<Vec<Vault>> {
    let failed = |e: std::io::Error| Error::Desktop(e.to_string());
    let file = list_file().map_err(failed)?;
    match std::fs::metadata(&file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()), // Obsidian was never here
        Err(e) => return Err(failed(e)),
        Ok(m) if m.len() > MAX_BYTES => return Err(Error::Desktop("the list of vaults is too long".into())),
        Ok(_) => {}
    }
    Ok(read(&std::fs::read_to_string(file).map_err(failed)?))
}

pub fn open(id: &str) -> Result<()> {
    if !is_id(id) {
        return Err(Error::NotFound);
    }
    let address = format!("obsidian://open?vault={id}");
    // No test may start a program of the person who runs it.
    #[cfg(feature = "insecure-test-key")]
    return crate::data_dir().and_then(|d| std::fs::write(d.join("obsidian-opened"), address)).map_err(|e| Error::Desktop(e.to_string()));
    #[cfg(not(feature = "insecure-test-key"))]
    crate::system::hand_over(address.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_come_from_the_folders_of_the_vaults() {
        let list = r#"{"vaults":{"b2":{"path":"/Users/me/Zettel","ts":1,"open":true},"a1":{"path":"/Users/me/Мои заметки/","ts":2},"c3":{"path":"/x/alpha"}},"frame":"hidden"}"#;
        let found: Vec<(String, String)> = read(list).into_iter().map(|v| (v.id, v.name)).collect();
        assert_eq!(found, [("c3", "alpha"), ("b2", "Zettel"), ("a1", "Мои заметки")].map(|(a, b)| (a.into(), b.into())));
    }

    #[test]
    fn a_list_that_is_partly_broken_gives_the_rest() {
        let list = r#"{"vaults":{"a1&x=1":{"path":"/a"},"b2":{},"c3":{"path":7},"d4":{"path":"/"},"e5":{"path":"/ok"},"f6":null}}"#;
        assert_eq!(read(list), [Vault { id: "e5".into(), name: "ok".into() }]);
        for broken in ["", "[]", "{", "{}", r#"{"vaults":3}"#] {
            assert!(read(broken).is_empty(), "{broken}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_writes_its_paths_in_another_way() {
        let list = r#"{"vaults":{"a1":{"path":"C:\\Users\\me\\Мои заметки"},"b2":{"path":"D:\\Zettel\\"}}}"#;
        assert_eq!(read(list).into_iter().map(|v| v.name).collect::<Vec<_>>(), ["Zettel", "Мои заметки"]);
    }
}
