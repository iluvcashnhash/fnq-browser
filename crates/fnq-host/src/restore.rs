//! Puts restored data in the place of what is there.
//!
//! A restored backup waits, complete and checked, in a folder next to the data. The swap itself happens when
//! this program starts, before anything is open. Every step can be done again, so that a Mac that goes off in
//! the middle ends up with all of it after the next start. What was there before is put aside and never erased.

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use fnq_core::backup::{Head, Opened, complete};
use serde::{Deserialize, Serialize};

use crate::Failure;
use crate::key::{KeyStore, NEXT, NOW};
use crate::places::{fail, trouble};

/// The folder in which a backup is opened.
const WAITING: &str = "restore";
/// Written last. Without it the folder is only an attempt.
const READY: &str = "restore.json";
const PATIENCE: Duration = Duration::from_secs(15);

#[derive(Serialize, Deserialize)]
struct Ready {
    /// Where the present data goes.
    aside: String,
    vault: bool,
    new_key: bool,
}

fn keychain(message: String) -> Failure {
    fail("keychain", message)
}

pub fn is_waiting(dir: &Path) -> bool {
    dir.join(READY).exists()
}

/// An empty folder to open a backup in. An earlier one that was not wanted goes away.
pub fn room(dir: &Path) -> Result<PathBuf, Failure> {
    match fs::remove_file(dir.join(READY)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(trouble(e)),
        _ => {}
    }
    let room = dir.join(WAITING);
    match fs::remove_dir_all(&room) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(trouble(e)),
        _ => {}
    }
    crate::install::private_dir(&room).map_err(trouble)?;
    Ok(room)
}

/// Makes an opened backup, with all its parts in it, ready for the swap.
pub fn prepare(dir: &Path, keys: &impl KeyStore, opened: Opened) -> Result<(), Failure> {
    complete(&opened).map_err(|_| fail("backup_incomplete", "parts of the backup are missing"))?;
    let Opened { head: Head { made, .. }, key, store, .. } = opened;
    drop(store); // closing folds the write-ahead log into the file
    let room = dir.join(WAITING);
    if room.join("data.fnq-wal").exists() {
        return Err(fail("backup_failed", "the restored data is still open"));
    }
    let new_key = keys.get(NOW).map_err(keychain)?.as_deref() != Some(key.as_slice());
    if new_key {
        keys.set(NEXT, key.as_slice()).map_err(keychain)?;
    }
    let ready = Ready { aside: free_name(dir, made), vault: room.join("vault.fnq").exists(), new_key };
    let fresh = dir.join("restore.json.new");
    let write = || -> io::Result<()> {
        let file = File::create(&fresh)?;
        serde_json::to_writer(&file, &ready)?;
        file.sync_all()?;
        fs::rename(&fresh, dir.join(READY))
    };
    write().map_err(trouble)
}

/// Named after the backup that came instead, with a number if there is one already.
fn free_name(dir: &Path, made: i64) -> String {
    let base = format!("before restoring {}", fnq_core::backup::name(made, "0").split(' ').skip(1).take(2).collect::<Vec<_>>().join(" "));
    (1..).map(|n| if n == 1 { base.clone() } else { format!("{base} {n}") }).find(|name| !dir.join(name).exists()).unwrap_or(base)
}

/// Swaps if something waits. The answer has to be held as long as data is open: it keeps others from swapping.
pub fn finish(dir: &Path, keys: &impl KeyStore) -> io::Result<File> {
    let lock = File::create(dir.join("data.lock"))?;
    if is_waiting(dir) {
        // The program that ran before this one may still be closing. A second browser may be open for days.
        let until = Instant::now() + PATIENCE;
        loop {
            match lock.try_lock() {
                Ok(()) => {
                    if let Err(e) = swap(dir, keys) {
                        eprintln!("fnq-host: the restored data is not in place yet: {}", e.message);
                    }
                    lock.unlock()?;
                    break;
                }
                Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(100)),
                Err(_) => break,
            }
        }
    }
    lock.lock_shared()?;
    Ok(lock)
}

