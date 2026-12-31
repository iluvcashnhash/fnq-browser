//! The storage key lives in the store of the system, never open next to the data.

use std::fs::File;
use std::path::Path;

use zeroize::Zeroizing;

use crate::{Failure, storage};

type Key = Zeroizing<[u8; 32]>;

/// The name of the key in use.
pub const NOW: &str = "storage-key";
/// The key of restored data that has not taken its place yet.
pub const NEXT: &str = "storage-key-next";

/// Belongs to the password of the vault, and to this computer alone.
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
const COMPUTER: &str = "vault-computer";

/// Keys by their names.
pub trait KeyStore {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Failure>;
    fn set(&self, name: &str, key: &[u8]) -> Result<(), Failure>;
    fn delete(&self, name: &str) -> Result<(), Failure>;
}

/// Where the keys lie in the store of the system.
#[cfg(not(feature = "insecure-test-key"))]
const SERVICE: &str = if cfg!(feature = "trial-data") { "fnq-browser-trial" } else { "fnq-browser" };

#[cfg(feature = "insecure-test-key")]
pub fn keys(dir: &Path) -> impl KeyStore {
    TestFile(dir.join("insecure-test.key"))
}
#[cfg(not(feature = "insecure-test-key"))]
pub fn keys(dir: &Path) -> impl KeyStore {
    crate::system::Keys::new(SERVICE, dir)
}

pub fn load(dir: &Path, data: &Path) -> Result<Key, Failure> {
    // Two browsers starting together must agree on one new key.
    let lock = File::create(dir.join("key.lock")).map_err(storage)?;
    lock.lock().map_err(storage)?;
    load_from(&keys(dir), data.exists())
}

fn load_from(keys: &impl KeyStore, has_data: bool) -> Result<Key, Failure> {
    if let Some(bytes) = keys.get(NOW)? {
        let bytes = Zeroizing::new(bytes);
        let key = bytes
            .as_slice()
            .try_into()
            .map_err(|_| Failure { code: "keychain", message: "the saved key has the wrong size".into() })?;
        return Ok(Zeroizing::new(key));
    }
    if has_data {
        // A new key would make the existing data look empty or broken.
        return Err(Failure {
            code: "key_missing",
            message: "fnq data exists but its key is not in the store of the system".into(),
        });
    }
    let key = fresh()?;
    keys.set(NOW, &*key)?;
    Ok(key)
}

fn fresh() -> Result<Key, Failure> {
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(&mut *key).map_err(|e| Failure { code: "keychain", message: e.to_string() })?;
    Ok(key)
}

/// What the password of the vault needs besides the password. `make` makes one if there is none.
#[cfg(any(not(target_os = "macos"), feature = "insecure-test-key"))]
pub fn computer(dir: &Path, make: bool) -> Result<Option<Zeroizing<Vec<u8>>>, Failure> {
    let lock = File::create(dir.join("key.lock")).map_err(storage)?;
    lock.lock().map_err(storage)?;
    let keys = keys(dir);
    match keys.get(COMPUTER) {
        Ok(None) => {}
        // One that does not open is of no use any more, and the recovery code opens the vault without it.
        Err(e) if e.code == "key_missing" => {}
        other => return Ok(other?.map(Zeroizing::new)),
    }
    if !make {
        return Ok(None);
    }
    let key = fresh()?;
    keys.set(COMPUTER, &*key)?;
    Ok(Some(Zeroizing::new(key.to_vec())))
}

#[cfg(feature = "insecure-test-key")]
struct TestFile(std::path::PathBuf);

#[cfg(feature = "insecure-test-key")]
impl TestFile {
    fn path(&self, name: &str) -> std::path::PathBuf {
        if name == NOW { self.0.clone() } else { self.0.with_file_name(name) }
    }
}

#[cfg(feature = "insecure-test-key")]
impl KeyStore for TestFile {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Failure> {
        Ok(std::fs::read(self.path(name)).ok())
    }
    fn set(&self, name: &str, key: &[u8]) -> Result<(), Failure> {
        std::fs::write(self.path(name), key).map_err(storage)
    }
    fn delete(&self, name: &str) -> Result<(), Failure> {
        let _ = std::fs::remove_file(self.path(name));
        Ok(())
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[derive(Default)]
    pub struct Fake(pub RefCell<HashMap<String, Vec<u8>>>);

    impl KeyStore for Fake {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Failure> {
            Ok(self.0.borrow().get(name).cloned())
        }
        fn set(&self, name: &str, key: &[u8]) -> Result<(), Failure> {
            self.0.borrow_mut().insert(name.into(), key.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), Failure> {
            self.0.borrow_mut().remove(name);
            Ok(())
        }
    }

    #[test]
    fn key_is_made_once_and_reused() {
        let keys = Fake::default();
        let first = load_from(&keys, false).ok().unwrap();
        assert_ne!(*first, [0; 32]);
        assert_eq!(*first, *load_from(&keys, true).ok().unwrap());
    }

    #[test]
    fn existing_data_without_a_key_is_an_error() {
        let keys = Fake::default();
        assert_eq!(load_from(&keys, true).err().unwrap().code, "key_missing");
        assert!(keys.0.borrow().is_empty(), "no replacement key may be written");
    }

    /// Uses the real store of the system under a separate name and cleans up after itself.
    #[cfg(not(feature = "insecure-test-key"))]
    #[test]
    #[ignore = "touches the real store of keys; run with --ignored"]
    fn round_trip_in_the_real_store() {
        const NAME: &str = "fnq-browser-test";
        let dir = tempfile::tempdir().unwrap();
        let keys = || crate::system::Keys::new(NAME, dir.path());
        let told = |f: Failure| format!("{}: {}", f.code, f.message);
        let _ = keys().delete(NOW);
        let first = load_from(&keys(), false).map_err(told).unwrap();
        assert_eq!(*first, *load_from(&keys(), true).map_err(told).unwrap());
        // Another one in the same place, as after restoring a backup, and a second name beside it.
        keys().set(NOW, &[7; 32]).map_err(told).unwrap();
        keys().set(NEXT, &[8; 32]).map_err(told).unwrap();
        assert_eq!(keys().get(NOW).map_err(told).unwrap().unwrap(), [7; 32]);
        assert_eq!(keys().get(NEXT).map_err(told).unwrap().unwrap(), [8; 32]);
        for file in std::fs::read_dir(dir.path()).unwrap() {
            let bytes = std::fs::read(file.unwrap().path()).unwrap();
            assert!(!bytes.windows(32).any(|w| w == [7; 32]), "a key lies open on the disk");
        }
        keys().delete(NOW).map_err(told).unwrap();
        keys().delete(NEXT).map_err(told).unwrap();
        keys().delete(NOW).map_err(told).unwrap();
        assert_eq!(load_from(&keys(), true).err().unwrap().code, "key_missing");
    }
}
