use std::cell::RefCell;
use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::Store;
use base64::prelude::{BASE64_STANDARD, Engine};
use fnq_core::{Error, Result, files};
use serde_json::{Value, json};
use tempfile::TempDir;

#[derive(Default)]
struct Fake {
    picks: Option<PathBuf>,
    opened: RefCell<Vec<PathBuf>>,
}

impl Desktop for Fake {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(self.picks.clone())
    }
    fn open(&self, path: &Path) -> Result<()> {
        self.opened.borrow_mut().push(path.into());
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        1
    }
}

struct Env {
    dir: TempDir,
    store: Store,
    fake: Fake,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap();
        Env { dir, store, fake: Fake::default() }
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), &self.fake)
    }
    fn folder(&self, name: &str) -> String {
        id(&self.call(json!({"op": "folder_create", "name": name})).unwrap())
    }
    fn card(&self, folder: Option<&str>, title: &str, body: &str) -> Value {
        self.call(json!({"op": "card_create", "folder": folder, "title": title, "body": body, "x": 0.0, "y": 0.0}))
            .unwrap()
    }
    fn cards(&self, folder: Option<&str>) -> Vec<Value> {
        self.call(json!({"op": "card_list", "folder": folder, "trashed": false, "offset": 0})).unwrap()["cards"]
            .as_array()
            .unwrap()
            .clone()
    }
}

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().into()
}

/// A card's place on the shared board, with some fields changed.
fn place(id: &str, change: Value) -> Value {
    let mut place = json!({"id": id, "folder": null, "parent": null, "x": 0.0, "y": 0.0, "color": null, "trashed": false});
    for (key, value) in change.as_object().unwrap() {
        place[key] = value.clone();
    }
    place
}

#[test]
fn data_survives_reopen_and_never_reaches_disk_in_plain_text() {
    let env = Env::new();
    env.folder("SECRETFOLDER");
    env.card(None, "SECRETTITLE", "SECRETBODY");
    // Checked while open too, so the write-ahead log is covered.
    for entry in std::fs::read_dir(env.dir.path()).unwrap() {
        let bytes = std::fs::read(entry.unwrap().path()).unwrap();
        assert!(!bytes.windows(6).any(|w| w == b"SECRET"));
    }
    let path = env.dir.path().join("t.fnq");
    drop(env.store);
    let again = Store::open(&path, [7; 32].into()).unwrap();
    assert_eq!(again.folders().unwrap()[0].name, "SECRETFOLDER");
    assert_eq!(again.cards().unwrap()[0].body, "SECRETBODY");
}

#[test]
fn wrong_key_is_refused() {
    let env = Env::new();
    let path = env.dir.path().join("t.fnq");
    drop(env.store);
    assert!(matches!(Store::open(&path, [8; 32].into()), Err(Error::Decrypt)));
}

#[test]
fn swapped_records_are_refused() {
    let env = Env::new();
    let (a, b) = (env.folder("a"), env.folder("b"));
    let db = rusqlite::Connection::open(env.dir.path().join("t.fnq")).unwrap();
    db.execute("UPDATE records SET sealed = (SELECT sealed FROM records WHERE id = ?1) WHERE id = ?2", [&a, &b])
        .unwrap();
    assert!(matches!(env.store.get(&b), Err(Error::Decrypt)));
}

#[test]
fn folders_keep_items_and_order() {
    let env = Env::new();
    let (a, b) = (env.folder(" Work "), env.folder("Home"));
    env.call(json!({"op": "item_add_site", "folder": a, "title": "", "url": "https://example.com/x"})).unwrap();
    let f = env.call(json!({"op": "item_add_search", "folder": a, "query": "rust news"})).unwrap();
    assert_eq!(f["name"], "Work");
    assert_eq!(f["items"][0]["title"], "example.com");
    assert_eq!(f["items"][1]["target"], json!({"kind": "search", "query": "rust news"}));
    // Adding the same thing twice keeps one copy.
    let f = env.call(json!({"op": "item_add_search", "folder": a, "query": "rust news"})).unwrap();
    assert_eq!(f["items"].as_array().unwrap().len(), 2);
    env.call(json!({"op": "folder_reorder", "ids": [b, a]})).unwrap();
    assert_eq!(env.call(json!({"op": "folder_list", "offset": 0})).unwrap()["folders"][0]["name"], "Home");
}

#[test]
fn unsafe_addresses_are_refused() {
    let env = Env::new();
    let f = env.folder("f");
    for url in ["javascript:alert(1)", "file:///etc/passwd", "chrome://settings", "nope", "https://u:p@example.com"] {
        let r = env.call(json!({"op": "item_add_site", "folder": f, "title": "t", "url": url}));
        assert!(matches!(r, Err(Error::Invalid(_))), "{url}");
    }
}

#[test]
fn only_picked_paths_open() {
    let mut env = Env::new();
    let f = env.folder("f");
    let same = env.call(json!({"op": "item_pick_app", "folder": f})).unwrap();
    assert_eq!(same["items"], json!([]), "a cancelled picker adds nothing");
    env.fake.picks = Some("/Applications/Demo.app".into());
    let folder = env.call(json!({"op": "item_pick_app", "folder": f})).unwrap();
    assert_eq!(folder["items"][0]["title"], "Demo");
    env.call(json!({"op": "item_open", "folder": f, "item": folder["items"][0]["id"]})).unwrap();
    assert_eq!(*env.fake.opened.borrow(), [PathBuf::from("/Applications/Demo.app")]);
    assert!(matches!(
        env.call(json!({"op": "item_open", "folder": f, "item": "/bin/sh"})),
        Err(Error::NotFound)
    ));
    assert!(
        serde_json::from_value::<Request>(json!({"op": "item_pick_app", "folder": f, "path": "/bin/sh"})).is_err()
    );
}

