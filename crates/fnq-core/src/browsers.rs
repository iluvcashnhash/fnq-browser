//! Saved passwords and bank cards of other Chromium browsers on this Mac.
//!
//! Their files are only copied, never opened where they lie. What is encrypted in the
//! copies goes to memory, and the copies are gone before macOS asks for the key.

use std::collections::BTreeMap;
use std::fs::{self, DirBuilder};
use std::io::ErrorKind;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, MetadataExt};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use aes::Aes128;
use cbc::cipher::block_padding::Pkcs7;
use cbc::cipher::{BlockDecryptMut, KeyIvInit};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, Row};
use serde_json::Value;
use sha1::Sha1;
use zeroize::Zeroizing;

use crate::api::{MAX_NAME, clip};
use crate::vault_item::{Secret, VaultData};
use crate::{Error, Result, new_id};

pub(crate) struct Browser {
    id: &'static str,
    pub name: &'static str,
    /// Inside `~/Library/Application Support`.
    folder: &'static str,
    /// Where the browser keeps its key in the Keychain.
    pub service: &'static str,
    pub account: &'static str,
}

/// Yandex is missing on purpose: it has files and an encryption of its own.
#[rustfmt::skip]
const BROWSERS: [Browser; 10] = [
    Browser { id: "chrome", name: "Google Chrome", folder: "Google/Chrome", service: "Chrome Safe Storage", account: "Chrome" },
    Browser { id: "arc", name: "Arc", folder: "Arc/User Data", service: "Arc Safe Storage", account: "Arc" },
    Browser { id: "brave", name: "Brave", folder: "BraveSoftware/Brave-Browser", service: "Brave Safe Storage", account: "Brave" },
    Browser { id: "edge", name: "Microsoft Edge", folder: "Microsoft Edge", service: "Microsoft Edge Safe Storage", account: "Microsoft Edge" },
    Browser { id: "vivaldi", name: "Vivaldi", folder: "Vivaldi", service: "Vivaldi Safe Storage", account: "Vivaldi" },
    Browser { id: "opera", name: "Opera", folder: "com.operasoftware.Opera", service: "Opera Safe Storage", account: "Opera" },
    Browser { id: "dia", name: "Dia", folder: "Dia/User Data", service: "Dia Safe Storage", account: "Dia" },
    Browser { id: "comet", name: "Comet", folder: "Comet", service: "Comet Safe Storage", account: "Comet" },
    Browser { id: "chromium", name: "Chromium", folder: "Chromium", service: "Chromium Safe Storage", account: "Chromium" },
    Browser { id: "helium", name: "Helium", folder: "net.imput.helium", service: "Helium Storage Key", account: "Helium" },
];

/// The second one holds what is saved in the account and not only on this Mac.
const LOGIN_FILES: [&str; 2] = ["Login Data", "Login Data For Account"];
const CARD_FILE: &str = "Web Data";

/// One profile of one browser.
pub(crate) struct Source {
    pub id: String,
    pub browser: &'static Browser,
    pub profile: String,
    dir: PathBuf,
}

pub(crate) struct Counts {
    pub logins: usize,
    pub cards: usize,
    pub masked: usize,
}

