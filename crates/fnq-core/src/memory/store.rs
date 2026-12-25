//! `memory.fnq`: what fnq remembers of pages. Every row is sealed on its own, like the records of `data.fnq`.
//!
//! Its keys come from the storage key and a random salt in the file. Without them one sees how many rows of each
//! kind there are and how long they are. The id of a page is made from its address, so that it is found directly.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chacha20poly1305::{KeyInit, XChaCha20Poly1305};
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::store::{seal, unseal};
use crate::{Error, Result, random};

/// Raised when an older fnq could no longer understand the file. New kinds of rows are no reason.
const VERSION: i64 = 1;
/// No row unpacks to more than this.
const LONGEST: u64 = 64 * 1024 * 1024;

pub struct Memory {
    db: Connection,
    path: PathBuf,
    cipher: XChaCha20Poly1305,
    names: Zeroizing<[u8; 32]>,
}

impl Memory {
    /// Opens or creates the file. Fails with [`Error::Decrypt`] on a wrong key and with [`Error::Newer`] on a file of a newer fnq.
    pub fn open(path: &Path, key: &[u8; 32]) -> Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        // Has to stand before the first table, and gives room back when something is erased.
        db.pragma_update(None, "auto_vacuum", "FULL")?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "secure_delete", "ON")?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > VERSION {
            return Err(Error::Newer);
        }
        db.execute("CREATE TABLE IF NOT EXISTS about (name TEXT PRIMARY KEY, value BLOB NOT NULL) WITHOUT ROWID", [])?;
        db.execute("CREATE TABLE IF NOT EXISTS rows (kind TEXT, id TEXT, sealed BLOB NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID", [])?;
        db.pragma_update(None, "user_version", VERSION)?;
        // Two browsers that start together must agree on one salt.
        db.execute("INSERT OR IGNORE INTO about (name, value) VALUES ('salt', ?1)", [random::<32>()?.as_slice()])?;
        let salt: Vec<u8> = db.query_row("SELECT value FROM about WHERE name = 'salt'", [], |r| r.get(0))?;
        let source = Hkdf::<Sha256>::new(Some(&salt), key);
        let part = |name: &[u8]| {
            let mut out = Zeroizing::new([0u8; 32]);
            source.expand(name, &mut *out).map_err(|_| Error::Decrypt)?;
            Ok::<_, Error>(out)
        };
        let memory = Memory { db, path: path.to_owned(), cipher: XChaCha20Poly1305::new((&*part(b"fnq memory rows")?).into()), names: part(b"fnq memory names")? };
        memory.write(|m| match m.get::<bool>("check", "check")? {
            Some(_) => Ok(()),
            None if m.count(None)? == 0 => m.put("check", "check", &true),
            None => Err(Error::Decrypt),
        })?;
        Ok(memory)
    }

    pub fn write<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        let tx = rusqlite::Transaction::new_unchecked(&self.db, TransactionBehavior::Immediate)?;
        let out = f(self)?;
        tx.commit()?;
        Ok(out)
    }

    /// The id that belongs to an address or another name.
    pub fn id(&self, kind: &str, name: &str) -> String {
        let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&*self.names).unwrap_or_else(|_| unreachable!("any length of key will do"));
        mac.update(kind.as_bytes());
        mac.update(&[0]);
        mac.update(name.as_bytes());
        mac.finalize().into_bytes()[..16].iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn put<T: Serialize>(&self, kind: &str, id: &str, value: &T) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(value)?);
        let packed = (|| {
            let mut out = DeflateEncoder::new(Vec::new(), Compression::default());
            out.write_all(&plain)?;
            out.finish()
        })()
        .map_err(|e: std::io::Error| Error::Desktop(e.to_string()))?;
        let sealed = seal(&self.cipher, place(kind, id).as_bytes(), &packed)?;
        self.db.execute("INSERT INTO rows (kind, id, sealed) VALUES (?1, ?2, ?3) ON CONFLICT (kind, id) DO UPDATE SET sealed = excluded.sealed", params![kind, id, sealed])?;
        Ok(())
    }

    fn unpack<T: DeserializeOwned>(&self, kind: &str, id: &str, sealed: &[u8]) -> Result<T> {
        let packed = unseal(&self.cipher, place(kind, id).as_bytes(), sealed)?;
        let mut plain = Zeroizing::new(Vec::new());
        DeflateDecoder::new(&packed[..]).take(LONGEST).read_to_end(&mut plain).map_err(|_| Error::Decrypt)?;
        Ok(serde_json::from_slice(&plain)?)
    }

    pub fn get<T: DeserializeOwned>(&self, kind: &str, id: &str) -> Result<Option<T>> {
        let sealed: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM rows WHERE kind = ?1 AND id = ?2", [kind, id], |r| r.get(0)).optional()?;
        sealed.map(|s| self.unpack(kind, id, &s)).transpose()
    }

    pub fn all<T: DeserializeOwned>(&self, kind: &str) -> Result<Vec<(String, T)>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM rows WHERE kind = ?1 ORDER BY id")?;
        let rows = query.query_map([kind], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, sealed) = row?;
            let value = self.unpack(kind, &id, &sealed)?;
            Ok((id, value))
        })
        .collect()
    }

    pub fn delete(&self, kind: &str, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM rows WHERE kind = ?1 AND id = ?2", [kind, id])?;
        Ok(())
    }

    pub fn count(&self, kind: Option<&str>) -> Result<i64> {
        Ok(self.db.query_row("SELECT count(*) FROM rows WHERE ?1 IS NULL OR kind = ?1", [kind], |r| r.get(0))?)
    }

    /// How much room the rows of one id and kind take, or all of a kind.
    pub fn size(&self, kind: &str, id: Option<&str>) -> Result<i64> {
        Ok(self.db.query_row("SELECT coalesce(sum(length(sealed)), 0) FROM rows WHERE kind = ?1 AND (?2 IS NULL OR id = ?2)", params![kind, id], |r| r.get(0))?)
    }

    /// Erased rows can still stand in the log. Tells whether it is empty now: another browser may hold it.
    pub fn sweep(&self) -> Result<bool> {
        let busy: i64 = self.db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
        Ok(busy == 0)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

/// Ties a sealed row to its place.
fn place(kind: &str, id: &str) -> String {
    format!("memory:{kind}:{id}")
}
