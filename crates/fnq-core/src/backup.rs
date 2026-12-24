//! Backups: what goes into one, and how it is opened again.
//!
//! A backup is a small sealed file, the snapshot, and parts next to it. The snapshot has the database
//! without the contents of books. Attachments and books never change, so each is a part that is copied
//! once and serves many snapshots. Parts are sealed already, with the storage key. That key lies
//! inside the snapshot, and the snapshot opens with a recovery code only.

use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use chacha20poly1305::{KeyInit, XChaCha20Poly1305};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::books::leaf_place;
use crate::store::{Store, seal, unseal};
use crate::vault::{Key, Slot, key_for_code, key_with_code};
use crate::{Error, Result, files, new_id};

const MAGIC: &[u8] = b"FNQBACKUP1\n";
const CHUNK: usize = 256 * 1024;
const MAX_HEAD: usize = 64 * 1024 * 1024;
const ENDING: &str = ".fnqbackup";
const PART_ENDING: &str = ".fnqpart";
const DAY: i64 = 86_400_000;

fn io(e: io::Error) -> Error {
    match e.kind() {
        io::ErrorKind::NotFound => Error::NotFound,
        // Something sealed that ends too early is broken.
        io::ErrorKind::UnexpectedEof => Error::Decrypt,
        _ => Error::Desktop(e.to_string()),
    }
}

/* ---------- what the owner has chosen ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Every {
    Day,
    Week,
    Hand,
}

/// How many of the latest days, weeks and months keep a backup.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Keep {
    pub days: u32,
    pub weeks: u32,
    pub months: u32,
}

/// One place where backups go.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Goal {
    pub on: bool,
    /// Only for the folder.
    pub path: Option<PathBuf>,
    /// The last backup that was checked after writing.
    pub last: i64,
    pub tried: i64,
    /// Why the last try failed.
    pub error: Option<String>,
    /// Since when every try has failed.
    pub failing: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub on: bool,
    /// The public half of the code that opens the backups.
    pub public: Vec<u8>,
    /// Tells the backups of this fnq from those of another Mac.
    pub source: String,
    pub since: i64,
    pub every: Every,
    pub keep: Keep,
    /// Whether the vault goes along, into the folder and into clouds.
    pub vault_near: bool,
    pub vault_cloud: bool,
    pub folder: Goal,
    pub icloud: Goal,
    pub drive: Goal,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            on: false,
            public: Vec::new(),
            source: String::new(),
            since: 0,
            every: Every::Day,
            keep: Keep { days: 7, weeks: 4, months: 12 },
            vault_near: true,
            vault_cloud: false,
            folder: Goal::default(),
            icloud: Goal::default(),
            drive: Goal::default(),
        }
    }
}

const SETTINGS: &str = "settings";
const LOGIN: &str = "drive";

impl Settings {
    pub fn load(store: &Store) -> Result<Self> {
        Ok(match store.note(SETTINGS)? {
            Some(plain) => serde_json::from_slice(&plain)?,
            None => Settings::default(),
        })
    }

    /// Changes the settings in one step, because a backup may end while the owner chooses something.
    pub fn change(store: &Store, f: impl FnOnce(&mut Settings) -> Result<()>) -> Result<Settings> {
        store.write(|s| {
            let mut all = Settings::load(s)?;
            f(&mut all)?;
            if all.source.is_empty() {
                all.source = new_id()?[..6].to_owned();
            }
            s.put_note(SETTINGS, &serde_json::to_vec(&all)?)?;
            Ok(all)
        })
    }
}

/// The sign-in to a cloud. It never goes into a backup.
pub fn login(store: &Store) -> Result<Option<Value>> {
    store.note(LOGIN)?.map(|plain| Ok(serde_json::from_slice(&plain)?)).transpose()
}

pub fn keep_login(store: &Store, login: Option<&Value>) -> Result<()> {
    match login {
        Some(login) => store.put_note(LOGIN, &Zeroizing::new(serde_json::to_vec(login)?)),
        None => store.drop_note(LOGIN),
    }
}

/* ---------- names and days ---------- */

/// Year, month and day of a number of days since 1970, after Howard Hinnant's `civil_from_days`.
fn date(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, doy - (153 * mp + 2) / 5 + 1)
}

