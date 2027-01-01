//! A locked folder gives nothing out until the owner has opened it.

use std::cell::Cell;
use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};

struct Env {
    dir: tempfile::TempDir,
    store: Store,
    /// What the person answers when asked.
    yes: Cell<bool>,
    asked: Cell<usize>,
    /// Whether this computer can ask at all.
    able: bool,
    /// Whether the person could answer: a Mac without a password has no way to.
    ready: bool,
}

impl Desktop for Env {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(Some(self.dir.path().join("out")))
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        7
    }
    fn can_confirm(&self) -> bool {
        self.able
    }
    fn ready_to_confirm(&self) -> Result<bool> {
        Ok(self.able && self.ready)
    }
    fn confirm(&self) -> Result<bool> {
        self.asked.set(self.asked.get() + 1);
        Ok(self.yes.get())
    }
}

fn open(dir: &Path) -> Store {
    Store::open(&dir.join("t.fnq"), [7; 32].into()).unwrap()
}

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

fn shut(r: Result<Value>) -> bool {
    matches!(r, Err(Error::Shut))
}

/// A folder with one of everything, a folder inside it with a site, and one that has nothing to do with it.
struct Filled {
    env: Env,
    secret: String,
    inside: String,
    other: String,
    item: String,
    mark: String,
    group: String,
    board: String,
    card: String,
    own_card: String,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        std::fs::create_dir(dir.path().join("out")).unwrap();
        Env { dir, store, yes: Cell::new(true), asked: Cell::new(0), able: true, ready: true }
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), self)
    }
    fn ok(&self, v: Value) -> Value {
        self.call(v).unwrap()
    }
    fn folder(&self, name: &str, parent: Option<&str>) -> String {
        id(&self.ok(json!({"op": "folder_create", "name": name, "parent": parent})))
    }
    fn folders(&self) -> Vec<Value> {
        self.ok(json!({"op": "folder_list"}))["folders"].as_array().unwrap().clone()
    }
    fn row(&self, folder: &str) -> Option<Value> {
        self.folders().into_iter().find(|f| f["id"] == folder)
    }
    fn card(&self, folder: &str, title: &str) -> String {
        id(&self.ok(json!({"op": "card_create", "folder": folder, "title": title, "body": "zebra", "x": 0, "y": 0})))
    }
}

fn filled() -> Filled {
    let env = Env::new();
    let secret = env.folder("Secret", None);
    let inside = env.folder("Inside", Some(&secret));
    let other = env.folder("Other", None);
    let site = env.ok(json!({"op": "item_add_site", "folder": secret, "title": "zebra site", "url": "https://zebra.test/"}));
    let item = id(&site["items"][0]);
    env.ok(json!({"op": "item_add_site", "folder": inside, "title": "inner", "url": "https://inner.test/"}));
    env.ok(json!({"op": "item_add_site", "folder": other, "title": "open", "url": "https://open.test/"}));
    let group = id(&env.ok(json!({"op": "shelf_group_add", "folder": secret, "name": "Group"})));
    env.ok(json!({"op": "shelf_add", "folder": secret, "group": null, "links": [{"title": "zebra mark", "url": "https://mark.test/", "kind": "bookmark"}]}));
    let mark = env.ok(json!({"op": "shelf_list", "folder": secret, "offset": 0}))["entries"].as_array().unwrap().iter()
        .find(|e| e["title"] == "zebra mark").map(id).unwrap();
    let board = id(&env.ok(json!({"op": "board_create", "name": "zebra board", "folder": inside})));
    let own_card = env.card(&secret, "zebra own");
    let card = env.card(&board, "zebra deep");
    Filled { env, secret, inside, other, item, mark, group, board, card, own_card }
}

fn lock(f: &Filled) {
    f.env.ok(json!({"op": "lock_set", "id": f.secret, "on": true}));
}

#[test]
fn a_shut_folder_lists_without_anything_in_it() {
    let f = filled();
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], Value::Null);
    lock(&f);
    let row = f.env.row(&f.secret).unwrap();
    assert_eq!((row["name"].as_str(), row["lock"].as_str(), row["items"].as_array().unwrap().len()), (Some("Secret"), Some("shut"), 0));
    assert!(f.env.row(&f.inside).is_none());
    assert_eq!(f.env.row(&f.other).unwrap()["items"].as_array().unwrap().len(), 1);
    assert_eq!(f.env.asked.get(), 0, "locking asks nobody");
}

