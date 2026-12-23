//! SQLite file in which every record is sealed separately.
//!
//! Only random ids and ciphertext sizes are visible without the key.

use std::cell::RefCell;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::model::{ArchivedTab, Art, Board, Book, Card, Folder, Item, embeds};
use crate::quarantine::Quarantined;
use crate::vault::Enrolled;
use crate::vault_item::VaultItem;
use crate::{Error, Result, random};

const NONCE_LEN: usize = 24;
/// How much longer sealed bytes are than plain ones.
pub(crate) const SEAL_LEN: usize = NONCE_LEN + 16;
const CHECK_ID: &str = "check";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Record {
    Check,
    Folder(Folder),
    Board(Board),
    Card(Card),
    Quarantined(Quarantined),
    Archived(ArchivedTab),
    Book(Book),
    /// Only ever stored in the vault file.
    Vault(VaultItem),
    /// The vault's unlock methods, sealed so that nobody can swap a public key.
    Methods { list: Vec<Enrolled> },
}

pub struct Store {
    db: Connection,
    files: PathBuf,
    cipher: XChaCha20Poly1305,
    /// What was just taken out of folders, so that it can be put back. Never written to disk.
    pub(crate) removed: RefCell<Vec<Removed>>,
}

pub(crate) struct Removed {
    pub folder: String,
    pub at: usize,
    pub item: Item,
}