fn days(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let yoe = y.rem_euclid(400);
    y.div_euclid(400) * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// The name of a snapshot, in UTC so that names sort by time everywhere.
pub fn name(made: i64, source: &str) -> String {
    let (y, m, d) = date(made.div_euclid(DAY));
    let s = made.rem_euclid(DAY) / 1000;
    format!("fnq {y:04}-{m:02}-{d:02} {:02}-{:02}-{:02} {source}{ENDING}", s / 3600, s / 60 % 60, s % 60)
}

/// When a snapshot was made and by which fnq, by its name. Other files have no such name.
pub fn when(name: &str) -> Option<(i64, &str)> {
    let mut words = name.strip_suffix(ENDING)?.split(' ');
    let (Some("fnq"), Some(day), Some(time), Some(source), None) = (words.next(), words.next(), words.next(), words.next(), words.next()) else { return None };
    let three = |text: &str| -> Option<[i64; 3]> {
        let all: Vec<i64> = text.split('-').map(|n| n.parse().ok().filter(|_| n.bytes().all(|b| b.is_ascii_digit()))).collect::<Option<_>>()?;
        all.try_into().ok()
    };
    let ([y, mo, d], [h, mi, s]) = (three(day)?, three(time)?);
    let good = (1970..10_000).contains(&y) && (1..13).contains(&mo) && (1..32).contains(&d) && h < 24 && mi < 60 && s < 60;
    (good && !source.is_empty() && source.bytes().all(|b| b.is_ascii_hexdigit())).then(|| (days(y, mo, d) * DAY + (h * 3600 + mi * 60 + s) * 1000, source))
}

/// The time in a text such as `2026-12-24T09:12:33.000Z`, in milliseconds.
pub fn moment(text: &str) -> Option<i64> {
    let n = |from: usize, to: usize| text.get(from..to)?.parse::<i64>().ok();
    let clock = (n(11, 13)? * 3600 + n(14, 16)? * 60 + n(17, 19)?) * 1000;
    text.ends_with('Z').then_some(days(n(0, 4)?, n(5, 7)?, n(8, 10)?) * DAY + clock)
}

/// Whether a name can be one of a part.
pub fn is_part(name: &str) -> bool {
    part_of(name).is_some()
}

/// The kind of a part and the id of what is inside.
fn part_of(name: &str) -> Option<(char, &str)> {
    let rest = name.strip_suffix(PART_ENDING)?;
    let (kind, id) = rest.split_once('-')?;
    let good = !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    match kind {
        "f" if good => Some(('f', id)),
        "b" if good => Some(('b', id)),
        _ => None,
    }
}

/// Which of the backups stay. The latest always does.
pub fn keep(made: &[i64], rule: Keep) -> Vec<bool> {
    let mut order: Vec<usize> = (0..made.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(made[i]));
    let mut stays = vec![false; made.len()];
    if let Some(&last) = order.first() {
        stays[last] = true;
    }
    let day = |t: i64| t.div_euclid(DAY);
    // 1970 began on a Thursday, and weeks here begin on Monday.
    let week = |t: i64| (day(t) + 3).div_euclid(7);
    let month = |t: i64| { let (y, m, _) = date(day(t)); y * 12 + m };
    let spans: [(u32, &dyn Fn(i64) -> i64); 3] = [(rule.days, &day), (rule.weeks, &week), (rule.months, &month)];
    for (count, span) in spans {
        let (mut seen, mut before) = (0, None);
        for &i in &order {
            let this = Some(span(made[i]));
            if this == before {
                continue;
            }
            before = this;
            seen += 1;
            if seen > count {
                break;
            }
            stays[i] = true;
        }
    }
    stays
}

/* ---------- making one ---------- */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Part {
    pub name: String,
    pub size: u64,
}

/// What can be read of a snapshot without the code.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Head {
    pub made: i64,
    pub source: String,
    slot: Slot,
    pub parts: Vec<Part>,
}

pub struct Order<'a> {
    pub public: &'a [u8],
    pub source: &'a str,
    /// The storage key.
    pub key: &'a Key,
    /// The vault file, if it goes along.
    pub vault: Option<&'a Path>,
    /// What the browser keeps of fnq's settings.
    pub settings: &'a Value,
    pub now: i64,
}

