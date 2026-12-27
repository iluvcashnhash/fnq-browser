//! The plain rows of what a phone and a computer exchange: folders with their place, boards, cards and shelves.
//!
//! Rows are JSON as it is stored, so what a newer fnq has added to them survives. A row that this fnq does not
//! know, or that is broken, is only named: it is neither given out nor written over. That matters most in
//! `records`, where a single row of an unknown kind keeps fnq from reading any folder.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::api::{MAX_BODY, MAX_NAME, MAX_URL};
use crate::model::{Art, Card, Folder, Style, Target, embeds};
use crate::shelf::{Entry, What};
use crate::store::{Record, SEAL_LEN, Store};
use crate::{Error, Result, books, files, media};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Table {
    /// With `parent`, although the store keeps it apart.
    Folders,
    Boards,
    Cards,
    /// Groups of bookmarks, bookmarks, repositories and vaults.
    Shelves,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Row {
    pub table: Table,
    pub id: String,
    pub plain: Map<String, Value>,
}

/// Everything in the exchanged tables.
#[derive(Debug, Default)]
pub struct All {
    pub rows: Vec<Row>,
    /// Ids that belong to something else: books, archived tabs, or kinds of a newer fnq.
    pub strange: HashSet<(Place, String)>,
}

/// Ids are unique inside each of these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Place {
    Records,
    Shelves,
}

/// A row must fit into one answer to the browser, which takes 1 MB.
const MAX_ROW: usize = 900_000;
/// Targets that every fnq can read. A film is stored as a link to the player.
const TARGETS: [&str; 6] = ["site", "search", "app", "file", "book", "window"];

impl Table {
    pub fn place(self) -> Place {
        if self == Table::Shelves { Place::Shelves } else { Place::Records }
    }

    /// The fields that this fnq writes. Any other one comes from a newer fnq, and an older one that saves the row drops it.
    pub fn fields(self) -> &'static [&'static str] {
        match self {
            Table::Folders => &["type", "id", "name", "color", "order", "items", "look", "parent"],
            Table::Boards => &["type", "id", "name", "color", "order", "folder"],
            Table::Cards => &[
                "type", "id", "rev", "folder", "parent", "label", "links", "title", "body", "source", "x", "y", "w", "h", "layer", "color", "art", "created", "updated",
                "trashed",
            ],
            Table::Shelves => &["type", "id", "folder", "name", "title", "order", "created", "what", "folded"],
        }
    }
}

/// The fields of one item of a folder.
pub const ITEM: [&str; 3] = ["id", "title", "target"];

/* ---------- reading and writing ---------- */

fn nest_place(id: &str) -> String {
    format!("nest:{id}")
}

fn shelf_place(id: &str) -> String {
    format!("shelf:{id}")
}

fn table_of(plain: &Map<String, Value>) -> Option<Table> {
    match plain.get("type")?.as_str()? {
        "folder" => Some(Table::Folders),
        "board" => Some(Table::Boards),
        "card" => Some(Table::Cards),
        _ => None,
    }
}