#[test]
fn every_request_about_what_is_shut_is_refused() {
    let f = filled();
    lock(&f);
    let (s, o) = (&f.secret, &f.other);
    let requests = [
        json!({"op": "folder_update", "id": s, "name": "x", "color": "red"}),
        json!({"op": "folder_look", "id": s, "look": {"cover": {"kind": "plain"}}}),
        json!({"op": "folder_move", "id": s, "parent": o}),
        json!({"op": "folder_move", "id": o, "parent": s}),
        json!({"op": "folder_delete", "id": s}),
        json!({"op": "folder_delete", "id": f.inside}),
        json!({"op": "folder_create", "name": "x", "parent": s}),
        json!({"op": "item_add_site", "folder": s, "title": "x", "url": "https://x.test/"}),
        json!({"op": "item_add_site", "folder": f.inside, "title": "x", "url": "https://x.test/"}),
        json!({"op": "item_add_sites", "folder": s, "sites": []}),
        json!({"op": "item_add_window", "folder": s, "title": "x", "tabs": []}),
        json!({"op": "item_add_search", "folder": s, "query": "x"}),
        json!({"op": "item_pick_app", "folder": s}),
        json!({"op": "item_pick_file", "folder": s}),
        json!({"op": "item_add_book", "folder": s, "book": "x"}),
        json!({"op": "item_add_media", "folder": s, "media": "x"}),
        json!({"op": "item_rename", "folder": s, "item": f.item, "title": "x"}),
        json!({"op": "item_reorder", "folder": s, "ids": []}),
        json!({"op": "item_remove", "folder": s, "item": f.item}),
        json!({"op": "items_remove", "folder": s, "items": [f.item]}),
        json!({"op": "items_restore", "folder": s, "items": [f.item]}),
        json!({"op": "items_move", "from": s, "to": o, "items": [f.item]}),
        json!({"op": "items_move", "from": o, "to": s, "items": []}),
        json!({"op": "item_open", "folder": s, "item": f.item}),
        json!({"op": "board_create", "name": "x", "folder": s}),
        json!({"op": "board_update", "id": f.board, "name": "x", "color": "red"}),
        json!({"op": "board_move", "id": f.board, "folder": null}),
        json!({"op": "board_delete", "id": f.board}),
        json!({"op": "card_list", "folder": s, "trashed": false, "offset": 0}),
        json!({"op": "card_list", "folder": f.board, "trashed": false, "offset": 0}),
        json!({"op": "card_create", "folder": s, "title": "x", "body": "", "x": 0, "y": 0}),
        json!({"op": "card_create", "folder": null, "parent": f.own_card, "title": "x", "body": "", "x": 0, "y": 0}),
        json!({"op": "card_save", "id": f.card, "rev": 1, "title": "x", "body": ""}),
        json!({"op": "card_trash", "id": f.own_card}),
        json!({"op": "card_restore", "id": f.own_card}),
        json!({"op": "card_erase", "ids": [f.own_card]}),
        json!({"op": "card_arrange", "cards": [{"id": f.own_card, "folder": null, "parent": null, "x": 0, "y": 0, "color": null, "trashed": false, "w": null, "h": null}]}),
        json!({"op": "shelf_list", "folder": s, "offset": 0}),
        json!({"op": "shelf_add", "folder": s, "group": null, "links": []}),
        json!({"op": "shelf_edit", "id": f.mark, "title": "x", "url": null}),
        json!({"op": "shelf_turn", "id": f.mark}),
        json!({"op": "shelf_order", "folder": s, "places": []}),
        json!({"op": "shelf_remove", "ids": [f.mark]}),
        json!({"op": "shelf_move", "ids": [f.mark], "to": o}),
        json!({"op": "shelf_move", "ids": [], "to": s}),
        json!({"op": "shelf_group_add", "folder": s, "name": "x"}),
        json!({"op": "shelf_group_edit", "id": f.group, "name": "x", "folded": true}),
        json!({"op": "shelf_group_order", "folder": s, "ids": []}),
        json!({"op": "shelf_group_remove", "id": f.group}),
        json!({"op": "shelf_open", "id": f.mark}),
        json!({"op": "obsidian_add", "folder": s, "vault": "x"}),
        json!({"op": "flash_draft", "board": f.board}),
        json!({"op": "flash_draft_drop", "board": s}),
        json!({"op": "flash_add", "board": f.board, "cards": [], "seen": [], "draft": true}),
    ];
    for request in requests {
        let out = f.env.call(request.clone());
        assert!(shut(out), "{request}");
    }
}

