//! The storage key lives in the macOS Keychain, never next to the data.

use std::fs::File;
use std::path::Path;

use zeroize::Zeroizing;

use crate::{Failure, storage};

type Key = Zeroizing<[u8; 32]>;

/// The name of the key in use.
pub const NOW: &str = "storage-key";
/// The key of restored data that has not taken its place yet.
pub const NEXT: &str = "storage-key-next";

/// Keys by their names.
pub trait KeyStore {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String>;
    fn set(&self, name: &str, key: &[u8]) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

/// Where the keys lie in the Keychain.
#[cfg(not(feature = "insecure-test-key"))]
const SERVICE: &str = if cfg!(feature = "trial-data") { "fnq-browser-trial" } else { "fnq-browser" };

#[cfg(feature = "insecure-test-key")]
pub fn keys(dir: &Path) -> impl KeyStore {
    TestFile(dir.join("insecure-test.key"))
}
#[cfg(not(feature = "insecure-test-key"))]
pub fn keys(_: &Path) -> impl KeyStore {
    Keychain(SERVICE)
}

pub fn load(dir: &Path, data: &Path) -> Result<Key, Failure> {
    // Two browsers starting together must agree on one new key.
    let lock = File::create(dir.join("key.lock")).map_err(storage)?;
    lock.lock().map_err(storage)?;
    load_from(&keys(dir), data.exists())
}

fn load_from(keys: &impl KeyStore, has_data: bool) -> Result<Key, Failure> {
    let keychain = |message| Failure { code: "keychain", message };
    if let Some(bytes) = keys.get(NOW).map_err(keychain)? {
        let bytes = Zeroizing::new(bytes);
        let key = bytes
            .as_slice()
            .try_into()
            .map_err(|_| keychain("the saved key has the wrong size".into()))?;
        return Ok(Zeroizing::new(key));
    }
    if has_data {
        // A new key would make the existing data look empty or broken.
        return Err(Failure {
            code: "key_missing",
            message: "fnq data exists but its key is not in the Keychain".into(),
        });
    }
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(&mut *key).map_err(|e| keychain(e.to_string()))?;
    keys.set(NOW, &*key).map_err(keychain)?;
    Ok(key)
}

#[cfg(not(feature = "insecure-test-key"))]
pub const NOT_FOUND: i32 = -25300;

#[cfg(not(feature = "insecure-test-key"))]
struct Keychain(&'static str);

#[cfg(not(feature = "insecure-test-key"))]
impl KeyStore for Keychain {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        match security_framework::passwords::get_generic_password(self.0, name) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn set(&self, name: &str, key: &[u8]) -> Result<(), String> {
        security_framework::passwords::set_generic_password(self.0, name, key)
            .map_err(|e| e.to_string())
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        match security_framework::passwords::delete_generic_password(self.0, name) {
            Err(e) if e.code() != NOT_FOUND => Err(e.to_string()),
            _ => Ok(()),
        }
    }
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
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(std::fs::read(self.path(name)).ok())
    }
    fn set(&self, name: &str, key: &[u8]) -> Result<(), String> {
        std::fs::write(self.path(name), key).map_err(|e| e.to_string())
    }
    fn delete(&self, name: &str) -> Result<(), String> {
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
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
            Ok(self.0.borrow().get(name).cloned())
        }
        fn set(&self, name: &str, key: &[u8]) -> Result<(), String> {
            self.0.borrow_mut().insert(name.into(), key.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), String> {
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

    /// Uses the real login Keychain under a separate name and cleans up after itself.
    #[cfg(not(feature = "insecure-test-key"))]
    #[test]
    #[ignore = "touches the login Keychain; run with --ignored"]
    fn keychain_round_trip() {
        const NAME: &str = "fnq-browser-test";
        let first = load_from(&Keychain(NAME), false).ok().unwrap();
        let again = load_from(&Keychain(NAME), true).ok().unwrap();
        security_framework::passwords::delete_generic_password(NAME, "storage-key").unwrap();
        assert_eq!(*first, *again);
        assert_eq!(load_from(&Keychain(NAME), true).err().unwrap().code, "key_missing");
    }
}
