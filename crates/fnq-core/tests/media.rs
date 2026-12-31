use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::media::{Facts, Kind, Media, learn, moved, put};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use tempfile::TempDir;

/// A path without one is not whole on Windows.
const DISK: &str = if cfg!(windows) { "C:" } else { "" };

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

struct Env {
    dir: TempDir,
    store: Store,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap();
        Env { dir, store }
    }

    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), &Nobody)
    }

    fn film(&self, name: &str, now: i64) -> Media {
        put(&self.store, Path::new(&format!("{DISK}/films/{name}")), Kind::Video, now).unwrap()
    }
}

#[test]
fn a_film_keeps_its_place_and_its_settings() {
    let env = Env::new();
    let film = env.film("SECRETNAME.part.1.mkv", 10);
    assert_eq!(film.title, "SECRETNAME.part.1");
    env.call(json!({"op": "media_save", "id": film.id, "save": {"place": 12.5, "length": 100, "tune": {"delay": 0.2}}})).unwrap();
    // Opening it again finds the same entry.
    assert_eq!(env.film("SECRETNAME.part.1.mkv", 600).id, film.id);
    let got = env.call(json!({"op": "media_get", "id": film.id})).unwrap();
    assert_eq!((got["place"].as_f64(), got["length"].as_f64(), &got["tune"]["delay"]), (Some(12.5), Some(100.0), &json!(0.2)));
    assert_eq!((&got["folder"], &got["name"]), (&json!("films"), &json!("SECRETNAME.part.1.mkv")));
    env.film("b.mkv", 700);
    let list = env.call(json!({"op": "media_list", "offset": 0})).unwrap();
    assert_eq!(list["media"].as_array().unwrap().iter().map(|m| m["title"].as_str().unwrap()).collect::<Vec<_>>(), ["b", "SECRETNAME.part.1"]);
    // Nothing can be read in the file of the store.
    let raw: Vec<u8> = std::fs::read_dir(env.dir.path()).unwrap().flatten().filter(|e| e.path().is_file()).flat_map(|e| std::fs::read(e.path()).unwrap()).collect();
    assert!(!raw.windows(10).any(|w| w == b"SECRETNAME"));
}

#[test]
fn wrong_places_are_refused() {
    let env = Env::new();
    let film = env.film("a.mkv", 1);
    for save in [json!({"place": -1}), json!({"length": 1e9}), json!({"tune": [1]}), json!({"tune": {"a": "x".repeat(5000)}})] {
        assert!(matches!(env.call(json!({"op": "media_save", "id": film.id, "save": save})), Err(Error::Invalid(_))));
    }
    assert!(matches!(put(&env.store, Path::new("a.mkv"), Kind::Video, 1), Err(Error::Invalid(_))));
    assert!(matches!(env.call(json!({"op": "media_get", "id": "nothing"})), Err(Error::NotFound)));
}

#[test]
fn a_title_that_the_owner_gave_stays() {
    let env = Env::new();
    let film = env.film("a.mkv", 1);
    let facts = |title: &str| Facts { title: title.into(), artist: "Someone".into(), length: 7.0, ..Facts::default() };
    assert_eq!(learn(&env.store, &film.id, Some(&facts(" From the file ")), None).unwrap().title, "From the file");
    env.call(json!({"op": "media_rename", "id": film.id, "title": "Mine"})).unwrap();
    let again = learn(&env.store, &film.id, Some(&facts("From the file")), None).unwrap();
    assert_eq!((again.title.as_str(), again.artist.as_str(), again.length), ("Mine", "Someone", 7.0));
    assert_eq!(moved(&env.store, &film.id, Path::new(&format!("{DISK}/new/a.mkv"))).unwrap().path, format!("{DISK}/new/a.mkv"));
}