#[test]
fn lists_leave_out_what_is_shut() {
    let f = filled();
    f.env.ok(json!({"op": "card_create", "folder": null, "title": "zebra outside", "body": "", "x": 0, "y": 0}));
    let trashed = f.env.card(&f.secret, "zebra gone");
    f.env.ok(json!({"op": "card_trash", "id": trashed}));
    f.env.ok(json!({"op": "flash_add", "board": null, "cards": [{"card": f.card, "front": "deep?", "back": "a"}, {"card": null, "front": "plain?", "back": "b"}], "seen": [], "draft": false}));
    lock(&f);
    let found = f.env.ok(json!({"op": "search", "query": "zebra"}));
    assert_eq!(found.as_array().unwrap().iter().map(|h| h["title"].as_str().unwrap()).collect::<Vec<_>>(), ["zebra outside"]);
    let boards = f.env.ok(json!({"op": "board_list"}));
    assert_eq!(boards["boards"], json!([]));
    assert_eq!(boards["counts"], json!({"": 1}));
    assert_eq!(f.env.ok(json!({"op": "card_list", "folder": null, "trashed": true, "offset": 0}))["cards"], json!([]));
    assert_eq!(f.env.ok(json!({"op": "shelf_list", "folder": null, "offset": 0}))["entries"], json!([]));
    assert_eq!(f.env.ok(json!({"op": "shelf_find", "query": "zebra"}))["things"], json!([]));
    let fronts = |v: &Value| v["flashes"].as_array().unwrap().iter().map(|c| c["front"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(fronts(&f.env.ok(json!({"op": "flash_list", "offset": 0}))), ["plain?"]);
    assert_eq!(fronts(&f.env.ok(json!({"op": "flash_due", "from": 0, "until": 86_399_999, "more": 0}))), ["plain?"]);
    let sets = f.env.ok(json!({"op": "flash_sets", "from": 0, "until": 86_399_999, "main": "Main"}));
    assert!(!sets.to_string().contains("zebra board"), "{sets}");
    f.env.ok(json!({"op": "export"}));
    let mut out = String::new();
    for entry in walk(&f.env.dir.path().join("out")) {
        out += &entry.file_name().unwrap().to_string_lossy();
        out += &std::fs::read_to_string(&entry).unwrap();
    }
    assert!(out.contains("zebra outside") && !out.contains("zebra own") && !out.contains("zebra deep") && !out.contains("deep?"), "{out}");
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).unwrap().flat_map(|e| {
        let path = e.unwrap().path();
        if path.is_dir() { walk(&path) } else { vec![path] }
    }).collect()
}

#[test]
fn a_refusal_opens_nothing_and_yes_gives_everything_back() {
    let f = filled();
    lock(&f);
    f.env.yes.set(false);
    assert_eq!(f.env.ok(json!({"op": "lock_open", "id": f.secret}))["cancelled"], true);
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], "shut");
    f.env.yes.set(true);
    assert_eq!(f.env.ok(json!({"op": "lock_open", "id": f.secret})), json!({}));
    let row = f.env.row(&f.secret).unwrap();
    assert_eq!((row["lock"].as_str(), row["items"].as_array().unwrap().len()), (Some("open"), 1));
    assert_eq!(f.env.row(&f.inside).unwrap()["items"].as_array().unwrap().len(), 1);
    assert_eq!(f.env.ok(json!({"op": "card_list", "folder": f.board, "trashed": false, "offset": 0}))["cards"][0]["title"], "zebra deep");
    f.env.ok(json!({"op": "lock_shut"}));
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], "shut");
    assert_eq!(f.env.asked.get(), 2);
}

#[test]
fn a_store_opened_anew_is_shut() {
    let f = filled();
    lock(&f);
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    let again = open(f.env.dir.path());
    let list = handle(&again, serde_json::from_value(json!({"op": "folder_list"})).unwrap(), &f.env).unwrap();
    assert_eq!(list["folders"][0]["lock"], "shut");
}

