//! What a device remembers about its exchanges: `meet.fnq`, a file of its own next to the data, sealed with the
//! key of the data, and a mark that lies in the data itself.
//!
//! The mark is what counts. Everything in `meet.fnq` is written before the data changes and tidied up afterwards,
//! so whatever a crash leaves there that no mark names has never happened.

use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use fnq_core::rows::{self, Row};
use fnq_core::store::Store;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::channel::{Secret, keys};
use crate::error::{Error, Result};
use crate::state::{Key, State, hash};

/// How long what an exchange has replaced or removed is kept.
pub const KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// Another device that was paired with this one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Peer {
    /// Follows from the key, so the same device keeps it when it is paired again.
    pub id: String,
    pub name: String,
    pub key: [u8; 32],
    pub paired: i64,
    /// When the last exchange was. 0 if there was none.
    pub seen: i64,
    /// Where a computer can be found, the best place first.
    pub addresses: Vec<String>,
}

pub fn id_of(key: &[u8; 32]) -> String {
    hash(key)
}

/// What an exchange has changed here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    pub id: String,
    /// Empty if it was not an exchange, but undoing one or bringing something back.
    pub peer: String,
    pub name: String,
    pub when: i64,
    /// What was replaced or removed.
    pub before: Vec<Row>,
    /// What has come instead or in addition.
    pub after: Vec<Row>,
}

/// The state with which this device began, if its data came out of a backup of the computer.
#[derive(Debug, Serialize, Deserialize)]
pub struct Origin {
    /// The number that the computer's data got right before that backup.
    pub copy: String,
    pub rows: Vec<Row>,
}

/// A state that an exchange has left behind.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Past {
    /// Which state of the phone this is, if it is not the result.
    pub offer: String,
    pub rows: Vec<Row>,
    /// Items that only the phone has: programs and files that are not from here.
    pub apart: BTreeSet<String>,
}

const COPIES: &str = "copies";
/// With one backup a day more than a year.
const MAX_COPIES: usize = 500;

/// The numbers of all backups that this data has lived through.
pub fn copies(store: &Store) -> Result<Vec<String>> {
    match rows::mark(store, COPIES) {
        Ok(plain) => Ok(plain.and_then(|p| serde_json::from_slice(&p).ok()).unwrap_or_default()),
        Err(fnq_core::Error::Decrypt) => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

pub fn add_copy(store: &Store) -> Result<()> {
    write(store, |s| {
        let mut all = copies(s)?;
        all.push(fnq_core::new_id()?);
        let extra = all.len().saturating_sub(MAX_COPIES);
        all.drain(..extra);
        Ok(rows::set_mark(s, COPIES, Some(&serde_json::to_vec(&all)?))?)
    })
}

/// Lies in the data and changes in one step with it. Data that comes back from a backup brings an old one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Mark {
    /// The exchange on whose result this data goes on.
    pub agreed: Option<String>,
    /// The states that a phone has sent since then without hearing how it ended.
    pub offers: Vec<String>,
    /// Rows for which nothing counts as agreed any more.
    pub forget: Vec<Key>,
    /// The last exchange that has changed something here, if it can still be undone.
    pub last: Option<String>,
}

impl Mark {
    pub fn load(store: &Store, peer: &str) -> Result<Self> {
        match rows::mark(store, peer) {
            Ok(plain) => Ok(plain.and_then(|p| serde_json::from_slice(&p).ok()).unwrap_or_default()),
            // From data with another key. It says nothing about this one.
            Err(fnq_core::Error::Decrypt) => Ok(Mark::default()),
            Err(e) => Err(e.into()),
        }
    }

    pub fn save(&self, store: &Store, peer: &str) -> Result<()> {
        Ok(rows::set_mark(store, peer, Some(&serde_json::to_vec(self)?))?)
    }
}

/// [`Store::write`] for work that can also fail in ways which the core does not know.
pub fn write<T>(store: &Store, f: impl FnOnce(&Store) -> Result<T>) -> Result<T> {
    let mut other = None;
    let done = store.write(|s| {
        f(s).map_err(|e| match e {
            Error::Core(e) => e,
            e => {
                other = Some(e);
                fnq_core::Error::NotFound
            }
        })
    });
    done.map_err(|e| other.unwrap_or(Error::Core(e)))
}

#[derive(Serialize, Deserialize)]
struct Own {
    private: Secret,
    public: [u8; 32],
}

pub const PEER: &str = "peer";
/// The result of an exchange, under `peer/exchange`. Only the computer keeps it.
pub const AGREED: &str = "agreed";
/// What the phone had sent, until it is certain that it has written the result.
pub const SENT: &str = "sent";
pub const KEPT: &str = "kept";
pub const ORIGIN: &str = "origin";

pub struct Ledger<'a> {
    store: &'a Store,
    db: Connection,
}