#[derive(Debug)]
pub struct Made {
    pub name: String,
    pub file: PathBuf,
    pub head: Head,
}

/// Copies the tables of a database into a new file, all as they are at one moment. `rows` says what of a table comes along.
fn copy(db: &Connection, to: &Path, rows: impl Fn(&str) -> &'static str, also: impl FnOnce() -> Result<()>) -> Result<()> {
    let to_text = to.to_str().ok_or(Error::Invalid("unsupported file name"))?;
    // An empty file is an empty database. A connection that may not create files can still fill it.
    File::create(to).map_err(io)?;
    db.execute("ATTACH DATABASE ?1 AS copy", [to_text])?;
    let work = || -> Result<()> {
        let tx = rusqlite::Transaction::new_unchecked(db, rusqlite::TransactionBehavior::Deferred)?;
        let tables: Vec<(String, String)> = db
            .prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (name, sql) in tables {
            db.execute(&sql.replacen("CREATE TABLE ", "CREATE TABLE copy.", 1), [])?;
            let quoted = name.replace('"', "\"\"");
            db.execute(&format!("INSERT INTO copy.\"{quoted}\" SELECT * FROM main.\"{quoted}\" {}", rows(&name)), [])?;
        }
        also()?;
        tx.commit()?;
        Ok(())
    };
    let done = work();
    db.execute("DETACH DATABASE copy", [])?;
    done
}

/// Files that folders, cards and books use and that are really there, and the contents of books.
fn parts(store: &Store) -> Result<Vec<Part>> {
    let mut all = Vec::new();
    for id in store.media()? {
        if let Ok(meta) = files::place(store, &id).and_then(|p| fs::metadata(p).map_err(io)) {
            all.push(Part { name: format!("f-{id}{PART_ENDING}"), size: meta.len() });
        }
    }
    let mut query = store.db().prepare("SELECT book, sum(length(sealed) + ?1) FROM leaves GROUP BY book")?;
    for row in query.query_map([ROW as i64], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
        let (id, size) = row?;
        all.push(Part { name: format!("b-{id}{PART_ENDING}"), size: size.unsigned_abs() });
    }
    all.retain(|p| is_part(&p.name));
    all.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(all)
}