#[test]
fn stale_save_does_not_overwrite_newer_text() {
    let env = Env::new();
    let card = id(&env.card(None, "t", "one"));
    let save = |rev: u64, body: &str| env.call(json!({"op": "card_save", "id": card, "rev": rev, "title": "t", "body": body}));
    assert_eq!(save(1, "two").unwrap()["rev"], 2);
    assert!(matches!(save(1, "stale"), Err(Error::Conflict)));
    // Moving a card is not a text change and must not block an open editor.
    env.call(json!({"op": "card_arrange", "cards": [place(&card, json!({"x": 5.0}))]})).unwrap();
    assert_eq!(save(2, "three").unwrap()["x"], 5.0);
}

#[test]
fn trash_and_folder_deletion_keep_cards() {
    let env = Env::new();
    let f = env.folder("f");
    let card = id(&env.card(Some(&f), "keep", ""));
    env.call(json!({"op": "card_trash", "id": card})).unwrap();
    assert!(env.cards(Some(&f)).is_empty());
    env.call(json!({"op": "card_restore", "id": card})).unwrap();
    env.call(json!({"op": "folder_delete", "id": f})).unwrap();
    assert_eq!(env.cards(None)[0]["title"], "keep");
}

#[test]
fn branches_stay_on_one_board() {
    let env = Env::new();
    let f = env.folder("f");
    let parent = id(&env.card(None, "root", ""));
    let mut req = json!({"op": "card_create", "folder": null, "parent": parent, "title": "leaf", "body": "", "x": 1.0, "y": 1.0});
    assert_eq!(env.call(req.clone()).unwrap()["parent"], json!(parent));
    req["folder"] = json!(f);
    assert!(matches!(env.call(req), Err(Error::Invalid(_))));
}

#[test]
fn search_handles_cyrillic_and_ranks_titles_first() {
    let env = Env::new();
    env.card(None, "Другое", "про ёлку и ДВИЖОК");
    env.card(None, "Движок", "елку не упоминаем... ёлка");
    let trashed = id(&env.card(None, "движок ёлк", ""));
    env.call(json!({"op": "card_trash", "id": trashed})).unwrap();
    let hits = env.call(json!({"op": "search", "query": "елк движок"})).unwrap();
    let titles: Vec<_> = hits.as_array().unwrap().iter().map(|h| h["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Движок", "Другое"]);
    assert_eq!(env.call(json!({"op": "search", "query": "  "})).unwrap(), json!([]));
}

#[test]
fn large_boards_come_in_pages_under_the_message_limit() {
    let env = Env::new();
    for _ in 0..8 {
        // Two bytes per character, and escapes make the JSON longer still.
        env.card(None, "big", &"ж\n".repeat(49_000));
    }
    let (mut offset, mut seen) = (json!(0), 0);
    while !offset.is_null() {
        let page = env.call(json!({"op": "card_list", "folder": null, "trashed": false, "offset": offset})).unwrap();
        assert!(page.to_string().len() < 1_000_000);
        seen += page["cards"].as_array().unwrap().len();
        offset = page["next"].clone();
    }
    assert_eq!(seen, 8);
}

#[test]
fn folders_with_long_links_come_in_pages_under_the_message_limit() {
    let env = Env::new();
    let mut full = 0;
    for name in ["a", "b", "c"] {
        let folder = env.folder(name);
        for n in 0..100 {
            let url = format!("https://example.com/{n}?{}", "x".repeat(8_000));
            match env.call(json!({"op": "item_add_site", "folder": folder, "title": "t", "url": url})) {
                Ok(reply) => assert!(reply.to_string().len() < 1_000_000),
                Err(e) => {
                    assert!(matches!(e, Error::Invalid(_)));
                    full += 1;
                    break;
                }
            }
        }
    }
    assert_eq!(full, 3, "a folder is full before it outgrows one message");
    let (mut offset, mut names) = (json!(0), Vec::new());
    while !offset.is_null() {
        let page = env.call(json!({"op": "folder_list", "offset": offset})).unwrap();
        assert!(page.to_string().len() < 1_000_000);
        names.extend(page["folders"].as_array().unwrap().iter().map(|f| f["name"].clone()));
        offset = page["next"].clone();
    }
    assert_eq!(names, ["a", "b", "c"]);
}

#[test]
fn text_that_escapes_past_the_limit_is_refused() {
    let env = Env::new();
    let req = json!({"op": "card_create", "title": "t", "body": "\u{1}".repeat(100_000), "x": 0.0, "y": 0.0});
    assert!(matches!(env.call(req), Err(Error::Invalid(_))));
}

