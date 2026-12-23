//! The storage key lives in the macOS Keychain, never next to the data.

use std::fs::File;
use std::path::Path;

use zeroize::Zeroizing;

use crate::{Failure, storage};

type Key = Zeroizing<[u8; 32]>;

trait KeyStore {
    fn get(&self) -> Result<Option<Vec<u8>>, String>;
    fn set(&self, key: &[u8]) -> Result<(), String>;
}

/// The name of the key in the Keychain.
#[cfg(not(feature = "insecure-test-key"))]
const SERVICE: &str = if cfg!(feature = "trial-data") { "fnq-browser-trial" } else { "fnq-browser" };

pub fn load(dir: &Path, data: &Path) -> Result<Key, Failure> {
    // Two browsers starting together must agree on one new key.
    let lock = File::create(dir.join("key.lock")).map_err(storage)?;
    lock.lock().map_err(storage)?;
    #[cfg(feature = "insecure-test-key")]
    let keys = TestFile(dir.join("insecure-test.key"));
    #[cfg(not(feature = "insecure-test-key"))]
    let keys = Keychain(SERVICE);
    load_from(&keys, data.exists())
}

fn load_from(keys: &impl KeyStore, has_data: bool) -> Result<Key, Failure> {
    let keychain = |message| Failure { code: "keychain", message };
    if let Some(bytes) = keys.get().map_err(keychain)? {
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
    keys.set(&*key).map_err(keychain)?;
    Ok(key)
}

#[cfg(not(feature = "insecure-test-key"))]
struct Keychain(&'static str);

#[cfg(not(feature = "insecure-test-key"))]
impl KeyStore for Keychain {
    fn get(&self) -> Result<Option<Vec<u8>>, String> {
        const NOT_FOUND: i32 = -25300;
        match security_framework::passwords::get_generic_password(self.0, "storage-key") {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn set(&self, key: &[u8]) -> Result<(), String> {
        security_framework::passwords::set_generic_password(self.0, "storage-key", key)
            .map_err(|e| e.to_string())
    }
}

#[cfg(feature = "insecure-test-key")]
struct TestFile(std::path::PathBuf);

#[cfg(feature = "insecure-test-key")]
impl KeyStore for TestFile {
    fn get(&self) -> Result<Option<Vec<u8>>, String> {
        Ok(std::fs::read(&self.0).ok())
    }
    fn set(&self, key: &[u8]) -> Result<(), String> {
        std::fs::write(&self.0, key).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Fake(RefCell<Option<Vec<u8>>>);

    impl KeyStore for Fake {
        fn get(&self) -> Result<Option<Vec<u8>>, String> {
            Ok(self.0.borrow().clone())
        }
        fn set(&self, key: &[u8]) -> Result<(), String> {
            *self.0.borrow_mut() = Some(key.into());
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
        assert!(keys.0.borrow().is_none(), "no replacement key may be written");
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