/// The profiles that are there. An id counts only if it comes from here.
pub(crate) fn sources(home: &Path) -> Vec<Source> {
    let mut out = Vec::new();
    for browser in &BROWSERS {
        let root = home.join("Library/Application Support").join(browser.folder);
        let source = |id, name: &str, dir| Source { id, browser, profile: clip(name.trim(), MAX_NAME), dir };
        // Opera has long kept its only profile right in its folder.
        if LOGIN_FILES.iter().chain([&CARD_FILE]).any(|f| root.join(f).is_file()) {
            out.push(source(browser.id.into(), browser.name, root.clone()));
        }
        let state: Value =
            fs::read(root.join("Local State")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut profiles = BTreeMap::from([("Default", "Default")]);
        for (dir, about) in state["profile"]["info_cache"].as_object().into_iter().flatten() {
            let name = about["name"].as_str().filter(|n| !n.trim().is_empty());
            profiles.insert(dir, name.unwrap_or(dir));
        }
        for (name, shown) in profiles {
            let dir = root.join(name);
            if is_plain(name) && dir.is_dir() {
                out.push(source(format!("{}/{name}", browser.id), shown, dir));
            }
        }
    }
    out
}

/// Whether this is the name of one folder and not a way to somewhere else.
fn is_plain(name: &str) -> bool {
    matches!(Path::new(name).components().collect::<Vec<_>>()[..], [Component::Normal(n)] if n == name)
}

impl Source {
    /// Reads no secrets. `room` is a private folder for the copies.
    pub fn count(&self, room: &Path) -> Result<Counts> {
        let copies = Copies::new(room)?;
        let mut counts = Counts { logins: 0, cards: 0, masked: 0 };
        for name in LOGIN_FILES {
            if let Some(db) = copies.open(&self.dir, name)? {
                counts.logins += count(&db, "logins", LOGINS_WANTED)?;
            }
        }
        if let Some(db) = copies.open(&self.dir, CARD_FILE)? {
            counts.cards = count(&db, "credit_cards", "1")?;
            counts.masked = count(&db, "masked_credit_cards", "1")?;
        }
        Ok(counts)
    }

    /// What was chosen, still encrypted.
    pub fn read(&self, room: &Path, logins: bool, cards: bool) -> Result<Sealed> {
        let copies = Copies::new(room)?;
        let mut sealed = Sealed { logins: logins.then(Vec::new), cards: cards.then(Vec::new), masked: 0 };
        if let Some(all) = &mut sealed.logins {
            for name in LOGIN_FILES {
                if let Some(db) = copies.open(&self.dir, name)? {
                    all.extend(read_logins(&db)?);
                }
            }
        }
        if let Some(all) = &mut sealed.cards
            && let Some(db) = copies.open(&self.dir, CARD_FILE)?
        {
            all.extend(read_cards(&db)?);
            sealed.masked = count(&db, "masked_credit_cards", "1")?;
        }
        Ok(sealed)
    }
}

/* ---------- copies ---------- */

const COPIES: &str = "browser-copy-";
/// No import takes this long, so an older folder was left by a program that was stopped.
const LEFT_OVER: Duration = Duration::from_secs(60 * 60);
const TRIES: usize = 10;

/// A private folder that goes away together with this value.
struct Copies(PathBuf);

impl Copies {
    fn new(room: &Path) -> Result<Self> {
        let io = |e: std::io::Error| Error::Desktop(e.to_string());
        for entry in fs::read_dir(room).map_err(io)?.flatten() {
            let old = || entry.metadata().ok()?.modified().ok()?.elapsed().ok();
            if entry.file_name().to_string_lossy().starts_with(COPIES) && old().is_some_and(|age| age > LEFT_OVER) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
        let dir = room.join(format!("{COPIES}{}", new_id()?));
        #[cfg_attr(windows, allow(unused_mut))]
        let mut new = DirBuilder::new();
        #[cfg(unix)]
        new.mode(0o700);
        new.create(&dir).map_err(io)?;
        Ok(Copies(dir))
    }

    /// Copies a database with its logs and opens the copy. `None` if there is no such file.
    fn open(&self, from: &Path, name: &str) -> Result<Option<Connection>> {
        let logs = ["", "-journal", "-wal"].map(|tail| format!("{name}{tail}"));
        let stamps = || -> std::io::Result<Vec<_>> { logs.iter().map(|n| stamp(&from.join(n))).collect() };
        for _ in 0..TRIES {
            let before = stamps().map_err(|_| Error::BrowserFiles)?;
            if before[0].is_none() {
                return Ok(None);
            }
            let copy = || -> std::io::Result<()> {
                for (name, there) in logs.iter().zip(&before) {
                    match fs::remove_file(self.0.join(name)) {
                        Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
                        _ => {}
                    }
                    if there.is_some() {
                        fs::copy(from.join(name), self.0.join(name))?;
                    }
                }
                Ok(())
            };
            // The browser may be writing just now, and then the copies would not fit together.
            if copy().is_ok() && stamps().is_ok_and(|after| after == before) {
                // Writing is needed to take in the logs, and it happens only in the copy.
                let db = Connection::open_with_flags(self.0.join(name), OpenFlags::SQLITE_OPEN_READ_WRITE);
                return db.map(Some).map_err(broken);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Err(Error::BrowserFiles)
    }
}

impl Drop for Copies {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
type Stamp = (u64, u64, i64, i64);
#[cfg(windows)]
type Stamp = (u64, Option<std::time::SystemTime>);

/// Tells whether a file has changed. `None` if it is not there.
fn stamp(path: &Path) -> std::io::Result<Option<Stamp>> {
    #[cfg(unix)]
    let of = |m: fs::Metadata| (m.ino(), m.len(), m.mtime(), m.mtime_nsec());
    #[cfg(windows)]
    let of = |m: fs::Metadata| (m.len(), m.modified().ok());
    match fs::metadata(path) {
        Ok(m) => Ok(m.is_file().then(|| of(m))),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/* ---------- tables ---------- */

/// Leaves out sites where the browser was told never to save, and sign-ins without a password.
const LOGINS_WANTED: &str = "blacklisted_by_user = 0 AND length(password_value) > 0";

/// The trouble is with the other browser's file and not with fnq's own storage.
fn broken(_: rusqlite::Error) -> Error {
    Error::BrowserFiles
}

/// Empty for a table that this version of the browser does not have.
fn columns(db: &Connection, table: &str) -> Result<Vec<String>> {
    let mut query = db.prepare("SELECT name FROM pragma_table_info(?1)").map_err(broken)?;
    let names = query.query_map([table], |r| r.get(0)).map_err(broken)?;
    names.collect::<rusqlite::Result<_>>().map_err(broken)
}

fn count(db: &Connection, table: &str, wanted: &str) -> Result<usize> {
    if columns(db, table)?.is_empty() {
        return Ok(0);
    }
    db.query_row(&format!("SELECT count(*) FROM {table} WHERE {wanted}"), [], |r| r.get(0)).map_err(broken)
}

fn rows<T>(db: &Connection, sql: &str, read: impl Fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
    let mut query = db.prepare(sql).map_err(broken)?;
    let rows = query.query_map([], |r| read(r)).map_err(broken)?;
    rows.collect::<rusqlite::Result<_>>().map_err(broken)
}

fn bytes(row: &Row, column: usize) -> rusqlite::Result<Vec<u8>> {
    Ok(match row.get_ref(column)? {
        ValueRef::Text(b) | ValueRef::Blob(b) => b.to_vec(),
        _ => Vec::new(),
    })
}

/// `None` for text that is not valid, so that one bad row does not stop the others.
fn text(row: &Row, column: usize) -> rusqlite::Result<Option<String>> {
    Ok(String::from_utf8(bytes(row, column)?).ok())
}

fn number(row: &Row, column: usize) -> rusqlite::Result<i64> {
    Ok(row.get_ref(column)?.as_i64().unwrap_or_default())
}

fn read_logins(db: &Connection) -> Result<Vec<SealedLogin>> {
    if columns(db, "logins")?.is_empty() {
        return Ok(Vec::new());
    }
    // Notes came later. The one that a person writes has no key.
    let note = if columns(db, "password_notes")?.is_empty() {
        "NULL"
    } else {
        "(SELECT value FROM password_notes WHERE parent_id = logins.rowid AND key = '')"
    };
    let sql = format!(
        "SELECT origin_url, username_value, password_value, {note} FROM logins WHERE {LOGINS_WANTED} ORDER BY rowid"
    );
    rows(db, &sql, |r| {
        Ok(SealedLogin { site: text(r, 0)?, username: text(r, 1)?, password: bytes(r, 2)?, note: bytes(r, 3)? })
    })
}

fn read_cards(db: &Connection) -> Result<Vec<SealedCard>> {
    let columns = columns(db, "credit_cards")?;
    if columns.is_empty() {
        return Ok(Vec::new());
    }
    let nickname = if columns.iter().any(|c| c == "nickname") { "nickname" } else { "''" };
    let sql = format!(
        "SELECT name_on_card, {nickname}, expiration_month, expiration_year, card_number_encrypted
         FROM credit_cards ORDER BY rowid"
    );
    rows(db, &sql, |r| {
        Ok(SealedCard {
            holder: text(r, 0)?,
            nickname: text(r, 1)?,
            month: number(r, 2)?,
            year: number(r, 3)?,
            number: bytes(r, 4)?,
        })
    })
}

/* ---------- encryption ---------- */

struct SealedLogin {
    site: Option<String>,
    username: Option<String>,
    password: Vec<u8>,
    note: Vec<u8>,
}

struct SealedCard {
    holder: Option<String>,
    nickname: Option<String>,
    month: i64,
    year: i64,
    number: Vec<u8>,
}

/// A kind that was not chosen is `None`.
pub(crate) struct Sealed {
    logins: Option<Vec<SealedLogin>>,
    cards: Option<Vec<SealedCard>>,
    /// Cards of which the browser knows only the last digits.
    masked: usize,
}

/// Something to put into the vault.
pub(crate) struct Found {
    pub title: String,
    pub note: Secret,
    pub data: VaultData,
}

/// `None` in a list stands for an entry that could not be read.
pub(crate) struct Opened {
    pub logins: Option<Vec<Option<Found>>>,
    pub cards: Option<Vec<Option<Found>>>,
    pub masked: usize,
}

impl Sealed {
    /// Asks for the browser's password in the Keychain only if there is something to open with it.
    pub fn open(self, password: impl FnOnce() -> Result<Zeroizing<Vec<u8>>>) -> Result<Opened> {
        let any = self.logins.as_ref().is_some_and(|l| !l.is_empty()) || self.cards.as_ref().is_some_and(|c| !c.is_empty());
        let key = if any { Key::new(&password()?) } else { Key::new(&[]) };
        // Newer versions also encrypt the empty password of a sign-in through another site.
        let has_password = |f: &Option<Found>| {
            !matches!(f, Some(Found { data: VaultData::Login { password, .. }, .. }) if password.expose().is_empty())
        };
        Ok(Opened {
            logins: self.logins.map(|all| all.into_iter().map(|l| l.open(&key)).filter(has_password).collect()),
            cards: self.cards.map(|all| all.into_iter().map(|c| c.open(&key)).collect()),
            masked: self.masked,
        })
    }
}

impl SealedLogin {
    fn open(self, key: &Key) -> Option<Found> {
        // Without its note the entry would look complete and not be, so then it is not taken at all.
        let note = if self.note.is_empty() { Secret::default() } else { key.open(&self.note)? };
        let data = VaultData::Login {
            sites: vec![self.site?],
            username: self.username?,
            password: key.open(&self.password)?,
            old: Vec::new(),
            otp: Secret::default(),
        };
        Some(Found { title: String::new(), note, data })
    }
}

impl SealedCard {
    fn open(self, key: &Key) -> Option<Found> {
        let number = key.open(&self.number)?;
        if !number.expose().chars().all(|c| c.is_ascii_digit() || c == ' ' || c == '-') {
            return None;
        }
        let within = |n: i64, range: std::ops::RangeInclusive<i64>| {
            if range.contains(&n) { format!("{n:02}") } else { String::new() }
        };
        let data = VaultData::Card {
            holder: self.holder?,
            number,
            month: within(self.month, 1..=12),
            year: within(self.year, 1..=9999),
        };
        Some(Found { title: self.nickname?, note: Secret::default(), data })
    }
}

/// The way in which Chromium encrypts on macOS.
struct Key(Zeroizing<[u8; 16]>);

impl Key {
    fn new(password: &[u8]) -> Self {
        let mut key = Zeroizing::new([0u8; 16]);
        pbkdf2::pbkdf2_hmac::<Sha1>(password, b"saltysalt", 1003, &mut *key);
        Key(key)
    }

    /// `None` for another version, another key and anything that is not text.
    fn open(&self, sealed: &[u8]) -> Option<Secret> {
        let mut bytes = Zeroizing::new(sealed.strip_prefix(b"v10")?.to_vec());
        let plain = cbc::Decryptor::<Aes128>::new((&*self.0).into(), &[b' '; 16].into())
            .decrypt_padded_mut::<Pkcs7>(&mut bytes)
            .ok()?;
        Some(Secret::new(std::str::from_utf8(plain).ok()?))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::SystemTime;

    #[test]
    fn copies_are_private_and_do_not_stay() {
        let room = tempfile::tempdir().unwrap();
        let left = |age: u64| {
            let dir = room.path().join(format!("{COPIES}{age}"));
            fs::create_dir(&dir).unwrap();
            let then = SystemTime::now() - Duration::from_secs(age);
            fs::File::open(&dir).unwrap().set_modified(then).unwrap();
            dir
        };
        let (old, fresh) = (left(7200), left(60));
        let copies = Copies::new(room.path()).unwrap();
        assert_eq!(fs::metadata(&copies.0).unwrap().permissions().mode() & 0o777, 0o700);
        assert!(!old.exists() && fresh.exists(), "another fnq may be using the fresh one");
        let dir = copies.0.clone();
        fs::write(dir.join("x"), "x").unwrap();
        drop(copies);
        assert!(!dir.exists());
    }

    /// Made with Python's `hashlib` and `openssl enc`, so not by the code that is tested.
    const OPENSSL: &str = "5e01329105d7cc9e5019d9908f7155566b2fb2b4794525c732f6e6314c145021";

    #[test]
    fn opens_what_another_program_has_encrypted() {
        let sealed: Vec<u8> =
            (0..OPENSSL.len()).step_by(2).map(|i| u8::from_str_radix(&OPENSSL[i..i + 2], 16).unwrap()).collect();
        let opened = Key::new(b"made-up").open(&[b"v10", &sealed[..]].concat());
        assert_eq!(opened.unwrap().expose(), "correct horse battery");
    }
}