#[test]
fn every_export_gets_a_folder_of_its_own() {
    let mut env = Env::new();
    let out = tempfile::tempdir().unwrap();
    env.fake.picks = Some(out.path().into());
    let files = |dir: &str| -> Vec<String> {
        std::fs::read_dir(out.path().join(dir)).unwrap().map(|e| std::fs::read_to_string(e.unwrap().path()).unwrap()).collect()
    };
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 0);
    assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0, "nothing to export leaves nothing behind");

    env.card(None, "../evil/имя", "first text");
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 1);
    env.card(None, "second", "");
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 2);
    assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 2);
    assert!(files("fnq export").len() == 1 && files("fnq export")[0].contains("first text"));
    assert_eq!(files("fnq export 2").len(), 2);
}

#[test]
fn archived_tabs_are_kept_once_and_can_be_removed() {
    let env = Env::new();
    let add = |tabs: Value| env.call(json!({"op": "archive_add", "tabs": tabs})).unwrap();
    let list = || env.call(json!({"op": "archive_list", "offset": 0})).unwrap()["tabs"].as_array().unwrap().clone();
    // What cannot be kept is reported, so that its tab stays open.
    let kept = add(json!([
        {"title": "A", "url": "https://a.example/x?q=1#part"},
        {"title": "", "url": "https://b.example/"},
        {"title": "Local", "url": "file:///etc/hosts"},
        {"title": "Login", "url": "https://me:secret@c.example/"},
        {"title": "A again", "url": "https://a.example/x?q=1#part"},
    ]));
    assert_eq!(kept, json!([true, true, false, false, true]));
    let tabs = list();
    assert_eq!(tabs.len(), 2);
    let a = tabs.iter().find(|t| t["title"] == "A again").unwrap();
    assert_eq!(a["url"], "https://a.example/x?q=1#part");
    assert!(tabs.iter().any(|t| t["title"] == "b.example"));

    let card = env.card(None, "note", "");
    assert!(matches!(env.call(json!({"op": "archive_remove", "id": id(&card)})), Err(Error::NotFound)));
    env.call(json!({"op": "archive_remove", "id": id(a)})).unwrap();
    assert_eq!(list().len(), 1);
    assert_eq!(env.cards(None).len(), 1);
}

#[test]
fn boards_lie_in_folders() {
    let env = Env::new();
    let (physics, films) = (env.folder("Physics"), env.folder("Films"));
    let boards = || env.call(json!({"op": "board_list"})).unwrap()["boards"].as_array().unwrap().clone();
    let place = |board: &str| boards().iter().find(|b| b["id"] == json!(board)).unwrap()["folder"].clone();
    let shift = |board: &str, folder: Option<&str>| env.call(json!({"op": "board_move", "id": board, "folder": folder}));

    let loose = id(&env.call(json!({"op": "board_create", "name": "Loose"})).unwrap());
    let optics = id(&env.call(json!({"op": "board_create", "name": "Optics", "folder": physics})).unwrap());
    assert_eq!((place(&loose), place(&optics)), (Value::Null, json!(physics)));
    let card = id(&env.card(Some(&loose), "note", ""));

    // A folder takes many boards, and their cards do not notice.
    assert_eq!(shift(&loose, Some(&physics)).unwrap()["folder"], json!(physics));
    assert_eq!(env.cards(Some(&loose))[0]["id"], json!(card));
    assert!(env.cards(Some(&physics)).is_empty());
    env.call(json!({"op": "board_update", "id": loose, "name": "Mechanics", "color": "red"})).unwrap();
    assert_eq!(place(&loose), json!(physics), "a new name does not move a board");
    shift(&optics, Some(&films)).unwrap();
    shift(&optics, None).unwrap();
    assert_eq!(place(&optics), Value::Null);

    // Only folders hold boards, and only boards move.
    for bad in [&loose, &card, &"nowhere".to_string()] {
        assert!(matches!(shift(&optics, Some(bad)), Err(Error::NotFound)));
        assert!(matches!(env.call(json!({"op": "board_create", "name": "x", "folder": bad})), Err(Error::NotFound)));
    }
    assert!(matches!(shift(&physics, Some(&films)), Err(Error::NotFound)));
    env.call(json!({"op": "home", "board": "Home", "tasks": "Tasks"})).unwrap();
    assert!(matches!(shift("home", Some(&films)), Err(Error::Invalid(_))));

    // Boards outlive their folder.
    env.call(json!({"op": "folder_delete", "id": physics})).unwrap();
    assert_eq!(place(&loose), Value::Null);
    assert_eq!(env.cards(Some(&loose)).len(), 1);
}

#[test]
fn boards_from_before_folders_held_them_are_loose() {
    let old = json!({"id": "a", "name": "Old", "color": "red", "order": 0});
    assert_eq!(serde_json::from_value::<fnq_core::model::Board>(old).unwrap().folder, None);
}

