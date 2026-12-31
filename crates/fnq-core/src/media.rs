//! What the player remembers: where a film or a sound stopped, its marks, and lists to play.
//!
//! The files themselves stay where they are on the disk. A page names an entry, never a path.

use std::path::Path;

use base64::prelude::{BASE64_STANDARD, Engine};
use rusqlite::{OptionalExtension, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::api::{MAX_NAME, clip, save_folder, short};
use crate::model::{Item, Target};
use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_MARKS: usize = 2000;
const MAX_LIST: usize = 5000;
/// Settings of one film as JSON: tracks, the delay of subtitles, the picture.
const MAX_TUNE: usize = 4000;
const MAX_COVER: usize = 700_000;
/// More entries than this are more than anybody goes back to. The oldest without marks go first.
const MAX_ENTRIES: usize = 3000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Video,
    Audio,
    /// A folder of pictures.
    Photos,
}

/// One film or sound, or one folder of pictures.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Media {
    pub id: String,
    pub path: String,
    pub kind: Kind,
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Seconds. Zero until it is known.
    pub length: f64,
    /// The second where it stopped.
    pub place: f64,
    /// The name of the picture that was looked at last.
    pub seen: String,
    pub done: bool,
    pub marks: Vec<Mark>,
    /// The owner's settings for this one.
    pub tune: Value,
    /// Names the picture that it has now, so that a page notices another one.
    pub cover: Option<String>,
    pub mime: String,
    /// Milliseconds since the Unix epoch.
    pub added: i64,
    pub opened: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub id: String,
    pub at: f64,
    pub text: String,
}

/// Something to play in the owner's own order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub items: Vec<String>,
    pub changed: i64,
}

/// What a film's own notes say about it.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Facts {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub length: f64,
}

pub fn get(store: &Store, id: &str) -> Result<Media> {
    one(store, "films", id)
}

/// All entries, the one that was opened last first.
pub fn all(store: &Store) -> Result<Vec<Media>> {
    let mut out: Vec<Media> = rows(store, "films")?;
    out.sort_by(|a, b| (b.opened, &a.id).cmp(&(a.opened, &b.id)));
    Ok(out)
}

pub fn playlists(store: &Store) -> Result<Vec<Playlist>> {
    let mut out: Vec<Playlist> = rows(store, "playlists")?;
    out.sort_by(|a, b| (b.changed, &a.id).cmp(&(a.changed, &b.id)));
    Ok(out)
}

/// The entry for a path that the host has seen itself. It is made if there is none.
pub fn put(store: &Store, path: &Path, kind: Kind, now: i64) -> Result<Media> {
    let text = path.to_str().filter(|p| path.is_absolute() && p.len() <= 4096).ok_or(Error::Invalid("unsupported file name"))?;
    let name = path.file_name().and_then(|n| n.to_str()).ok_or(Error::Invalid("unsupported file name"))?;
    store.write(|s| {
        let known = all(s)?;
        let entry = match known.iter().find(|m| m.path == text && m.kind == kind) {
            Some(old) => Media { opened: now, ..old.clone() },
            None => {
                make_room(s, &known)?;
                let stem = path.file_stem().and_then(|n| n.to_str()).filter(|_| kind != Kind::Photos).unwrap_or(name);
                Media {
                    id: new_id()?,
                    path: text.into(),
                    kind,
                    title: clip(stem, MAX_NAME),
                    artist: String::new(),
                    album: String::new(),
                    length: 0.0,
                    place: 0.0,
                    seen: String::new(),
                    done: false,
                    marks: Vec::new(),
                    tune: json!({}),
                    cover: None,
                    mime: String::new(),
                    added: now,
                    opened: now,
                }
            }
        };
        keep(s, "films", &entry.id, &entry)?;
        Ok(entry)
    })
}

fn make_room(store: &Store, known: &[Media]) -> Result<()> {
    if known.len() < MAX_ENTRIES {
        return Ok(());
    }
    let mut kept: Vec<String> = playlists(store)?.into_iter().flat_map(|p| p.items).collect();
    kept.extend(store.folders()?.into_iter().flat_map(|f| f.items).filter_map(|i| if let Target::Media { media } = i.target { Some(media) } else { None }));
    for old in known.iter().rev().filter(|m| m.marks.is_empty() && !kept.contains(&m.id)).take(known.len() + 1 - MAX_ENTRIES) {
        drop_film(store, &old.id)?;
    }
    Ok(())
}

