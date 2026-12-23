use std::path::{Path, PathBuf};

use base64::prelude::{BASE64_STANDARD, Engine};
use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::books::{Facts, Import, Original, claim, known};
use fnq_core::files::{self, Writer};
use fnq_core::model::{Book, Spot};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use tempfile::TempDir;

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

    /// A book with these texts, one picture on every page, and a cover.
    fn book(&self, name: &str, title: &str, texts: &[&str]) -> Book {
        let mut original = Writer::new(&self.store).unwrap();
        original.push(name.as_bytes()).unwrap();
        let bytes = original.size();
        let file = original.finish().unwrap();
        let mut import = Import::new(&self.store).unwrap();
        import.cover("image/jpeg", b"SECRETCOVER").unwrap();
        import.picture(1, "image/png", 30, 40, &vec![7; 900_000]).unwrap();
        for text in texts {
            import.part(&json!([["p", {"o": 0}, text, ["img", {"src": 1}]]]).to_string(), text, None, false).unwrap();
        }
        let facts = Facts { format: "EPUB".into(), title: title.into(), author: "SECRETAUTHOR".into(), ..Facts::default() };
        let original = Original { name: name.into(), file, bytes, hash: format!("hash of {name}") };
        import.finish(facts, vec![("One".into(), 0, Some(Spot(0, 0))), ("Lost".into(), 1, None)], original, 100).unwrap().0
    }

    fn files(&self) -> usize {
        std::fs::read_dir(self.dir.path().join("t.files")).unwrap().count()
    }

    fn find(&self, id: &str, query: &str) -> Value {
        self.call(json!({"op": "book_find", "id": id, "query": query})).unwrap()
    }
}

#[test]
fn the_same_file_twice_at_once_makes_one_book() {
    let env = Env::new();
    let first = env.book("a.epub", "A", &["one"]);
    let files = env.files();
    let second = env.book("a.epub", "A", &["one"]);
    assert_eq!(first.id, second.id);
    // The original belongs to the caller, and the pictures of the second attempt are gone.
    assert_eq!(env.files(), files + 1);
    assert_eq!(env.call(json!({"op": "book_list", "offset": 0})).unwrap()["books"].as_array().unwrap().len(), 1);
}

#[test]
fn a_book_comes_back_whole_and_never_reaches_disk_in_plain_text() {
    let env = Env::new();
    let book = env.book("SECRETNAME.epub", "SECRETTITLE", &["SECRETTEXT one", "two"]);
    for file in ["t.fnq", "t.fnq-wal"] {
        let bytes = std::fs::read(env.dir.path().join(file)).unwrap();
        assert!(!bytes.windows(6).any(|w| w == b"SECRET"), "{file}");
    }
    let list = env.call(json!({"op": "book_list", "offset": 0})).unwrap();
    assert_eq!((list["books"][0]["title"].as_str(), list["books"][0]["marks"].as_u64(), &list["next"]), (Some("SECRETTITLE"), Some(0), &Value::Null));
    assert!(list["books"][0].get("hash").is_none());
    let whole = env.call(json!({"op": "book_get", "id": book.id})).unwrap();
    assert_eq!(whole["toc"], json!([["One", 0, [0, 0]], ["Lost", 1, null]]));
    assert_eq!(whole["sizes"], json!([[14, 0], [3, 0]]));
    let part = env.call(json!({"op": "book_part", "id": book.id, "part": 1})).unwrap();
    assert_eq!(part, json!({"body": [["p", {"o": 0}, "two", ["img", {"src": 1}]]], "pictures": {"1": [30, 40]}}));
    assert!(matches!(env.call(json!({"op": "book_part", "id": book.id, "part": 2})), Err(Error::NotFound)));
    let cover = env.call(json!({"op": "book_cover", "id": book.id})).unwrap();
    assert_eq!(cover, json!({"mime": "image/jpeg", "data": BASE64_STANDARD.encode("SECRETCOVER")}));

    let (mut from, mut bytes) = (json!(0), Vec::new());
    while !from.is_null() {
        let piece = env.call(json!({"op": "book_picture", "id": book.id, "picture": 1, "from": from})).unwrap();
        bytes.extend(BASE64_STANDARD.decode(piece["data"].as_str().unwrap()).unwrap());
        from = piece["next"].clone();
    }
    assert_eq!(bytes, vec![7; 900_000]);
    assert!(env.call(json!({"op": "book_picture", "id": book.id, "picture": 0, "from": 0})).is_err());
}