#[test]
fn cards_move_between_boards_together_with_their_branches() {
    let env = Env::new();
    let board = id(&env.call(json!({"op": "board_create", "name": " Ideas "})).unwrap());
    let root = id(&env.card(None, "root", ""));
    let leaf = id(&env.call(json!({"op": "card_create", "folder": null, "parent": root, "title": "leaf", "body": "", "x": 1.0, "y": 1.0})).unwrap());
    let arrange = |cards: Value| env.call(json!({"op": "card_arrange", "cards": cards}));
    arrange(json!([place(&root, json!({"folder": board, "color": "green"})), place(&leaf, json!({"folder": board, "parent": root}))])).unwrap();
    let moved = env.cards(Some(&board));
    let find = |id: &str| moved.iter().find(|c| c["id"] == json!(id)).unwrap();
    assert_eq!(find(&root)["color"], "green");
    assert_eq!(find(&leaf)["parent"], json!(root));
    let list = env.call(json!({"op": "board_list"})).unwrap();
    assert_eq!((&list["boards"][0]["name"], &list["counts"][&board]), (&json!("Ideas"), &json!(2)));

    // A card that leaves alone lets go of its branch.
    arrange(json!([place(&leaf, json!({"parent": root}))])).unwrap();
    assert_eq!(env.cards(None)[0]["parent"], Value::Null);
    // Nothing changes when one part of a request is wrong.
    let bad = arrange(json!([place(&leaf, json!({"x": 9.0})), place(&root, json!({"folder": "no such board"}))]));
    assert!(matches!(bad, Err(Error::NotFound)));
    let bad = arrange(json!([place(&leaf, json!({"folder": leaf}))]));
    assert!(matches!(bad, Err(Error::NotFound)), "a card is not a board");
    let bad = arrange(json!([place(&leaf, json!({"parent": root, "x": 9.0})), place(&root, json!({"parent": leaf}))]));
    assert!(matches!(bad, Err(Error::Invalid(_))), "no circles");
    assert_eq!(env.cards(None)[0]["x"], 0.0);

    env.call(json!({"op": "board_delete", "id": board})).unwrap();
    env.call(json!({"op": "card_restore", "id": root})).unwrap();
    assert_eq!(env.cards(None).len(), 2, "cards of a deleted board come back from the trash");
    assert!(matches!(env.call(json!({"op": "board_delete", "id": root})), Err(Error::NotFound)));
}