/// What the file says about itself, and a picture for the shelf. A title that the owner has given stays.
/// Without facts only the picture changes.
pub fn learn(store: &Store, id: &str, facts: Option<&Facts>, cover: Option<(&str, &[u8])>) -> Result<Media> {
    let cover = cover.filter(|(mime, bytes)| matches!(*mime, "image/jpeg" | "image/png") && !bytes.is_empty() && bytes.len() <= MAX_COVER);
    store.write(|s| {
        let mut m = get(s, id)?;
        if let Some(facts) = facts {
            let named = m.tune["named"] == true;
            if !named && !facts.title.trim().is_empty() {
                m.title = clip(facts.title.trim(), MAX_NAME);
            }
            m.artist = clip(facts.artist.trim(), MAX_NAME);
            m.album = clip(facts.album.trim(), MAX_NAME);
            if facts.length.is_finite() && facts.length > 0.0 {
                m.length = facts.length;
            }
        }
        if let Some((mime, bytes)) = cover {
            write(s, "covers", id, bytes)?;
            m.cover = Some(new_id()?);
            m.mime = mime.into();
        }
        keep(s, "films", id, &m)?;
        Ok(m)
    })
}

/// Points an entry to the place where its file is now.
pub fn moved(store: &Store, id: &str, path: &Path) -> Result<Media> {
    let text = path.to_str().filter(|_| path.is_absolute()).ok_or(Error::Invalid("unsupported file name"))?;
    change(store, id, |m| {
        m.path = text.into();
        Ok(())
    })
}

/// What the shelf and the player show.
pub fn summary(m: &Media) -> Value {
    let path = Path::new(&m.path);
    let folder = if m.kind == Kind::Photos { Some(path) } else { path.parent() };
    let name = |p: Option<&Path>| p.and_then(Path::file_name).and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    json!({
        "id": m.id, "kind": m.kind, "title": m.title, "artist": m.artist, "album": m.album, "length": m.length, "place": m.place, "seen": m.seen, "done": m.done,
        "marks": m.marks.len(), "cover": m.cover.as_deref().map(|c| c.get(..8).unwrap_or(c)), "name": name(Some(path)), "folder": name(folder), "path": m.path, "added": m.added, "opened": m.opened,
    })
}

pub fn whole(m: &Media) -> Value {
    let mut out = summary(m);
    out["marks"] = json!(m.marks);
    out["tune"] = m.tune.clone();
    out
}