#[test]
fn removing_the_lock_asks() {
    let f = filled();
    lock(&f);
    f.env.yes.set(false);
    assert_eq!(f.env.ok(json!({"op": "lock_set", "id": f.secret, "on": false}))["cancelled"], true);
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], "shut");
    f.env.yes.set(true);
    f.env.ok(json!({"op": "lock_set", "id": f.secret, "on": false}));
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], Value::Null);
}

#[test]
fn no_folder_is_locked_where_nobody_can_be_asked() {
    let mut f = filled();
    f.env.able = false;
    assert!(matches!(f.env.call(json!({"op": "lock_set", "id": f.secret, "on": true})), Err(Error::NotHere)));
}

#[test]
fn the_tabs_of_a_folder_are_kept_while_it_is_shut_and_read_once_it_is_open() {
    let f = filled();
    lock(&f);
    let tabs = |u: &str| json!([{"title": "t", "url": u}]);
    f.env.ok(json!({"op": "lock_keep", "id": f.secret, "tabs": tabs("https://one.test/")}));
    f.env.ok(json!({"op": "lock_keep", "id": f.secret, "tabs": [{"title": "t", "url": "https://one.test/"}, {"title": "u", "url": "https://two.test/"}, {"title": "no", "url": "file:///x"}]}));
    f.env.ok(json!({"op": "lock_keep", "id": f.inside, "tabs": tabs("https://three.test/")}));
    assert!(shut(f.env.call(json!({"op": "lock_tabs", "id": f.secret}))));
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    assert_eq!(f.env.row(&f.secret).unwrap()["kept"], 2);
    let back = f.env.ok(json!({"op": "lock_tabs", "id": f.secret}));
    assert_eq!(back["tabs"].as_array().unwrap().iter().map(|t| t["url"].as_str().unwrap()).collect::<Vec<_>>(), ["https://one.test/", "https://two.test/"]);
    assert_eq!(f.env.ok(json!({"op": "lock_tabs", "id": f.secret}))["tabs"], json!([]));
    assert_eq!(f.env.ok(json!({"op": "lock_tabs", "id": f.inside}))["tabs"][0]["url"], "https://three.test/");
    assert!(matches!(f.env.call(json!({"op": "lock_keep", "id": f.other, "tabs": []})), Err(Error::Invalid(_))));
}