#[test]
fn folder_items_can_be_added_together_renamed_and_sorted() {
    let env = Env::new();
    let f = env.folder("f");
    let sites = json!([{"title": "A", "url": "https://a.example/"}, {"title": "", "url": "chrome://settings"}, {"title": "", "url": "https://b.example/"}, {"title": "A2", "url": "https://a.example/"}]);
    let folder = env.call(json!({"op": "item_add_sites", "folder": f, "sites": sites})).unwrap();
    let titles = |f: &Value| f["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(titles(&folder), ["A", "b.example"]);
    // Many tabs at once must not make the folder too large for one message either.
    let long: Vec<Value> = (0..100).map(|n| json!({"title": "t", "url": format!("https://long.example/{n}?{}", "x".repeat(8_000))})).collect();
    assert!(matches!(env.call(json!({"op": "item_add_sites", "folder": f, "sites": long})), Err(Error::Invalid(_))));
    let (a, b) = (id(&folder["items"][0]), id(&folder["items"][1]));
    env.call(json!({"op": "item_rename", "folder": f, "item": b, "title": " Bee "})).unwrap();
    assert_eq!(titles(&env.call(json!({"op": "item_reorder", "folder": f, "ids": [b]})).unwrap()), ["Bee", "A"]);
    assert!(matches!(env.call(json!({"op": "item_rename", "folder": f, "item": a, "title": " "})), Err(Error::Invalid(_))));
}

#[test]
fn search_forgives_typing_mistakes_only_without_exact_hits() {
    let env = Env::new();
    env.card(None, "Траектория спутника", &format!("{} и в конце Гравитация", "вода ".repeat(60)));
    env.card(None, "Трактор", "");
    let find = |q: &str| env.call(json!({"op": "search", "query": q})).unwrap().as_array().unwrap().clone();
    assert_eq!(find("таректоря")[0]["title"], "Траектория спутника");
    assert_eq!(find("спутинк").len(), 1);
    assert_eq!(find("трактор").len(), 1, "an exact hit needs no guesses");
    assert!(find("кот").is_empty(), "short words must be right");
    assert!(find("гравитация")[0]["snippet"].as_str().unwrap().contains("Гравитация"), "the snippet shows the found word");
}

#[test]
fn only_trashed_cards_can_be_erased() {
    let env = Env::new();
    let (a, b) = (id(&env.card(None, "a", "")), id(&env.card(None, "b", "")));
    env.call(json!({"op": "card_trash", "id": a})).unwrap();
    let erase = |ids: Value| env.call(json!({"op": "card_erase", "ids": ids}));
    assert!(matches!(erase(json!([a, b])), Err(Error::Invalid(_))));
    assert_eq!(env.store.cards().unwrap().len(), 2, "all or nothing");
    erase(json!([a])).unwrap();
    assert_eq!(env.store.cards().unwrap()[0].title, "b");
}

#[test]
fn files_are_kept_encrypted_and_go_with_their_last_card() {
    let env = Env::new();
    let dir = env.dir.path().join("t.files");
    let begin = || id(&env.call(json!({"op": "file_begin"})).unwrap());
    let put = |file: &str, part: u64, data: &[u8]| env.call(json!({"op": "file_put", "id": file, "part": part, "data": BASE64_STANDARD.encode(data)}));
    let get = |file: &str, part: u64| env.call(json!({"op": "file_get", "id": file, "part": part})).map(|v| BASE64_STANDARD.decode(v["data"].as_str().unwrap()).unwrap());
    let card = |file: &str| env.call(json!({"op": "card_create", "title": "cat.png", "body": "", "x": 0.0, "y": 0.0, "w": 40.0, "h": 30.0,
        "art": {"kind": "media", "file": file, "name": "cat.png", "mime": "image/png", "bytes": 0}}));

    let whole = b"SECRETPICTURE".repeat(files::PART / 13 + 1);
    let file = begin();
    assert!(put(&file, 1, b"x").is_err(), "parts come in order");
    put(&file, 0, &whole[..files::PART]).unwrap();
    assert!(get(&file, 0).is_err(), "not there before a card takes it");
    put(&file, 1, &whole[files::PART..]).unwrap();
    assert!(put(&file, 2, b"more").is_err(), "nothing follows a short part");
    let first = card(&file).unwrap();
    assert_eq!(first["art"]["bytes"], whole.len());
    assert_eq!([get(&file, 0).unwrap(), get(&file, 1).unwrap()].concat(), whole);
    assert!(matches!(get(&file, 2), Err(Error::NotFound)));

    let sealed = std::fs::read(dir.join(&file)).unwrap();
    assert!(!sealed.windows(6).any(|w| w == b"SECRET"));
    // Parts cannot trade places, neither inside one file nor between two.
    let other = begin();
    put(&other, 0, b"other").unwrap();
    let second = card(&other).unwrap();
    std::fs::copy(dir.join(&file), dir.join(&other)).unwrap();
    assert!(matches!(get(&other, 0), Err(Error::Decrypt)));

    for bad in ["../t.fnq", "", "/etc/passwd", "zz"] {
        assert!(matches!(get(bad, 0), Err(Error::NotFound)), "{bad}");
        assert!(matches!(card(bad), Err(Error::NotFound)), "{bad}");
    }
    // A copy shares the file, which goes away with the last of them.
    let copy = card(&file).unwrap();
    let erase = |c: &Value| {
        env.call(json!({"op": "card_trash", "id": id(c)})).unwrap();
        env.call(json!({"op": "card_erase", "ids": [id(c)]})).unwrap();
    };
    erase(&first);
    assert!(dir.join(&file).exists());
    // Another file cannot be slipped into a card.
    let swap = json!([place(&id(&copy), json!({"art": second["art"]}))]);
    assert!(matches!(env.call(json!({"op": "card_arrange", "cards": swap})), Err(Error::Invalid(_))));
    erase(&copy);
    assert!(!dir.join(&file).exists());
}

#[test]
fn only_forgotten_files_are_swept_away() {
    let env = Env::new();
    let dir = env.dir.path().join("t.files");
    let upload = || {
        let file = id(&env.call(json!({"op": "file_begin"})).unwrap());
        env.call(json!({"op": "file_put", "id": file, "part": 0, "data": BASE64_STANDARD.encode(b"data")})).unwrap();
        file
    };
    let card = |file: &str| {
        id(&env.call(json!({"op": "card_create", "title": "a", "body": "", "x": 0.0, "y": 0.0, "w": 40.0, "h": 30.0,
            "art": {"kind": "media", "file": file, "name": "a", "mime": "image/png", "bytes": 0}})).unwrap())
    };
    let [shown, trashed, forgotten, fresh, look] = [upload(), upload(), upload(), upload(), upload()];
    env.call(json!({"op": "folder_look", "id": env.folder("Trip"), "look": {"avatar": picture(&look), "cover": {"kind": "plain"}}})).unwrap();
    std::fs::File::options().write(true).open(dir.join(&look)).unwrap().set_modified(std::time::UNIX_EPOCH).unwrap();
    card(&shown);
    env.call(json!({"op": "card_trash", "id": card(&trashed)})).unwrap();
    // Until a card takes it, a file has the name of an unfinished one.
    let paths = [shown.clone(), trashed.clone(), format!("{forgotten}.part"), format!("{fresh}.part")].map(|n| dir.join(n));
    let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 24 * 3600);
    for path in &paths[..3] {
        std::fs::File::options().write(true).open(path).unwrap().set_modified(long_ago).unwrap();
    }
    env.call(json!({"op": "file_begin"})).unwrap();
    assert_eq!(paths.map(|p| p.exists()), [true, true, false, true]);
    assert!(dir.join(&look).exists());
}