fn change(store: &Store, id: &str, f: impl FnOnce(&mut Media) -> Result<()>) -> Result<Media> {
    store.write(|s| {
        let mut m = get(s, id)?;
        f(&mut m)?;
        keep(s, "films", id, &m)?;
        Ok(m)
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    place: Option<f64>,
    length: Option<f64>,
    done: Option<bool>,
    seen: Option<String>,
    tune: Option<Value>,
}

fn second(x: f64) -> Result<f64> {
    if x.is_finite() && (0.0..=1e7).contains(&x) { Ok(x) } else { Err(Error::Invalid("not a time")) }
}

pub(crate) fn save(store: &Store, id: &str, new: Save, now: i64) -> Result<Value> {
    let m = change(store, id, |m| {
        if let Some(at) = new.place {
            m.place = second(at)?;
        }
        if let Some(length) = new.length {
            m.length = second(length)?;
        }
        if let Some(seen) = new.seen {
            m.seen = clip(&seen, 1024);
        }
        if let Some(tune) = new.tune {
            if !tune.is_object() || tune.to_string().len() > MAX_TUNE {
                return Err(Error::Invalid("not settings"));
            }
            m.tune = tune;
        }
        m.done = new.done.unwrap_or(m.done);
        m.opened = now;
        Ok(())
    })?;
    Ok(summary(&m))
}

pub(crate) fn rename(store: &Store, id: &str, title: &str) -> Result<Value> {
    let title = short(title)?;
    let m = change(store, id, |m| {
        m.title = title;
        m.tune["named"] = json!(true);
        Ok(())
    })?;
    Ok(summary(&m))
}

/// `mark` names an old mark whose words change.
pub(crate) fn mark(store: &Store, id: &str, mark: Option<String>, at: f64, text: &str) -> Result<Value> {
    let (at, text) = (second(at)?, clip(text.trim(), 1000));
    let m = change(store, id, |m| {
        match mark {
            Some(old) => {
                let found = m.marks.iter_mut().find(|x| x.id == old).ok_or(Error::NotFound)?;
                (found.at, found.text) = (at, text);
            }
            None if m.marks.len() >= MAX_MARKS => return Err(Error::Invalid("too many marks")),
            None => m.marks.push(Mark { id: new_id()?, at, text }),
        }
        m.marks.sort_by(|a, b| a.at.total_cmp(&b.at));
        Ok(())
    })?;
    Ok(json!(m.marks))
}

pub(crate) fn unmark(store: &Store, id: &str, mark: &str) -> Result<Value> {
    let m = change(store, id, |m| {
        let before = m.marks.len();
        m.marks.retain(|x| x.id != mark);
        if m.marks.len() == before { Err(Error::NotFound) } else { Ok(()) }
    })?;
    Ok(json!(m.marks))
}

pub(crate) fn cover(store: &Store, id: &str) -> Result<Value> {
    let m = get(store, id)?;
    Ok(json!({ "mime": m.mime, "data": BASE64_STANDARD.encode(&*read(store, "covers", id)?) }))
}

/// Forgets places and marks. The file on the disk is not touched.
pub(crate) fn forget(store: &Store, ids: &[String]) -> Result<Value> {
    store.write(|s| {
        for mut folder in s.folders()? {
            let before = folder.items.len();
            folder.items.retain(|i| !matches!(&i.target, Target::Media { media } if ids.contains(media)));
            if folder.items.len() < before {
                save_folder(s, &folder)?;
            }
        }
        for mut list in playlists(s)? {
            let before = list.items.len();
            list.items.retain(|i| !ids.contains(i));
            if list.items.len() < before {
                keep(s, "playlists", &list.id, &list)?;
            }
        }
        for id in ids {
            get(s, id)?;
            drop_film(s, id)?;
        }
        Ok(Value::Null)
    })
}

pub(crate) fn save_list(store: &Store, id: Option<String>, name: &str, items: Vec<String>, now: i64) -> Result<Value> {
    let name = short(name)?;
    if items.len() > MAX_LIST {
        return Err(Error::Invalid("the list is too long"));
    }
    store.write(|s| {
        for item in &items {
            get(s, item)?;
        }
        if let Some(id) = &id {
            one::<Playlist>(s, "playlists", id)?;
        }
        let list = Playlist { id: id.map_or_else(new_id, Ok)?, name, items, changed: now };
        keep(s, "playlists", &list.id, &list)?;
        Ok(json!(list))
    })
}

pub(crate) fn remove_list(store: &Store, id: &str) -> Result<Value> {
    store.write(|s| {
        one::<Playlist>(s, "playlists", id)?;
        erase(s, "playlists", id)?;
        Ok(Value::Null)
    })
}

/* ---------- the tables ---------- */

/// Ties a sealed row to its table and its place there.
fn place(table: &str, id: &str) -> String {
    format!("{table}:{id}")
}

fn write(s: &Store, table: &'static str, id: &str, plain: &[u8]) -> Result<()> {
    let blob = s.seal(place(table, id).as_bytes(), plain)?;
    s.db().execute(&format!("INSERT INTO {table} (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed"), params![id, blob])?;
    Ok(())
}

fn read(s: &Store, table: &'static str, id: &str) -> Result<Zeroizing<Vec<u8>>> {
    let blob: Option<Vec<u8>> = s.db().query_row(&format!("SELECT sealed FROM {table} WHERE id = ?1"), [id], |r| r.get(0)).optional()?;
    s.unseal_part(place(table, id).as_bytes(), &blob.ok_or(Error::NotFound)?)
}

fn erase(s: &Store, table: &'static str, id: &str) -> Result<()> {
    s.db().execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id])?;
    Ok(())
}

fn keep<T: Serialize>(s: &Store, table: &'static str, id: &str, row: &T) -> Result<()> {
    write(s, table, id, &Zeroizing::new(serde_json::to_vec(row)?))
}

fn one<T: DeserializeOwned>(s: &Store, table: &'static str, id: &str) -> Result<T> {
    serde_json::from_slice(&read(s, table, id)?).map_err(|_| Error::NotFound)
}

/// What a newer fnq has put there and this one does not know stays untouched and is left out.
fn rows<T: DeserializeOwned>(s: &Store, table: &'static str) -> Result<Vec<T>> {
    let mut query = s.db().prepare_cached(&format!("SELECT id, sealed FROM {table}"))?;
    let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
    let mut out = Vec::new();
    for row in rows {
        let (id, blob) = row?;
        out.extend(serde_json::from_slice::<T>(&s.unseal_part(place(table, &id).as_bytes(), &blob)?).ok());
    }
    Ok(out)
}

fn drop_film(s: &Store, id: &str) -> Result<()> {
    erase(s, "covers", id)?;
    erase(s, "films", id)
}

/* ---------- in a folder ---------- */

/// The page of the player, up to the id of what it plays.
pub const PAGE: &str = "chrome-extension://ingainpadcimlnhjclcblcfhojochglh/media.html?id=";

/// How an item of a folder is stored. An older fnq takes a film for a site, and leaves it in its place.
pub(crate) fn to_link(mut item: Item) -> Item {
    if let Target::Media { media } = &item.target {
        item.target = Target::Site { url: format!("{PAGE}{media}") };
    }
    item
}