#[test]
fn a_book_without_a_title_is_called_like_its_file() {
    let env = Env::new();
    assert_eq!(env.book("Лиса.fb2.zip", " ", &["x"]).title, "Лиса");
    assert_eq!(env.book(".txt", "", &["x"]).title, ".txt");
}

#[test]
fn the_same_file_is_known() {
    let env = Env::new();
    let book = env.book("a.epub", "A", &["x"]);
    assert_eq!(known(&env.store, "hash of a.epub").unwrap().unwrap().id, book.id);
    assert!(known(&env.store, "hash of b.epub").unwrap().is_none());
}

#[test]
fn an_import_that_breaks_off_leaves_nothing() {
    let env = Env::new();
    let mut import = Import::new(&env.store).unwrap();
    import.picture(0, "image/png", 1, 1, b"x").unwrap();
    assert!(import.part("[broken", "x", None, false).is_err());
    assert!(import.cover("image/svg+xml", b"<svg/>").is_err());
    assert_eq!(env.files(), 1);
    drop(import);
    assert_eq!(env.files(), 0);
}

#[test]
fn places_and_marks_are_kept() {
    let env = Env::new();
    let id = env.book("a.epub", "A", &["один два три", "x"]).id;
    env.book("b.epub", "B", &["x"]);
    let place = |place: Value, done: f64| env.call(json!({"op": "book_place", "id": id, "place": place, "done": done}));
    let out = place(json!([1, 0]), 0.5).unwrap();
    assert_eq!((&out["place"], &out["done"], &out["opened"]), (&json!([1, 0]), &json!(0.5), &json!(500)));
    assert!(place(json!([2, 0]), 0.5).is_err() && place(json!([1, 0]), 1.5).is_err());
    // The book that was opened last comes first.
    assert_eq!(env.call(json!({"op": "book_list", "offset": 0})).unwrap()["books"][0]["title"], "A");

    let mark = |mark: Value| env.call(json!({"op": "book_mark", "id": id, "mark": mark}));
    let late = mark(json!({"id": null, "from": [0, 5], "to": [0, 8], "text": "два", "color": "yellow"})).unwrap();
    mark(json!({"id": null, "from": [0, 0], "to": [0, 0], "text": "один", "color": null})).unwrap();
    mark(json!({"id": late["id"], "from": [0, 5], "to": [0, 8], "text": "два", "color": "blue", "note": " мысль "})).unwrap();
    assert!(mark(json!({"id": "x", "from": [0, 5], "to": [0, 8], "text": "", "color": "blue"})).is_err());
    assert!(mark(json!({"id": null, "from": [0, 8], "to": [0, 5], "text": "", "color": "blue"})).is_err());
    let marks = env.call(json!({"op": "book_get", "id": id})).unwrap()["marks"].clone();
    let seen: Vec<_> = marks.as_array().unwrap().iter().map(|m| (m["text"].as_str().unwrap(), m["color"].as_str(), m["note"].as_str().unwrap())).collect();
    assert_eq!(seen, [("один", None, ""), ("два", Some("blue"), "мысль")]);
    env.call(json!({"op": "book_unmark", "id": id, "mark": late["id"]})).unwrap();
    assert!(env.call(json!({"op": "book_unmark", "id": id, "mark": late["id"]})).is_err());
    assert!(env.call(json!({"op": "book_edit", "id": id, "title": " ", "author": ""})).is_err());
    assert_eq!(env.call(json!({"op": "book_edit", "id": id, "title": "Новое", "author": "Имя"})).unwrap()["author"], "Имя");
}