#[test]
fn drawings_are_checked_changed_and_exported_as_a_picture() {
    let mut env = Env::new();
    let style = json!({"width": 3.0, "dash": false, "fill": "tint"});
    let draw = |env: &Env, art: Value, body: &str| env.call(json!({"op": "card_create", "title": "", "body": body, "x": 10.0, "y": 20.0, "w": 100.0, "h": 50.0, "art": art}));
    let path = |points: Value| json!({"kind": "path", "points": points, "smooth": true, "closed": false, "arrow": true, "soft": false, "style": style});
    for bad in [json!([1.0, 2.0]), json!([1.0, 2.0, 3.0]), json!(vec![0.0; 20_002])] {
        assert!(matches!(draw(&env, path(bad), ""), Err(Error::Invalid(_))));
    }
    let line = draw(&env, path(json!([0.0, 0.0, 33.333, 5.0, 100.0, 50.0])), "").unwrap();
    assert_eq!(line["art"]["points"][2], 33.3);
    draw(&env, json!({"kind": "rect", "style": style}), "<b>&").unwrap();
    let moved = json!([place(&id(&line), json!({"art": path(json!([0.0, 0.0, 9.0, 9.0])), "w": 9.0, "h": 9.0, "layer": 2}))]);
    env.call(json!({"op": "card_arrange", "cards": moved})).unwrap();
    let now = env.cards(None).into_iter().find(|c| c["id"] == line["id"]).unwrap();
    assert_eq!((&now["layer"], &now["art"]["points"][3]), (&json!(2), &json!(9.0)));
    // Without a drawing in the request, the old one stays.
    env.call(json!({"op": "card_arrange", "cards": [place(&id(&line), json!({"x": 1.0}))]})).unwrap();
    assert_eq!(env.cards(None).iter().find(|c| c["id"] == line["id"]).unwrap()["art"], now["art"]);

    draw(&env, json!({"kind": "text", "size": 20.0, "look": {"font": "mono", "bold": true, "align": "right", "back": "red", "solid": true}}), "Loud").unwrap();
    let file = id(&env.call(json!({"op": "file_begin"})).unwrap());
    env.call(json!({"op": "file_put", "id": file, "part": 0, "data": BASE64_STANDARD.encode("tune")})).unwrap();
    draw(&env, json!({"kind": "media", "file": file, "name": "my/tune.mp3", "mime": "audio/mpeg", "bytes": 0}), "").unwrap();
    let out = tempfile::tempdir().unwrap();
    env.fake.picks = Some(out.path().into());
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 2);
    let read = |ending: &str| {
        let path = std::fs::read_dir(out.path().join("fnq export")).unwrap().map(|e| e.unwrap().path()).find(|p| p.to_str().unwrap().ends_with(ending)).unwrap();
        std::fs::read_to_string(path).unwrap()
    };
    assert_eq!(read(".mp3"), "tune");
    let picture = read(".svg");
    assert!(picture.contains("<path d=") && picture.contains("<rect") && picture.contains("&lt;b&gt;&amp;"));
    assert!(picture.contains("fill=\"#d9483d\" fill-opacity=\"1\"") && picture.contains("font-family=\"Menlo, monospace\" font-weight=\"700\" text-anchor=\"end\""));
}

fn upload(env: &Env, bytes: usize) -> String {
    let file = id(&env.call(json!({"op": "file_begin"})).unwrap());
    let data = BASE64_STANDARD.encode(vec![7u8; bytes]);
    env.call(json!({"op": "file_put", "id": file, "part": 0, "data": data})).unwrap();
    file
}

fn picture(file: &str) -> Value {
    json!({"kind": "picture", "file": file, "mime": "image/webp", "bytes": 0})
}