fn sealed(store: &Store, table: &str) -> Result<Vec<(String, Vec<u8>)>> {
    let mut query = store.db().prepare(&format!("SELECT id, sealed FROM {table}"))?;
    let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Read inside [`Store::write`], all of it belongs to one moment.
pub fn all(store: &Store) -> Result<All> {
    let mut nests: HashMap<String, String> = HashMap::new();
    for (id, blob) in sealed(store, "nests")? {
        let parent = String::from_utf8_lossy(&store.unseal_part(nest_place(&id).as_bytes(), &blob)?).into_owned();
        nests.insert(id, parent);
    }
    let mut out = All::default();
    let mut take = |place: Place, id: String, plain: &[u8]| {
        let row = serde_json::from_slice::<Map<String, Value>>(plain).ok().and_then(|mut plain| {
            let table = if place == Place::Shelves { Table::Shelves } else { table_of(&plain)? };
            if table == Table::Folders {
                plain.insert("parent".into(), nests.remove(&id).map_or(Value::Null, Value::String));
            }
            Some(Row { table, id: id.clone(), plain })
        });
        match row.filter(sound) {
            Some(row) => out.rows.push(row),
            None => drop(out.strange.insert((place, id))),
        }
    };
    for (id, blob) in sealed(store, "records")? {
        take(Place::Records, id.clone(), &store.unseal_part(id.as_bytes(), &blob)?);
    }
    for (id, blob) in sealed(store, "shelves")? {
        take(Place::Shelves, id.clone(), &store.unseal_part(shelf_place(&id).as_bytes(), &blob)?);
    }
    Ok(out)
}

/// Whether a row under this id is one that may be replaced or removed, or there is none.
fn free(store: &Store, table: Table, id: &str) -> Result<bool> {
    let (name, tie) = if table == Table::Shelves { ("shelves", shelf_place(id)) } else { ("records", id.to_owned()) };
    let blob: Option<Vec<u8>> = store.db().query_row(&format!("SELECT sealed FROM {name} WHERE id = ?1"), [id], |r| r.get(0)).optional()?;
    let Some(blob) = blob else { return Ok(true) };
    let Ok(plain) = serde_json::from_slice::<Map<String, Value>>(&store.unseal_part(tie.as_bytes(), &blob)?) else { return Ok(false) };
    let known = table == Table::Shelves || table_of(&plain) == Some(table);
    Ok(known && sound(&Row { table, id: id.into(), plain }))
}

/// Writes a row. One that is not sound is refused, and so is one in the place of something that is not exchanged.
pub fn put(store: &Store, row: &Row) -> Result<()> {
    if !sound(row) {
        return Err(Error::Invalid("not a row that fnq knows"));
    }
    if !free(store, row.table, &row.id)? {
        return Err(Error::Invalid("the place of this row is taken"));
    }
    let mut plain = row.plain.clone();
    if row.table == Table::Folders {
        match plain.remove("parent") {
            Some(Value::String(parent)) => {
                let blob = store.seal(nest_place(&row.id).as_bytes(), parent.as_bytes())?;
                store.db().execute("INSERT OR REPLACE INTO nests (id, sealed) VALUES (?1, ?2)", params![row.id, blob])?;
            }
            _ => drop(store.db().execute("DELETE FROM nests WHERE id = ?1", [&row.id])?),
        }
    }
    let plain = Zeroizing::new(serde_json::to_vec(&plain)?);
    let (table, tie) = if row.table == Table::Shelves { ("shelves", shelf_place(&row.id)) } else { ("records", row.id.clone()) };
    let blob = store.seal(tie.as_bytes(), &plain)?;
    store.db().execute(&format!("INSERT OR REPLACE INTO {table} (id, sealed) VALUES (?1, ?2)"), params![row.id, blob])?;
    Ok(())
}

/// Removes a row. Something that is not exchanged stays, and the call is refused.
pub fn remove(store: &Store, table: Table, id: &str) -> Result<()> {
    if !free(store, table, id)? {
        return Err(Error::Invalid("the place of this row is taken"));
    }
    if table == Table::Folders {
        store.db().execute("DELETE FROM nests WHERE id = ?1", [id])?;
    }
    store.db().execute(&format!("DELETE FROM {} WHERE id = ?1", if table == Table::Shelves { "shelves" } else { "records" }), [id])?;
    Ok(())
}

/* ---------- what may be written ---------- */

fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id != "check" && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn named(text: &str, chars: usize) -> bool {
    text.len() <= 4 * chars && text.chars().count() <= chars
}

/// Written addresses are a little longer than typed ones, because of the signs that get escaped.
fn web(url: &str) -> bool {
    url.len() <= 4 * MAX_URL
        && url::Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.username().is_empty() && u.password().is_none())
}

fn near(numbers: &[f64]) -> bool {
    numbers.iter().all(|n| n.abs() <= 1e6)
}

fn long(text: &str) -> bool {
    serde_json::to_string(text).is_ok_and(|t| t.len() <= MAX_BODY)
}