pub(crate) fn from_link(mut item: Item) -> Item {
    if let Target::Site { url } = &item.target
        && let Some(id) = url.strip_prefix(PAGE).filter(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        item.target = Target::Media { media: id.into() };
    }
    item
}

/// Whether an address leads into the player: `chrome-extension://…/media.html?id=…&at=12.5`, or `&name=…` for a picture.
pub(crate) fn is_link(url: &str) -> bool {
    let Some((host, rest)) = url.strip_prefix("chrome-extension://").and_then(|u| u.split_once("/media.html?id=")) else { return false };
    let (id, more) = rest.split_once('&').unwrap_or((rest, ""));
    host.len() == 32
        && host.bytes().all(|b| b.is_ascii_lowercase())
        && id.len() == 32
        && id.bytes().all(|b| b.is_ascii_hexdigit())
        && match more.split_once('=') {
            None => more.is_empty(),
            Some(("at", at)) => at.len() < 24 && at.parse::<f64>().is_ok_and(|x| second(x).is_ok()) && at.bytes().all(|b| b.is_ascii_digit() || b == b'.'),
            Some(("name", name)) => !name.is_empty() && name.len() < 3100 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"%-_.~!*'()".contains(&b)),
            _ => false,
        }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::{Desktop, Pick, Request, handle};

    struct Nobody;
    impl Desktop for Nobody {
        fn pick(&self, _: Pick) -> Result<Option<std::path::PathBuf>> {
            Ok(None)
        }
        fn open(&self, _: &Path) -> Result<()> {
            Ok(())
        }
        fn now_ms(&self) -> i64 {
            500
        }
    }

    /// The kinds that fnq knew before the player. It fails on any other, so none may turn up in this table.
    const RECORDS: [&str; 9] = ["check", "folder", "board", "card", "quarantined", "archived", "book", "vault", "methods"];
    const TARGETS: [&str; 6] = ["site", "search", "app", "file", "book", "window"];

    #[test]
    fn an_older_fnq_still_reads_its_folders_and_loses_no_film() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap();
        let call = |v: Value| handle(&store, serde_json::from_value::<Request>(v).unwrap(), &Nobody).unwrap();
        let film = put(&store, Path::new(if cfg!(windows) { "C:/films/a.mkv" } else { "/films/a.mkv" }), Kind::Video, 1).unwrap().id;
        learn(&store, &film, None, Some(("image/jpeg", b"picture"))).unwrap();
        call(json!({"op": "media_playlist_save", "name": "Evening", "items": [film]}));
        let folder = call(json!({"op": "folder_create", "name": "Films"}))["id"].as_str().unwrap().to_owned();
        call(json!({"op": "item_add_search", "folder": folder, "query": "before"}));
        call(json!({"op": "item_add_media", "folder": folder, "media": film}));
        call(json!({"op": "item_add_search", "folder": folder, "query": "after"}));
        // The older one would remove a file that no record names.
        assert!(!store.files().exists());

        let stored: Vec<(String, Vec<u8>)> =
            store.db().prepare("SELECT id, sealed FROM records").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap();
        for (id, blob) in stored {
            let mut record: Value = serde_json::from_slice(&store.unseal_part(id.as_bytes(), &blob).unwrap()).unwrap();
            assert!(RECORDS.contains(&record["type"].as_str().unwrap()), "{}", record["type"]);
            if id != folder {
                continue;
            }
            for item in record["items"].as_array().unwrap() {
                assert!(TARGETS.contains(&item["target"]["kind"].as_str().unwrap()), "{}", item["target"]);
            }
            // It gives the folder another name and writes all of it back.
            record["name"] = json!("Evenings");
            let blob = store.seal(id.as_bytes(), &serde_json::to_vec(&record).unwrap()).unwrap();
            store.db().execute("UPDATE records SET sealed = ?2 WHERE id = ?1", params![id, blob]).unwrap();
        }
        let after = &call(json!({"op": "folder_list", "offset": 0}))["folders"][0];
        assert_eq!((&after["name"], after["items"].as_array().unwrap().len()), (&json!("Evenings"), 3));
        assert_eq!(after["items"][1]["target"], json!({"kind": "media", "media": film}));
    }

    #[test]
    fn only_a_link_to_a_whole_film_is_one() {
        let item = |url: String| from_link(Item { id: "x".into(), title: "x".into(), target: Target::Site { url } }).target;
        assert!(matches!(item(format!("{PAGE}{}", "a".repeat(32))), Target::Media { .. }));
        for other in [format!("{PAGE}{}&at=1", "a".repeat(32)), format!("{PAGE}a"), "https://example.org/media.html?id=1".into()] {
            assert!(matches!(item(other), Target::Site { .. }));
        }
    }
}