#[test]
fn a_folder_keeps_its_look_and_its_pictures_only_as_long_as_needed() {
    let env = Env::new();
    let folder = env.folder("Trip");
    let look = |avatar: Value, cover: Value| {
        env.call(json!({"op": "folder_look", "id": folder, "look": {"avatar": avatar, "cover": cover}}))
    };
    let stored = |file: &str| env.dir.path().join("t.files").join(file).exists();
    let (first, second) = (upload(&env, 1000), upload(&env, 2000));
    let done = look(picture(&first), picture(&second)).unwrap();
    assert_eq!((&done["look"]["avatar"]["bytes"], &done["look"]["cover"]["bytes"]), (&json!(1000), &json!(2000)));

    // A new name or color leaves the look alone.
    env.call(json!({"op": "folder_update", "id": folder, "name": "Road trip", "color": "red"})).unwrap();
    look(json!({"kind": "emoji", "text": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"}), picture(&second)).unwrap();
    assert!(!stored(&first) && stored(&second));
    let list = env.call(json!({"op": "folder_list"})).unwrap();
    assert_eq!(list["folders"][0]["name"], "Road trip");
    assert_eq!(list["folders"][0]["look"]["cover"]["file"], json!(second));

    let plain = json!({"kind": "plain"});
    let big = upload(&env, 400 * 1024 + 1);
    for avatar in [picture(&big), picture("../t.fnq"), json!({"kind": "emoji", "text": " "}), json!({"kind": "sign", "name": "a b"}),
        json!({"kind": "picture", "file": second, "mime": "image/svg+xml", "bytes": 0})] {
        assert!(look(avatar.clone(), plain.clone()).is_err(), "{avatar}");
    }
    assert!(stored(&second));
    env.call(json!({"op": "folder_delete", "id": folder})).unwrap();
    assert!(!stored(&second));
}

#[test]
fn a_folder_from_before_looks_opens_unchanged() {
    let old = json!({"id": "a", "name": "Old", "color": "blue", "order": 3, "items": []});
    let folder: fnq_core::model::Folder = serde_json::from_value(old).unwrap();
    assert_eq!(folder.look, Default::default());
}

#[test]
fn the_home_page_has_one_board_and_one_list_of_tasks() {
    let env = Env::new();
    let home = || env.call(json!({"op": "home", "board": "Home", "tasks": "Tasks"})).unwrap();
    let card = home();
    let save = json!({"op": "card_save", "id": card["id"], "rev": card["rev"], "title": "Tasks", "body": "- [ ] milk"});
    env.call(save).unwrap();
    assert_eq!(home()["body"], "- [ ] milk");
    env.card(Some("home"), "sticker", "");
    assert_eq!(env.cards(Some("home")).len(), 2);
    assert_eq!(env.call(json!({"op": "board_list"})).unwrap()["boards"].as_array().unwrap().len(), 1);

    // Its tasks come back even after the whole board was deleted.
    env.call(json!({"op": "board_delete", "id": "home"})).unwrap();
    assert!(env.cards(Some("home")).is_empty());
    assert_eq!(home()["body"], "- [ ] milk");
    assert_eq!(env.cards(Some("home")).len(), 1);
}

#[test]
fn items_are_removed_moved_and_put_back_where_they_were() {
    let env = Env::new();
    let (a, b) = (env.folder("A"), env.folder("B"));
    let add = |folder: &str, site: &str| {
        env.call(json!({"op": "item_add_site", "folder": folder, "title": site, "url": format!("https://{site}.example")})).unwrap();
    };
    for site in ["one", "two", "three", "four", "five"] {
        add(&a, site);
    }
    add(&b, "two");
    let list = |at: usize| env.call(json!({"op": "folder_list"})).unwrap()["folders"][at]["items"].as_array().unwrap().clone();
    let titles = |at: usize| list(at).iter().map(|i| i["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>().join(" ");
    let ids = |names: &[&str]| list(0).iter().filter(|i| names.contains(&i["title"].as_str().unwrap())).map(id).collect::<Vec<_>>();

    let some = ids(&["one", "three", "five"]);
    env.call(json!({"op": "items_remove", "folder": a, "items": some})).unwrap();
    assert_eq!(titles(0), "two four");
    env.call(json!({"op": "items_restore", "folder": a, "items": some})).unwrap();
    assert_eq!(titles(0), "one two three four five");
    // Doing it again adds nothing.
    env.call(json!({"op": "items_restore", "folder": a, "items": some})).unwrap();
    assert_eq!(list(0).len(), 5);

    let some = ids(&["two", "four"]);
    env.call(json!({"op": "items_move", "from": a, "to": b, "items": some})).unwrap();
    assert_eq!((titles(0), titles(1)), ("one three five".into(), "two four".into()));
    // Back again, with the one that the other folder had already.
    env.call(json!({"op": "items_move", "from": b, "to": a, "items": some})).unwrap();
    env.call(json!({"op": "items_restore", "folder": a, "items": some})).unwrap();
    assert_eq!((titles(0), titles(1)), ("one two three five four".into(), "two".into()));

    // A full folder takes nothing, and nothing gets lost.
    for n in list(1).len()..200 {
        add(&b, &format!("s{n}"));
    }
    assert!(env.call(json!({"op": "items_move", "from": a, "to": b, "items": ids(&["one", "five"])})).is_err());
    assert_eq!(titles(0), "one two three five four");
}

#[test]
fn a_window_is_kept_with_all_its_tabs() {
    let env = Env::new();
    let f = env.folder("f");
    let add = |title: &str, tabs: Value| env.call(json!({"op": "item_add_window", "folder": f, "title": title, "tabs": tabs}));
    let tabs = json!([{"title": "A", "url": "https://a.example/"}, {"title": "", "url": "chrome://settings"}, {"title": "", "url": "https://b.example/"}]);
    let folder = add(" Thesis ", tabs.clone()).unwrap();
    let item = &folder["items"][0];
    assert_eq!(item["title"], "Thesis");
    assert_eq!(item["target"], json!({"kind": "window", "tabs": [{"title": "A", "url": "https://a.example/"}, {"title": "b.example", "url": "https://b.example/"}]}));
    assert_eq!(add("Again", tabs).unwrap()["items"].as_array().unwrap().len(), 1, "the same window is kept once");
    assert_eq!(add("", json!([{"title": "C", "url": "https://c.example/"}])).unwrap()["items"][1]["title"], "C");
    assert!(matches!(add("Empty", json!([{"title": "", "url": "chrome://settings"}])), Err(Error::Invalid(_))));
    assert!(matches!(env.call(json!({"op": "item_open", "folder": f, "item": id(item)})), Err(Error::Invalid(_))), "the browser opens it");
}

#[test]
fn text_on_a_board_keeps_its_look() {
    let env = Env::new();
    let make = |art: Value| env.call(json!({"op": "card_create", "folder": null, "parent": null, "title": "", "body": "Hi", "source": null, "x": 0, "y": 0, "art": art}));
    let plain = json!({"kind": "text", "size": 28.0});
    assert_eq!(make(plain.clone()).unwrap()["art"], plain, "plain text is stored as before");
    let look = json!({"kind": "text", "size": 40.0, "look": {"font": "serif", "bold": true, "italic": false, "underline": true, "strike": false, "align": "center", "back": "yellow", "solid": true}});
    assert_eq!(make(look.clone()).unwrap()["art"], look);
    assert_eq!(make(json!({"kind": "text", "size": 40.0, "look": {"bold": true}})).unwrap()["art"]["look"]["font"], "sans", "what is not named is as usual");
    assert!(env.call(json!({"op": "card_create", "folder": null, "parent": null, "title": "", "body": "Hi", "source": null, "x": 0, "y": 0, "art": {"kind": "text", "size": 0}})).is_err());
}

#[test]
fn a_file_inside_a_note_lives_as_long_as_the_note() {
    let env = Env::new();
    let dir = env.dir.path().join("t.files");
    let old = |file: &str| std::fs::File::options().append(true).open(dir.join(file)).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 86_400)).unwrap();
    let sweep = || env.call(json!({"op": "file_begin"})).unwrap();
    let (a, b) = (upload(&env, 40), upload(&env, 50));
    let mark = |file: &str| format!("![My cat.png](fnq-file:{file}/image/png/40)");
    let card = env.card(None, "Cats", &format!("Look:\n{}\nnice", mark(&a)));
    assert!(dir.join(&a).exists() && !dir.join(&b).exists(), "a note takes its files, and only its own");
    old(&a);
    sweep();
    assert!(dir.join(&a).exists());

    // The other one comes in, the first one goes, and undoing that still finds it.
    let save = |rev: u64, body: String| env.call(json!({"op": "card_save", "id": id(&card), "rev": rev, "title": "Cats", "body": body}));
    save(1, mark(&b)).unwrap();
    sweep();
    assert!(dir.join(&a).exists() && dir.join(&b).exists());
    save(2, format!("{}\n{}", mark(&a), mark(&b))).unwrap();
    save(3, format!("{} ![x](fnq-file:00ff/image/png/1) ![x](fnq-file:../../t.fnq/a/b/1)", mark(&b))).unwrap();
    old(&a);
    sweep();
    assert!(!dir.join(&a).exists(), "a day later it is gone");

    // People search for what they see, and not for numbers of files.
    let search = |query: &str| env.call(json!({"op": "search", "query": query})).unwrap();
    assert_eq!(search("cat.png")[0]["snippet"], "My cat.png x ![x](fnq-file:../../t.fnq/a/b/1)");
    assert_eq!(search(&b), json!([]));

    let to = tempfile::tempdir().unwrap();
    let env = Env { fake: Fake { picks: Some(to.path().into()), ..Fake::default() }, ..env };
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 2, "the note and its picture");
    let out = to.path().join("fnq export");
    let picture = format!("My cat {}.png", &b[..8]);
    assert_eq!(std::fs::read(out.join(&picture)).unwrap(), [7u8; 50]);
    let text = std::fs::read_to_string(out.join(format!("Cats {}.md", &id(&card)[..8]))).unwrap();
    assert!(text.contains(&format!("![My cat.png](<{picture}>)")), "{text}");

    env.call(json!({"op": "card_trash", "id": id(&card)})).unwrap();
    old(&b);
    env.call(json!({"op": "file_begin"})).unwrap();
    assert!(dir.join(&b).exists(), "the trash keeps it");
    env.call(json!({"op": "card_erase", "ids": [id(&card)]})).unwrap();
    assert!(!dir.join(&b).exists());
}

#[test]
fn a_line_keeps_its_words() {
    let env = Env::new();
    let root = id(&env.card(None, "root", ""));
    let leaf = env.call(json!({"op": "card_create", "folder": null, "parent": root, "label": " leads\n to ", "title": "leaf", "body": "", "x": 1.0, "y": 1.0})).unwrap();
    assert_eq!(leaf["label"], "leads to");
    let label = || env.cards(None).into_iter().find(|c| c["id"] == leaf["id"]).unwrap()["label"].clone();
    let arrange = |change: Value| env.call(json!({"op": "card_arrange", "cards": [place(&id(&leaf), change)]})).unwrap();
    // Moving says nothing about the words.
    arrange(json!({"parent": root, "x": 7.0}));
    assert_eq!(label(), "leads to");
    assert_eq!(env.call(json!({"op": "search", "query": "leads"})).unwrap()[0]["id"], leaf["id"]);
    arrange(json!({"parent": root, "label": "я".repeat(500)}));
    assert_eq!(label().as_str().unwrap().chars().count(), 120);
    arrange(json!({"parent": root, "label": ""}));
    assert_eq!(label(), Value::Null, "cards without words are kept as before");
}

#[test]
fn a_card_takes_lines_from_several_cards() {
    let env = Env::new();
    let board = id(&env.call(json!({"op": "board_create", "name": "Other"})).unwrap());
    let [a, b, c] = ["a", "b", "c"].map(|t| id(&env.card(None, t, "")));
    let arrange = |cards: Value| env.call(json!({"op": "card_arrange", "cards": cards}));
    let find = |folder: Option<&str>, id: &str| env.cards(folder).into_iter().find(|c| c["id"] == json!(id)).unwrap();
    // The parent, the card itself, twice the same and cards that are not there make no line.
    let links = json!([{"from": b, "label": " helps  a lot "}, {"from": a}, {"from": c}, {"from": b}, {"from": "nobody"}]);
    arrange(json!([place(&c, json!({"parent": a, "links": links}))])).unwrap();
    let kept = json!([{"from": b, "label": "helps a lot"}]);
    assert_eq!(find(None, &c)["links"], kept);
    assert_eq!(env.call(json!({"op": "search", "query": "helps"})).unwrap()[0]["id"], json!(c));
    // Such lines may go in circles, and moving does not touch them.
    arrange(json!([place(&b, json!({"parent": c})), place(&c, json!({"parent": a, "x": 4.0}))])).unwrap();
    assert_eq!(find(None, &c)["links"], kept);
    // They stay with cards that move together and end when one of them leaves.
    arrange(json!([place(&b, json!({"folder": board})), place(&c, json!({"folder": board}))])).unwrap();
    assert_eq!(find(Some(&board), &c)["links"], kept);
    arrange(json!([place(&c, json!({}))])).unwrap();
    assert_eq!(find(None, &c)["links"], Value::Null);
    let many: Vec<Value> = (0..101).map(|n| json!({"from": n.to_string()})).collect();
    assert!(matches!(arrange(json!([place(&c, json!({"links": many}))])), Err(Error::Invalid(_))));
}