#[test]
fn what_was_heard_is_joined() {
    let env = Env::new();
    let id = env.book("a.epub", "A", &["один два три четыре", "пять"]).id;
    let hear = |heard: Value| env.call(json!({"op": "book_place", "id": id, "place": [0, 0], "done": 0.1, "heard": heard}));
    let heard = || env.call(json!({"op": "book_get", "id": id})).unwrap()["heard"].clone();
    assert_eq!(heard(), json!([]));
    hear(json!([[1, 0, 4], [0, 5, 9]])).unwrap();
    hear(json!([[0, 0, 5], [0, 12, 19]])).unwrap();
    assert_eq!(heard(), json!([[0, 0, 9], [0, 12, 19], [1, 0, 4]]));
    hear(json!([[0, 2, 3]])).unwrap();
    // The page saves its place without a word about the voice.
    env.call(json!({"op": "book_place", "id": id, "place": [1, 0], "done": 0.5})).unwrap();
    assert_eq!(heard(), json!([[0, 0, 9], [0, 12, 19], [1, 0, 4]]));
    assert!(hear(json!([[2, 0, 4]])).is_err() && hear(json!([[0, 4, 4]])).is_err());
    // Somebody who jumps around for years does not blow up the record.
    let many: Vec<Value> = (0..3000).map(|i| json!([0, i * 10, i * 10 + if i == 7 { 9 } else { 1 + i % 3 }])).collect();
    hear(json!(many)).unwrap();
    let left = heard();
    assert!(left.as_array().unwrap().len() <= 2000 && left.as_array().unwrap().contains(&json!([0, 70, 79])));
}

#[test]
fn search_finds_places_that_the_page_understands() {
    let env = Env::new();
    // The capital İ and the fox have other lengths in bytes, in lower case and in UTF-16.
    let id = env.book("a.epub", "A", &["🦊 İ Ещё\nёлка — «Ель»", "ЕЛКА"]).id;
    let found = env.find(&id, "елка");
    assert_eq!(found["count"], 2);
    assert_eq!(found["hits"][0], json!({"at": [0, 9], "length": 4, "before": "🦊 İ Ещё\n", "hit": "ёлка", "after": " — «Ель»"}));
    assert_eq!(found["hits"][1]["at"], json!([1, 0]));
    assert_eq!(env.find(&id, "еще  елка - \"ель\"")["hits"][0]["at"], json!([0, 5]));
    assert_eq!(env.find(&id, "  ")["count"], 0);
    let many = env.book("b.epub", "B", &[&"а ".repeat(1000)]).id;
    let found = env.find(&many, "а");
    assert_eq!((found["count"].as_u64(), found["hits"].as_array().unwrap().len()), (Some(1000), 300));
    assert_eq!(found["hits"][299]["at"], json!([0, 598]));
}

#[test]
fn removing_a_book_takes_its_files_and_its_folder_items_along() {
    let env = Env::new();
    let id = env.book("a.epub", "A", &["x"]).id;
    let other = env.book("b.epub", "B", &["x"]);
    let folder = env.call(json!({"op": "folder_create", "name": "F"})).unwrap()["id"].clone();
    for book in [&id, &other.id, &id] {
        env.call(json!({"op": "item_add_book", "folder": folder, "book": book})).unwrap();
    }
    let items = || env.call(json!({"op": "folder_list"})).unwrap()["folders"][0]["items"].clone();
    assert_eq!(items().as_array().unwrap().len(), 2);
    assert_eq!((items()[0]["title"].as_str(), &items()[0]["target"]), (Some("A"), &json!({"kind": "book", "book": id})));
    assert_eq!(env.files(), 4);
    env.call(json!({"op": "book_remove", "id": id})).unwrap();
    assert_eq!((env.files(), items().as_array().unwrap().len()), (2, 1));
    assert!(env.call(json!({"op": "book_part", "id": id, "part": 0})).is_err());
    assert_eq!(*files::get(&env.store, &other.file, 0).unwrap(), b"b.epub");
    assert!(claim(&env.store, &other.file).is_err());
    assert!(env.call(json!({"op": "item_add_book", "folder": folder, "book": id})).is_err());
}

#[test]
fn a_card_can_lead_into_a_book_but_not_elsewhere_in_the_extension() {
    let env = Env::new();
    let (host, id) = ("a".repeat(32), "0".repeat(32));
    let card = |url: String| {
        env.call(json!({"op": "card_create", "folder": null, "title": "", "body": "", "x": 0, "y": 0, "source": {"url": url, "title": "A", "quote": "q"}}))
    };
    let good = format!("chrome-extension://{host}/book.html?id={id}&at=3.20");
    assert_eq!(card(good.clone()).unwrap()["source"]["url"], good);
    for bad in [
        format!("chrome-extension://{host}/vault.html?id={id}&at=3.20"),
        format!("chrome-extension://{host}/book.html?id={id}&at=3.20#x"),
        format!("chrome-extension://{host}/book.html?id={id}&at=x"),
        format!("javascript:chrome-extension://{host}/book.html?id={id}&at=1.1"),
    ] {
        assert!(card(bad.clone()).is_err(), "{bad}");
    }
}