/// Makes a snapshot in `work`, a folder of its own, and reads it once more to see that it opens.
pub fn make(store: &Store, work: &Path, order: &Order) -> Result<Made> {
    let data = work.join("data");
    let (mut all, mut summary) = (Vec::new(), Value::Null);
    copy(
        store.db(),
        &data,
        |table| match table {
            "leaves" => "WHERE 0",
            // A sign-in stays on this Mac.
            "backup" => "WHERE id = 'settings'",
            _ => "",
        },
        || {
            all = parts(store)?;
            summary = json!({
                "folders": store.folders()?.len(), "boards": store.boards()?.len(), "books": store.books()?.len(),
                "cards": store.cards()?.iter().filter(|c| !c.trashed).count(), "flashes": store.kept()?.len(), "vault": order.vault.is_some(),
            });
            Ok(())
        },
    )?;
    let vault = order.vault.map(|from| -> Result<PathBuf> {
        let to = work.join("vault");
        let db = Connection::open_with_flags(from, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        copy(&db, &to, |_| "", || Ok(()))?;
        Ok(to)
    }).transpose()?;

    let (key, slot) = key_for_code(order.public)?;
    let head = Head { made: order.now, source: order.source.to_owned(), slot, parts: all };
    let name = name(order.now, order.source);
    let file = work.join("snapshot");
    let head_bytes = serde_json::to_vec(&head)?;
    let mut out = BufWriter::new(File::create(&file).map_err(io)?);
    let length = u32::try_from(head_bytes.len()).map_err(|_| Error::Invalid("the backup is too large"))?;
    out.write_all(MAGIC).and_then(|()| out.write_all(&length.to_le_bytes())).map_err(io)?;
    out.write_all(&head_bytes).map_err(io)?;
    let mut sealer = Sealer { out, cipher: XChaCha20Poly1305::new((&*key).into()), tie: Sha256::digest(&head_bytes).into(), at: 0, rest: Vec::with_capacity(CHUNK) };
    sealer.entry("summary", summary.to_string().as_bytes())?;
    sealer.entry("key", &**order.key)?;
    sealer.entry("settings", order.settings.to_string().as_bytes())?;
    sealer.file("data", &data)?;
    if let Some(vault) = &vault {
        sealer.file("vault", vault)?;
    }
    sealer.finish()?;
    for old in [Some(&data), vault.as_ref()].into_iter().flatten() {
        fs::remove_file(old).map_err(io)?;
    }
    // Better now than on the day when it is needed.
    let mut again = Opener::new(&file, |_| Ok(key.clone()))?.1;
    io::copy(&mut again, &mut io::sink()).map_err(io)?;
    Ok(Made { name, file, head })
}

/// Bytes of a leaf besides what is sealed: kind, place and length.
const ROW: usize = 1 + 4 + 4;

/// Where a part lies, if it is a file already.
pub fn part_file(store: &Store, name: &str) -> Result<Option<PathBuf>> {
    match part_of(name).ok_or(Error::NotFound)? {
        ('f', id) => files::place(store, id).map(Some),
        _ => Ok(None),
    }
}

/// Writes the contents of a book as a part.
pub fn write_book(store: &Store, name: &str, to: &Path) -> Result<()> {
    let Some(('b', id)) = part_of(name) else { return Err(Error::NotFound) };
    let mut out = BufWriter::new(File::create(to).map_err(io)?);
    let mut query = store.db().prepare("SELECT kind, at, sealed FROM leaves WHERE book = ?1 ORDER BY kind, at")?;
    let mut rows = query.query([id])?;
    while let Some(row) = rows.next()? {
        let (kind, at, sealed): (u8, u32, Vec<u8>) = (row.get(0)?, row.get(1)?, row.get(2)?);
        let length = u32::try_from(sealed.len()).map_err(|_| Error::Invalid("the book is too large"))?;
        out.write_all(&[kind]).and_then(|()| out.write_all(&at.to_le_bytes())).and_then(|()| out.write_all(&length.to_le_bytes())).and_then(|()| out.write_all(&sealed)).map_err(io)?;
    }
    out.into_inner().map_err(|e| io(e.into_error()))?.sync_all().map_err(io)
}

/* ---------- opening one ---------- */

/// How many bytes from the start hold the head, once the first bytes are here.
pub fn head_size(start: &[u8]) -> Result<usize> {
    let rest = start.strip_prefix(MAGIC).ok_or(Error::Decrypt)?;
    let length = u32::from_le_bytes(rest.first_chunk::<4>().copied().ok_or(Error::Decrypt)?) as usize;
    if length > MAX_HEAD { Err(Error::Decrypt) } else { Ok(MAGIC.len() + 4 + length) }
}

/// Reads the head. Anybody could have written it, so its names are checked.
pub fn head(start: &[u8]) -> Result<Head> {
    let bytes = start.get(MAGIC.len() + 4..head_size(start)?).ok_or(Error::Decrypt)?;
    let head: Head = serde_json::from_slice(bytes).map_err(|_| Error::Decrypt)?;
    if head.parts.iter().all(|p| is_part(&p.name)) { Ok(head) } else { Err(Error::Decrypt) }
}

pub struct Opened {
    pub head: Head,
    pub summary: Value,
    pub settings: Value,
    pub key: Key,
    pub store: Store,
}

/// Opens a snapshot into `into`, an empty folder: `data.fnq` and, if it is inside, `vault.fnq`.
pub fn open(file: &Path, code: &str, into: &Path) -> Result<Opened> {
    let (head, mut inside) = Opener::new(file, |slot| key_with_code(slot, code))?;
    let (mut summary, mut settings, mut key, mut data) = (Value::Null, Value::Null, None, false);
    while let Some((name, size)) = inside.next()? {
        let mut entry = (&mut inside).take(size);
        let mut small = || -> Result<Zeroizing<Vec<u8>>> {
            if size > 64 * 1024 * 1024 {
                return Err(Error::Decrypt);
            }
            let mut bytes = Zeroizing::new(Vec::with_capacity(size as usize));
            entry.read_to_end(&mut bytes).map_err(io)?;
            if bytes.len() as u64 == size { Ok(bytes) } else { Err(Error::Decrypt) }
        };
        match name.as_str() {
            "summary" => summary = serde_json::from_slice(&small()?)?,
            "settings" => settings = serde_json::from_slice(&small()?)?,
            "key" => key = Some(Zeroizing::new(small()?.as_slice().try_into().map_err(|_| Error::Decrypt)?)),
            "data" | "vault" => {
                let mut out = File::create_new(into.join(format!("{name}.fnq"))).map_err(io)?;
                if io::copy(&mut entry, &mut out).map_err(io)? != size {
                    return Err(Error::Decrypt);
                }
                out.sync_all().map_err(io)?;
                data |= name == "data";
            }
            // From a newer fnq.
            _ => drop(io::copy(&mut entry, &mut io::sink()).map_err(io)?),
        }
    }
    let key: Key = key.filter(|_| data).ok_or(Error::Decrypt)?;
    let store = Store::open(&into.join("data.fnq"), key.clone())?;
    fs::create_dir_all(store.files()).map_err(io)?;
    Ok(Opened { head, summary, settings, key, store })
}

/// Puts a part where it belongs, once all of it can be opened. `file` is used up.
pub fn put_part(opened: &Opened, part: &Part, file: &Path) -> Result<()> {
    let store = &opened.store;
    if fs::metadata(file).map_err(io)?.len() != part.size {
        return Err(Error::Decrypt);
    }
    match part_of(&part.name).ok_or(Error::NotFound)? {
        ('f', id) => {
            let to = files::place(store, id)?;
            fs::rename(file, &to).map_err(io)?;
            let checked = files::check(store, id);
            if checked.is_err() {
                fs::remove_file(&to).map_err(io)?;
            }
            checked
        }
        (_, id) => {
            let mut from = BufReader::new(File::open(file).map_err(io)?);
            store.write(|s| {
                let mut insert = s.db().prepare("INSERT OR REPLACE INTO leaves (book, kind, at, sealed) VALUES (?1, ?2, ?3, ?4)")?;
                let mut left = part.size;
                while left > 0 {
                    let mut row = [0u8; ROW];
                    from.read_exact(&mut row).map_err(io)?;
                    let [kind, a, b, c, d, e, f, g, h] = row;
                    let (at, length) = (u32::from_le_bytes([a, b, c, d]), u32::from_le_bytes([e, f, g, h]) as u64);
                    left = left.checked_sub(ROW as u64 + length).ok_or(Error::Decrypt)?;
                    let mut sealed = vec![0; length as usize];
                    from.read_exact(&mut sealed).map_err(io)?;
                    s.unseal_part(&leaf_place(id, kind, at), &sealed)?;
                    insert.execute(params![id, kind, at, sealed])?;
                }
                Ok(())
            })?;
            fs::remove_file(file).map_err(io)
        }
    }
}

/// Makes sure that everything the snapshot names is there.
pub fn complete(opened: &Opened) -> Result<()> {
    if parts(&opened.store)? == opened.head.parts { Ok(()) } else { Err(Error::NotFound) }
}

/* ---------- the sealed stream ---------- */

/// Cuts everything into chunks. Each knows its place and whether it is the last, so none can be moved, left out or cut off.
struct Sealer<W: Write> {
    out: W,
    cipher: XChaCha20Poly1305,
    tie: [u8; 32],
    at: u64,
    rest: Vec<u8>,
}

fn chunk_place(tie: &[u8; 32], at: u64, last: bool) -> Vec<u8> {
    [tie.as_slice(), &at.to_le_bytes(), &[last.into()]].concat()
}

impl<W: Write> Sealer<W> {
    fn push(&mut self, mut plain: &[u8]) -> Result<()> {
        while !plain.is_empty() {
            // A full chunk waits until more comes, because it may be the last one.
            if self.rest.len() == CHUNK {
                self.chunk(false)?;
            }
            let (now, later) = plain.split_at(plain.len().min(CHUNK - self.rest.len()));
            self.rest.extend_from_slice(now);
            plain = later;
        }
        Ok(())
    }

    fn chunk(&mut self, last: bool) -> Result<()> {
        let sealed = seal(&self.cipher, &chunk_place(&self.tie, self.at, last), &self.rest)?;
        self.at += 1;
        self.rest.zeroize();
        self.out.write_all(&(sealed.len() as u32).to_le_bytes()).and_then(|()| self.out.write_all(&sealed)).map_err(io)
    }

    fn start(&mut self, name: &str, size: u64) -> Result<()> {
        self.push(&[name.len() as u8])?;
        self.push(name.as_bytes())?;
        self.push(&size.to_le_bytes())
    }

    fn entry(&mut self, name: &str, bytes: &[u8]) -> Result<()> {
        self.start(name, bytes.len() as u64)?;
        self.push(bytes)
    }

    fn file(&mut self, name: &str, path: &Path) -> Result<()> {
        let mut from = File::open(path).map_err(io)?;
        let mut left = from.metadata().map_err(io)?.len();
        self.start(name, left)?;
        let mut buffer = vec![0; CHUNK];
        while left > 0 {
            let n = from.read(&mut buffer).map_err(io)?;
            if n == 0 || n as u64 > left {
                return Err(Error::Desktop("the copy changed while it was read".into()));
            }
            self.push(&buffer[..n])?;
            left -= n as u64;
        }
        Ok(())
    }

    fn finish(mut self) -> Result<()> {
        self.chunk(true)?;
        self.out.flush().map_err(io)
    }
}

struct Opener {
    from: BufReader<File>,
    cipher: XChaCha20Poly1305,
    tie: [u8; 32],
    at: u64,
    plain: Zeroizing<Vec<u8>>,
    used: usize,
    ended: bool,
}

impl Opener {
    fn new(file: &Path, key: impl FnOnce(&Slot) -> Result<Key>) -> Result<(Head, Self)> {
        let mut from = BufReader::new(File::open(file).map_err(io)?);
        let mut start = vec![0; MAGIC.len() + 4];
        from.read_exact(&mut start).map_err(io)?;
        let size = head_size(&start)?;
        (&mut from).take((size - start.len()) as u64).read_to_end(&mut start).map_err(io)?;
        let head = head(&start)?;
        let key = key(&head.slot)?;
        let tie = Sha256::digest(&start[MAGIC.len() + 4..]).into();
        Ok((head, Opener { from, cipher: XChaCha20Poly1305::new((&*key).into()), tie, at: 0, plain: Zeroizing::default(), used: 0, ended: false }))
    }

    fn more(&mut self) -> Result<()> {
        let mut length = [0; 4];
        self.from.read_exact(&mut length).map_err(io)?;
        let length = u32::from_le_bytes(length) as usize;
        if length > CHUNK + 64 {
            return Err(Error::Decrypt);
        }
        let mut sealed = vec![0; length];
        self.from.read_exact(&mut sealed).map_err(io)?;
        // Which chunk is the last is part of the seal, so the end of the file decides what to expect.
        let last = std::io::BufRead::fill_buf(&mut self.from).map_err(io)?.is_empty();
        self.plain = unseal(&self.cipher, &chunk_place(&self.tie, self.at, last), &sealed)?;
        self.used = 0;
        self.at += 1;
        self.ended = last;
        Ok(())
    }

    /// The name and the size of the next entry.
    fn next(&mut self) -> Result<Option<(String, u64)>> {
        let mut length = [0];
        if self.read(&mut length).map_err(io)? == 0 {
            return Ok(None);
        }
        let mut name = vec![0; length[0].into()];
        self.read_exact(&mut name).map_err(io)?;
        let mut size = [0; 8];
        self.read_exact(&mut size).map_err(io)?;
        Ok(Some((String::from_utf8(name).map_err(|_| Error::Decrypt)?, u64::from_le_bytes(size))))
    }
}

impl Read for Opener {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        while self.used == self.plain.len() {
            if self.ended {
                return Ok(0);
            }
            // The kind tells the callers above that the seal is broken.
            self.more().map_err(|e| match e {
                Error::Decrypt => io::Error::from(io::ErrorKind::UnexpectedEof),
                e => io::Error::other(e.to_string()),
            })?;
        }
        let n = out.len().min(self.plain.len() - self.used);
        out[..n].copy_from_slice(&self.plain[self.used..self.used + n]);
        self.used += n;
        Ok(n)
    }
}