/// Whether this fnq, and every older one, can read the row, and no page or click gets something harmful from it.
/// A row may come from another device.
pub fn sound(row: &Row) -> bool {
    let id = row.plain.get("id").and_then(Value::as_str);
    let Ok(text) = serde_json::to_vec(&row.plain) else { return false };
    if !is_id(&row.id) || id != Some(&row.id) || text.len() > MAX_ROW {
        return false;
    }
    if row.table == Table::Shelves {
        return serde_json::from_slice::<Entry>(&text).is_ok_and(|entry| match entry {
            Entry::Group(g) => is_id(&g.folder) && named(&g.name, MAX_NAME),
            Entry::Thing(t) => {
                is_id(&t.folder)
                    && named(&t.title, MAX_NAME)
                    && match t.what {
                        What::Bookmark { url, group } => web(&url) && group.is_none_or(|g| is_id(&g)),
                        What::Repo { url } => web(&url),
                        What::Vault { vault } => named(&vault, MAX_NAME),
                    }
            }
        });
    }
    match (row.table, serde_json::from_slice::<Record>(&text)) {
        (Table::Folders, Ok(Record::Folder(folder))) => {
            // The typed form also takes a film, which an older fnq does not know.
            let kinds = row.plain.get("items").and_then(Value::as_array).is_some_and(|items| {
                items.iter().all(|i| i.pointer("/target/kind").and_then(Value::as_str).is_some_and(|k| TARGETS.contains(&k)))
            });
            kinds && folder_is_sound(&folder)
        }
        (Table::Boards, Ok(Record::Board(b))) => named(&b.name, MAX_NAME) && b.folder.is_none_or(|f| is_id(&f)),
        (Table::Cards, Ok(Record::Card(card))) => card_is_sound(&card),
        _ => false,
    }
}

fn folder_is_sound(folder: &Folder) -> bool {
    let items = folder.items.iter().cloned().map(media::from_link).all(|item| {
        is_id(&item.id)
            && named(&item.title, MAX_NAME)
            && match item.target {
                Target::Site { url } => web(&url),
                Target::Window { tabs } => tabs.iter().all(|t| web(&t.url)),
                Target::Search { query } => named(&query, MAX_NAME),
                Target::App { path } | Target::File { path } => path.len() <= 4096,
                Target::Book { book } => is_id(&book),
                Target::Media { .. } => true,
            }
    });
    items && named(&folder.name, MAX_NAME) && folder.parent.as_deref().is_none_or(is_id)
}

fn card_is_sound(card: &Card) -> bool {
    let line = |label: &str| named(label, 120) && !label.contains('\n');
    let links = card.links.len() <= 100 && card.links.iter().all(|l| is_id(&l.from) && line(&l.label));
    let source = card.source.as_ref().is_none_or(|s| (web(&s.url) || books::is_link(&s.url) || media::is_link(&s.url)) && named(&s.title, MAX_NAME) && long(&s.quote));
    let size = [card.w, card.h].into_iter().flatten().all(|v| (0.0..=100_000.0).contains(&v));
    // Far more than anybody can save, and joining can still add one.
    let rev = card.rev <= 1 << 53;
    let wide = |s: &Style| s.width > 0.0 && s.width <= 200.0;
    let art = match &card.art {
        None => true,
        Some(Art::Path { points, style, .. }) => points.len() >= 4 && points.len() <= 20_000 && points.len() % 2 == 0 && near(points) && wide(style),
        Some(Art::Rect { style } | Art::Ellipse { style }) => wide(style),
        Some(Art::Text { size, .. }) => *size > 0.0 && *size <= 1000.0,
        Some(Art::Media { name, mime, .. }) => named(name, MAX_NAME) && mime.len() <= 100 && mime.bytes().all(|b| b.is_ascii_alphanumeric() || b"/+-.".contains(&b)),
    };
    let ids = [&card.folder, &card.parent].into_iter().flatten().all(|id| is_id(id));
    named(&card.title, MAX_NAME) && long(&card.body) && line(&card.label) && near(&[card.x, card.y]) && links && source && size && art && ids && rev
}

/* ---------- files ---------- */