fn swap(dir: &Path, keys: &impl KeyStore) -> Result<(), Failure> {
    let ready: Ready = serde_json::from_slice(&fs::read(dir.join(READY)).map_err(trouble)?).map_err(|e| fail("backup_failed", e))?;
    let (room, aside) = (dir.join(WAITING), dir.join(&ready.aside));
    crate::install::private_dir(&aside).map_err(trouble)?;
    let mut sets: Vec<(&str, &[&str])> = vec![("data.files", &["data.files"]), ("data.fnq", &["data.fnq-wal", "data.fnq-shm", "data.fnq"])];
    if ready.vault {
        sets.push(("vault.fnq", &["vault.fnq-wal", "vault.fnq-shm", "vault.fnq"]));
    }
    for (fresh, old) in sets {
        // Once the fresh one has left the folder, what lies in the place is the restored data.
        if !room.join(fresh).exists() {
            continue;
        }
        for name in old {
            let (from, to) = (dir.join(name), aside.join(name));
            if from.exists() && !to.exists() {
                fs::rename(from, to).map_err(trouble)?;
            }
        }
        fs::rename(room.join(fresh), dir.join(fresh)).map_err(trouble)?;
    }
    // What was read is in no backup. With another key it would not open any more, so it goes where its key goes.
    if ready.new_key {
        for name in ["memory.fnq-wal", "memory.fnq-shm", "memory.fnq"] {
            let (from, to) = (dir.join(name), aside.join(name));
            if from.exists() && !to.exists() {
                fs::rename(from, to).map_err(trouble)?;
            }
        }
    }
    if ready.new_key
        && let Some(next) = keys.get(NEXT).map_err(keychain)?
    {
        // The data that was put aside opens with this one.
        let old_name = format!("{NOW} {}", ready.aside);
        if let Some(old) = keys.get(NOW).map_err(keychain)?
            && old != next
        {
            keys.set(&old_name, &old).map_err(keychain)?;
        }
        keys.set(NOW, &next).map_err(keychain)?;
        keys.delete(NEXT).map_err(keychain)?;
    }
    fs::remove_file(dir.join(READY)).map_err(trouble)?;
    let _ = fs::remove_dir_all(room);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::key::tests::Fake;
    use fnq_core::backup::{Order, make, open};
    use fnq_core::store::{Record, Store};
    use fnq_core::vault::{new_recovery, recovery_public};
    use std::cell::Cell;

    const OLD: [u8; 32] = [1; 32];
    const NEW: [u8; 32] = [2; 32];

    fn mark(path: &Path, key: [u8; 32], id: &str) {
        Store::open(path, key.into()).unwrap_or_else(|_| panic!("{id}")).put(id, &Record::Check).unwrap();
    }
    fn has(path: &Path, key: [u8; 32], id: &str) -> bool {
        Store::open(path, key.into()).is_ok_and(|s| s.get(id).is_ok())
    }

    /// Data with another key, and a backup that is ready to take its place.
    fn waiting(keys: &Fake) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let from = tempfile::tempdir().unwrap();
        mark(&from.path().join("x.fnq"), NEW, "restored");
        let (code, _) = new_recovery().unwrap();
        let store = Store::open(&from.path().join("x.fnq"), NEW.into()).unwrap();
        let made = make(&store, from.path(), &Order { public: &recovery_public(&code).unwrap(), source: "ab", key: &NEW.into(), vault: None, settings: &serde_json::Value::Null, now: 0 }).unwrap();
        let room = room(dir.path()).ok().unwrap();
        prepare(dir.path(), keys, open(&made.file, &code, &room).unwrap()).ok().unwrap();
        dir
    }

    fn with_old(dir: &Path, keys: &Fake) {
        mark(&dir.join("data.fnq"), OLD, "old");
        fs::create_dir_all(dir.join("data.files")).unwrap();
        fs::write(dir.join("data.files/0a"), "old file").unwrap();
        fs::write(dir.join("vault.fnq"), "the vault").unwrap();
        fs::write(dir.join("memory.fnq"), "what was read").unwrap();
        keys.set(NOW, &OLD).unwrap();
    }

    fn all_right(dir: &Path, keys: &Fake) {
        let aside = dir.join("before restoring 1970-01-01 00-00-00");
        assert!(!is_waiting(dir) && !dir.join(WAITING).exists());
        assert_eq!(keys.get(NOW).unwrap().unwrap(), NEW);
        assert_eq!(keys.get(NEXT).unwrap(), None);
        assert!(has(&dir.join("data.fnq"), NEW, "restored"));
        assert!(!dir.join("data.files/0a").exists());
        let old: [u8; 32] = keys.get("storage-key before restoring 1970-01-01 00-00-00").unwrap().unwrap().try_into().unwrap();
        assert!(has(&aside.join("data.fnq"), old, "old"));
        assert_eq!(fs::read_to_string(aside.join("data.files/0a")).unwrap(), "old file");
        assert_eq!(fs::read_to_string(dir.join("vault.fnq")).unwrap(), "the vault", "a backup without passwords leaves those that are here");
        assert_eq!(fs::read_to_string(aside.join("memory.fnq")).unwrap(), "what was read", "it opens only with the old key");
        assert!(!dir.join("memory.fnq").exists());
    }

    #[test]
    fn a_new_mac_and_one_with_other_data() {
        let keys = Fake::default();
        let dir = waiting(&keys);
        drop(finish(dir.path(), &keys).unwrap());
        assert!(has(&dir.path().join("data.fnq"), NEW, "restored"));

        let keys = Fake::default();
        let dir = waiting(&keys);
        with_old(dir.path(), &keys);
        drop(finish(dir.path(), &keys).unwrap());
        all_right(dir.path(), &keys);
        drop(finish(dir.path(), &keys).unwrap()); // nothing waits any more
        all_right(dir.path(), &keys);
    }

    /// Keys that fail at the n-th call, as if the Mac went off there.
    struct Weak<'a>(&'a Fake, Cell<u32>);
    impl Weak<'_> {
        fn step(&self) -> Result<(), String> {
            self.1.set(self.1.get().wrapping_sub(1));
            if self.1.get() == 0 { Err("off".into()) } else { Ok(()) }
        }
    }
    impl KeyStore for Weak<'_> {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
            self.step()?;
            self.0.get(name)
        }
        fn set(&self, name: &str, key: &[u8]) -> Result<(), String> {
            self.step()?;
            self.0.set(name, key)
        }
        fn delete(&self, name: &str) -> Result<(), String> {
            self.step()?;
            self.0.delete(name)
        }
    }

    #[test]
    fn a_swap_that_stops_anywhere_is_finished_later() {
        for stop in 1..=5 {
            let keys = Fake::default();
            let dir = waiting(&keys);
            with_old(dir.path(), &keys);
            assert!(swap(dir.path(), &Weak(&keys, Cell::new(stop))).is_err(), "{stop}");
            assert!(is_waiting(dir.path()));
            drop(finish(dir.path(), &keys).unwrap());
            all_right(dir.path(), &keys);
        }
        // Between the files: what has been moved so far is moved here by hand, one more each time.
        let steps = ["data.files>", "data.files<", "data.fnq>", "data.fnq<"];
        for stop in 1..=steps.len() {
            let keys = Fake::default();
            let dir = waiting(&keys);
            with_old(dir.path(), &keys);
            let aside = dir.path().join("before restoring 1970-01-01 00-00-00");
            fs::create_dir(&aside).unwrap();
            for step in &steps[..stop] {
                let (name, way) = step.split_at(step.len() - 1);
                let (from, to) = if way == ">" { (dir.path().join(name), aside.join(name)) } else { (dir.path().join(WAITING).join(name), dir.path().join(name)) };
                fs::rename(from, to).unwrap();
            }
            drop(finish(dir.path(), &keys).unwrap());
            all_right(dir.path(), &keys);
        }
    }

    #[test]
    fn nobody_swaps_under_open_data() {
        let keys = Fake::default();
        let dir = waiting(&keys);
        with_old(dir.path(), &keys);
        let other = File::create(dir.path().join("data.lock")).unwrap();
        other.lock_shared().unwrap();
        let mine = File::create(dir.path().join("data.lock")).unwrap();
        assert!(mine.try_lock().is_err());
        drop(other);
        drop(finish(dir.path(), &keys).unwrap());
        all_right(dir.path(), &keys);
    }
}