impl Store {
    /// Opens or creates the file. Fails with [`Error::Decrypt`] on a wrong key.
    pub fn open(path: &Path, key: Zeroizing<[u8; 32]>) -> Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "secure_delete", "ON")?;
        db.execute(
            "CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID",
            [],
        )?;
        // The contents of books. They are large, so they stay out of what every request reads.
        db.execute(
            "CREATE TABLE IF NOT EXISTS leaves (book TEXT, kind INTEGER, at INTEGER, sealed BLOB NOT NULL, PRIMARY KEY (book, kind, at)) WITHOUT ROWID",
            [],
        )?;
        let store = Store {
            db,
            files: path.with_extension("files"),
            cipher: XChaCha20Poly1305::new((&*key).into()),
            removed: RefCell::default(),
        };
        store.write(|s| match s.get(CHECK_ID) {
            Ok(_) => Ok(()),
            Err(Error::NotFound) if s.is_empty()? => s.put(CHECK_ID, &Record::Check),
            Err(Error::NotFound) => Err(Error::Decrypt),
            Err(e) => Err(e),
        })?;
        Ok(store)
    }

    /// Runs `f` in one transaction that holds the write lock from the start,
    /// so a read followed by a write cannot interleave with another process.
    pub fn write<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        let tx = rusqlite::Transaction::new_unchecked(&self.db, TransactionBehavior::Immediate)?;
        let out = f(self)?;
        tx.commit()?;
        Ok(out)
    }

    /// Fails with [`Error::Decrypt`] once another process has replaced the key.
    pub(crate) fn check(&self) -> Result<()> {
        self.get(CHECK_ID).map(drop)
    }

    fn is_empty(&self) -> Result<bool> {
        Ok(self
            .db
            .query_row("SELECT count(*) FROM records", [], |r| r.get::<_, i64>(0))?
            == 0)
    }

    pub fn put(&self, id: &str, record: &Record) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(record)?);
        let blob = seal(&self.cipher, id.as_bytes(), &plain)?;
        self.db.execute(
            "INSERT INTO records (id, sealed) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed",
            params![id, blob],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<Record> {
        let blob: Option<Vec<u8>> = self
            .db
            .query_row("SELECT sealed FROM records WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        self.unseal(id, &blob.ok_or(Error::NotFound)?)
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM records WHERE id = ?1", [id])?;
        Ok(())
    }

    fn all(&self) -> Result<Vec<Record>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM records")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            self.unseal(&id, &blob)
        })
        .collect()
    }

    pub fn folders(&self) -> Result<Vec<Folder>> {
        let mut out: Vec<Folder> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Folder(f) => Some(f),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| (a.order, &a.id).cmp(&(b.order, &b.id)));
        Ok(out)
    }

    pub fn boards(&self) -> Result<Vec<Board>> {
        let mut out: Vec<Board> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Board(b) => Some(b),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| (a.order, &a.id).cmp(&(b.order, &b.id)));
        Ok(out)
    }

    pub fn cards(&self) -> Result<Vec<Card>> {
        let mut out: Vec<Card> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Card(c) => Some(c),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| (a.created, &a.id).cmp(&(b.created, &b.id)));
        Ok(out)
    }

    /// The shelf, the book that was opened last first.
    pub fn books(&self) -> Result<Vec<Book>> {
        let mut out: Vec<Book> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Book(b) => Some(b),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| (b.opened.max(b.added), &a.id).cmp(&(a.opened.max(a.added), &b.id)));
        Ok(out)
    }

    /// The folder with pictures and other files of the boards.
    pub(crate) fn files(&self) -> &Path {
        &self.files
    }

    /// Ids of all files that folders and cards use, cards in the trash included.
    pub(crate) fn media(&self) -> Result<HashSet<String>> {
        let mut used = HashSet::new();
        for record in self.all()? {
            match record {
                Record::Card(card) => {
                    used.extend(embeds(&card.body).map(|e| e.file.to_owned()));
                    if let Some(Art::Media { file, .. }) = card.art {
                        used.insert(file);
                    }
                }
                Record::Book(b) => used.extend(b.files().map(str::to_owned)),
                Record::Folder(mut f) => used.extend(f.look.pictures().map(|p| p.file.clone())),
                _ => {}
            }
        }
        Ok(used)
    }

    pub(crate) fn seal(&self, aad: &[u8], plain: &[u8]) -> Result<Vec<u8>> {
        seal(&self.cipher, aad, plain)
    }

    pub(crate) fn unseal_part(&self, aad: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        unseal(&self.cipher, aad, sealed)
    }

    pub fn quarantined(&self) -> Result<Vec<Quarantined>> {
        Ok(self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Quarantined(q) => Some(q),
                _ => None,
            })
            .collect())
    }

    /// Tabs that were put away, the latest first.
    pub fn archived(&self) -> Result<Vec<ArchivedTab>> {
        let mut out: Vec<ArchivedTab> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Archived(t) => Some(t),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| (b.when, &a.id).cmp(&(a.when, &b.id)));
        Ok(out)
    }

    pub fn vault_items(&self) -> Result<Vec<VaultItem>> {
        Ok(self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Vault(v) => Some(v),
                _ => None,
            })
            .collect())
    }

    fn unseal(&self, id: &str, blob: &[u8]) -> Result<Record> {
        Ok(serde_json::from_slice(&unseal(&self.cipher, id.as_bytes(), blob)?)?)
    }

    pub(crate) fn db(&self) -> &Connection {
        &self.db
    }

    /// Encrypts every record again under `key`, together with `also`, in one
    /// transaction. After a crash the file is entirely old or entirely new.
    pub(crate) fn rekey(&mut self, key: &[u8; 32], also: impl FnOnce(&Self) -> Result<()>) -> Result<()> {
        let fresh = XChaCha20Poly1305::new(key.into());
        self.write(|s| {
            also(s)?;
            let rows: Vec<(String, Vec<u8>)> = s
                .db
                .prepare("SELECT id, sealed FROM records")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            for (id, blob) in rows {
                let plain = unseal(&s.cipher, id.as_bytes(), &blob)?;
                s.db.execute(
                    "UPDATE records SET sealed = ?2 WHERE id = ?1",
                    params![id, seal(&fresh, id.as_bytes(), &plain)?],
                )?;
            }
            Ok(())
        })?;
        self.cipher = fresh;
        // Clears pages sealed with the old key out of the write-ahead log.
        self.db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        Ok(())
    }
}

/// Nonce followed by ciphertext. `aad` ties the result to its place.
pub(crate) fn seal(cipher: &XChaCha20Poly1305, aad: &[u8], plain: &[u8]) -> Result<Vec<u8>> {
    let nonce: [u8; NONCE_LEN] = random()?;
    let sealed = cipher
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: plain, aad })
        .map_err(|_| Error::Decrypt)?;
    Ok([nonce.as_slice(), &sealed].concat())
}

pub(crate) fn unseal(cipher: &XChaCha20Poly1305, aad: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let (nonce, sealed) = blob.split_at_checked(NONCE_LEN).ok_or(Error::Decrypt)?;
    cipher
        .decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad })
        .map(Zeroizing::new)
        .map_err(|_| Error::Decrypt)
}