/// The files that a row names. Whether they exist is another question.
pub fn files_of(row: &Row) -> Vec<String> {
    let mut plain = row.plain.clone();
    plain.remove("parent");
    match serde_json::from_value(Value::Object(plain)) {
        Ok(Record::Card(card)) => {
            let own = if let Some(Art::Media { file, .. }) = &card.art { Some(file.clone()) } else { None };
            embeds(&card.body).map(|e| e.file.to_owned()).chain(own).collect()
        }
        Ok(Record::Folder(mut folder)) => folder.look.pictures().map(|p| p.file.clone()).collect(),
        _ => Vec::new(),
    }
}

pub fn has_file(store: &Store, id: &str) -> bool {
    files::size(store, id).is_ok()
}

fn io(e: std::io::Error) -> Error {
    if e.kind() == ErrorKind::NotFound { Error::NotFound } else { Error::Desktop(e.to_string()) }
}

/// Gets ready to receive a file that has its id already, and answers how many of its parts are here from an
/// earlier try. The rest follows with [`files::put`], and [`files::keep`] ends it.
pub fn begin_file(store: &Store, id: &str) -> Result<u64> {
    const SEALED: u64 = (files::PART + SEAL_LEN) as u64;
    let path = files::place(store, id)?.with_extension("part");
    fs::create_dir_all(store.files()).map_err(io)?;
    let file = OpenOptions::new().create(true).truncate(false).write(true).open(path).map_err(io)?;
    let whole = file.metadata().map_err(io)?.len() / SEALED;
    // What was cut off in the middle of a part is fetched again.
    file.set_len(whole * SEALED).map_err(io)?;
    Ok(whole)
}

/// Copies a file aside, sealed as it is. Afterwards the store may lose it.
pub fn lay_aside(store: &Store, id: &str, dir: &Path) -> Result<()> {
    copy(&files::place(store, id)?, dir, id)
}

/// Brings a file back that was laid aside.
pub fn take_back(store: &Store, id: &str, dir: &Path) -> Result<()> {
    let from = dir.join(files::place(store, id)?.file_name().ok_or(Error::NotFound)?);
    copy(&from, store.files(), id)?;
    files::linger(store, id);
    Ok(())
}

