//! SQLite file in which every record is sealed separately.
//!
//! Only random ids and ciphertext sizes are visible without the key.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::events::Event;
use crate::flash::Kept;
use crate::model::{ArchivedTab, Art, Board, Book, Card, Folder, Item, embeds};
use crate::quarantine::Quarantined;
use crate::shelf::Entry;
use crate::stats::Row;
use crate::tables::Setup;
use crate::vault::Enrolled;
use crate::vault_item::VaultItem;
use crate::lock::Opened;
use crate::{Error, Result, random};

const NONCE_LEN: usize = 24;
/// How much longer sealed bytes are than plain ones.
pub(crate) const SEAL_LEN: usize = NONCE_LEN + 16;
const CHECK_ID: &str = "check";

/// An older fnq that finds a kind it does not know here can read nothing at all any more, not even its folders.
/// So whatever is new gets a table of its own.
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
    /// The same for bookmarks and what else lies on a folder's shelves.
    pub(crate) unshelved: RefCell<Vec<Entry>>,
    /// The last counted answer to each flashcard, its day and its grade, so that it can be taken back. Never written to disk.
    pub(crate) graded: RefCell<HashMap<String, (String, u8)>>,
    /// The locked folders that are open. Nothing of it is written down, so a new store has none.
    pub(crate) opened: Arc<Opened>,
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
        // Flashcards. An older fnq does not know this table, and is not disturbed by it.
        db.execute("CREATE TABLE IF NOT EXISTS flashes (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Bookmarks, repositories and vaults of folders, for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS shelves (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Which folder lies in which. An older fnq that writes a folder again would drop what it does not know from the folder itself.
        db.execute("CREATE TABLE IF NOT EXISTS nests (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // The owner's own events, in a table of their own for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // How backups are made. In a table of its own, so that an older fnq is not disturbed.
        db.execute("CREATE TABLE IF NOT EXISTS backup (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Sums of every day, for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS stats (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // What fnq repeats on web pages, and how it went. For the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS replays (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Setups of live tables, for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS setups (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Films and sounds, their pictures, and lists to play. An older fnq would also remove pictures that lie in files.
        for table in ["films", "covers", "playlists"] {
            db.execute(&format!("CREATE TABLE IF NOT EXISTS {table} (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID"), [])?;
        }
        // How the owner has changed sites, for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS reshapes (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Servers for tabs with a mask, for the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS servers (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        // Which folders are locked, and the tabs that wait in them. For the same reason.
        db.execute("CREATE TABLE IF NOT EXISTS locks (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        db.execute("CREATE TABLE IF NOT EXISTS routes (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
        let store = Store {
            db,
            files: path.with_extension("files"),
            cipher: XChaCha20Poly1305::new((&*key).into()),
            removed: RefCell::default(),
            unshelved: RefCell::default(),
            graded: RefCell::default(),
            opened: Arc::default(),
        };
        store.write(|s| match s.get(CHECK_ID) {
            Ok(_) => Ok(()),
            Err(Error::NotFound) if s.is_empty()? => s.put(CHECK_ID, &Record::Check),
            Err(Error::NotFound) => Err(Error::Decrypt),
            Err(e) => Err(e),
        })?;
        Ok(store)
    }

    /// Lets several stores of one program know of the same open folders.
    pub fn share(&mut self, opened: Arc<Opened>) {
        self.opened = opened;
    }

    /// What a table keeps for folders, one sealed row for each. The table's name is the code's, never a person's.
    pub(crate) fn by_folder<T: DeserializeOwned>(&self, table: &'static str) -> Result<HashMap<String, T>> {
        let mut query = self.db.prepare_cached(&format!("SELECT id, sealed FROM {table}"))?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            let kept = serde_json::from_slice(&self.unseal_part(folder_place(table, &id).as_bytes(), &blob)?)?;
            Ok((id, kept))
        })
        .collect()
    }

    /// `None` takes the row away.
    pub(crate) fn put_by_folder<T: Serialize>(&self, table: &'static str, id: &str, kept: Option<&T>) -> Result<()> {
        let Some(kept) = kept else {
            self.db.execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id])?;
            return Ok(());
        };
        let plain = Zeroizing::new(serde_json::to_vec(kept)?);
        let blob = self.seal(folder_place(table, id).as_bytes(), &plain)?;
        self.db.execute(&format!("INSERT INTO {table} (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed"), params![id, blob])?;
        Ok(())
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
        let plain = Zeroizing::new(match record {
            Record::Folder(folder) => {
                self.put_nest(id, folder.parent.as_deref())?;
                let items = folder.items.iter().cloned().map(crate::media::to_link).collect();
                serde_json::to_vec(&Record::Folder(Folder { parent: None, items, ..folder.clone() }))?
            }
            _ => serde_json::to_vec(record)?,
        });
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
        let mut record = self.unseal(id, &blob.ok_or(Error::NotFound)?)?;
        if let Record::Folder(folder) = &mut record {
            folder.parent = self.nests()?.remove(id);
        }
        Ok(record)
    }

    /// Remembers in which folder one lies, or that it lies at the top.
    fn put_nest(&self, id: &str, parent: Option<&str>) -> Result<()> {
        let Some(parent) = parent else {
            self.db.execute("DELETE FROM nests WHERE id = ?1", [id])?;
            return Ok(());
        };
        let blob = self.seal(nest_place(id).as_bytes(), parent.as_bytes())?;
        self.db.execute("INSERT INTO nests (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![id, blob])?;
        Ok(())
    }

    /// The parents of all folders that lie in another one.
    fn nests(&self) -> Result<HashMap<String, String>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM nests")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            let parent = String::from_utf8_lossy(&self.unseal_part(nest_place(&id).as_bytes(), &blob)?).into_owned();
            Ok((id, parent))
        })
        .collect()
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        self.put_nest(id, None)?;
        self.db.execute("DELETE FROM records WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn keep(&self, id: &str, kept: &Kept) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(kept)?);
        let blob = self.seal(flash_place(id).as_bytes(), &plain)?;
        self.db.execute("INSERT INTO flashes (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![id, blob])?;
        Ok(())
    }

    pub(crate) fn kept_one(&self, id: &str) -> Result<Kept> {
        let blob: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM flashes WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        Ok(serde_json::from_slice(&self.unseal_part(flash_place(id).as_bytes(), &blob.ok_or(Error::NotFound)?)?)?)
    }

    pub(crate) fn kept(&self) -> Result<Vec<Kept>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM flashes")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            Ok(serde_json::from_slice(&self.unseal_part(flash_place(&id).as_bytes(), &blob)?)?)
        })
        .collect()
    }

    pub(crate) fn put_event(&self, event: &Event) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(event)?);
        let blob = self.seal(event_place(&event.id).as_bytes(), &plain)?;
        self.db.execute("INSERT INTO events (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![event.id, blob])?;
        Ok(())
    }

    pub(crate) fn event(&self, id: &str) -> Result<Event> {
        let blob: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM events WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        Ok(serde_json::from_slice(&self.unseal_part(event_place(id).as_bytes(), &blob.ok_or(Error::NotFound)?)?)?)
    }

    pub(crate) fn events(&self) -> Result<Vec<Event>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM events ORDER BY id")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            Ok(serde_json::from_slice(&self.unseal_part(event_place(&id).as_bytes(), &blob)?)?)
        })
        .collect()
    }

    pub(crate) fn drop_event(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM events WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn put_stat(&self, id: &str, row: &Row) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(row)?);
        let blob = self.seal(stat_place(id).as_bytes(), &plain)?;
        self.db.execute("INSERT INTO stats (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![id, blob])?;
        Ok(())
    }

    /// Every row with its id. What a newer fnq has put there and this one does not know stays untouched and is left out.
    pub(crate) fn stats(&self) -> Result<Vec<(String, Row)>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM stats")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            let row = serde_json::from_slice(&self.unseal_part(stat_place(&id).as_bytes(), &blob)?).ok();
            Ok(row.map(|row| (id, row)))
        })
        .filter_map(Result::transpose)
        .collect()
    }

    pub(crate) fn drop_stat(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM stats WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn put_setup(&self, setup: &Setup) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(setup)?);
        let blob = self.seal(setup_place(&setup.id).as_bytes(), &plain)?;
        self.db.execute("INSERT INTO setups (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![setup.id, blob])?;
        Ok(())
    }

    /// What a newer fnq has put there and this one does not know stays untouched and is left out.
    pub(crate) fn setups(&self) -> Result<Vec<Setup>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM setups")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            Ok(serde_json::from_slice(&self.unseal_part(setup_place(&id).as_bytes(), &blob)?).ok())
        })
        .filter_map(Result::transpose)
        .collect()
    }

    pub(crate) fn drop_setup(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM setups WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn drop_kept(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM flashes WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn put_entry(&self, entry: &Entry) -> Result<()> {
        let plain = Zeroizing::new(serde_json::to_vec(entry)?);
        let blob = self.seal(shelf_place(entry.id()).as_bytes(), &plain)?;
        self.db.execute("INSERT INTO shelves (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![entry.id(), blob])?;
        Ok(())
    }

    pub(crate) fn entry(&self, id: &str) -> Result<Entry> {
        let blob: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM shelves WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        serde_json::from_slice(&self.unseal_part(shelf_place(id).as_bytes(), &blob.ok_or(Error::NotFound)?)?).map_err(|_| Error::NotFound)
    }

    /// What a newer fnq has put there and this one does not know stays untouched and is left out.
    pub(crate) fn entries(&self) -> Result<Vec<Entry>> {
        let mut query = self.db.prepare_cached("SELECT id, sealed FROM shelves")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|row| {
            let (id, blob) = row?;
            Ok(serde_json::from_slice(&self.unseal_part(shelf_place(&id).as_bytes(), &blob)?).ok())
        })
        .filter_map(Result::transpose)
        .collect()
    }

    pub(crate) fn drop_entry(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM shelves WHERE id = ?1", [id])?;
        Ok(())
    }

    pub(crate) fn put_note(&self, id: &str, plain: &[u8]) -> Result<()> {
        let blob = self.seal(note_place(id).as_bytes(), plain)?;
        self.db.execute("INSERT INTO backup (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![id, blob])?;
        Ok(())
    }

    pub(crate) fn note(&self, id: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let blob: Option<Vec<u8>> = self.db.query_row("SELECT sealed FROM backup WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        blob.map(|b| self.unseal_part(note_place(id).as_bytes(), &b)).transpose()
    }

    pub(crate) fn drop_note(&self, id: &str) -> Result<()> {
        self.db.execute("DELETE FROM backup WHERE id = ?1", [id])?;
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

    /// In the order in which one reads the tree: every folder comes right before those inside.
    pub fn folders(&self) -> Result<Vec<Folder>> {
        let mut all: Vec<Folder> = self
            .all()?
            .into_iter()
            .filter_map(|r| match r {
                Record::Folder(f) => Some(f),
                _ => None,
            })
            .collect();
        all.sort_by(|a, b| (a.order, &a.id).cmp(&(b.order, &b.id)));
        let known: HashSet<String> = all.iter().map(|f| f.id.clone()).collect();
        let mut nests = self.nests()?;
        // Whatever lies in no folder that there is belongs to the top, or nobody would find it.
        nests.retain(|id, parent| known.contains(id) && known.contains(parent));
        let mut inside: HashMap<Option<String>, Vec<Folder>> = HashMap::new();
        for mut folder in all.into_iter().rev() {
            folder.parent = nests.get(&folder.id).cloned();
            inside.entry(folder.parent.clone()).or_default().push(folder);
        }
        let mut out = Vec::new();
        let mut next = inside.remove(&None).unwrap_or_default();
        loop {
            while let Some(folder) = next.pop() {
                next.extend(inside.remove(&Some(folder.id.clone())).unwrap_or_default());
                out.push(folder);
            }
            // Only a ring is left out so far. No request makes one, but none of it may be lost.
            // It is cut at one place, and everything else stays where it lies.
            let Some(mut at) = inside.values().flatten().next().map(|f| &f.id) else { return Ok(out) };
            let mut seen = HashSet::new();
            while seen.insert(at) {
                at = nests.get(at).unwrap_or(at);
            }
            let (cut, parent) = (at.clone(), nests.get(at).cloned());
            if let Some(row) = inside.get_mut(&parent)
                && let Some(place) = row.iter().position(|f| f.id == cut)
            {
                next.push(Folder { parent: None, ..row.remove(place) });
            }
            inside.retain(|_, row| !row.is_empty());
        }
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
        let mut record = serde_json::from_slice(&unseal(&self.cipher, id.as_bytes(), blob)?)?;
        if let Record::Folder(folder) = &mut record {
            folder.items = std::mem::take(&mut folder.items).into_iter().map(crate::media::from_link).collect();
        }
        Ok(record)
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

/// Ties what is known about backups to its table and its row.
fn note_place(id: &str) -> String {
    format!("backup:{id}")
}

/// Ties a sealed event to its table and its row.
fn event_place(id: &str) -> String {
    format!("event:{id}")
}

/// Ties a sealed setup of a live table to its table and its row.
fn setup_place(id: &str) -> String {
    format!("setup:{id}")
}

/// Ties sealed sums to their table and their row.
fn stat_place(id: &str) -> String {
    format!("stat:{id}")
}

/// Ties a sealed flashcard to its table and its row.
fn flash_place(id: &str) -> String {
    format!("flash:{id}")
}

/// Ties a sealed bookmark to its table and its row.
fn shelf_place(id: &str) -> String {
    format!("shelf:{id}")
}

/// Ties a sealed row to its table and its folder.
fn folder_place(table: &str, id: &str) -> String {
    format!("{table}:{id}")
}

/// Ties a sealed parent to its table and the folder inside.
fn nest_place(id: &str) -> String {
    format!("nest:{id}")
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