impl<'a> Ledger<'a> {
    pub fn open(store: &'a Store) -> Result<Self> {
        let db = Connection::open(rows::beside(store, "meet.fnq"))?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "secure_delete", "ON")?;
        db.execute("CREATE TABLE IF NOT EXISTS notes (kind TEXT, id TEXT, sealed BLOB NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID", [])?;
        Ok(Ledger { store, db })
    }

    /// The keys of this device. They are made when they are first needed.
    pub fn own(&self) -> Result<(Secret, [u8; 32])> {
        let tx = rusqlite::Transaction::new_unchecked(&self.db, TransactionBehavior::Immediate)?;
        let own = match self.get::<Own>("own", "") {
            Ok(Some(own)) => own,
            Ok(None) => self.new_own()?,
            Err(Error::Core(fnq_core::Error::Decrypt)) => {
                // It belongs to data with another key that lay here before. Nobody can open it any more.
                self.db.execute("DELETE FROM notes", [])?;
                self.new_own()?
            }
            Err(e) => return Err(e),
        };
        tx.commit()?;
        Ok((own.private, own.public))
    }

    fn new_own(&self) -> Result<Own> {
        let (private, public) = keys()?;
        let own = Own { private, public };
        self.put("own", "", &own)?;
        Ok(own)
    }

    pub fn get<T: DeserializeOwned>(&self, kind: &str, id: &str) -> Result<Option<T>> {
        let blob: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM notes WHERE kind = ?1 AND id = ?2", [kind, id], |r| r.get(0)).optional()?;
        let Some(blob) = blob else { return Ok(None) };
        Ok(Some(serde_json::from_slice(&rows::unseal(self.store, &format!("{kind}:{id}"), &blob)?)?))
    }

    pub fn put(&self, kind: &str, id: &str, what: &impl Serialize) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(what)?);
        let blob = rows::seal(self.store, &format!("{kind}:{id}"), &plain)?;
        self.db.execute("INSERT OR REPLACE INTO notes (kind, id, sealed) VALUES (?1, ?2, ?3)", params![kind, id, blob])?;
        Ok(())
    }

    pub fn drop(&self, kind: &str, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM notes WHERE kind = ?1 AND id = ?2", [kind, id])?;
        Ok(())
    }

    /// Everything of one kind. What cannot be opened is left out.
    pub fn all<T: DeserializeOwned>(&self, kind: &str) -> Result<Vec<T>> {
        let ids: Vec<String> = self.db.prepare("SELECT id FROM notes WHERE kind = ?1 ORDER BY id")?.query_map([kind], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids.iter().filter_map(|id| self.get(kind, id).ok().flatten()).collect())
    }

    pub fn peers(&self) -> Result<Vec<Peer>> {
        self.all(PEER)
    }

    /// Forgets the results of all exchanges with a partner except one.
    pub fn only(&self, peer: &str, exchange: &str) -> Result<()> {
        let (from, own) = (format!("{peer}/"), format!("{peer}/{exchange}"));
        self.db.execute("DELETE FROM notes WHERE kind IN (?1, ?2) AND substr(id, 1, ?3) = ?4 AND id != ?5", params![AGREED, SENT, from.len() as i64, from, own])?;
        Ok(())
    }

    /// Where files lie that the data has lost through an exchange.
    pub fn files(&self) -> PathBuf {
        rows::beside(self.store, "meet.files")
    }

    /// Removes what was kept long enough.
    pub fn tidy(&self, now: i64) -> Result<()> {
        let (old, stay): (Vec<Kept>, Vec<Kept>) = self.all::<Kept>(KEPT)?.into_iter().partition(|k| now - k.when > KEEP_MS);
        for kept in &old {
            self.drop(KEPT, &kept.id)?;
        }
        let Ok(files) = fs::read_dir(self.files()) else { return Ok(()) };
        let used: HashSet<String> = stay.iter().flat_map(|k| &k.before).flat_map(rows::files_of).collect();
        for file in files.flatten().filter(|f| !used.contains(&*f.file_name().to_string_lossy())) {
            let _ = fs::remove_file(file.path());
        }
        Ok(())
    }

    /// Files that rows need and that were laid aside come back.
    pub fn take_back<'r>(&self, rows: impl IntoIterator<Item = &'r Row>) {
        for id in rows.into_iter().flat_map(rows::files_of).filter(|id| !rows::has_file(self.store, id)) {
            // One that is not there either has been missing before.
            let _ = rows::take_back(self.store, &id, &self.files());
        }
    }
}

/// Takes rows of the store from one state to another, and keeps what they were. To be called inside a transaction,
/// which also keeps two exchanges from tidying up each other's files.
pub fn change(store: &Store, ledger: &Ledger, from: &State, to: &State, mut kept: Kept) -> Result<Option<String>> {
    let (put, gone) = from.way_to(to);
    if put.is_empty() && gone.is_empty() {
        return Ok(None);
    }
    let old = |key: &Key| from.0.get(key).map(|plain| crate::state::row(key, plain));
    kept.before = put.iter().filter_map(|r| old(&(r.table, r.id.clone()))).chain(gone.iter().filter_map(old)).collect();
    let mut files: HashSet<String> = kept.before.iter().flat_map(rows::files_of).filter(|id| rows::has_file(store, id)).collect();
    if !files.is_empty() {
        for id in to.rows().iter().flat_map(rows::files_of) {
            files.remove(&id);
        }
    }
    ledger.tidy(kept.when)?;
    // The data itself loses them later, when it is swept.
    for id in &files {
        rows::lay_aside(store, id, &ledger.files())?;
    }
    for (table, id) in &gone {
        rows::remove(store, *table, id)?;
    }
    for row in &put {
        rows::put(store, row)?;
    }
    kept.after = put;
    ledger.put(KEPT, &kept.id, &kept)?;
    Ok(Some(kept.id))
}