fn copy(from: &Path, dir: &Path, id: &str) -> Result<()> {
    let to = dir.join(id);
    if to.exists() {
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(io)?;
    // No name ends like this one, so a copy that breaks off is never taken for the file.
    let half = dir.join(format!("{id}.part"));
    fs::copy(from, &half).map_err(io)?;
    File::options().write(true).open(&half).and_then(|f| f.sync_all()).map_err(io)?;
    fs::rename(&half, &to).map_err(io)
}

/* ---------- what an exchange remembers ---------- */

/// A file next to the data, for example `meet.fnq`.
pub fn beside(store: &Store, name: &str) -> PathBuf {
    store.files().with_file_name(name)
}

/// Seals something that lies outside the store with the store's key. `place` ties it to where it belongs.
pub fn seal(store: &Store, place: &str, plain: &[u8]) -> Result<Vec<u8>> {
    store.seal(format!("beside:{place}").as_bytes(), plain)
}

pub fn unseal(store: &Store, place: &str, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    store.unseal_part(format!("beside:{place}").as_bytes(), sealed)
}

/// A table of its own, which an older fnq does not know and leaves alone. It lies with the data, because it must change together with it.
fn marks(store: &Store) -> Result<()> {
    store.db().execute("CREATE TABLE IF NOT EXISTS meets (id TEXT PRIMARY KEY, sealed BLOB NOT NULL) WITHOUT ROWID", [])?;
    Ok(())
}

/// What the data itself knows about its exchanges with a partner.
pub fn mark(store: &Store, id: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
    marks(store)?;
    let blob: Option<Vec<u8>> = store.db().query_row("SELECT sealed FROM meets WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    blob.map(|b| store.unseal_part(format!("meet:{id}").as_bytes(), &b)).transpose()
}

pub fn set_mark(store: &Store, id: &str, plain: Option<&[u8]>) -> Result<()> {
    marks(store)?;
    match plain {
        Some(plain) => {
            let blob = store.seal(format!("meet:{id}").as_bytes(), plain)?;
            store.db().execute("INSERT OR REPLACE INTO meets (id, sealed) VALUES (?1, ?2)", params![id, blob])?
        }
        None => store.db().execute("DELETE FROM meets WHERE id = ?1", [id])?,
    };
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::api::{Desktop, Pick, Request, handle};

    struct Nobody;
    impl Desktop for Nobody {
        fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
            Ok(None)
        }
        fn open(&self, _: &Path) -> Result<()> {
            Ok(())
        }
        fn now_ms(&self) -> i64 {
            500
        }
    }

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap();
        (dir, store)
    }

    fn call(store: &Store, v: Value) -> Value {
        handle(store, serde_json::from_value::<Request>(v).unwrap(), &Nobody).unwrap()
    }

    fn id(v: &Value) -> String {
        v["id"].as_str().unwrap().into()
    }

    /// A folder in a folder with items and a shelf, a board and a card with everything that a card can have.
    fn filled(s: &Store) -> String {
        let outer = id(&call(s, json!({"op": "folder_create", "name": "Outer"})));
        let inner = id(&call(s, json!({"op": "folder_create", "name": "Inner", "parent": outer})));
        call(s, json!({"op": "item_add_site", "folder": inner, "title": "A", "url": "https://a.example/"}));
        call(s, json!({"op": "item_add_window", "folder": inner, "title": "W", "tabs": [{"title": "t", "url": "https://t.example/"}]}));
        let film = media::put(s, Path::new(if cfg!(windows) { "C:/a.mkv" } else { "/a.mkv" }), media::Kind::Video, 1).unwrap().id;
        call(s, json!({"op": "item_add_media", "folder": inner, "media": film}));
        let group = id(&call(s, json!({"op": "shelf_group_add", "folder": inner, "name": "G"})));
        call(s, json!({"op": "shelf_add", "folder": inner, "group": group, "links": [{"title": "B", "url": "https://b.example/", "kind": "bookmark"}, {"title": "", "url": "https://github.com/a/b", "kind": "auto"}]}));
        let board = id(&call(s, json!({"op": "board_create", "name": "Board", "folder": inner})));
        let first = id(&call(s, json!({"op": "card_create", "folder": board, "title": "1", "body": "one", "x": 0.1, "y": 0.2})));
        let second = id(&call(s, json!({"op": "card_create", "folder": board, "parent": first, "label": "why", "title": "2", "body": "two", "x": 1, "y": 2, "w": 10, "h": 20,
            "layer": 3, "color": "red", "source": {"url": "https://s.example/", "title": "S", "quote": "q"}, "art": {"kind": "text", "size": 12, "look": {"bold": true}}})));
        let place = |id: &str, links: Value| json!({"id": id, "folder": board, "parent": null, "x": 1, "y": 1, "color": null, "trashed": false, "w": null, "h": null, "links": links});
        call(s, json!({"op": "card_arrange", "cards": [place(&second, json!([{"from": first, "label": "also"}]))]}));
        call(s, json!({"op": "archive_add", "tabs": [{"title": "old", "url": "https://old.example/"}]}));
        inner
    }

    #[test]
    fn rows_go_from_one_store_into_another_one_with_another_key() {
        let ((_a, a), dir) = (store(), tempfile::tempdir().unwrap());
        let inner = filled(&a);
        let b = Store::open(&dir.path().join("t.fnq"), [9; 32].into()).unwrap();
        let rows = all(&a).unwrap();
        assert_eq!(rows.strange.len(), 2, "the check and the archived tab");
        b.write(|s| rows.rows.iter().try_for_each(|r| put(s, r))).unwrap();
        assert_eq!(all(&b).unwrap().rows, rows.rows);
        assert_eq!((a.folders().unwrap(), a.boards().unwrap(), a.cards().unwrap()), (b.folders().unwrap(), b.boards().unwrap(), b.cards().unwrap()));
        assert_eq!(a.entries().unwrap(), b.entries().unwrap());
        assert!(b.folders().unwrap().iter().any(|f| f.id == inner && f.parent.is_some()));
        // The parent lies apart, as an older fnq needs it.
        let blob: Vec<u8> = b.db().query_row("SELECT sealed FROM records WHERE id = ?1", [&inner], |r| r.get(0)).unwrap();
        let plain: Value = serde_json::from_slice(&b.unseal_part(inner.as_bytes(), &blob).unwrap()).unwrap();
        assert!(plain.get("parent").is_none());
        for row in rows.rows {
            remove(&b, row.table, &row.id).unwrap();
        }
        let left = |table: &str| sealed(&b, table).unwrap().len();
        assert_eq!((left("records"), left("nests"), left("shelves")), (1, 0, 0));
    }

    #[test]
    fn the_list_of_fields_is_complete() {
        let (_dir, s) = store();
        filled(&s);
        for row in all(&s).unwrap().rows {
            for field in row.plain.keys() {
                assert!(row.table.fields().contains(&field.as_str()), "{field} of {:?}", row.table);
            }
            for item in row.plain.get("items").and_then(Value::as_array).into_iter().flatten() {
                assert!(item.as_object().unwrap().keys().all(|k| ITEM.contains(&k.as_str())));
            }
        }
        let card = all(&s).unwrap().rows.into_iter().filter(|r| r.table == Table::Cards).map(|r| r.plain.len()).max().unwrap();
        assert_eq!(card, Table::Cards.fields().len());
    }

    fn write_raw(s: &Store, table: &str, tie: &str, id: &str, plain: &Value) {
        let blob = s.seal(tie.as_bytes(), &serde_json::to_vec(plain).unwrap()).unwrap();
        s.db().execute(&format!("INSERT INTO {table} (id, sealed) VALUES (?1, ?2)"), params![id, blob]).unwrap();
    }

    #[test]
    fn what_this_fnq_does_not_know_is_named_and_left_alone() {
        let (_dir, s) = store();
        let folder = json!({"type": "folder", "id": "f1", "name": "N", "color": "red", "order": 0, "look": {"avatar": null, "cover": {"kind": "plain"}},
            "items": [{"id": "i", "title": "t", "target": {"kind": "hologram"}}]});
        write_raw(&s, "records", "f1", "f1", &folder);
        write_raw(&s, "records", "d1", "d1", &json!({"type": "dream", "id": "d1"}));
        write_raw(&s, "shelves", "shelf:e1", "e1", &json!({"type": "event", "id": "e1", "folder": "f1"}));
        let found = all(&s).unwrap();
        assert!(found.rows.is_empty());
        for (place, table, id) in [(Place::Records, Table::Folders, "f1"), (Place::Records, Table::Cards, "d1"), (Place::Shelves, Table::Shelves, "e1")] {
            assert!(found.strange.contains(&(place, id.into())));
            assert!(remove(&s, table, id).is_err());
        }
        let board = json!({"type": "board", "id": "d1", "name": "B", "color": "red", "order": 0, "folder": null});
        let Value::Object(plain) = board else { unreachable!() };
        assert!(put(&s, &Row { table: Table::Boards, id: "d1".into(), plain }).is_err());
        assert_eq!(all(&s).unwrap().strange, found.strange);
    }

    #[test]
    fn a_field_of_a_newer_fnq_survives() {
        let (a, b) = (store(), store());
        filled(&a.1);
        let mut row = all(&a.1).unwrap().rows.into_iter().find(|r| r.table == Table::Cards).unwrap();
        row.plain.insert("mood".into(), json!("blue"));
        put(&b.1, &row).unwrap();
        assert_eq!(all(&b.1).unwrap().rows, [row]);
    }

    #[test]
    fn harmful_and_broken_rows_are_refused() {
        let (_dir, s) = store();
        filled(&s);
        let rows = all(&s).unwrap().rows;
        let of = |table| rows.iter().find(|r| r.table == table && (table != Table::Folders || r.plain["items"].as_array().is_some_and(|i| !i.is_empty()))).unwrap().clone();
        let thing = rows.iter().find(|r| r.plain["type"] == "thing" && r.plain["what"]["kind"] == "bookmark").unwrap().clone();
        let bad = |mut row: Row, at: &str, value: Value| {
            let mut plain = Value::Object(std::mem::take(&mut row.plain));
            *plain.pointer_mut(at).unwrap_or_else(|| panic!("{at}")) = value;
            let Value::Object(plain) = plain else { unreachable!() };
            row.plain = plain;
            assert!(!sound(&row), "{at}");
            assert!(put(&s, &row).is_err());
        };
        bad(of(Table::Folders), "/items/0/target/url", json!("javascript:alert(1)"));
        bad(of(Table::Folders), "/items/0/target/url", json!("file:///etc/passwd"));
        bad(of(Table::Folders), "/items/0/target", json!({"kind": "media", "media": "a".repeat(32)}));
        bad(of(Table::Folders), "/items/1/target/tabs/0/url", json!("chrome://settings"));
        bad(of(Table::Folders), "/items", json!("none"));
        bad(of(Table::Folders), "/color", json!("ultraviolet"));
        bad(of(Table::Folders), "/id", json!("other"));
        bad(of(Table::Folders), "/parent", json!("../x"));
        bad(of(Table::Boards), "/name", json!("x".repeat(201)));
        bad(of(Table::Boards), "/type", json!("card"));
        bad(of(Table::Cards), "/body", json!("x".repeat(MAX_BODY)));
        bad(of(Table::Cards), "/x", json!(1e300));
        bad(of(Table::Cards), "/rev", json!(i64::MAX));
        bad(of(Table::Cards), "/created", json!("yesterday"));
        bad(thing.clone(), "/what/url", json!("data:text/html,x"));
        bad(thing, "/what", json!({"kind": "dream"}));
        let mut check = of(Table::Boards);
        (check.id, check.plain["id"]) = ("check".into(), json!("check"));
        assert!(put(&s, &check).is_err());
        assert_eq!(all(&s).unwrap().rows, rows);
    }

    #[test]
    fn a_file_arrives_under_its_own_id_and_goes_on_where_it_stopped() {
        let ((_a, a), (_b, b), aside) = (store(), store(), tempfile::tempdir().unwrap());
        let mut w = files::Writer::new(&a).unwrap();
        let plain: Vec<u8> = (0..files::PART * 2 + 5).map(|i| (i % 251) as u8).collect();
        w.push(&plain).unwrap();
        let id = w.finish().unwrap();
        assert!(has_file(&a, &id) && !has_file(&b, &id));
        assert_eq!(begin_file(&b, &id).unwrap(), 0);
        files::put(&b, &id, 0, &files::get(&a, &id, 0).unwrap()).unwrap();
        let half = files::place(&b, &id).unwrap().with_extension("part");
        std::io::Write::write_all(&mut OpenOptions::new().append(true).open(half).unwrap(), b"torn").unwrap();
        assert_eq!(begin_file(&b, &id).unwrap(), 1);
        for part in 1..3 {
            files::put(&b, &id, part, &files::get(&a, &id, part).unwrap()).unwrap();
        }
        assert_eq!(files::keep(&b, &id).unwrap(), plain.len() as u64);
        assert_eq!(files::slice(&b, &id, 0, plain.len()).unwrap(), plain);
        lay_aside(&b, &id, aside.path()).unwrap();
        files::remove(&b, &id).unwrap();
        take_back(&b, &id, aside.path()).unwrap();
        assert_eq!(files::slice(&b, &id, 0, plain.len()).unwrap(), plain);
        assert!(begin_file(&b, "../x").is_err() && lay_aside(&b, "../x", aside.path()).is_err() && take_back(&b, "../x", aside.path()).is_err());
    }

    #[test]
    fn a_mark_changes_together_with_the_data() {
        let (_dir, s) = store();
        assert!(mark(&s, "p").unwrap().is_none());
        set_mark(&s, "p", Some(b"one")).unwrap();
        let broken: Result<()> = s.write(|s| {
            set_mark(s, "p", Some(b"two"))?;
            Err(Error::NotFound)
        });
        assert!(broken.is_err());
        assert_eq!(mark(&s, "p").unwrap().unwrap().as_slice(), b"one");
        set_mark(&s, "p", None).unwrap();
        assert!(mark(&s, "p").unwrap().is_none());
        let sealed = seal(&s, "here", b"x").unwrap();
        assert_eq!(unseal(&s, "here", &sealed).unwrap().as_slice(), b"x");
        assert!(unseal(&s, "there", &sealed).is_err());
        assert_eq!(beside(&s, "meet.fnq").file_name().unwrap(), "meet.fnq");
    }
}