#[test]
fn covers_are_sealed_replaced_and_removed() {
    let env = Env::new();
    let film = env.film("a.mkv", 1);
    let cover = |bytes: &[u8]| learn(&env.store, &film.id, None, Some(("image/jpeg", bytes))).unwrap();
    let first = cover(b"SECRETONE").cover;
    assert_ne!(cover(b"SECRETTWO").cover, first, "a page can see that it is another one");
    let raw: Vec<u8> = std::fs::read_dir(env.dir.path()).unwrap().flatten().filter(|e| e.path().is_file()).flat_map(|e| std::fs::read(e.path()).unwrap()).collect();
    assert!(!raw.windows(6).any(|w| w == b"SECRET"));
    assert_eq!(env.call(json!({"op": "media_cover", "id": film.id})).unwrap(), json!({"mime": "image/jpeg", "data": "U0VDUkVUVFdP"}));
    assert!(learn(&env.store, &film.id, None, Some(("image/svg+xml", b"<svg/>"))).unwrap().mime == "image/jpeg");
    env.call(json!({"op": "media_forget", "ids": [film.id]})).unwrap();
    assert!(matches!(env.call(json!({"op": "media_cover", "id": film.id})), Err(Error::NotFound)));
    let db = rusqlite::Connection::open(env.dir.path().join("t.fnq")).unwrap();
    assert_eq!(db.query_row("SELECT (SELECT count(*) FROM films) + (SELECT count(*) FROM covers)", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
fn marks_lie_in_the_order_of_time() {
    let env = Env::new();
    let id = env.film("a.mkv", 1).id;
    env.call(json!({"op": "media_mark", "id": id, "at": 20, "text": "late"})).unwrap();
    let marks = env.call(json!({"op": "media_mark", "id": id, "at": 5, "text": " early "})).unwrap();
    assert_eq!(marks.as_array().unwrap().iter().map(|m| m["text"].as_str().unwrap()).collect::<Vec<_>>(), ["early", "late"]);
    let first = marks[0]["id"].clone();
    let marks = env.call(json!({"op": "media_mark", "id": id, "mark": first, "at": 30, "text": "last"})).unwrap();
    assert_eq!(marks[1]["text"], "last");
    assert_eq!(env.call(json!({"op": "media_unmark", "id": id, "mark": first})).unwrap().as_array().unwrap().len(), 1);
    assert!(matches!(env.call(json!({"op": "media_unmark", "id": id, "mark": first})), Err(Error::NotFound)));
}

#[test]
fn playlists_and_folders_forget_what_is_gone() {
    let env = Env::new();
    let (a, b) = (env.film("a.mkv", 1).id, env.film("b.mkv", 2).id);
    let list = env.call(json!({"op": "media_playlist_save", "name": "Evening", "items": [a, b, a]})).unwrap();
    let folder = env.call(json!({"op": "folder_create", "name": "Films"})).unwrap()["id"].clone();
    let filled = env.call(json!({"op": "item_add_media", "folder": folder, "media": a})).unwrap();
    assert_eq!(filled["items"][0]["target"], json!({"kind": "media", "media": a}));
    assert!(env.call(json!({"op": "item_open", "folder": folder, "item": filled["items"][0]["id"]})).is_err());
    env.call(json!({"op": "media_forget", "ids": [a]})).unwrap();
    let lists = env.call(json!({"op": "media_playlists", "offset": 0})).unwrap();
    assert_eq!(lists["lists"][0]["items"], json!([b]));
    assert_eq!(env.call(json!({"op": "folder_list", "offset": 0})).unwrap()["folders"][0]["items"], json!([]));
    assert!(matches!(env.call(json!({"op": "media_playlist_save", "name": "x", "items": [a]})), Err(Error::NotFound)));
    assert!(matches!(env.call(json!({"op": "media_playlist_save", "id": b, "name": "x", "items": []})), Err(Error::NotFound)));
    env.call(json!({"op": "media_playlist_remove", "id": list["id"]})).unwrap();
    assert_eq!(env.call(json!({"op": "media_playlists", "offset": 0})).unwrap()["lists"], json!([]));
}

#[test]
fn a_card_may_lead_to_a_place_in_a_film() {
    let env = Env::new();
    let id = "0123456789abcdef0123456789abcdef";
    let card = |end: &str| env.call(json!({"op": "card_create", "title": "x", "body": "", "x": 0, "y": 0, "source": {"url": format!("chrome-extension://{}/{end}", "a".repeat(32)), "title": "Film", "quote": ""}}));
    for good in ["at=12.5", "at=0", "name=a%20b.jpg"] {
        card(&format!("media.html?id={id}&{good}")).unwrap();
    }
    card(&format!("media.html?id={id}")).unwrap();
    for bad in ["at=-1", "at=1e9", "at=x", "name=", "name=<b>", "go=1", "at=1&name=x"] {
        assert!(card(&format!("media.html?id={id}&{bad}")).is_err(), "{bad}");
    }
}