#[test]
fn the_state_names_everything_that_is_shut() {
    let f = filled();
    assert_eq!(f.env.ok(json!({"op": "lock_state"}))["shut"], json!([]));
    lock(&f);
    let state = f.env.ok(json!({"op": "lock_state"}));
    let mut names: Vec<&str> = state["shut"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
    names.sort_unstable();
    assert_eq!(names, ["Inside", "Secret"]);
    assert_eq!(state["boards"], json!([f.board]));
}

#[test]
fn where_nobody_can_be_asked_a_lock_is_not_known() {
    let mut f = filled();
    lock(&f);
    // The data of a Mac, brought to another computer, must not be lost behind a lock that cannot open there.
    f.env.able = false;
    assert_eq!(f.env.row(&f.secret).unwrap()["items"].as_array().unwrap().len(), 1);
    assert_eq!(f.env.ok(json!({"op": "lock_state"}))["shut"], json!([]));
}

#[test]
fn a_locked_folder_inside_an_open_one_stays_shut() {
    let f = filled();
    lock(&f);
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    f.env.ok(json!({"op": "lock_set", "id": f.inside, "on": true}));
    assert_eq!(f.env.row(&f.inside).unwrap()["lock"], "shut");
    f.env.ok(json!({"op": "lock_shut"}));
    assert!(f.env.row(&f.inside).is_none());
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    assert_eq!(f.env.row(&f.inside).unwrap()["lock"], "shut");
    // Asked for the inner one, it opens the whole way to it.
    f.env.ok(json!({"op": "lock_shut"}));
    f.env.ok(json!({"op": "lock_open", "id": f.inside}));
    assert_eq!(f.env.row(&f.inside).unwrap()["lock"], "open");
}

#[test]
fn nothing_is_put_into_the_set_of_a_shut_board() {
    let f = filled();
    f.env.ok(json!({"op": "flash_add", "board": f.board, "cards": [{"card": f.card, "front": "deep?", "back": "a"}], "seen": [], "draft": true, "set": {"name": "Deep set"}}));
    f.env.ok(json!({"op": "flash_add", "board": null, "cards": [{"card": null, "front": "plain?", "back": "b"}], "seen": []}));
    let all = f.env.ok(json!({"op": "flash_list", "offset": 0}));
    let row = |front: &str| all["flashes"].as_array().unwrap().iter().find(|c| c["front"] == front).unwrap().clone();
    let (deep, mut plain) = (row("deep?")["set"].as_str().unwrap().to_owned(), row("plain?"));
    lock(&f);
    let id = plain["id"].clone();
    for target in [json!({"id": deep}), json!({"name": "deep SET"})] {
        assert!(shut(f.env.call(json!({"op": "flash_move", "ids": [id], "set": target.clone()}))), "{target}");
        assert!(shut(f.env.call(json!({"op": "flash_add", "board": null, "cards": [{"card": null, "front": "q", "back": "a"}], "seen": [], "set": target.clone()}))), "{target}");
    }
    plain["set"] = json!(deep);
    plain.as_object_mut().unwrap().retain(|k, _| !["at", "next"].contains(&k.as_str()));
    assert!(shut(f.env.call(json!({"op": "flash_put", "flash": plain}))));
}

#[test]
fn a_deleted_folder_takes_its_lock_along() {
    let f = filled();
    lock(&f);
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    f.env.ok(json!({"op": "folder_delete", "id": f.secret}));
    f.env.ok(json!({"op": "lock_shut"}));
    assert_eq!(f.env.ok(json!({"op": "lock_state"}))["shut"], json!([]));
    assert_eq!(f.env.row(&f.inside).unwrap()["items"].as_array().unwrap().len(), 1);
}

/* ---------- which folder a site goes to ---------- */

fn route(env: &Env, url: &str) -> Value {
    env.ok(json!({"op": "route_for", "url": url}))
}

#[test]
fn the_closest_site_wins_and_writing_does_not_matter() {
    let env = Env::new();
    let (work, code) = (env.folder("Work", None), env.folder("Code", None));
    env.ok(json!({"op": "route_set", "site": "https://www.Example.com/path?q=1", "folder": work}));
    env.ok(json!({"op": "route_set", "site": "git.example.com", "folder": code}));
    assert_eq!(route(&env, "https://example.com/a")["folder"], work.as_str());
    assert_eq!(route(&env, "https://docs.EXAMPLE.com/")["folder"], work.as_str());
    assert_eq!(route(&env, "http://git.example.com:8080/x")["folder"], code.as_str());
    assert_eq!(route(&env, "https://a.git.example.com/")["folder"], code.as_str());
    assert_eq!(route(&env, "https://badexample.com/"), Value::Null);
    assert_eq!(route(&env, "file:///etc/hosts"), Value::Null);
    // A site has one folder, and the newer word counts.
    env.ok(json!({"op": "route_set", "site": "example.com", "folder": code}));
    assert_eq!(env.ok(json!({"op": "route_list"}))["routes"], json!([{"site": "example.com", "folder": code}, {"site": "git.example.com", "folder": code}]));
    env.ok(json!({"op": "route_set", "site": "example.com", "folder": null}));
    assert_eq!(route(&env, "https://example.com/"), Value::Null);
}

#[test]
fn what_is_not_a_site_takes_no_rule() {
    let env = Env::new();
    let work = env.folder("Work", None);
    for site in ["", "com", "two words.com", "https://", "a..b"] {
        assert!(matches!(env.call(json!({"op": "route_set", "site": site, "folder": work})), Err(Error::Invalid(_))), "{site}");
    }
    env.ok(json!({"op": "route_set", "site": "localhost", "folder": work}));
    assert_eq!(route(&env, "http://localhost:3000/")["folder"], work.as_str());
}

#[test]
fn the_rules_of_a_shut_folder_are_followed_and_not_told() {
    let f = filled();
    f.env.ok(json!({"op": "route_set", "site": "secret.test", "folder": f.secret}));
    f.env.ok(json!({"op": "route_set", "site": "other.test", "folder": f.other}));
    lock(&f);
    assert_eq!(route(&f.env, "https://secret.test/x"), json!({"folder": f.secret, "shut": true}));
    assert_eq!(route(&f.env, "https://other.test/"), json!({"folder": f.other, "shut": false}));
    assert_eq!(f.env.ok(json!({"op": "route_list"}))["routes"], json!([{"site": "other.test", "folder": f.other}]));
    assert!(shut(f.env.call(json!({"op": "route_set", "site": "new.test", "folder": f.secret}))));
    assert!(shut(f.env.call(json!({"op": "route_set", "site": "secret.test", "folder": f.other}))));
    assert!(shut(f.env.call(json!({"op": "route_set", "site": "secret.test", "folder": null}))));
}

#[test]
fn a_deleted_folder_takes_its_rules_along() {
    let f = filled();
    f.env.ok(json!({"op": "route_set", "site": "in.test", "folder": f.inside}));
    f.env.ok(json!({"op": "folder_delete", "id": f.inside}));
    assert_eq!(route(&f.env, "https://in.test/"), Value::Null);
    assert!(matches!(f.env.call(json!({"op": "route_set", "site": "in.test", "folder": f.inside})), Err(Error::NotFound)));
}

/* ---------- what a review found ---------- */

/// A locked board's set with a flashcard that no card stands behind, and an open set with one that a locked card does.
fn two_sets() -> (Filled, String, String, Value) {
    let f = filled();
    f.env.ok(json!({"op": "flash_add", "board": f.board, "cards": [{"card": null, "front": "bare?", "back": "a"}], "seen": [], "draft": true, "set": {"name": "Deep"}}));
    f.env.ok(json!({"op": "flash_add", "board": null, "cards": [{"card": f.card, "front": "deep?", "back": "a"}, {"card": null, "front": "plain?", "back": "b"}], "seen": [], "set": {"name": "Exam"}}));
    let all = f.env.ok(json!({"op": "flash_list", "offset": 0}));
    let row = |front: &str| all["flashes"].as_array().unwrap().iter().find(|c| c["front"] == front).unwrap().clone();
    let (mut bare, exam, deep) = (row("bare?"), row("deep?")["set"].as_str().unwrap().to_owned(), row("bare?")["set"].as_str().unwrap().to_owned());
    bare.as_object_mut().unwrap().retain(|k, _| !["at", "next"].contains(&k.as_str()));
    lock(&f);
    (f, exam, deep, bare)
}

#[test]
fn a_set_with_hidden_flashcards_is_not_removed() {
    let (f, exam, _, _) = two_sets();
    assert!(shut(f.env.call(json!({"op": "flash_set_remove", "id": exam}))));
    f.env.ok(json!({"op": "lock_open", "id": f.secret}));
    f.env.ok(json!({"op": "flash_set_remove", "id": exam}));
}

#[test]
fn a_flashcard_of_a_shut_set_is_out_of_reach_without_a_card_too() {
    let (f, exam, deep, mut bare) = two_sets();
    let id = bare["id"].clone();
    for request in [
        json!({"op": "flash_edit", "id": id, "front": "x", "back": "y"}),
        json!({"op": "flash_remove", "id": id}),
        json!({"op": "flash_grade", "id": id, "grade": 3}),
        json!({"op": "flash_star", "id": id, "on": true}),
        json!({"op": "flash_move", "ids": [id], "set": {"id": exam}}),
    ] {
        assert!(shut(f.env.call(request.clone())), "{request}");
    }
    assert_eq!(bare["set"], deep.as_str());
    bare["set"] = json!(exam);
    assert!(shut(f.env.call(json!({"op": "flash_put", "flash": bare}))), "the stored one is looked at, not only the new one");
}

#[test]
fn a_folder_whose_parent_is_gone_can_still_be_opened() {
    let f = filled();
    // An older fnq, from before folders inside folders, deleted the outer one and left the tie.
    let db = rusqlite::Connection::open(f.env.dir.path().join("t.fnq")).unwrap();
    assert_eq!(db.execute("DELETE FROM records WHERE id = ?1", [&f.secret]).unwrap(), 1);
    f.env.ok(json!({"op": "lock_set", "id": f.inside, "on": true}));
    f.env.ok(json!({"op": "lock_keep", "id": f.inside, "tabs": [{"title": "t", "url": "https://one.test/"}]}));
    assert_eq!(f.env.ok(json!({"op": "lock_open", "id": f.inside})), json!({}));
    assert_eq!(f.env.row(&f.inside).unwrap()["lock"], "open");
}

#[test]
fn no_lock_is_put_where_nobody_could_answer() {
    let mut f = filled();
    f.env.ready = false;
    assert!(f.env.call(json!({"op": "lock_set", "id": f.secret, "on": true})).is_err());
    assert_eq!(f.env.row(&f.secret).unwrap()["lock"], Value::Null);
}
